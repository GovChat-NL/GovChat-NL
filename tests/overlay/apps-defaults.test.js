'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const { syncAppsDefaults, markAppsCustomized, clearAppsCustomized } = require(path.join(root, 'services/admin-overlay/admin/lib/apps-defaults.js'));

const app = (id, extra = {}) => ({ id, name: id, target: 'navigate', url: `/${id}/`, ...extra });

function setup(defaults) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-defaults-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir);
  const defaultsFile = path.join(dir, 'defaults-apps.json');
  const writeDefaults = value => fs.writeFileSync(defaultsFile, JSON.stringify(value));
  writeDefaults(defaults);
  const stored = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'apps.json'), 'utf8'));
  // What the Apps editor does on save: write the file, then mark it.
  const save = value => {
    fs.writeFileSync(path.join(dataDir, 'apps.json'), JSON.stringify(value));
    markAppsCustomized({ dataDir, defaultsFile, stored: value });
  };
  return { dataDir, defaultsFile, writeDefaults, stored, save, sync: () => syncAppsDefaults({ dataDir, defaultsFile }) };
}

test('an installation that never saved the editor follows the defaults on every start', () => {
  const t = setup({ title: 'Apps', apps: [app('chat')] });
  assert.equal(t.sync(), 'defaults');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat']);
  // An older volume with a stale entry and no marker is replaced as before.
  fs.writeFileSync(path.join(t.dataDir, 'apps.json'), JSON.stringify({ apps: [app('chat', { url: 'https://old.example/webhook' })] }));
  t.writeDefaults({ title: 'Apps', apps: [app('chat'), app('vertaler')] });
  assert.equal(t.sync(), 'defaults');
  assert.deepEqual(t.stored().apps.map(a => a.url), ['/chat/', '/vertaler/']);
});

test('what an administrator saved in the editor survives a restart', () => {
  const t = setup({ title: 'Apps', landing: { enabled: true, apps: ['chat', 'vertaler'] }, apps: [app('chat'), app('vertaler')] });
  t.sync();
  const saved = { title: 'Onze apps', landing: { enabled: true, title: 'Welkom', apps: ['chat'] }, apps: [app('chat', { description: 'Eigen tekst' })] };
  t.save(saved);
  assert.equal(t.sync(), 'kept');
  assert.deepEqual(t.stored(), saved);
  // The removed Vertaler does not come back, also not after another restart.
  assert.equal(t.sync(), 'kept');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat']);
});

test('an app that a later release adds is appended once, also to the start page', () => {
  const t = setup({ apps: [app('chat')], landing: { enabled: true, apps: ['chat'] } });
  t.sync();
  t.save({ title: 'Onze apps', landing: { enabled: true, apps: ['chat'] }, apps: [app('chat', { name: 'Vraag het' })] });
  t.writeDefaults({ apps: [app('chat'), app('vertaler'), app('afbeelding', { target: 'imagegen' })], landing: { enabled: true, apps: ['chat', 'vertaler'] } });
  assert.equal(t.sync(), 'merged');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat', 'vertaler', 'afbeelding']);
  assert.equal(t.stored().apps[0].name, 'Vraag het');
  assert.deepEqual(t.stored().landing.apps, ['chat', 'vertaler']);
  // The administrator removes the new app again; it stays away.
  t.save({ ...t.stored(), apps: t.stored().apps.filter(a => a.id !== 'vertaler'), landing: { enabled: true, apps: ['chat'] } });
  assert.equal(t.sync(), 'kept');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat', 'afbeelding']);
});

test('a damaged saved file or a reset falls back to the defaults', () => {
  const t = setup({ apps: [app('chat')] });
  t.sync();
  t.save({ apps: [app('eigen')] });
  fs.writeFileSync(path.join(t.dataDir, 'apps.json'), '{ niet af');
  assert.equal(t.sync(), 'defaults');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat']);

  t.save({ apps: [app('eigen')] });
  clearAppsCustomized({ dataDir: t.dataDir });
  assert.equal(t.sync(), 'defaults');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat']);
  clearAppsCustomized({ dataDir: t.dataDir });
});

test('missing defaults leave the stored file alone', () => {
  const t = setup({ apps: [app('chat')] });
  t.save({ apps: [app('eigen')] });
  fs.rmSync(t.defaultsFile);
  assert.equal(t.sync(), 'missing');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['eigen']);
});

test('the admin server uses this at startup, on save and on reset, and never publishes the marker', () => {
  const server = fs.readFileSync(path.join(root, 'services/admin-overlay/admin/server.js'), 'utf8');
  assert.doesNotMatch(server, /copyFileSync\(appsSource/);
  assert.match(server, /syncAppsDefaults\(\{ dataDir: DATA_DIR, defaultsFile: APPS_DEFAULTS_FILE \}\)/);
  assert.match(server, /writeJSON\("apps\.json", req\.body\);\s*markAppsCustomized\(/);
  assert.match(server, /app\.post\("\/api\/config\/apps\/reset", requireAuth/);
  assert.doesNotMatch(server, /publishFile\("apps-customized\.json"/);
  const editor = fs.readFileSync(path.join(root, 'services/admin-overlay/admin/views/apps-editor.html'), 'utf8');
  assert.match(editor, /api\/config\/apps\/reset/);
});
