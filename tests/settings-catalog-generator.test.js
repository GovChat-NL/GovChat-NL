'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { catalog } = require('../scripts/settings-visibility');
const root = path.resolve(__dirname, '..');
const upstreamRoot = process.env.GOVCHAT_TEST_LIBRECHAT_ROOT || '/app';
const registry = 'client/src/components/Nav/Settings/registry.tsx';
const inImage = fs.existsSync(path.join(upstreamRoot, registry));
const version = inImage ? JSON.parse(fs.readFileSync(path.join(upstreamRoot, 'package.json'), 'utf8')).version : null;
// Each pinned release has its own generator and outputs; the default stays v0.8.8.
const releases = {
  'v0.8.8': {
    generator: 'build-settings-catalog.cjs',
    scripts: ['settings-catalog.json', 'settings-visibility.js', 'apply-settings-visibility.js'],
    inputs: ['docker-compose.override.yml'],
    generated: ['scripts/settings-catalog.json', 'docker-compose.override.yml', '.env.settings-visibility.example',
      'docs/settings-visibility-catalog.md'],
  },
  'v0.8.9': {
    generator: 'build-settings-catalog.v0.8.9.cjs',
    scripts: ['settings-release.v0.8.9.json', 'settings-catalog.v0.8.9.json', 'settings-catalog.json',
      'settings-visibility.js', 'apply-settings-visibility.js'],
    inputs: ['docker-compose.librechat-v0.8.9.yml'],
    generated: ['scripts/settings-catalog.v0.8.9.json', 'docker-compose.librechat-v0.8.9.yml',
      'docs/settings-visibility-catalog-v0.8.9.md'],
  },
  // Also reads the two earlier catalogs: their switches stay accepted as retired ones.
  'v0.9.0-rc1': {
    generator: 'build-settings-catalog.v0.9.0-rc1.cjs',
    scripts: ['settings-release.v0.9.0-rc1.json', 'settings-catalog.v0.9.0-rc1.json', 'settings-catalog.json',
      'settings-catalog.v0.8.9.json', 'settings-visibility.js', 'apply-settings-visibility.js'],
    inputs: ['docker-compose.librechat-v0.9.0-rc1.yml'],
    generated: ['scripts/settings-catalog.v0.9.0-rc1.json', 'docker-compose.librechat-v0.9.0-rc1.yml',
      'docs/settings-visibility-catalog-v0.9.0-rc1.md'],
  },
};
const release = releases[version];

test('reviewed image registry regenerates every public catalog artifact byte-identically', { skip: !release }, t => {
  assert.equal(catalog.upstream, version, 'GOVCHAT_SETTINGS_CATALOG must match the image release');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-catalog-generator-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  fs.mkdirSync(path.join(temporary, 'scripts'));
  fs.mkdirSync(path.join(temporary, 'docs'));
  for (const file of [release.generator, ...release.scripts]) {
    fs.copyFileSync(path.join(root, 'scripts', file), path.join(temporary, 'scripts', file));
  }
  for (const file of release.inputs) fs.copyFileSync(path.join(root, file), path.join(temporary, file));
  // The generator must use the catalog it writes, never an inherited runtime selection.
  const env = { ...process.env };
  delete env.GOVCHAT_SETTINGS_CATALOG;
  const run = upstream => spawnSync(process.execPath, [path.join(temporary, 'scripts', release.generator), upstream],
    { encoding: 'utf8', env });
  for (let i = 0; i < 2; i++) {
    const result = run(upstreamRoot);
    assert.equal(result.status, 0, result.stderr);
    for (const file of release.generated) {
      assert.deepEqual(fs.readFileSync(path.join(temporary, file)), fs.readFileSync(path.join(root, file)), file);
    }
  }
  if (version === 'v0.8.8') return;
  // Later releases pin the reviewed release identity: any other source fails before writes.
  const upstream = path.join(temporary, 'upstream');
  fs.mkdirSync(path.dirname(path.join(upstream, registry)), { recursive: true });
  fs.copyFileSync(path.join(upstreamRoot, 'package.json'), path.join(upstream, 'package.json'));
  fs.copyFileSync(path.join(upstreamRoot, registry), path.join(upstream, registry));
  const before = release.generated.map(f => fs.readFileSync(path.join(temporary, f)));
  fs.appendFileSync(path.join(upstream, registry), '\n// unreviewed change\n');
  const changed = run(upstream);
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /identity differs/);
  release.generated.forEach((f, i) => assert.deepEqual(fs.readFileSync(path.join(temporary, f)), before[i]));
  fs.copyFileSync(path.join(upstreamRoot, registry), path.join(upstream, registry));
  fs.writeFileSync(path.join(upstream, 'package.json'), JSON.stringify({ version: 'v0.8.8' }));
  const old = run(upstream);
  assert.notEqual(old.status, 0);
  assert.match(old.stderr, /identity differs/);
  release.generated.forEach((f, i) => assert.deepEqual(fs.readFileSync(path.join(temporary, f)), before[i]));
});
