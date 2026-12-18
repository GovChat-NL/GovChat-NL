'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { createVertalerSettings } = require('../../services/admin-overlay/admin/lib/vertaler-settings');
const { createVertalerService } = require('../../services/admin-overlay/admin/lib/vertaler-service');
const { registerVertalerRoutes, registerVertalerAdminRoutes } = require('../../services/admin-overlay/admin/lib/vertaler-routes');
const { withoutUnavailableApps } = require('../../services/admin-overlay/admin/lib/app-availability');

async function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertaler-http-'));
  const env = { LITELLM_API_KEY: 'synthetic-key', JWT_SECRET: 'a'.repeat(32) };
  const settings = createVertalerSettings({ dataDir, env });
  const service = createVertalerService({ dataDir, settings, env, fetchImpl: async (url, init) => Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Vertaald: ' + JSON.parse(init.body).messages[1].content } }] }) });
  const app = express();
  registerVertalerRoutes(app, { service, publicBaseUrl: 'https://govchat.test', requireUser: (req, res, next) => { const id = req.cookies.user || req.headers.authorization?.replace('Bearer ', ''); if (!['alice', 'bob'].includes(id)) return res.status(401).json({ ok: false }); req.librechatUser = { id }; next(); } });
  app.use(express.json({ limit: '20mb' })); app.use(cookieParser());
  const isAuthenticated = req => req.cookies?.admin === 'yes';
  registerVertalerAdminRoutes(app, { settings, service, isAuthenticated, requireAdmin: (req, res, next) => isAuthenticated(req) ? next() : res.redirect('/login'), sendView: (res, name) => res.type('html').send(name) });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => { service.close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = async (url, options = {}, status = 200) => { const res = await fetch(origin + url, { redirect: 'manual', ...options }); assert.equal(res.status, status, url); assert.equal(res.headers.get('cache-control'), 'no-store'); return res.json(); };
  return { request, origin, host: `127.0.0.1:${server.address().port}`, settings };
}

test('user routes require a session, refuse cross-site writes and keep users apart', async t => {
  const { request } = await setup(t);
  const base = '/api/vertaler';
  const headers = { cookie: 'user=alice', origin: 'https://govchat.test', 'content-type': 'application/json' };
  await request(base + '/config', {}, 401);
  const config = await request(base + '/config', { headers });
  assert.equal(config.defaultTargetLanguage, 'en'); assert.ok(config.languages.some(language => language.code === 'nl'));
  assert.ok(!/synthetic-key|prompt|litellm/i.test(JSON.stringify(config)));
  const body = JSON.stringify({ text: 'Goedemorgen', target_language: 'en' });
  await request(base + '/jobs', { method: 'POST', headers: { ...headers, origin: 'https://attacker.test' }, body }, 403);
  await request(base + '/jobs', { method: 'POST', headers: { cookie: 'user=alice', 'content-type': 'application/json' }, body }, 403);
  await request(base + '/jobs', { method: 'POST', headers: { ...headers, 'sec-fetch-site': 'cross-site' }, body }, 403);
  await request(base + '/jobs', { method: 'POST', headers, body: '{bad' }, 400);
  await request(base + '/jobs', { method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body }, 415);
  assert.equal((await request(base + '/jobs', { method: 'POST', headers, body: JSON.stringify({ text: 'x', target_language: 'xx' }) }, 400)).error.code, 'INVALID_LANGUAGE');
  await request(base + '/jobs', { method: 'POST', headers, body: JSON.stringify({ text: 'x'.repeat(950000), target_language: 'en' }) }, 413);
  const created = await request(base + '/jobs', { method: 'POST', headers, body }, 202);
  await request(base + '/jobs/' + created.job.id, { headers: { ...headers, cookie: 'user=bob' } }, 404);
  let done;
  for (let i = 0; i < 200; i++) { done = await request(base + '/jobs/' + created.job.id, { headers }); if (done.job.status === 'completed') break; await new Promise(r => setTimeout(r, 10)); }
  assert.equal(done.job.result.text, 'Vertaald: Goedemorgen');
  assert.equal((await request(base + '/history/' + created.job.id, { method: 'PATCH', headers, body: '{"title":"Brief"}' })).entry.title, 'Brief');
  await request(base + '/history/' + created.job.id, { method: 'PATCH', headers, body: '{"title":"x","result":{}}' }, 400);
  const uploaded = await request(base + '/uploads', { method: 'POST', headers: { ...headers, 'content-type': 'text/plain', 'x-filename': encodeURIComponent('brief.txt') }, body: 'Een tekst' }, 201);
  assert.equal(uploaded.upload.text, 'Een tekst');
  await request(base + '/uploads/' + uploaded.upload.id, { method: 'DELETE', headers: { ...headers, cookie: 'user=bob' } }, 404);
  await request(base + '/history/' + created.job.id, { method: 'DELETE', headers });
  assert.deepEqual((await request(base + '/history', { headers })).history, []);
  // API clients without a browser may use validated bearer authentication.
  await request(base + '/jobs', { method: 'POST', headers: { authorization: 'Bearer bob', 'content-type': 'application/json' }, body }, 202);
});

test('admin routes need the admin session, save overrides that win at once and switch the app off for users', async t => {
  const { request, origin, host } = await setup(t);
  const api = '/api/admin/vertaler/settings';
  const admin = { cookie: 'admin=yes', 'content-type': 'application/json', origin };
  await request(api, {}, 401);
  await request(api, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' }, 401);
  assert.equal((await fetch(origin + '/vertaler-editor', { redirect: 'manual' })).status, 302);
  assert.equal(await (await fetch(origin + '/vertaler-editor', { headers: { cookie: 'admin=yes' } })).text(), 'vertaler-editor.html');
  const before = await request(api, { headers: admin });
  assert.equal(before.settings.find(row => row.key === 'retentionDays').source, 'default');
  assert.ok(before.languages.length > 20); assert.equal(before.state.modelConfigured, true);
  assert.ok(!/synthetic-key/.test(JSON.stringify(before)));
  await request(api, { method: 'PUT', headers: { ...admin, origin: 'https://attacker.test' }, body: '{"overrides":{}}' }, 403);
  await request(api, { method: 'PUT', headers: { ...admin, 'sec-fetch-site': 'cross-site' }, body: '{"overrides":{}}' }, 403);
  await request(api, { method: 'PUT', headers: { ...admin, 'content-type': 'text/plain' }, body: 'x' }, 415);
  assert.match((await request(api, { method: 'PUT', headers: admin, body: '{"overrides":{"retentionDays":0}}' }, 400)).error.message, /Bewaartermijn/);
  const saved = await request(api, { method: 'PUT', headers: admin, body: JSON.stringify({ overrides: { retentionDays: 7, languages: ['nl', 'en'], enabled: false } }) });
  assert.deepEqual(saved.settings.find(row => row.key === 'retentionDays'), { ...saved.settings.find(row => row.key === 'retentionDays'), value: 7, source: 'admin', environmentValue: 30 });
  const user = { cookie: 'user=alice', origin: 'https://govchat.test' };
  assert.equal((await request('/api/vertaler/config', { headers: user }, 404)).error.code, 'DISABLED');
  const reset = await request(api, { method: 'DELETE', headers: admin });
  assert.equal(reset.settings.find(row => row.key === 'enabled').value, true);
  assert.equal((await request('/api/vertaler/config', { headers: user })).retentionDays, 30);
  assert.ok(host);
});

test('switching the Vertaler off in the admin panel republishes the tiles at once', async (t) => {
  const shipped = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'overlay', 'defaults', 'apps.json'), 'utf8'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-availability-'));
  const env = { LITELLM_API_KEY: 'synthetic-key', JWT_SECRET: 'a'.repeat(32) };
  const settings = createVertalerSettings({ dataDir, env });
  const service = createVertalerService({ dataDir, settings, env, fetchImpl: async () => Response.json({}) });
  const published = [];
  const app = express();
  // No cookie middleware needed: the test admin session is a plain header.
  app.use(express.json());
  const isAuthenticated = (req) => req.get('x-test-admin') === 'yes';
  registerVertalerAdminRoutes(app, { settings, service, isAuthenticated, requireAdmin: (req, res, next) => next(), sendView: (res, name) => res.send(name),
    onChange: () => published.push(withoutUnavailableApps(shipped, { vertaler: settings.current().enabled === true }).apps.map((a) => a.id)) });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  t.after(() => { service.close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${server.address().port}/api/admin/vertaler/settings`;
  const headers = { 'x-test-admin': 'yes', 'content-type': 'application/json' };
  let res = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ overrides: { enabled: false } }) });
  assert.equal(res.status, 200);
  assert.equal(published.at(-1).includes('vertaler'), false);
  res = await fetch(url, { method: 'DELETE', headers });
  assert.equal(res.status, 200);
  assert.equal(published.at(-1).includes('vertaler'), true);
});
