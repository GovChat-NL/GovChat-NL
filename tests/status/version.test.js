'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseVersion, readVersion, versionLabel, PATTERN } = require('../../services/admin-overlay/admin/lib/version');
const { createSystemStatus } = require('../../services/admin-overlay/admin/lib/system-status');
const { renderAdminNav, applyAdminShell } = require('../../services/admin-overlay/admin/lib/admin-shell');

const ROOT = path.resolve(__dirname, '../..');

test('het bestand VERSION in de repository is een geldige kalenderversie', () => {
  const info = readVersion(path.join(ROOT, 'VERSION'));
  assert.ok(info, 'VERSION ontbreekt of heeft een ongeldige vorm');
  assert.match(info.version, PATTERN);
});

test('alleen JJJJ.M.patch, eventueel met -dev, telt als versie', () => {
  assert.deepEqual(parseVersion('2027.1.0\n'), { version: '2027.1.0', development: false });
  assert.deepEqual(parseVersion(' 2027.10.3-dev '), { version: '2027.10.3-dev', development: true });
  for (const bad of ['', 'latest', 'v2027.1.0', '2027.01.0', '2027.13.0', '2027.1', '2027.1.01', '2027.1.0-rc1', '<b>2027.1.0</b>']) {
    assert.equal(parseVersion(bad), null, bad);
  }
});

test('een ontbrekend of onleesbaar bestand geeft "onbekend" en geen fout', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'versie-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(readVersion(path.join(dir, 'bestaat-niet')), null);
  fs.writeFileSync(path.join(dir, 'VERSION'), 'iets anders');
  assert.equal(versionLabel(readVersion(path.join(dir, 'VERSION'))), 'onbekend');
  assert.equal(versionLabel(parseVersion('2027.1.0-dev')), '2027.1.0-dev (ontwikkelversie)');
  assert.equal(versionLabel(parseVersion('2027.4.2')), '2027.4.2');
});

test('de statuscontrole geeft de versie mee', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-versie-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fetchImpl = async () => new Response('ok', { status: 200 });
  const released = await createSystemStatus({ dataDir: dir, fetchImpl, version: () => parseVersion('2027.1.0') }).check();
  assert.deepEqual(released.version, { label: '2027.1.0', version: '2027.1.0', development: false });
  const unknown = await createSystemStatus({ dataDir: dir, fetchImpl, version: () => null }).check();
  assert.deepEqual(unknown.version, { label: 'onbekend', version: null, development: false });
});

test('de zijbalk toont de versie onder Uitloggen, en niets zonder versie', () => {
  const html = renderAdminNav('status.html', { version: '2027.1.0-dev (ontwikkelversie)' });
  assert.match(html, /href="logout"[\s\S]*<p class="admin-nav-version">Versie 2027\.1\.0-dev \(ontwikkelversie\)<\/p>/);
  assert.doesNotMatch(renderAdminNav('status.html'), /admin-nav-version/);
  assert.match(renderAdminNav('status.html', { version: '<script>' }), /Versie &lt;script&gt;/);
  assert.match(applyAdminShell('<!--admin-nav-->', 'audit.html', { version: '2027.1.0' }), /Versie 2027\.1\.0/);
});

test('de statuspagina toont de versie die de API teruggeeft', () => {
  const html = fs.readFileSync(path.join(ROOT, 'services/admin-overlay/admin/views/status.html'), 'utf8');
  assert.match(html, /id="version-label"/);
  assert.match(html, /\$\("version-label"\)\.textContent = \(data\.version && data\.version\.label\) \|\| "onbekend"/);
});

test('Compose legt VERSION alleen-lezen in het beheerpaneel', () => {
  const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /^\s+- \.\/VERSION:\/app\/VERSION:ro$/m);
});
