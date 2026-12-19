'use strict';
// The real routes on the real service, with the simulated model of the demo.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const { registerAltTekstenRoutes, registerAltTekstenAdminRoutes } = require('../../services/admin-overlay/admin/lib/alt-teksten-routes');
const { createDemo } = require('./ux-demo-server.cjs');
const { picture, sampleDocx, samplePdf } = require('./fixtures');

async function setup(t, overrides = {}, onChange) {
  const demo = createDemo({ origin: 'https://govchat.test', delay: 0, overrides });
  const app = express();
  registerAltTekstenRoutes(app, { service: demo.service, publicBaseUrl: 'https://govchat.test', requireUser: (req, res, next) => { const id = req.cookies.user || req.headers.authorization?.replace('Bearer ', ''); if (!['alice', 'bob'].includes(id)) return res.status(401).json({ ok: false }); req.librechatUser = { id }; next(); } });
  app.use(express.json({ limit: '2mb' })); app.use(cookieParser());
  const isAuthenticated = req => req.cookies?.admin === 'yes';
  registerAltTekstenAdminRoutes(app, { settings: demo.settings, service: demo.service, isAuthenticated, requireAdmin: (req, res, next) => isAuthenticated(req) ? next() : res.redirect('/login'), sendView: (res, name) => res.type('html').send(name), onChange });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => { demo.close(); server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const raw = async (url, options = {}, status = 200) => { const res = await fetch(origin + url, { redirect: 'manual', ...options }); assert.equal(res.status, status, `${options.method || 'GET'} ${url}`); return res; };
  const request = async (...args) => (await raw(...args)).json();
  return { raw, request, host: `127.0.0.1:${server.address().port}`, settings: demo.settings, calls: demo.calls };
}
const base = '/api/alt-teksten';
const headers = { cookie: 'user=alice', origin: 'https://govchat.test' };
const json = { ...headers, 'content-type': 'application/json' };
const upload = (request, name, body, extra = {}, status = 202) => request(base + '/documents', { method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(name), ...extra }, body }, status);
async function settled(request, id, user = headers) {
  for (let i = 0; i < 500; i++) {
    const { document } = await request(`${base}/documents/${id}`, { headers: user });
    if (!['queued', 'running'].includes(document.status) && !document.images.some(image => image.status === 'wacht')) return document;
    await new Promise(r => setTimeout(r, 10));
  }
  throw new Error('timed out');
}

test('a Word document from upload to download, with the texts in it', async t => {
  const { request, raw, calls } = await setup(t);
  const config = await request(`${base}/config`, { headers });
  assert.deepEqual(config.formats, ['png', 'jpg', 'gif', 'webp', 'docx', 'pdf']);
  assert.equal(config.externalModel, true);
  assert.ok(!/demo|invalid|litellm|key/i.test(JSON.stringify(config)), 'no address or key reaches the browser');
  const { document: started } = await upload(request, 'Nieuwsbrief.docx', await sampleDocx(), { 'x-context': 'nieuwsbericht', 'x-note': encodeURIComponent('Opening fietsbrug, € 1 miljoen') });
  assert.equal(started.note, 'Opening fietsbrug, € 1 miljoen');
  const document = await settled(request, started.id);
  assert.equal(document.counts.voorstel, 3);
  assert.equal(document.owner, undefined);
  assert.ok(calls.some(call => /€ 1 miljoen/.test(call.messages[1].content[0].text)));
  const preview = await raw(`${base}/documents/${started.id}/images/${document.images[0].id}/preview`, { headers });
  assert.equal(preview.headers.get('content-type'), 'image/jpeg');
  assert.equal(preview.headers.get('cache-control'), 'no-store');

  const open = await request(`${base}/documents/${started.id}/export`, { headers }, 409);
  assert.equal(open.error.code, 'OPEN_PROPOSALS');
  const updates = document.images.filter(image => image.status === 'voorstel').map(image => ({ id: image.id, status: 'goedgekeurd' }));
  await request(`${base}/documents/${started.id}/decisions`, { method: 'POST', headers: { ...json, origin: 'https://attacker.test' }, body: JSON.stringify({ updates }) }, 403);
  await request(`${base}/documents/${started.id}/decisions`, { method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body: JSON.stringify({ updates }) }, 415);
  const decided = await request(`${base}/documents/${started.id}/decisions`, { method: 'POST', headers: json, body: JSON.stringify({ updates }) });
  assert.equal(decided.document.counts.goedgekeurd, 5);
  const file = await raw(`${base}/documents/${started.id}/export`, { headers });
  assert.match(file.headers.get('content-type'), /wordprocessingml/);
  assert.equal(file.headers.get('content-disposition'), `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent('Nieuwsbrief (met alt-teksten).docx')}`);
  const texts = await raw(`${base}/documents/${started.id}/texts.txt`, { headers });
  assert.match(texts.headers.get('content-type'), /^text\/plain/);
  assert.match(await texts.text(), /^Alt-teksten: Nieuwsbrief/);
});

test('a PDF without tags gives its texts but no PDF; pictures are added to a set', async t => {
  const { request } = await setup(t);
  const { document: pdf } = await upload(request, 'Folder.pdf', await samplePdf({ tagged: false }));
  const ready = await settled(request, pdf.id);
  assert.equal(ready.tagged, false);
  await request(`${base}/documents/${pdf.id}/decisions`, { method: 'POST', headers: json, body: JSON.stringify({ updates: ready.images.map(image => ({ id: image.id, status: 'goedgekeurd' })) }) });
  assert.equal((await request(`${base}/documents/${pdf.id}/export`, { headers }, 409)).error.code, 'NOT_TAGGED');
  await request(`${base}/documents/${pdf.id}/images`, { method: 'POST', headers: { ...headers, 'x-filename': 'extra.png' }, body: await picture('png') }, 409);

  const { document: set } = await upload(request, 'brug.png', await picture('png'), { 'x-context': 'social' });
  await request(`${base}/documents/${set.id}/images`, { method: 'POST', headers: { ...headers, 'x-filename': 'tweede.jpg' }, body: await picture('jpeg') }, 202);
  const pictures = await settled(request, set.id);
  assert.equal(pictures.images.length, 2);
  const again = await request(`${base}/documents/${set.id}/images/${pictures.images[0].id}/propose`, { method: 'POST', headers }, 202);
  assert.equal(again.document.images[0].status, 'wacht');
  const renamed = await request(`${base}/documents/${set.id}`, { method: 'PATCH', headers: json, body: JSON.stringify({ title: 'Fotoreeks opening' }) });
  assert.equal(renamed.document.title, 'Fotoreeks opening');
  await request(`${base}/documents/${set.id}`, { method: 'PATCH', headers: json, body: JSON.stringify({ owner: 'bob' }) }, 400);
});

test('user routes require a session, refuse cross-site requests and keep users apart', async t => {
  const { request } = await setup(t);
  await request(`${base}/documents`, {}, 401);
  await request(`${base}/documents`, { headers: { cookie: 'user=alice', 'sec-fetch-site': 'cross-site' } }, 403);
  await upload(request, 'brug.png', await picture('png'), { origin: 'https://attacker.test' }, 403);
  await upload(request, 'logo.svg', Buffer.from('<svg/>'), {}, 415);
  const { document } = await upload(request, 'brug.png', await picture('png'));
  await settled(request, document.id);
  await request(`${base}/documents/${document.id}`, { headers: { cookie: 'user=bob' } }, 404);
  await request(`${base}/documents/${document.id}`, { method: 'DELETE', headers: { cookie: 'user=bob', origin: 'https://govchat.test' } }, 404);
  assert.deepEqual((await request(`${base}/documents`, { headers: { cookie: 'user=bob' } })).documents, []);
  await request(`${base}/documents/${document.id}`, { method: 'DELETE', headers }, 200);
  assert.deepEqual((await request(`${base}/documents`, { headers })).documents, []);
});

test('a disabled app answers 404 before anything else', async t => {
  const { request } = await setup(t, { ALT_TEKSTEN_ENABLED: 'false' });
  assert.equal((await request(`${base}/config`, {}, 404)).error.code, 'DISABLED');
  await upload(request, 'brug.png', await picture('png'), {}, 404);
});

test('the admin panel needs an admin session, refuses cross-site writes and applies at once', async t => {
  const published = [];
  let settingsRef;
  const { request, raw, host, settings } = await setup(t, { ALT_TEKSTEN_ENABLED: 'false' }, () => published.push(settingsRef.current().enabled));
  settingsRef = settings;
  const api = '/api/admin/alt-teksten/settings';
  await request(api, {}, 401);
  assert.equal((await raw('/alt-teksten-editor', {}, 302)).headers.get('location'), '/login');
  assert.equal(await (await fetch(`http://${host}/alt-teksten-editor`, { headers: { cookie: 'admin=yes' } })).text(), 'alt-teksten-editor.html');
  const admin = { cookie: 'admin=yes', 'content-type': 'application/json' };
  const described = await request(api, { headers: admin });
  assert.equal(described.settings.find(row => row.key === 'enabled').value, false);
  assert.equal(described.state.modelConfigured, true);
  assert.ok(!/invalid|demo/i.test(JSON.stringify(described)), 'no address or key in the panel');
  await request(api, { method: 'PUT', headers: { ...admin, origin: 'https://attacker.test' }, body: '{}' }, 403);
  await request(api, { method: 'PUT', headers: { cookie: 'admin=yes', 'content-type': 'text/plain' }, body: '{}' }, 415);
  assert.match((await request(api, { method: 'PUT', headers: admin, body: JSON.stringify({ overrides: { retentionDays: 0 } }) }, 400)).error.message, /Bewaartermijn/);
  const saved = await request(api, { method: 'PUT', headers: { ...admin, origin: `http://${host}` }, body: JSON.stringify({ overrides: { enabled: true, externalModel: false } }) });
  assert.equal(saved.settings.find(row => row.key === 'enabled').source, 'admin');
  assert.deepEqual(published, [true], 'the tile follows the switch at once');
  assert.equal((await request(`${base}/config`, { headers })).externalModel, false);
  const reset = await request(api, { method: 'DELETE', headers: admin });
  assert.equal(reset.settings.find(row => row.key === 'enabled').value, false);
  assert.deepEqual(published, [true, false]);
});
