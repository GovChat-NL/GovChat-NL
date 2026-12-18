// Every app with its own page next to the chat must be connected in all the
// places that docs/apps/aansluiten.md lists. This test keeps that checklist
// honest: add an app to the launcher and it fails until the rest is done.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const exists = file => fs.existsSync(path.join(root, file));

// The launcher decides which pages are dedicated app pages; that list is the
// source of truth for this test.
function dedicatedApps() {
  const match = read('overlay/src/launcher.js').match(/pathname\.match\(\/\^\\\/\(([a-z|-]+)\)\\\/\$\/\)/);
  assert.ok(match, 'overlay/src/launcher.js: list of dedicated app pages not found');
  return match[1].split('|');
}

const apps = dedicatedApps();

test('the launcher knows at least the current apps', () => {
  for (const id of ['versimpelaar', 'transcriptie', 'vertaler']) assert.ok(apps.includes(id), id);
});

for (const id of apps) {
  test(`${id}: page, overlay and nginx`, () => {
    const page = `overlay/src/apps/${id}/index.html`;
    assert.ok(exists(page), `${page} ontbreekt`);
    const html = read(page);
    assert.match(html, new RegExp(`/govchat-overlay/src/overlay\\.js\\?minimal=1&amp;mount=${id}`), `${page}: laad overlay.js met minimal=1 en mount=${id}`);
    assert.match(html, new RegExp(`data-govchat-launcher-mount="${id}"`), `${page}: plek voor de appkiezer ontbreekt`);
    assert.match(html, /<html lang="nl"/, `${page}: zet lang="nl"`);
    const overlay = read('overlay/src/overlay.js');
    const list = overlay.match(/dedicatedLauncher = launcherOnly && \[([^\]]+)\]/);
    assert.ok(list && list[1].includes(`"${id}"`), `overlay/src/overlay.js: zet "${id}" in de lijst van eigen app-pagina's`);
    assert.match(read('nginx/librechat-overlay.conf'), new RegExp(`location = /${id}/ \\{`), `nginx/librechat-overlay.conf: location = /${id}/ ontbreekt`);
  });

  test(`${id}: app menu defaults`, () => {
    for (const file of ['overlay/defaults/apps.json', 'services/admin-overlay/admin/defaults/apps.json']) {
      const entry = JSON.parse(read(file)).apps.find(app => app.id === id);
      assert.ok(entry, `${file}: app "${id}" ontbreekt`);
      assert.equal(entry.url, `/${id}/`, `${file}: url van "${id}"`);
      assert.ok(entry.name && entry.description, `${file}: geef "${id}" een naam en een beschrijving`);
    }
  });

  test(`${id}: manual and help`, () => {
    assert.match(read('services/admin-overlay/admin/lib/manual-tools.js'), new RegExp(`appId: "${id}"`), `manual-tools.js: geen hulponderwerp met appId "${id}"`);
    assert.match(read('services/admin-overlay/admin/lib/manual-context.js'), new RegExp(`(?:\\b|")${id}"?: "`), `manual-context.js: "${id}" ontbreekt in de koppeling app naar hulponderwerp`);
  });

  test(`${id}: documentation`, () => {
    assert.ok(exists(`docs/${id}.md`), `docs/${id}.md ontbreekt`);
    assert.match(read('README.md'), new RegExp(`docs/${id}\\.md`), `README.md: verwijs naar docs/${id}.md`);
  });
}

test('the guide for connecting apps is linked from CONTRIBUTING.md', () => {
  assert.ok(exists('docs/apps/aansluiten.md'));
  assert.match(read('CONTRIBUTING.md'), /docs\/apps\/aansluiten\.md/);
});
