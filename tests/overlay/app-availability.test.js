'use strict';
// A switched-off app (TRANSCRIPTIE_ENABLED=false and the like) answers 404, so
// its tile must not be offered anywhere and nothing may call its API.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { appOf, withoutUnavailableApps } = require('../../services/admin-overlay/admin/lib/app-availability');

const root = path.join(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const shipped = JSON.parse(read('overlay/defaults/apps.json'));
const ids = (config) => config.apps.map((app) => app.id);

test('the shipped tiles are recognised as their app', () => {
  const byId = Object.fromEntries(shipped.apps.map((app) => [app.id, appOf(app)]));
  assert.equal(byId.transcriptie, 'transcriptie');
  assert.equal(byId.versimpelaar, 'versimpelaar');
  assert.equal(byId.vertaler, 'vertaler');
  assert.equal(byId['afbeelding-generator'], 'afbeeldingen');
  for (const other of ['start', 'chat', 'beleidskompas', 'anonimiseren']) assert.equal(byId[other], '', other);
});

test('a switched-off app disappears from the launcher and the start page', () => {
  const all = { transcriptie: true, versimpelaar: true, vertaler: true, afbeeldingen: true };
  assert.equal(withoutUnavailableApps(shipped, all), shipped);
  const result = withoutUnavailableApps(shipped, { ...all, transcriptie: false });
  assert.deepEqual(ids(result), ids(shipped).filter((id) => id !== 'transcriptie'));
  // The landing keeps its stored choice; the start page only shows apps that are offered.
  assert.deepEqual(result.landing, shipped.landing);
  for (const off of ['versimpelaar', 'vertaler', 'afbeeldingen']) {
    assert.equal(withoutUnavailableApps(shipped, { ...all, [off]: false }).apps.some((app) => appOf(app) === off), false, off);
  }
});

test('a tile is recognised by the page it opens, also when renamed or saved with an old target', () => {
  const config = { apps: [
    { id: 'notulen', name: 'Notulen', url: '/transcriptie/', target: 'navigate' },
    { id: 'live', name: 'Live', url: '', target: 'transcriptie' },
    { id: 'eenvoudig', url: 'https://govchat.example/versimpelaar/', target: 'versimpelaar' },
    { id: 'plaatjes', url: '', target: 'imagegen', config: { image_jobs_api: '/govchat-api/image-jobs' } },
    { id: 'transcriptie-extern', url: 'https://elders.example/transcriptie/', target: 'blank' },
    { id: 'chat', url: '/c/new', target: 'navigate' },
  ] };
  const off = { transcriptie: false, versimpelaar: false, afbeeldingen: false };
  assert.deepEqual(ids(withoutUnavailableApps(config, off)), ['transcriptie-extern', 'chat']);
  assert.equal(withoutUnavailableApps(null, off), null);
  assert.deepEqual(withoutUnavailableApps({ title: 'x' }, off), { title: 'x' });
});

// The Vertaler admin routes call onChange on save and reset: tests/vertaler/routes.test.js.
test('the admin service passes every app switch to the published apps.json', () => {
  const server = read('services/admin-overlay/admin/server.js');
  const body = server.match(/function readLauncherApps\(\) \{([\s\S]*?)\n\}/)[1];
  assert.match(body, /withoutUnavailableApps\(/);
  assert.match(body, /transcriptie: transcriptieService\.config\.enabled === true/);
  assert.match(body, /versimpelaar: versimpelaarService\.config\.enabled === true/);
  assert.match(body, /vertaler: vertalerSettings\.current\(\)\.enabled === true/);
  assert.match(body, /afbeeldingen: IMAGE_JOBS_ENABLED/);
  assert.match(server, /registerVertalerAdminRoutes\(app, \{[^}]*onChange: \(\) => \{ const apps = readLauncherApps\(\); if \(apps\) publishFile\("apps\.json", apps\); \}/);
});

test('the start page only asks an app for recent work when its tile is offered', () => {
  const start = read('overlay/src/apps/start/start.js');
  // Every call to the Transcriptie API sits behind a check on the tile.
  assert.match(start, /match: \(app\) => pathOf\(app\.url\) === "\/transcriptie\/",\s+url: "\/govchat-api\/transcriptie\/sessions"/);
  assert.match(start, /const app = all\.find\(\(a\) => [^;]*"\/transcriptie\/"\);\s+if \(!app\) return \[\];\s+const data = await ownJson\(ACTION_LISTS_URL\);/);
  assert.equal(start.split('/govchat-api/transcriptie/').length - 1, 2);
});
