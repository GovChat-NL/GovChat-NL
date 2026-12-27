'use strict';
// HTTP routes of Vergelijken: session, same-site writes, users kept apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createVergelijkenSettings } = require('../../services/admin-overlay/admin/lib/vergelijken-settings');
const { createVergelijkenService } = require('../../services/admin-overlay/admin/lib/vergelijken-service');
const { registerVergelijkenRoutes, registerVergelijkenAdminRoutes } = require('../../services/admin-overlay/admin/lib/vergelijken-routes');
const { sampleWas, sampleWordt } = require('./fixtures');

async function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vergelijken-http-'));
  const env = { VERGELIJKEN_ENABLED: 'true', LITELLM_API_KEY: 'synthetic-key', JWT_SECRET: 'a'.repeat(32) };
  const settings = createVergelijkenSettings({ dataDir, env });
  const fetchImpl = async (url, init) => {
    const messages = JSON.parse(init.body).messages;
    const content = /summary/.test(messages[0].content) ? '- Het tarief gaat omhoog.' : JSON.stringify({ changes: JSON.parse(messages[1].content).map(change => ({ id: change.id, toelichting: 'De tekst is aangepast.', aard: 'redactioneel' })) });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
  };
  const service = createVergelijkenService({ dataDir, settings, env, fetchImpl });
  const published = [];
  const app = express();
  // The test session is read from the Cookie header by hand, so the routes see a real cookie request.
  const cookie = (req, name) => new RegExp(`(?:^|; )${name}=([a-z]+)`).exec(req.headers.cookie || '')?.[1];
  registerVergelijkenRoutes(app, { service, publicBaseUrl: 'https://govchat.test', requireUser: (req, res, next) => { const id = cookie(req, 'user'); if (!['alice', 'bob'].includes(id)) return res.status(401).json({ ok: false }); req.librechatUser = { id }; next(); } });
  app.use(express.json({ limit: '1mb' }));
  const isAuthenticated = req => cookie(req, 'admin') === 'yes';
  registerVergelijkenAdminRoutes(app, { settings, service, isAuthenticated, requireAdmin: (req, res, next) => isAuthenticated(req) ? next() : res.redirect('/login'), sendView: (res, name) => res.type('html').send(name), onChange: () => published.push(settings.current().enabled) });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => { service.close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const raw = (url, options = {}) => fetch(origin + url, { redirect: 'manual', ...options });
  const request = async (url, options = {}, status = 200) => { const res = await raw(url, options); assert.equal(res.status, status, `${options.method || 'GET'} ${url}`); return res.json(); };
  return { request, raw, origin, settings, published };
}
const base = '/api/vergelijken';
const alice = { cookie: 'user=alice', origin: 'https://govchat.test', 'content-type': 'application/json' };
const bob = { ...alice, cookie: 'user=bob' };

test('user routes require a session, refuse cross-site writes and keep users apart', async t => {
  const { request } = await setup(t);
  await request(base + '/config', {}, 401);
  const config = await request(base + '/config', { headers: alice });
  assert.deepEqual(config.labels, { old: 'Was', new: 'Wordt' }); assert.equal(config.ai.available, true);
  assert.ok(!/synthetic-key|prompt|litellm/i.test(JSON.stringify(config)));
  const body = JSON.stringify({ was: sampleWas, wordt: sampleWordt });
  const create = base + '/comparisons';
  await request(create, { method: 'POST', headers: { ...alice, origin: 'https://attacker.test' }, body }, 403);
  await request(create, { method: 'POST', headers: { cookie: 'user=alice', 'content-type': 'application/json' }, body }, 403);
  await request(create, { method: 'POST', headers: { ...alice, 'sec-fetch-site': 'cross-site' }, body }, 403);
  assert.equal((await request(create, { method: 'POST', headers: alice, body: '{bad' }, 400)).error.code, 'INVALID_JSON');
  await request(create, { method: 'POST', headers: { ...alice, 'content-type': 'text/plain' }, body }, 415);
  assert.equal((await request(create, { method: 'POST', headers: alice, body: JSON.stringify({ was: 'x' }) }, 400)).error.code, 'INVALID_INPUT');
  const { comparison } = await request(create, { method: 'POST', headers: alice, body }, 201);
  assert.ok(comparison.result.rows.length > 3); assert.ok(!('owner' in comparison));
  const item = `${create}/${comparison.id}`;
  await request(item, { headers: bob }, 404);
  await request(item, { method: 'DELETE', headers: bob }, 404);
  await request(`${item}/rows/r1/note`, { method: 'PUT', headers: bob, body: '{"text":"x"}' }, 404);
  assert.equal((await request(create, { headers: bob })).comparisons.length, 0);
  assert.equal((await request(create, { headers: alice })).comparisons[0].id, comparison.id);
  assert.equal((await request(item, { method: 'PATCH', headers: alice, body: '{"title":"Hondenbelasting"}' })).comparison.title, 'Hondenbelasting');
  await request(item, { method: 'PATCH', headers: alice, body: '{"title":"x","owner":"bob"}' }, 400);
  assert.deepEqual((await request(`${item}/rows/r1/note`, { method: 'PUT', headers: alice, body: '{"text":"Eigen toelichting."}' })).row.note, { text: 'Eigen toelichting.', source: 'user' });
  await request(`${item}/rows/r1/note`, { method: 'PUT', headers: alice, body: '{"text":"x","source":"ai"}' }, 400);
  await request(item, { method: 'DELETE', headers: alice });
  await request(item, { headers: alice }, 404);
});

test('the explanation runs in the background and the Word file downloads', async t => {
  const { request, raw } = await setup(t);
  const { comparison } = await request(base + '/comparisons', { method: 'POST', headers: alice, body: JSON.stringify({ was: sampleWas, wordt: sampleWordt }) }, 201);
  const item = `${base}/comparisons/${comparison.id}`;
  await request(`${item}/explanation`, { method: 'POST', headers: bob }, 404);
  assert.ok(['queued', 'running'].includes((await request(`${item}/explanation`, { method: 'POST', headers: alice }, 202)).comparison.explanation.status));
  let record;
  for (let i = 0; i < 400; i++) { record = (await request(item, { headers: alice })).comparison; if (!['queued', 'running'].includes(record.explanation.status)) break; await new Promise(r => setTimeout(r, 5)); }
  assert.equal(record.explanation.status, 'completed'); assert.ok(record.result.rows.some(row => row.note?.source === 'ai'));
  const file = await raw(`${item}/export.docx?toelichting=0`, { headers: { cookie: 'user=alice' } });
  assert.equal(file.status, 200); assert.match(file.headers.get('content-type'), /wordprocessingml/); assert.match(file.headers.get('content-disposition'), /^attachment; filename="was-wordt\.docx"/);
  assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  assert.equal((await raw(`${item}/export.docx`, { headers: { cookie: 'user=bob' } })).status, 404);
  const upload = await request(base + '/uploads', { method: 'POST', headers: { cookie: 'user=alice', origin: 'https://govchat.test', 'content-type': 'application/octet-stream', 'x-filename': 'nota.txt' }, body: 'Een verzonnen nota.' });
  assert.deepEqual(upload.upload, { filename: 'nota.txt', text: 'Een verzonnen nota.', characters: 19 });
  assert.equal((await request(base + '/uploads', { method: 'POST', headers: { cookie: 'user=alice', origin: 'https://govchat.test', 'x-filename': 'macro.xlsm' }, body: 'x' }, 415)).error.code, 'UNSUPPORTED_FORMAT');
});

test('admin routes need the admin session, save overrides that win at once and switch the app off for users', async t => {
  const { request, raw, origin, published } = await setup(t);
  const api = '/api/admin/vergelijken/settings';
  const admin = { cookie: 'admin=yes', 'content-type': 'application/json', origin };
  await request(api, {}, 401);
  assert.equal((await raw('/vergelijken-editor')).status, 302);
  assert.equal(await (await raw('/vergelijken-editor', { headers: { cookie: 'admin=yes' } })).text(), 'vergelijken-editor.html');
  const before = await request(api, { headers: admin });
  assert.ok(before.settings.every(row => row.source === (row.key === 'enabled' ? 'environment' : 'default'))); assert.equal(before.state.modelConfigured, true);
  assert.ok(!/synthetic-key/.test(JSON.stringify(before)));
  await request(api, { method: 'PUT', headers: { ...admin, origin: 'https://attacker.test' }, body: '{"overrides":{}}' }, 403);
  await request(api, { method: 'PUT', headers: { ...admin, 'sec-fetch-site': 'cross-site' }, body: '{"overrides":{}}' }, 403);
  await request(api, { method: 'PUT', headers: { ...admin, 'content-type': 'text/plain' }, body: 'x' }, 415);
  assert.match((await request(api, { method: 'PUT', headers: admin, body: '{"overrides":{"retentionDays":0}}' }, 400)).error.message, /Bewaartermijn/);
  const saved = await request(api, { method: 'PUT', headers: admin, body: JSON.stringify({ overrides: { labelOld: 'Huidige tekst', labelNew: 'Voorgestelde tekst', aiEnabled: false } }) });
  assert.equal(saved.settings.find(row => row.key === 'labelOld').source, 'admin');
  const config = await request(base + '/config', { headers: alice });
  assert.deepEqual(config.labels, { old: 'Huidige tekst', new: 'Voorgestelde tekst' }); assert.equal(config.ai.available, false);
  await request(api, { method: 'PUT', headers: admin, body: '{"overrides":{"enabled":false}}' });
  assert.equal((await request(base + '/config', { headers: alice }, 404)).error.code, 'DISABLED');
  const reset = await request(api, { method: 'DELETE', headers: admin });
  assert.ok(reset.settings.every(row => row.source !== 'admin'));
  await request(base + '/config', { headers: alice });
  assert.deepEqual(published, [true, false, true], 'the tiles are republished after every change');
});
