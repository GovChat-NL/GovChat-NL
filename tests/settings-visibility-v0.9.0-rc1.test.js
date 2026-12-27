'use strict';
// Settings visibility on the opt-in LibreChat v0.9.0-rc1 route. The catalog checks run
// anywhere; the bundle checks run on the built client of the pinned image
// (GOVCHAT_SETTINGS_TEST_ASSETS, default /app/client/dist/assets) and are skipped elsewhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const catalogFile = path.join(root, 'scripts/settings-catalog.v0.9.0-rc1.json');
const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, 'scripts', file), 'utf8'));

/** Runs a snippet with this release's catalog selected, as the container does. */
function run(body, env = {}) {
  const script = `const v=require(${JSON.stringify(path.join(root, 'scripts/settings-visibility.js'))});${body}`;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GOVCHAT_SETTINGS_')));
  return spawnSync(process.execPath, ['-e', script], { encoding: 'utf8',
    env: { ...clean, GOVCHAT_SETTINGS_CATALOG: catalogFile, ...env } });
}
const options = () => JSON.parse(run('process.stdout.write(JSON.stringify(v.options()))').stdout);

test('the catalog names the reviewed release and keeps the GovChat defaults', () => {
  assert.equal(catalog.upstream, 'v0.9.0-rc1');
  assert.match(catalog.image, /librechat:v0\.9\.0-rc1@sha256:[a-f0-9]{64}$/);
  const recipe = fs.readFileSync(path.join(root, 'scripts/manual-native.Dockerfile'), 'utf8');
  assert.ok(recipe.includes(catalog.image), 'catalog and native build pin the same image');
  assert.equal(catalog.entries.length, 86);
  assert.equal(new Set(catalog.entries.map((entry) => entry.id)).size, 86);
  const hidden = catalog.entries.filter((entry) => entry.visible === false).map((entry) => entry.id).sort();
  assert.deepEqual(hidden, ['atCommand', 'autoRefill', 'avatar', 'backupCodes', 'changeEmail', 'clearChats',
    'codeEnvironments', 'deleteAccount', 'deleteCache', 'displayName', 'integrations', 'modularChat', 'passkeys',
    'referenceSavedMemories', 'revokeKeys', 'savedMemories', 'tokenCredits', 'twoFactor']);
  // What v0.8.9 hid by default and still exists stays hidden.
  const before = read('settings-catalog.v0.8.9.json').entries.filter((entry) => entry.visible === false).map((entry) => entry.id);
  const now = new Set(catalog.entries.map((entry) => entry.id));
  for (const id of before.filter((id) => now.has(id))) assert.ok(hidden.includes(id), id);
  for (const leaf of catalog.leaves) assert.ok(now.has(leaf.parent), `${leaf.id} has a parent in this release`);
});

test('every switch of v0.8.8 and v0.8.9 is still accepted, and an unknown one is refused', () => {
  const known = new Set(options().map((option) => option.name));
  const earlier = [];
  for (const file of ['settings-catalog.json', 'settings-catalog.v0.8.9.json']) {
    const names = JSON.parse(run(`process.stdout.write(JSON.stringify(v.options(${JSON.stringify(read(file))}).map(e=>e.name)))`).stdout);
    for (const name of names) { earlier.push(name); assert.ok(known.has(name), `${name} from ${file}`); }
  }
  // A server that moves here keeps starting with all of them set.
  const all = run('process.stdout.write(JSON.stringify(v.configure()))', Object.fromEntries(earlier.map((name) => [name, 'false'])));
  assert.equal(all.status, 0, all.stderr);
  const config = JSON.parse(all.stdout);
  assert.equal(config.tabs.integrations, true, 'a retired tab switch does not hide the tab that replaced it');
  assert.equal(config.items.integrations, false, 'which is hidden by its own default');
  const invalid = run('v.configure()', { GOVCHAT_SETTINGS_TAB_LANGFUSE_VISIBLE: 'ja' });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /must be true or false/);
  const unknown = run('v.configure()', { GOVCHAT_SETTINGS_ITEM_DOES_NOT_EXIST_VISIBLE: 'true' });
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /Unknown settings visibility option/);
});

test('the overlay forwards exactly the names the shared override lacks, and the catalog document lists all', () => {
  const overlay = fs.readFileSync(path.join(root, 'docker-compose.librechat-v0.9.0-rc1.yml'), 'utf8');
  assert.match(overlay, /GOVCHAT_SETTINGS_CATALOG: \/app\/govchat-overlay\/settings-catalog\.v0\.9\.0-rc1\.json/);
  assert.match(overlay, /- \.\/scripts\/settings-catalog\.v0\.9\.0-rc1\.json:\/app\/govchat-overlay\/settings-catalog\.v0\.9\.0-rc1\.json:ro/);
  const shared = new Set(JSON.parse(run(`process.stdout.write(JSON.stringify(v.options(${JSON.stringify(read('settings-catalog.json'))}).map(e=>e.name)))`).stdout));
  const forwarded = [...overlay.matchAll(/^      (GOVCHAT_SETTINGS_(?:TAB|SECTION|ITEM)_[A-Z0-9_]+_VISIBLE): "\$\{\1:-\}"$/gm)].map((match) => match[1]);
  const expected = options().map((option) => option.name).filter((name) => !shared.has(name));
  assert.deepEqual(forwarded, expected);
  const document = fs.readFileSync(path.join(root, 'docs/settings-visibility-catalog-v0.9.0-rc1.md'), 'utf8');
  for (const option of options()) assert.ok(document.includes(`| ${option.name} |`), option.name);
});

const assets = process.env.GOVCHAT_SETTINGS_TEST_ASSETS || '/app/client/dist/assets';
const version = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(process.env.GOVCHAT_TEST_LIBRECHAT_ROOT || '/app', 'package.json'), 'utf8')).version; } catch { return null; }
})();
const bundle = version === 'v0.9.0-rc1' && fs.existsSync(path.join(assets, '..', 'sw.js'));

test('the built client of the pinned image takes every setting, shown or hidden', { skip: !bundle && 'Run in the pinned LibreChat v0.9.0-rc1 image' }, (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-settings-rc1-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const apply = (name, env) => {
    const dist = path.join(work, name);
    fs.cpSync(path.dirname(assets), dist, { recursive: true });
    const script = `const r=require(${JSON.stringify(path.join(root, 'scripts/apply-settings-visibility.js'))}).apply();process.stdout.write(JSON.stringify(r))`;
    const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GOVCHAT_SETTINGS_')));
    const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      env: { ...clean, ...env, GOVCHAT_SETTINGS_CATALOG: catalogFile, LIBRECHAT_ASSETS_DIR: path.join(dist, 'assets'),
        GOVCHAT_SETTINGS_BACKUP_DIR: path.join(work, `${name}-backup`) } });
    assert.equal(result.status, 0, result.stderr);
    return { dist, ...JSON.parse(result.stdout.slice(result.stdout.lastIndexOf('{"version"'))) };
  };
  const standard = apply('standard', {});
  assert.equal(standard.entries, 86);
  assert.equal(standard.leaves, catalog.leaves.length, 'every nested target is found in the bundle');
  const everything = Object.fromEntries(options().map((option) => [option.name, 'false']));
  const hidden = apply('hidden', everything);
  assert.notEqual(hidden.version, standard.version, 'another policy is another script revision');
  // Each nested target is guarded where it is rendered, and the policy travels with the chunk.
  const patched = fs.readdirSync(path.join(standard.dist, 'assets')).filter((file) => file.endsWith('.js') && !file.startsWith('locale-'))
    .map((file) => fs.readFileSync(path.join(standard.dist, 'assets', file), 'utf8')).join('\n');
  for (const leaf of catalog.leaves) assert.ok(patched.includes(`__govchatLeaf(${JSON.stringify(leaf.id)})`), leaf.id);
  assert.ok(patched.includes('const __govchatSettings=('));
  const worker = fs.readFileSync(path.join(standard.dist, 'sw.js'), 'utf8');
  assert.ok(worker.includes(`?govchat-settings=${standard.version}`), 'the service worker fetches the new revision');
});
