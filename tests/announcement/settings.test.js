'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const lib = path.join(__dirname, '../../services/admin-overlay/admin/lib');
const { SCHEMA, fromEnvironment, validateOverrides, publicAnnouncement, status, createAnnouncementSettings, PUBLISHED, MAX_TEXT } = require(path.join(lib, 'announcement-settings'));
const { registerAnnouncementRoutes } = require(path.join(lib, 'announcement-routes'));

const NOW = Date.parse('2027-01-15T12:00:00Z');
function store(t, env = {}, now = () => NOW) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'announcement-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'data'), publishDir = path.join(root, 'publish');
  const settings = createAnnouncementSettings({ dataDir, publishDir, env, now });
  const published = () => JSON.parse(fs.readFileSync(path.join(publishDir, PUBLISHED), 'utf8'));
  return { settings, dataDir, publishDir, published };
}
const value = (description, key) => description.settings.find(row => row.key === key);

test('defaults: off, no text, information, dismissible; every setting has an environment variable', () => {
  const { values, sources } = fromEnvironment({});
  assert.deepEqual(values, { enabled: false, text: '', level: 'info', linkUrl: '', linkLabel: 'Meer informatie', startsAt: '', endsAt: '', dismissible: true });
  assert.ok(Object.values(sources).every(source => source === 'default'));
  for (const row of SCHEMA) assert.match(row.env, /^GOVCHAT_ANNOUNCEMENT_[A-Z_]+$/);
  // Compose passes an unset variable as an empty string: that is the default, not an error.
  assert.equal(fromEnvironment({ GOVCHAT_ANNOUNCEMENT_ENABLED: '', GOVCHAT_ANNOUNCEMENT_LEVEL: ' ' }).values.level, 'info');
});

test('environment values are validated at startup', () => {
  const { values, sources } = fromEnvironment({ GOVCHAT_ANNOUNCEMENT_ENABLED: 'true', GOVCHAT_ANNOUNCEMENT_TEXT: '  Vanavond   onderhoud. ', GOVCHAT_ANNOUNCEMENT_LEVEL: 'waarschuwing', GOVCHAT_ANNOUNCEMENT_UNTIL: '2027-01-15T18:00:00+01:00' });
  assert.deepEqual([values.enabled, values.text, values.level, values.endsAt], [true, 'Vanavond onderhoud.', 'waarschuwing', '2027-01-15T17:00:00.000Z']);
  assert.equal(sources.text, 'environment');
  for (const env of [{ GOVCHAT_ANNOUNCEMENT_ENABLED: 'ja' }, { GOVCHAT_ANNOUNCEMENT_LEVEL: 'rood' }, { GOVCHAT_ANNOUNCEMENT_UNTIL: '2027-01-15 18:00' },
    { GOVCHAT_ANNOUNCEMENT_UNTIL: '2027-01-15T18:00:00' }, { GOVCHAT_ANNOUNCEMENT_LINK_URL: 'http://example.org' }, { GOVCHAT_ANNOUNCEMENT_TEXT: 'x'.repeat(MAX_TEXT + 1) }]) {
    assert.throws(() => fromEnvironment(env), /Ongeldige GOVCHAT_ANNOUNCEMENT_/);
  }
  // Enabled without a text, or an end before the start, stops the service instead of showing something odd.
  // Aan zonder tekst in de omgeving houdt het beheerpaneel niet tegen: er wordt niets getoond.
  const dirs = fs.mkdtempSync(path.join(os.tmpdir(), 'announcement-env-'));
  const withoutText = createAnnouncementSettings({ dataDir: dirs, publishDir: dirs, env: { GOVCHAT_ANNOUNCEMENT_ENABLED: 'true' } });
  assert.equal(withoutText.describe().status, 'geen tekst');
  assert.deepEqual(withoutText.publish(), { version: 1, enabled: false });
  fs.rmSync(dirs, { recursive: true, force: true });
  // Zwarte lijst: stuurtekens en onzichtbare richtingstekens.
  for (const bad of ['a\u202eb', 'a\u200bb', 'a\ufeffb', 'a\nb']) assert.throws(() => validateOverrides({ text: bad }), /stuurtekens/);
});

test('input rules: plain one-line text, safe links, moments with a time zone, known keys only', () => {
  assert.deepEqual(validateOverrides({ text: ' Hallo ', linkUrl: '/start/', startsAt: '2027-01-15T18:00:00+01:00', enabled: true, level: null }),
    { text: 'Hallo', linkUrl: '/start/', startsAt: '2027-01-15T17:00:00.000Z', enabled: true });
  assert.equal(validateOverrides({ linkUrl: 'https://example.org/status?x=1' }).linkUrl, 'https://example.org/status?x=1');
  assert.equal(validateOverrides({ text: '<b>vet</b> & <script>alert(1)</script>' }).text, '<b>vet</b> & <script>alert(1)</script>');
  for (const input of [null, [], 'x', { onbekend: 1 }, { enabled: 'ja' }, { enabled: 1 }, { text: 5 }, { text: 'regel 1\nregel 2' }, { text: 'nul\u0000' },
    { text: 'verborgen‮richting' }, { text: 'x'.repeat(MAX_TEXT + 1) }, { level: 'rood' }, { linkLabel: '' }, { linkLabel: 'x'.repeat(61) },
    { linkUrl: 'javascript:alert(1)' }, { linkUrl: 'data:text/html,x' }, { linkUrl: 'http://example.org' }, { linkUrl: '//example.org' }, { linkUrl: '/\\example.org' },
    { linkUrl: 'https://gebruiker:geheim@example.org' }, { linkUrl: 'example.org' }, { linkUrl: '/pad met spatie' },
    { startsAt: 'morgen' }, { startsAt: '2027-01-15T18:00' }, { endsAt: '2027-13-45T18:00:00Z' }, { endsAt: 1 }]) {
    assert.throws(() => validateOverrides(input), undefined, JSON.stringify(input));
  }
});

test('the published announcement holds only what users see and nothing when off or expired', () => {
  const base = { enabled: true, text: 'Vanavond onderhoud.', level: 'waarschuwing', linkUrl: '', linkLabel: 'Meer informatie', startsAt: '', endsAt: '', dismissible: true };
  const shown = publicAnnouncement(base, NOW);
  assert.deepEqual(Object.keys(shown), ['version', 'enabled', 'id', 'text', 'level', 'link', 'startsAt', 'endsAt', 'dismissible']);
  assert.deepEqual([shown.enabled, shown.text, shown.level, shown.link], [true, 'Vanavond onderhoud.', 'waarschuwing', null]);
  assert.match(shown.id, /^[a-f0-9]{16}$/);
  // The id follows the content: a changed text brings a dismissed announcement back, an unchanged one stays dismissed.
  assert.equal(publicAnnouncement({ ...base }, NOW + 60000).id, shown.id);
  assert.notEqual(publicAnnouncement({ ...base, text: 'Morgen onderhoud.' }, NOW).id, shown.id);
  assert.notEqual(publicAnnouncement({ ...base, level: 'storing' }, NOW).id, shown.id);
  assert.deepEqual(publicAnnouncement({ ...base, linkUrl: '/start/' }, NOW).link, { url: '/start/', label: 'Meer informatie' });
  for (const hidden of [{ ...base, enabled: false }, { ...base, text: '' }, { ...base, endsAt: '2027-01-15T11:59:00.000Z' }]) {
    assert.deepEqual(publicAnnouncement(hidden, NOW), { version: 1, enabled: false });
  }
  // A planned announcement is published with its start; the browser waits for the moment.
  assert.equal(publicAnnouncement({ ...base, startsAt: '2027-01-16T08:00:00.000Z' }, NOW).startsAt, '2027-01-16T08:00:00.000Z');
  assert.deepEqual(['uit', 'geen tekst', 'verlopen', 'gepland', 'zichtbaar'], [status({ ...base, enabled: false }, NOW), status({ ...base, text: '' }, NOW),
    status({ ...base, endsAt: '2027-01-15T11:00:00.000Z' }, NOW), status({ ...base, startsAt: '2027-01-16T08:00:00.000Z' }, NOW), status(base, NOW)]);
});

test('store: admin panel wins over the environment, per setting, and reset returns to the environment', (t) => {
  const { settings, dataDir, published } = store(t, { GOVCHAT_ANNOUNCEMENT_TEXT: 'Tekst uit de omgeving', GOVCHAT_ANNOUNCEMENT_LEVEL: 'waarschuwing' });
  assert.deepEqual(settings.publish(), { version: 1, enabled: false });
  const saved = settings.save({ enabled: true, text: 'Tekst uit het paneel' });
  assert.deepEqual([value(saved, 'text').value, value(saved, 'text').source, value(saved, 'text').environmentValue], ['Tekst uit het paneel', 'admin', 'Tekst uit de omgeving']);
  assert.deepEqual([value(saved, 'level').value, value(saved, 'level').source], ['waarschuwing', 'environment']);
  assert.equal(value(saved, 'dismissible').source, 'default');
  assert.equal(saved.status, 'zichtbaar');
  assert.deepEqual([published().enabled, published().text, published().level], [true, 'Tekst uit het paneel', 'waarschuwing']);
  // The private choice is not world-readable and holds only the overrides.
  const file = path.join(dataDir, 'private', 'announcement-settings.json');
  const handle = fs.openSync(file, 'r');
  try {
    assert.equal(fs.fstatSync(handle).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(fs.readFileSync(handle, 'utf8')), { version: 1, overrides: { enabled: true, text: 'Tekst uit het paneel' } });
  } finally { fs.closeSync(handle); }
  // A later save replaces the whole set: leaving a key out returns it to the environment.
  assert.equal(value(settings.save({ enabled: true }), 'text').value, 'Tekst uit de omgeving');
  const reset = settings.reset();
  assert.equal(value(reset, 'enabled').value, false);
  assert.deepEqual(published(), { version: 1, enabled: false });
  assert.equal(fs.existsSync(file), false);
});

test('store: invalid saves change nothing; an expired announcement leaves the published file', (t) => {
  let now = NOW;
  const { settings, published } = store(t, {}, () => now);
  settings.save({ enabled: true, text: 'Tot zes uur onderhoud.', endsAt: '2027-01-15T17:00:00.000Z' });
  for (const input of [{ enabled: true }, { enabled: true, text: 'x', startsAt: '2027-01-16T10:00:00Z', endsAt: '2027-01-16T09:00:00Z' }, { text: 'a\nb' }, { vreemd: true }]) {
    assert.throws(() => settings.save(input), error => error.status === 400);
  }
  assert.equal(published().text, 'Tot zes uur onderhoud.');
  now = Date.parse('2027-01-15T17:00:01Z');
  assert.deepEqual(settings.publish(), { version: 1, enabled: false });
  assert.deepEqual(published(), { version: 1, enabled: false });
  assert.equal(settings.describe().status, 'verlopen');
});

test('store: an unreadable saved choice publishes an empty announcement instead of a stale one', (t) => {
  const { settings, dataDir, published } = store(t);
  settings.save({ enabled: true, text: 'Storing bij het inloggen.', level: 'storing' });
  assert.equal(published().enabled, true);
  fs.writeFileSync(path.join(dataDir, 'private', 'announcement-settings.json'), '{"version":1,"overrides":{"level":"rood"}}');
  assert.throws(() => settings.publish(), /ongeldig of onleesbaar/);
  assert.deepEqual(published(), { version: 1, enabled: false });
  assert.throws(() => settings.describe(), /ongeldig of onleesbaar/);
  // Reset is the way out.
  assert.equal(settings.reset().status, 'uit');
});

test('admin route: needs an admin session, refuses cross-site changes and reports input errors', async (t) => {
  const express = require('express');
  const { settings, published } = store(t);
  const app = express();
  app.use(express.json());
  const isAuthenticated = req => req.get('x-test-admin') === 'ja';
  registerAnnouncementRoutes(app, { settings, isAuthenticated, requireAdmin: (req, res, next) => (isAuthenticated(req) ? next() : res.redirect('login')), sendView: (res, name) => res.send(name) });
  const server = http.createServer(app).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, body, headers = { 'x-test-admin': 'ja' }) => {
    const response = await fetch(`${base}/api/admin/announcement`, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
  };
  assert.equal((await call('GET', null, {})).status, 401);
  assert.equal((await call('PUT', { overrides: { enabled: true, text: 'x' } }, {})).status, 401);
  const initial = await call('GET');
  assert.deepEqual([initial.status, initial.body.ok, initial.body.status, initial.cache], [200, true, 'uit', 'no-store']);
  assert.ok(initial.body.settings.every(row => row.parse === undefined && row.env && row.label));
  assert.equal((await call('PUT', { overrides: { enabled: true, text: 'x' } }, { 'x-test-admin': 'ja', origin: 'https://kwaadaardig.example' })).status, 403);
  assert.equal((await call('PUT', { overrides: { enabled: true, text: 'x' } }, { 'x-test-admin': 'ja', 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await call('DELETE', null, { 'x-test-admin': 'ja', origin: 'https://kwaadaardig.example' })).status, 403);
  const invalid = await call('PUT', { overrides: { enabled: true } });
  assert.deepEqual([invalid.status, invalid.body.error.message], [400, 'Vul een tekst in om de mededeling te tonen']);
  assert.equal((await call('PUT', { overrides: { linkUrl: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await call('PUT', {})).status, 400);
  const saved = await call('PUT', { overrides: { enabled: true, text: 'Vanavond onderhoud.', level: 'waarschuwing' } });
  assert.deepEqual([saved.status, saved.body.status, saved.body.published.text], [200, 'zichtbaar', 'Vanavond onderhoud.']);
  assert.equal(published().text, 'Vanavond onderhoud.');
  const reset = await call('DELETE');
  assert.deepEqual([reset.status, reset.body.status], [200, 'uit']);
  assert.deepEqual(published(), { version: 1, enabled: false });
  const page = await fetch(`${base}/mededeling-editor`, { redirect: 'manual' });
  assert.equal(page.status, 302);
});
