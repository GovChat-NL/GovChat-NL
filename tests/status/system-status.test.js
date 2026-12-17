'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { components, createSystemStatus, registerSystemStatusRoutes, summarize } = require('../../services/admin-overlay/admin/lib/system-status');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('de lijst met onderdelen volgt de omgeving en valt terug op de standaardadressen', () => {
  const defaults = Object.fromEntries(components({}).map(item => [item.id, item.url]));
  assert.deepEqual(defaults, {
    chat: 'http://librechat:3080/health',
    modellen: 'http://litellm:4000/health/liveliness',
    workflows: 'http://n8n:5678/healthz',
    documenten: 'http://govchat-upload-extractor:8000/health',
    tika: 'http://tika:9998/tika',
    kennisbank: 'http://qdrant:6333/healthz',
  });
  const custom = Object.fromEntries(components({ LITELLM_URL: 'https://modellen.example.test/proxy/', VERSIMPELAAR_EXTRACTOR_URL: 'http://extractor.example.test:9000/text', LIBRECHAT_INTERNAL_URL: 'geen adres' }).map(item => [item.id, item.url]));
  assert.equal(custom.modellen, 'https://modellen.example.test/proxy/health/liveliness');
  assert.equal(custom.documenten, 'http://extractor.example.test:9000/health');
  assert.equal(custom.chat, '');
});

test('een controle meldt per onderdeel de staat zonder adressen prijs te geven', async t => {
  const calls = [];
  let clock = 1000;
  const status = createSystemStatus({
    env: { LIBRECHAT_INTERNAL_URL: 'geen adres' }, dataDir: tempDir(t), now: () => clock,
    fetchImpl: async (url, init) => {
      calls.push(url);
      assert.equal(init.redirect, 'manual'); assert.equal(init.method, 'GET'); assert.ok(init.signal);
      if (url.includes('litellm')) return new Response('nee', { status: 503 });
      if (url.includes('n8n')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      if (url.includes('tika')) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      if (url.includes('qdrant')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
      clock += 12;
      return new Response('ok');
    },
  });
  const result = await status.check();
  const byId = Object.fromEntries(result.components.map(item => [item.id, item]));
  assert.deepEqual(Object.keys(byId), ['chat', 'modellen', 'workflows', 'documenten', 'tika', 'kennisbank', 'opslag']);
  assert.equal(byId.chat.state, 'onbekend');
  assert.equal(byId.modellen.state, 'storing'); assert.match(byId.modellen.detail, /503/);
  assert.equal(byId.workflows.state, 'storing'); assert.match(byId.workflows.detail, /geweigerd/);
  assert.match(byId.tika.detail, /4 seconden/);
  assert.match(byId.kennisbank.detail, /niet gevonden/);
  assert.deepEqual([byId.documenten.state, byId.documenten.detail, byId.documenten.ms], ['ok', 'Bereikbaar', 12]);
  assert.deepEqual([byId.opslag.state, byId.opslag.detail], ['ok', 'Schrijfbaar']);
  assert.deepEqual(result.summary, { state: 'storing', text: '4 onderdelen zijn niet bereikbaar' });
  assert.ok(!calls.some(url => url.includes('geen adres')));
  assert.ok(!/https?:\/\/|librechat:|litellm:|qdrant:/.test(JSON.stringify(result)), 'geen interne adressen in de uitkomst');
});

test('de uitkomst wordt kort hergebruikt en een verse controle slaat dat over', async t => {
  let clock = 0, calls = 0;
  const status = createSystemStatus({ env: {}, dataDir: tempDir(t), now: () => clock, cacheMs: 15000, fetchImpl: async () => { calls += 1; return new Response('ok'); } });
  const first = await status.check();
  assert.equal(first.summary.state, 'ok'); assert.equal(first.summary.text, 'Alle onderdelen zijn bereikbaar');
  assert.equal(calls, 6);
  clock = 14000; await status.check(); assert.equal(calls, 6);
  await status.check({ fresh: true }); assert.equal(calls, 12);
  clock = 30000; await Promise.all([status.check(), status.check()]); assert.equal(calls, 18, 'gelijktijdige vragen delen één controle');
});

test('samenvatting en opslagcontrole', async t => {
  assert.deepEqual(summarize([{ state: 'ok' }, { state: 'storing' }]), { state: 'storing', text: 'Eén onderdeel is niet bereikbaar' });
  assert.equal(summarize([{ state: 'ok' }, { state: 'onbekend' }]).state, 'onbekend');
  const file = path.join(tempDir(t), 'bestand'); fs.writeFileSync(file, 'x');
  const result = await createSystemStatus({ env: {}, dataDir: path.join(file, 'map'), fetchImpl: async () => new Response('ok') }).check();
  const storage = result.components.find(item => item.id === 'opslag');
  assert.deepEqual([storage.state, storage.detail], ['storing', 'De opslagmap is niet schrijfbaar']);
});

test('pagina en API zijn alleen voor een beheerderssessie', async t => {
  // De sessiecontrole zelf hoort bij server.js; hier volstaat een vaste kop als stand-in.
  const app = express();
  const isAuthenticated = req => req.get('x-test-admin') === 'yes';
  let fresh = [];
  registerSystemStatusRoutes(app, {
    status: { check: async options => { fresh.push(options.fresh); return { checkedAt: '2026-01-01T00:00:00.000Z', summary: { state: 'ok', text: 'Alle onderdelen zijn bereikbaar' }, components: [] }; } },
    isAuthenticated, requireAdmin: (req, res, next) => isAuthenticated(req) ? next() : res.redirect('/login'), sendView: (res, name) => res.type('html').send(name),
  });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const get = (url, admin) => fetch(origin + url, { redirect: 'manual', headers: admin ? { 'x-test-admin': 'yes' } : {} });
  assert.equal((await get('/status')).status, 302);
  assert.equal(await (await get('/status', true)).text(), 'status.html');
  const denied = await get('/api/admin/status');
  assert.equal(denied.status, 401); assert.equal(denied.headers.get('cache-control'), 'no-store');
  const ok = await get('/api/admin/status', true);
  assert.equal(ok.status, 200); assert.equal((await ok.json()).summary.state, 'ok');
  await get('/api/admin/status?vers=1', true);
  assert.deepEqual(fresh, [false, true]);
});

test('de back-up verschijnt pas als make backup een status heeft geschreven', async t => {
  const { backupCheck } = require('../../services/admin-overlay/admin/lib/system-status');
  const dir = tempDir(t);
  const now = Date.parse('2027-01-10T12:00:00Z');
  assert.equal(backupCheck(dir, now), null, 'zonder statusbestand geen regel');
  const write = body => fs.writeFileSync(path.join(dir, 'backup-status.json'), typeof body === 'string' ? body : JSON.stringify(body));
  write({ laatste: '2027-01-10T09:30:00+00:00', versleuteld: true });
  assert.deepEqual([backupCheck(dir, now).state, backupCheck(dir, now).detail], ['ok', 'Laatste back-up 2 uur geleden (versleuteld)']);
  write({ laatste: '2027-01-07T12:00:00+00:00', versleuteld: false });
  const old = backupCheck(dir, now);
  assert.equal(old.state, 'storing'); assert.match(old.detail, /3 dagen geleden/);
  write('{kapot');
  assert.equal(backupCheck(dir, now).state, 'onbekend');
  const result = await createSystemStatus({ env: {}, dataDir: dir, now: () => now, fetchImpl: async () => new Response('ok') }).check();
  assert.deepEqual(result.components.map(item => item.id).slice(-2), ['opslag', 'backup']);
});
