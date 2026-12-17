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

test('legacy queue completion stays unknown while contrary evidence remains false', () => {
  for (const corpus of [{ complete: true }, { complete: true, snapshot_complete: true,
    checkpoint_counts: { indexed: 9, pending: 0, retry: 0, dead_letter: 0 } }]) {
    assert.equal(sanitizeJob({ source: 'openbesluitvorming', corpus }).corpus.complete, null);
  }
  for (const corpus of [{ complete: false }, { complete: true, snapshot_complete: false },
    ...['pending', 'processing', 'retry', 'dead_letter'].map(k => ({ complete: true, checkpoint_counts: { [k]: 1 } })),
    { complete: true, generation_audit: { Document: { missing_retained: 1 } } }]) {
    assert.equal(sanitizeJob({ source: 'openbesluitvorming', corpus }).corpus.complete, false);
  }
  const row = sanitizeJob({ source: 'openbesluitvorming', corpus: { complete: true },
    session: { evidence: 'persisted_session_outcomes', corpus_complete: false } });
  assert.equal(row.corpus.complete, false);
});

test('claim counters require versioned evidence and never substitute outcome totals', () => {
  const base = { evidence: 'persisted_session_outcomes', attempts: 9, retries: 3, processed: 7 };
  for (const schema_version of [undefined, 1, 2]) {
    const s = sanitizeJob({ session: { ...base, schema_version } }).session;
    assert.equal(s.attempts, null);
    assert.equal(s.retries, null);
    assert.equal(s.processed, 7);
    assert.equal(s.claim_evidence, 'unknown');
    assert.equal(s.status, null);
  }
  for (const [attempts, retries] of [[9, 3], [0, 0]]) {
    const s = sanitizeJob({ session: { ...base, schema_version: 2, claim_evidence: 'persisted_session_claims', attempts, retries } }).session;
    assert.equal(s.attempts, attempts);
    assert.equal(s.retries, retries);
    assert.equal(s.processed, 7);
  }
});

test('independent proxy schemas preserve measured scope and unknown legacy, attempts and clocks', () => {
  const rows = require('./ingest-history-fixture.json').map(sanitizeJob);
  assert.ok(!JSON.stringify(rows).includes('UNSAFE_HISTORY'));
  assert.equal(rows[0].session.reason, 'page_budget');
  assert.equal(rows[0].session.snapshot_complete, false);
  assert.equal(rows[1].session.status, 'completed_with_failures');
  assert.equal(rows[1].session.attempts, 7);
  assert.equal(rows[1].session.processed, 6);
  assert.equal(rows[1].session.snapshot_delta.counts['Document:changed'], -1);
  assert.deepEqual(rows[1].session.errors, [{ stage: 'embedding', reason: 'rate_limited', count: 2 }]);
  assert.equal(rows[1].corpus.complete, false);
  assert.equal(rows[2].session.article_writes, 2);
  assert.equal(rows[2].session.inventory.article.enumerated, 5);
  assert.equal(rows[2].session.coverage.attachments, 'disabled');
  assert.equal(rows[2].session.coverage.scoped_complete, true);
  for (const row of rows.slice(2)) {
    assert.ok(Object.values(row.corpus).every(v => v === null));
    for (const key of ['new', 'updated', 'deleted', 'snapshot_delta', 'performance']) assert.equal(row.session[key], null);
    assert.equal(row.session.coverage.corpus_complete, null);
  }
  for (const row of rows.slice(2, 5))
    for (const key of ['attempts', 'failed_attempts', 'completed_attempts', 'unfinished_attempts', 'retries']) assert.equal(row.session[key], null);
  for (const key of ['attempts', 'failed_attempts', 'completed_attempts', 'unfinished_attempts', 'retries'])
    assert.equal(rows[5].session[key], require('./ingest-history-fixture.json')[5].session[key]);
  assert.equal(rows[5].session.failures, 5, 'stage failures are distinct from failed attempts');
  assert.equal(rows[6].session.failed_attempts, 0);
  assert.equal(rows[6].session.unfinished_attempts, 0);
  assert.equal(rows[6].session.retries, 0);
  assert.equal(rows[3].ended_at, null);
  assert.equal(rows[3].duration_seconds, null);
  assert.equal(rows[3].session.task_seconds, null);
  assert.equal(rows[3].session.attachment_writes, 2);
  assert.equal(rows[4].started_at, null);
  assert.equal(rows[4].session.processed, null);
  assert.equal(rows[4].session.coverage.articles, 'unknown');
  assert.equal(rows[4].session.inventory.article.enumerated, null);
});

test('numeric, time, enum and error array bounds reject injection and type coercion', () => {
  for (const bad of [true, false, '1', [], {}, -1, 0.5, NaN, Infinity, 1e12 + 1]) {
    const row = sanitizeJob({ session: { evidence: 'persisted_session_outcomes', attempts: bad, stage: bad, reason: bad,
      errors: [{ stage: 'embedding', reason: 'task_failed', count: bad }] }, corpus: { checkpoint_counts: { indexed: bad } } });
    assert.equal(row.session.attempts, null);
    assert.equal(row.session.stage, null);
    assert.equal(row.session.reason, null);
    assert.deepEqual(row.session.errors, []);
    assert.equal(row.corpus.checkpoint_counts.indexed, null);
  }
  assert.equal(sanitizeJob({ session: { evidence: 'persisted_session_outcomes', processed: 1e12 } }).session.processed, 1e12);
  assert.equal(sanitizeJob({ session: { evidence: 'persisted_session_outcomes', errors: Array(513).fill({}) } }).session.errors, null);
  assert.equal(sanitizeJob({ source: 'topdesk', session: { evidence: 'persisted_topdesk_events', schema_version: true } }).session, null);
  for (const bad of ['2026-02-30T01:00:00Z', '2026-12-03', '2026-12-03T01:00:00', 'UNSAFE_HISTORY'])
    assert.equal(sanitizeJob({ claimed_at: bad }).claimed_at, null);
  assert.equal(sanitizeJob({ day: '2026-02-30' }).day, null);
  const fixture = require('./ingest-history-fixture.json')[1];
  const interrupted = sanitizeJob({ ...fixture, session_status: 'interrupted', recovered_at: fixture.ended_at });
  assert.equal(interrupted.ended_at, null);
  assert.equal(interrupted.duration_seconds, null);
  assert.equal(interrupted.session.ended_at, null);
  assert.equal(interrupted.session.elapsed_seconds, null);
  assert.ok(interrupted.recovered_at);
  const unfinished = sanitizeJob({ ...fixture, session_status: 'error', session: { ...fixture.session, status: 'running' } });
  assert.equal(unfinished.ended_at, null);
  assert.equal(unfinished.duration_seconds, null);
  assert.equal(sanitizeJob({ ...fixture, source: 'topdesk' }).session, null);
  assert.equal(sanitizeJob({ ...require('./ingest-history-fixture.json')[2], source: 'openbesluitvorming' }).session, null);
});

test('real authenticated proxy sanitizes synthetic nested upstream injection without changing data', async t => {
  const app = express(), jobs = require('./ingest-history-fixture.json');
  registerIngestHistoryRoutes(app, { requireAuth: (req, res, next) => next(),
    env: { INGEST_HISTORY_TOKEN_FILE: '/synthetic-only' }, readFile: () => 'r'.repeat(48),
    read: async () => ({ jobs, has_more: false, owner: 'UNSAFE_HISTORY' }) });
  const base = await listen(t, app);
  const response = await fetch(base + '/api/ingest-history?limit=30&offset=10000');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.jobs, jobs.map(sanitizeJob));
  assert.ok(!JSON.stringify(data).includes('UNSAFE_HISTORY'));
  assert.equal(data.offset, 10000);
  assert.equal(data.limit, 30);
  assert.equal(jobs[2].session.attempts, 99, 'sanitization does not mutate its input');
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
  assert.match(server, /registerIngestHistoryRoutes\(app, \{ requireAuth, sendView \}\)/);
  assert.match(fs.readFileSync('services/admin-overlay/admin/views/dashboard.html', 'utf8'), /href="ingest-history"/);
  const module = fs.readFileSync('services/admin-overlay/admin/lib/ingest-history.js', 'utf8');
  assert.ok(!module.includes('child_process')); assert.ok(!module.includes('docker.sock'));
});
