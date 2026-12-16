'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createAppAccess, createAppAccessStore } = require('../../services/admin-overlay/admin/lib/app-access');
const { registerAppAccessGuards, registerAppAccessRoutes } = require('../../services/admin-overlay/admin/lib/app-access-routes');

const GROUP = '11111111-2222-3333-4444-555555555555';
const jwt = payload => `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.synthetic-signature`;
const member = `Bearer ${jwt({ groups: [GROUP] })}`, outsider = `Bearer ${jwt({ groups: [] })}`;

async function setup(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-access-http-'));
  const store = createAppAccessStore({ dataDir: root, publishDir: path.join(root, 'publish'), env });
  // Stand-in for LibreChat: every well-formed synthetic bearer belongs to a user.
  const verify = async req => { const header = req.get('authorization') || ''; return header.startsWith('Bearer e30.') ? { id: 'user', email: String(req.get('x-test-email') || ''), token: header.slice(7) } : null; };
  const access = createAppAccess({ store, verify });
  const app = express();
  registerAppAccessGuards(app, { access, log: { warn() {} } });
  // The header itself, as in the other route tests: no cookie middleware needed here.
  const isAuthenticated = req => req.headers.cookie === 'session=admin';
  registerAppAccessRoutes(app, { store, access, isAuthenticated, requireAdminPage: (req, res, next) => isAuthenticated(req) ? next() : res.redirect('login'),
    sendView: (res, name) => res.type('html').send(name), readApps: () => ({ apps: [{ id: 'chat', name: 'Chat' }, { id: 'transcriptie', name: 'Transcriptie', icon: '🎙️' }] }) });
  for (const route of ['/api/transcriptie/sessions', '/api/vertaler/history', '/api/image-jobs', '/api/transcript-sessions', '/api/internal/versimpelaar/x']) app.all(route, (req, res) => res.json({ reached: true }));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (url, options = {}, status = 200) => { const res = await fetch(base + url, { redirect: 'manual', ...options }); assert.equal(res.status, status, `${options.method || 'GET'} ${url}`); return res.json(); };
  return { request, base, store };
}
const admin = { cookie: 'session=admin', 'content-type': 'application/json' };
const API = '/api/admin/app-access';

test('without rules every app route passes untouched, also without a token', async t => {
  const { request } = await setup(t);
  for (const url of ['/api/transcriptie/sessions', '/api/vertaler/history', '/api/image-jobs', '/api/transcript-sessions']) assert.deepEqual(await request(url), { reached: true });
  assert.deepEqual(await request('/api/apps/access'), { ok: true, restricted: [], allowed: [] });
});

test('a restricted app refuses non-members on every route of that app and leaves other apps alone', async t => {
  const { request, store } = await setup(t);
  store.save({ groups: [{ id: GROUP, name: 'Griffie' }], rules: { transcriptie: [GROUP], 'afbeelding-generator': [GROUP] } });
  assert.deepEqual(await request('/api/transcriptie/sessions', {}, 401), { ok: false, error: { code: 'UNAUTHORIZED', message: 'Niet ingelogd' } });
  const denied = await request('/api/transcriptie/sessions', { method: 'POST', headers: { authorization: outsider } }, 403);
  assert.equal(denied.error.code, 'APP_ACCESS_DENIED');
  assert.match(denied.error.message, /geen toegang/);
  assert.deepEqual(await request('/api/transcriptie/sessions', { headers: { authorization: member } }), { reached: true });
  // Older routes answer with a plain text error.
  assert.equal(typeof (await request('/api/transcript-sessions', { headers: { authorization: outsider } }, 403)).error, 'string');
  assert.equal(typeof (await request('/api/image-jobs', { method: 'POST', headers: { authorization: outsider } }, 403)).error, 'string');
  assert.deepEqual(await request('/api/image-jobs', { headers: { authorization: member } }), { reached: true });
  assert.deepEqual(await request('/api/vertaler/history'), { reached: true });
  assert.deepEqual(await request('/api/internal/versimpelaar/x'), { reached: true });
  assert.deepEqual(await request('/api/apps/access', { headers: { authorization: member } }), { ok: true, restricted: ['afbeelding-generator', 'transcriptie'], allowed: ['afbeelding-generator', 'transcriptie'] });
  assert.deepEqual(await request('/api/apps/access', { headers: { authorization: outsider } }), { ok: true, restricted: ['afbeelding-generator', 'transcriptie'], allowed: [] });
  await request('/api/apps/access', {}, 401);
});

test('a listed user gets in without a group; the answer for users never lists group ids or addresses', async t => {
  const { request, store } = await setup(t);
  store.save({ groups: [{ id: GROUP, name: 'Griffie' }], rules: { transcriptie: [GROUP] }, users: { transcriptie: ['piet@example.invalid'] } });
  assert.deepEqual(await request('/api/transcriptie/sessions', { headers: { authorization: outsider, 'x-test-email': 'piet@example.invalid' } }), { reached: true });
  await request('/api/transcriptie/sessions', { headers: { authorization: outsider, 'x-test-email': 'an@example.invalid' } }, 403);
  const text = JSON.stringify(await request('/api/apps/access', { headers: { authorization: outsider } }));
  assert.ok(!text.includes(GROUP) && !text.includes('Griffie') && !text.includes('example.invalid'));
});

test('admin API: session, same-origin writes, validation, save and reset', async t => {
  const { request, base } = await setup(t, { GOVCHAT_APP_ACCESS_RULES: JSON.stringify({ vertaler: ['Env.Role'] }) });
  await request(API, {}, 401);
  await request(API, { headers: { authorization: member } }, 401);
  await request(API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' }, 401);
  const initial = await request(API, { headers: admin });
  assert.equal(initial.source, 'environment');
  assert.deepEqual(initial.rules, { vertaler: ['Env.Role'] });
  assert.deepEqual(initial.apps, [{ id: 'chat', name: 'Chat', icon: '' }, { id: 'transcriptie', name: 'Transcriptie', icon: '🎙️' }]);
  assert.deepEqual(initial.always_open.sort(), ['chat', 'start']);
  assert.ok(initial.enforced.includes('transcriptie'));
  const body = JSON.stringify({ claims: ['groups'], groups: [{ id: GROUP, name: 'Griffie' }], rules: { transcriptie: [GROUP] } });
  await request(API, { method: 'PUT', headers: { ...admin, origin: 'https://attacker.invalid' }, body }, 403);
  await request(API, { method: 'DELETE', headers: { ...admin, 'sec-fetch-site': 'cross-site' } }, 403);
  await request(API, { method: 'PUT', headers: { cookie: 'session=admin', 'content-type': 'text/plain' }, body }, 415);
  await request(API, { method: 'PUT', headers: admin, body: '{broken' }, 400);
  for (const bad of [{ rules: { chat: [GROUP] } }, { rules: { transcriptie: ['bad id'] } }, { other: true }]) {
    const answer = await request(API, { method: 'PUT', headers: admin, body: JSON.stringify(bad) }, 400);
    assert.equal(typeof answer.error, 'string');
  }
  const saved = await request(API, { method: 'PUT', headers: { ...admin, origin: base, 'sec-fetch-site': 'same-origin' }, body });
  assert.equal(saved.source, 'admin');
  assert.deepEqual(saved.rules, { transcriptie: [GROUP] });
  assert.deepEqual(await request('/api/vertaler/history'), { reached: true }, 'the admin panel replaced the environment rule');
  await request('/api/transcriptie/sessions', { headers: { authorization: outsider } }, 403);
  const reset = await request(API, { method: 'DELETE', headers: admin });
  assert.equal(reset.source, 'environment');
  await request('/api/vertaler/history', { headers: { authorization: outsider } }, 403);
});

test('admin page needs an administrator session', async t => {
  const { base } = await setup(t);
  assert.equal((await fetch(base + '/app-access-editor', { redirect: 'manual' })).status, 302);
  const page = await fetch(base + '/app-access-editor', { headers: { cookie: 'session=admin' } });
  assert.equal(await page.text(), 'app-access-editor.html');
});

test('a broken environment value closes the guarded apps and shows the reason to the administrator', async t => {
  const original = console.error; console.error = () => {}; t.after(() => { console.error = original; });
  const { request } = await setup(t, { GOVCHAT_APP_ACCESS_RULES: '{broken' });
  assert.equal((await request('/api/vertaler/history', { headers: { authorization: member } }, 503)).error.code, 'APP_CONFIG_UNAVAILABLE');
  await request('/api/apps/access', {}, 503);
  const answer = await request(API, { headers: admin }, 503);
  assert.match(answer.error, /GOVCHAT_APP_ACCESS_RULES/);
  assert.equal(answer.apps.length, 2);
  // Saving in the admin panel repairs it without a restart.
  assert.equal((await request(API, { method: 'PUT', headers: admin, body: '{}' })).source, 'admin');
  assert.deepEqual(await request('/api/vertaler/history'), { reached: true });
});
