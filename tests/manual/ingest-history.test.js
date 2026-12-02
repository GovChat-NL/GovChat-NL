const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const express = require('express');
const { registerIngestHistoryRoutes, sanitizeJob, readHistory } = require('../../services/admin-overlay/admin/lib/ingest-history');

test('allowlist redacts tokens, owners, raw records, errors and injected strings', () => {
  const secret = 'SECRET_RAW';
  const job = sanitizeJob({ source: secret, day: secret, session_status: secret, owner: secret, error: secret,
    duration_seconds: secret, session: { evidence: 'persisted_session_outcomes', new: 3, updated: 1, processed: 4,
      error: secret, source_record: secret, performance: { workers: 2, stages: { embedding: { calls: 1, seconds: 2, error: secret } } },
      snapshot_delta: { generation: 2, counts: { 'Document:new': 1, [secret]: 55 } } },
    corpus: { complete: true, snapshot_complete: true, checkpoint_counts: { indexed: 56649, dead_letter: 203, retry: 2 }, generation_audit: { Document: { missing_retained: 1 } } } });
  assert.equal(job.session.new, 3);
  assert.equal(job.corpus.complete, false);
  assert.equal(job.session_status, 'unknown');
  assert.ok(!JSON.stringify(job).includes(secret));
  for (const bad of [null, [], 'SECRET', { session: [], corpus: [] }]) assert.doesNotThrow(() => sanitizeJob(bad));
  assert.equal(sanitizeJob({ corpus: { checkpoint_counts: { indexed: 56649 } } }).session, null);
});

async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('native viewer and API require admin auth; read-only bounds, redaction, fail-closed configuration', async t => {
  const app = express(); let calls = 0, tokenReads = 0, now = 100000;
  const env = { INGEST_HISTORY_TOKEN_FILE: '/fixture/history-token', INGEST_HISTORY_CONTROLLER_URL: 'http://controller.test:8091' };
  registerIngestHistoryRoutes(app, { env, clock: () => now,
    requireAuth: (req, res, next) => req.headers.cookie === 'session=valid-admin' ? next() : res.redirect('/login'),
    readFile: () => { tokenReads++; return 'r'.repeat(48); },
    read: async (url, token, limit, offset) => { calls++; assert.equal(url.origin, 'http://controller.test:8091'); assert.equal(token, 'r'.repeat(48)); assert.equal(limit, 20); assert.equal(offset, 0);
      return { jobs: [{ source: 'openbesluitvorming', day: '2026-12-02', session_status: 'success', owner: 'SECRET', error: 'SECRET', corpus: { complete: false } }], has_more: true, token: 'SECRET' }; } });
  const base = await listen(t, app), headers = { cookie: 'session=valid-admin' };
  for (const url of ['/ingest-history', '/api/ingest-history']) {
    const response = await fetch(base + url, { redirect: 'manual' }); assert.equal(response.status, 302); assert.equal(response.headers.get('location'), '/login');
  }
  assert.equal(calls, 0); assert.equal(tokenReads, 0);
  const page = await fetch(base + '/ingest-history', { headers }); assert.equal(page.status, 200); assert.equal(page.headers.get('cache-control'), 'no-store');
  const html = await page.text(); assert.match(html, /Nightly-ingesthistorie/); assert.match(html, /textContent/); assert.ok(!html.includes('innerHTML')); assert.ok(!html.includes('nightly-token'));
  for (const query of ['limit=31', 'offset=10001', 'limit=1&limit=2', 'url=http://evil', 'limit=-1', 'limit=NaN'])
    assert.equal((await fetch(base + '/api/ingest-history?' + query, { headers })).status, 400);
  const response = await fetch(base + '/api/ingest-history', { headers }); assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.ok(!(await response.text()).includes('SECRET'));
  assert.equal((await fetch(base + '/api/ingest-history', { method: 'POST', headers })).status, 404);
  assert.equal((await fetch(base + '/api/ingest-history', { method: 'DELETE', headers })).status, 404);
  delete env.INGEST_HISTORY_TOKEN_FILE;
  const unavailable = await fetch(base + '/api/ingest-history', { headers }); assert.equal(unavailable.status, 503); assert.ok(!(await unavailable.text()).includes('token'));
  env.INGEST_HISTORY_TOKEN_FILE = '/fixture/history-token'; env.INGEST_HISTORY_CONTROLLER_URL = 'http://secret@controller.test:8091/';
  assert.equal((await fetch(base + '/api/ingest-history', { headers })).status, 503);
  env.INGEST_HISTORY_CONTROLLER_URL = 'http://controller.test:8091';
  for (let i = 0; i < 30; i++) await fetch(base + '/api/ingest-history', { headers });
  assert.equal((await fetch(base + '/api/ingest-history', { headers })).status, 429);
  now += 60001;
  assert.equal((await fetch(base + '/api/ingest-history', { headers })).status, 200);
});

test('transport has fixed GET endpoint, bounded body and rejects redirects/raw errors', async t => {
  let mode = 'ok', calls = 0;
  const server = http.createServer((req, res) => {
    calls++; assert.equal(req.method, 'GET'); assert.equal(req.url, '/history?limit=20&offset=0');
    assert.equal(req.headers.authorization, 'Bearer ' + 'r'.repeat(48));
    if (mode === 'redirect') { res.writeHead(302, { location: '/start/openbesluitvorming' }); res.end('SECRET'); }
    else if (mode === 'oversize') { res.end('x'.repeat(262145)); }
    else if (mode === 'invalid') { res.end('SECRET'); }
    else if (mode === 'slow') { /* absolute timeout closes request */ }
    else res.end('{"jobs":[]}');
  });
  const base = await listen(t, server);
  assert.deepEqual(await readHistory(base, 'r'.repeat(48), 20, 0), { jobs: [] });
  for (mode of ['redirect', 'oversize', 'invalid', 'slow']) await assert.rejects(readHistory(base, 'r'.repeat(48), 20, 0));
  assert.equal(calls, 5);
});

test('backend concurrency and response row count are bounded', async t => {
  const app = express(); let release, calls = 0;
  registerIngestHistoryRoutes(app, { requireAuth: (req, res, next) => next(),
    env: { INGEST_HISTORY_TOKEN_FILE: '/fixture' }, readFile: () => 'r'.repeat(48),
    read: () => { calls++; return new Promise(resolve => { release = () => resolve({ jobs: Array(21).fill({}) }); }); } });
  const base = await listen(t, app);
  const first = fetch(base + '/api/ingest-history');
  while (!release) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal((await fetch(base + '/api/ingest-history')).status, 429);
  assert.equal(calls, 1); release();
  assert.equal((await first).status, 503);
});

test('production wiring uses existing requireAuth and menu, not a public API or Docker socket', () => {
  const server = fs.readFileSync('services/admin-overlay/admin/server.js', 'utf8');
  assert.match(server, /registerIngestHistoryRoutes\(app, \{ requireAuth \}\)/);
  assert.match(fs.readFileSync('services/admin-overlay/admin/views/dashboard.html', 'utf8'), /href="\/ingest-history"/);
  const module = fs.readFileSync('services/admin-overlay/admin/lib/ingest-history.js', 'utf8');
  assert.ok(!module.includes('child_process')); assert.ok(!module.includes('docker.sock'));
});
