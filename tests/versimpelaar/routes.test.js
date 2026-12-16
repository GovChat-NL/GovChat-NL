const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createVersimpelaarService } = require('../../services/admin-overlay/admin/lib/versimpelaar-service');
const { registerVersimpelaarRoutes } = require('../../services/admin-overlay/admin/lib/versimpelaar-routes');
test('HTTP auth, CSRF, input validation, raw upload contract and user-isolated history', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'versimpelaar-http-'));
  const service = createVersimpelaarService({ dataDir, env: { VERSIMPELAAR_WEBHOOK_TOKEN: 'secret', JWT_SECRET: 'a'.repeat(32), VERSIMPELAAR_MAX_UPLOAD_BYTES: '1024' }, fetchImpl: async (url, init) => {
    if (url.includes('/text')) return Response.json({ text: 'Documenttekst' });
    const input = JSON.parse(init.body); return Response.json({ ok: true, text: input.text, level: input.level, status: 'unchanged', changes: [], warnings: [], checks: { numbers: true, terminology: true, legal_references: true, factual_equivalence: true } });
  } });
  const app = express();
  registerVersimpelaarRoutes(app, { service, publicBaseUrl: 'https://govchat.test', requireUser: (req, res, next) => { const id = req.cookies.user || req.headers.authorization?.replace('Bearer ', ''); if (!['alice', 'bob'].includes(id)) return res.status(401).json({ ok: false }); req.librechatUser = { id }; next(); } });
  app.use(express.json({ limit: '20mb' }));
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => { service.close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}/api/versimpelaar`;
  const headers = { cookie: 'user=alice', origin: 'https://govchat.test', 'content-type': 'application/json' };
  const request = async (url, options = {}, status = 200) => { const res = await fetch(base + url, options); assert.equal(res.status, status); assert.equal(res.headers.get('cache-control'), 'no-store'); return res.json(); };
  await request('/config', {}, 401);
  const config = await request('/config', { headers }); assert.equal(config.defaultLevel, 'B1'); assert.ok(!JSON.stringify(config).includes('secret'));
  await request('/jobs', { method: 'POST', headers: { ...headers, origin: 'https://attacker.test' }, body: '{"text":"x"}' }, 403);
  await request('/jobs', { method: 'POST', headers: { cookie: 'user=alice', 'content-type': 'application/json' }, body: '{"text":"x"}' }, 403);
  await request('/jobs', { method: 'POST', headers: { ...headers, 'sec-fetch-site': 'cross-site' }, body: '{"text":"x"}' }, 403);
  await request('/jobs', { method: 'POST', headers, body: '{bad' }, 400);
  await request('/jobs', { method: 'POST', headers, body: JSON.stringify({ text: 'x', owner: 'bob' }) }, 400);
  await request('/jobs', { method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body: 'x' }, 415);
  await request('/jobs', { method: 'POST', headers, body: JSON.stringify({ text: 'x'.repeat(800000) }) }, 413);
  const created = await request('/jobs', { method: 'POST', headers, body: JSON.stringify({ text: 'Kop', level: 'B2' }) }, 202);
  await request('/jobs/' + created.job.id, { headers: { ...headers, cookie: 'user=bob' } }, 404);
  let done;
  for (let i = 0; i < 100; i++) { done = await request('/jobs/' + created.job.id, { headers }); if (done.job.status === 'completed') break; await new Promise(r => setTimeout(r, 10)); }
  assert.equal(done.job.status, 'completed');
  await request('/history/' + created.job.id, { method: 'PATCH', headers, body: '{"title":"Nieuwe titel"}' });
  await request('/history/' + created.job.id, { method: 'PATCH', headers, body: '{"title":"Nieuw","result":{}}' }, 400);
  const uploaded = await request('/uploads', { method: 'POST', headers: { ...headers, 'content-type': 'text/plain', 'x-filename': encodeURIComponent('document.txt') }, body: 'Een tekst' }, 201);
  assert.equal(uploaded.upload.text, 'Documenttekst');
  await request('/uploads', { method: 'POST', headers: { ...headers, 'content-type': 'text/plain', 'x-filename': 'a.txt' }, body: 'x'.repeat(1025) }, 413);
  await request('/history/' + created.job.id, { method: 'DELETE', headers });
  assert.equal((await request('/history', { headers })).history.length, 0);
  // Non-browser API clients may use validated bearer authentication without cookies.
  await request('/jobs', { method: 'POST', headers: { authorization: 'Bearer alice', 'content-type': 'application/json' }, body: '{"text":"API tekst"}' }, 202);
});
