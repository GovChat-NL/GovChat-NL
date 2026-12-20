'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const { registerAnonimiserenRoutes, registerAnonimiserenAdminRoutes } = require('../../services/admin-overlay/admin/lib/anonimiseren-routes');
const { createDemo } = require('./ux-demo-server.cjs');

const PDF = Buffer.from('%PDF-1.4\nverzonnen inhoud\n');

// The real routes on the real service, with the stand-in detection service of the demo.
async function setup(t, overrides = {}, onChange) {
  const demo = createDemo({ origin: 'https://govchat.test', delay: 0, overrides });
  const app = express();
  registerAnonimiserenRoutes(app, { service: demo.service, publicBaseUrl: 'https://govchat.test', requireUser: (req, res, next) => { const id = req.cookies.user || req.headers.authorization?.replace('Bearer ', ''); if (!['alice', 'bob'].includes(id)) return res.status(401).json({ ok: false }); req.librechatUser = { id }; next(); } });
  app.use(express.json({ limit: '2mb' })); app.use(cookieParser());
  const isAuthenticated = req => req.cookies?.admin === 'yes';
  registerAnonimiserenAdminRoutes(app, { settings: demo.settings, service: demo.service, isAuthenticated, requireAdmin: (req, res, next) => isAuthenticated(req) ? next() : res.redirect('/login'), sendView: (res, name) => res.type('html').send(name), onChange });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => { demo.close(); server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const raw = async (url, options = {}, status = 200) => { const res = await fetch(origin + url, { redirect: 'manual', ...options }); assert.equal(res.status, status, `${options.method || 'GET'} ${url}`); assert.equal(res.headers.get('cache-control'), 'no-store'); return res; };
  const request = async (...args) => (await raw(...args)).json();
  return { raw, request, host: `127.0.0.1:${server.address().port}`, settings: demo.settings };
}
const base = '/api/anonimiseren';
const headers = { cookie: 'user=alice', origin: 'https://govchat.test' };
const json = { ...headers, 'content-type': 'application/json' };
const upload = (request, extra = {}, status = 202, body = PDF) => request(base + '/documents', { method: 'POST', headers: { ...headers, 'content-type': 'application/pdf', 'x-filename': encodeURIComponent('Dossier Molenweg.pdf'), ...extra }, body }, status);
async function ready(request, id) {
  for (let i = 0; i < 300; i++) { const { document } = await request(`${base}/documents/${id}`, { headers }); if (document.status === 'ready') return document; await new Promise(r => setTimeout(r, 10)); }
  throw new Error('not ready');
}

test('user routes require a session, refuse cross-site writes and keep users apart', async t => {
  const { request, raw } = await setup(t);
  await request(base + '/config', {}, 401);
  const config = await request(base + '/config', { headers });
  assert.equal(config.grounds.length, 18); assert.deepEqual(config.formats, ['pdf', 'png', 'jpg', 'tif', 'bmp', 'webp', 'eml', 'msg', 'docx', 'doc', 'odt', 'rtf']); assert.equal(config.modelCheck, false);
  assert.ok(!/demo|invalid|litellm|token/i.test(JSON.stringify(config)));
  await upload(request, { origin: 'https://attacker.test' }, 403);
  await upload(request, { origin: undefined }, 403);
  await upload(request, { 'sec-fetch-site': 'cross-site' }, 403);
  assert.equal((await upload(request, {}, 415, Buffer.from('geen pdf'))).error.code, 'UNSUPPORTED_FORMAT');
  assert.equal((await upload(request, { 'x-filename': 'a%2Fb.pdf' }, 400)).error.code, 'INVALID_FILENAME');
  const created = (await upload(request)).document;
  assert.equal(created.title, 'Dossier Molenweg'); assert.equal(created.status, 'queued');
  // A bearer-only client (no cookie, no browser) may write without an Origin header.
  await request(base + '/documents', { headers: { authorization: 'Bearer alice' } });
  await request(`${base}/documents/${created.id}`, { headers: { ...headers, cookie: 'user=bob' } }, 404);
  const document = await ready(request, created.id);
  assert.equal(document.findings.length, 4);
  assert.equal(document.findings.find(f => f.text === 'Maarten de Wit').status, 'niet');

  const image = await raw(`${base}/documents/${created.id}/pages/0`, { headers });
  assert.equal(image.headers.get('content-type'), 'image/png'); assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
  await request(`${base}/documents/${created.id}/pages/9`, { headers }, 404);
  await request(`${base}/documents/${created.id}/pages/0`, { headers: { ...headers, cookie: 'user=bob' } }, 404);

  assert.equal((await request(`${base}/documents/${created.id}/export.pdf`, { headers }, 409)).error.code, 'OPEN_PROPOSALS');
  await request(`${base}/documents/${created.id}/decisions`, { method: 'POST', headers: { ...json, 'content-type': 'text/plain' }, body: '{}' }, 415);
  await request(`${base}/documents/${created.id}/decisions`, { method: 'POST', headers: json, body: '{bad' }, 400);
  await request(`${base}/documents/${created.id}/decisions`, { method: 'POST', headers: { ...json, cookie: 'user=bob' }, body: JSON.stringify({ updates: [{ id: '1', status: 'lakken' }] }) }, 404);
  const open = document.findings.filter(f => f.status === 'voorstel');
  const decided = await request(`${base}/documents/${created.id}/decisions`, { method: 'POST', headers: json, body: JSON.stringify({ updates: open.map(f => ({ id: f.id, status: 'lakken' })) }) });
  assert.deepEqual(decided.document.counts, { voorstel: 0, lakken: 3, niet: 1 });
  const manual = await request(`${base}/documents/${created.id}/findings`, { method: 'POST', headers: json, body: JSON.stringify({ page: 1, rect: [0.1, 0.1, 0.3, 0.05] }) }, 201);
  const search = await request(`${base}/documents/${created.id}/search`, { method: 'POST', headers: json, body: JSON.stringify({ text: 'reuma' }) });
  assert.equal(search.added.length, 1);
  await request(`${base}/documents/${created.id}/findings/${manual.added[0]}`, { method: 'DELETE', headers });
  await request(`${base}/documents/${created.id}/findings/${open[0].id}`, { method: 'DELETE', headers }, 409);

  const pdf = await raw(`${base}/documents/${created.id}/export.pdf`, { headers });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(pdf.headers.get('content-disposition'), `attachment; filename="download"; filename*=UTF-8''Dossier%20Molenweg%20(gelakt).pdf`);
  assert.equal(pdf.headers.get('x-anonimiseren-redactions'), '4');
  assert.ok(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).equals(Buffer.from('%PDF-')));
  const check = await raw(`${base}/documents/${created.id}/final-check.txt`, { headers });
  assert.match(check.headers.get('content-type'), /^text\/plain/);
  assert.match(await check.text(), /Uitslag: GESLAAGD/);
  await request(`${base}/documents/${created.id}/final-check.txt`, { headers: { ...headers, cookie: 'user=bob' } }, 404);
  const list = await raw(base + '/inventory.csv', { headers });
  assert.match(list.headers.get('content-type'), /^text\/csv/);
  assert.match(await list.text(), /1;Dossier Molenweg;2;Deels openbaar;/);
  assert.match(await (await raw(`${base}/documents/${created.id}/justification.csv`, { headers })).text(), /^﻿?Pagina;Weigergrond/);
  assert.doesNotMatch(await (await raw(base + '/inventory.csv', { headers: { ...headers, cookie: 'user=bob' } })).text(), /Molenweg/);

  await request(`${base}/documents/${created.id}`, { method: 'PATCH', headers: json, body: JSON.stringify({ title: 'Nieuw', status: 'ready' }) }, 400);
  assert.equal((await request(`${base}/documents/${created.id}`, { method: 'PATCH', headers: json, body: JSON.stringify({ title: 'Besluit 12' }) })).document.title, 'Besluit 12');
  await request(`${base}/documents/${created.id}`, { method: 'DELETE', headers: { ...headers, cookie: 'user=bob' } }, 404);
  await request(`${base}/documents/${created.id}`, { method: 'DELETE', headers });
  await request(`${base}/documents/${created.id}`, { headers }, 404);
});

test('a disabled app answers 404 before anything else', async t => {
  const { request } = await setup(t, { ANONIMISEREN_ENABLED: 'false' });
  assert.equal((await request(base + '/config', { headers }, 404)).error.code, 'DISABLED');
  assert.equal((await upload(request, {}, 404)).error.code, 'DISABLED');
});

test('the admin panel needs an admin session, refuses cross-site writes and applies at once', async t => {
  // The server republishes the launcher apps after every change, so the tile follows the switch.
  const published = [];
  const { request, raw, host, settings } = await setup(t, { ANONIMISEREN_ENABLED: 'false' }, () => published.push(settings.current().enabled));
  const api = '/api/admin/anonimiseren/settings';
  await request(api, {}, 401);
  await request(api, { headers: { cookie: 'user=alice' } }, 401);
  assert.equal((await fetch(`http://${host}/anonimiseren-editor`, { redirect: 'manual' })).status, 302);
  assert.equal(await (await fetch(`http://${host}/anonimiseren-editor`, { headers: { cookie: 'admin=yes' } })).text(), 'anonimiseren-editor.html');
  const admin = { cookie: 'admin=yes', 'content-type': 'application/json' };
  const described = await request(api, { headers: admin });
  assert.equal(described.settings.find(row => row.key === 'enabled').value, false);
  assert.deepEqual(described.state, { active: 0, queued: 0, modelConfigured: true, serviceReachable: true, ocrAvailable: false, ocrLanguages: [], officeAvailable: false, documents: 0 });
  assert.ok(!/demo|invalid|token/i.test(JSON.stringify(described).replace(/Maarten de Wit/g, '')));
  await request(api, { method: 'PUT', headers: { ...admin, origin: 'https://attacker.test' }, body: '{}' }, 403);
  await request(api, { method: 'PUT', headers: { ...admin, origin: `http://${host}`, 'sec-fetch-site': 'cross-site' }, body: '{}' }, 403);
  await request(api, { method: 'PUT', headers: { cookie: 'admin=yes', 'content-type': 'text/plain' }, body: '{}' }, 415);
  assert.match((await request(api, { method: 'PUT', headers: admin, body: JSON.stringify({ overrides: { retentionDays: 0 } }) }, 400)).error.message, /Bewaartermijn/);
  assert.deepEqual(published, [], 'refused changes publish nothing');
  const saved = await request(api, { method: 'PUT', headers: { ...admin, origin: `http://${host}` }, body: JSON.stringify({ overrides: { enabled: true, keepTerms: ['Provinciale Staten'] } }) });
  assert.equal(saved.settings.find(row => row.key === 'enabled').source, 'admin');
  // Without a restart the user routes work now.
  assert.equal((await request(base + '/config', { headers })).retentionDays, 14);
  assert.deepEqual(settings.current().keepTerms, ['Provinciale Staten']);
  const reset = await request(api, { method: 'DELETE', headers: admin });
  assert.equal(reset.settings.find(row => row.key === 'enabled').value, false);
  await raw(base + '/config', { headers }, 404);
  assert.deepEqual(published, [true, false]);
});

// Persoonsgegevens verbergen in de chat: eigen schakelaar, dezelfde herkenning en lijsten.
async function setupChatMask(t, overrides = {}) {
  const { registerChatMaskRoutes } = require('../../services/admin-overlay/admin/lib/anonimiseren-routes');
  const demo = createDemo({ origin: 'https://govchat.test', delay: 0, overrides: { ANONIMISEREN_ENABLED: 'false', ...overrides } });
  const app = express();
  registerChatMaskRoutes(app, { settings: demo.settings, service: demo.service, publicBaseUrl: 'https://govchat.test', requireUser: (req, res, next) => { const id = req.headers.authorization?.replace('Bearer ', ''); if (id !== 'alice') return res.status(401).json({ ok: false }); req.librechatUser = { id }; next(); } });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => { demo.close(); server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return async (url, options = {}, status = 200) => { const res = await fetch(origin + url, options); assert.equal(res.status, status, url); assert.equal(res.headers.get('cache-control'), 'no-store'); return res.json(); };
}
const maskHeaders = { authorization: 'Bearer alice', 'content-type': 'application/json' };

test('chat mask: off by default, then places and kinds only, with the keep list and chosen kinds applied', async t => {
  const off = await setupChatMask(t);
  assert.equal((await off('/api/chat-mask/detect', { method: 'POST', headers: maskHeaders, body: '{"text":"x"}' }, 404)).error.code, 'DISABLED');

  const request = await setupChatMask(t, { ANONIMISEREN_CHAT_MASK_ENABLED: 'true', ANONIMISEREN_DETECT_KINDS: 'naam,telefoon' });
  await request('/api/chat-mask/detect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"x"}' }, 401);
  await request('/api/chat-mask/detect', { method: 'POST', headers: { ...maskHeaders, origin: 'https://attacker.test' }, body: '{"text":"x"}' }, 403);
  await request('/api/chat-mask/detect', { method: 'POST', headers: { authorization: 'Bearer alice', 'content-type': 'text/plain' }, body: 'x' }, 415);
  const text = 'Mail Sanne Verbeek en gedeputeerde Maarten de Wit.';
  const answer = await request('/api/chat-mask/detect', { method: 'POST', headers: maskHeaders, body: JSON.stringify({ text }) });
  assert.deepEqual(answer, { ok: true, hits: [{ start: 5, end: 18, kind: 'naam' }] }, 'Maarten de Wit is on the keep list');
  assert.ok(!JSON.stringify(answer).includes('Sanne'), 'the text itself does not come back');
  assert.equal((await request('/api/chat-mask/detect', { method: 'POST', headers: maskHeaders, body: JSON.stringify({ text: 'a'.repeat(50_001) }) }, 413)).error.code, 'TEXT_TOO_LONG');
  assert.deepEqual(await request('/api/chat-mask/status', { headers: { authorization: 'Bearer alice' } }), { ok: true, names: true });
});

test('chat mask: the published file only says on or off', () => {
  const { chatMaskPublic } = require('../../services/admin-overlay/admin/lib/anonimiseren-routes');
  assert.deepEqual(chatMaskPublic({ chatMaskEnabled: true, chatMaskDefaultOn: false, keepTerms: ['x'] }), { version: 1, enabled: true, defaultOn: false, alwaysOn: false });
  assert.deepEqual(chatMaskPublic({ chatMaskEnabled: true, chatMaskAlwaysOn: true }), { version: 1, enabled: true, defaultOn: true, alwaysOn: true });
  assert.deepEqual(chatMaskPublic({}), { version: 1, enabled: false, defaultOn: true, alwaysOn: false });
});
