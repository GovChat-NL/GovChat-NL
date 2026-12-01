'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { patchManualNative, patches } = require('../../scripts/patch-manual-native');
const { patchManualComposer, parsePatch, applyHunks, fingerprints, hookPath, hookHash } = require('../../scripts/patch-manual-composer');
const root = path.resolve(__dirname, '../..');
const patchFile = path.join(root, 'overlay/native/ChatForm.manual-composer.patch');
const hookFile = path.join(root, 'overlay/native/useManualComposer.ts');
const patch = fs.readFileSync(patchFile, 'utf8');

test('published composer helper uses LF and matches its pinned fingerprint', () => {
  const hook = fs.readFileSync(hookFile);
  assert.equal(hook.includes(13), false);
  assert.equal(hook.at(-1), 10);
  assert.equal(createHash('sha256').update(hook).digest('hex'), hookHash);
  const attributes = fs.readFileSync(path.join(root, '.gitattributes'), 'utf8');
  assert.ok(attributes.split(/\r?\n/).includes('overlay/native/useManualComposer.ts text eol=lf'));
});

test('combined patch has exact allowlist and rejects malformed metadata', () => {
  assert.deepEqual([...parsePatch(patch).keys()], Object.keys(fingerprints));
  for (const bad of [patch.replace('--- a/client/', '--- a/../client/'), patch + patch,
    patch.replace(/@@ -(\d+),(\d+)/, (_, start, count) => `@@ -${start},${Number(count) + 1}`),
    patch.replace(/@@/, '@'), patch.replace(/\n/g, '\r\n'), patch.trimEnd()]) {
    assert.throws(() => parsePatch(bad));
  }
  const hunks = [{ oldStart: 2, newStart: 2, before: ['b'], after: ['c'] }];
  assert.equal(applyHunks('a\nb\n', hunks), 'a\nc\n');
  assert.equal(applyHunks('a\nc\n', hunks, true), 'a\nb\n');
  assert.throws(() => applyHunks('a\nx\n', hunks));
  assert.throws(() => applyHunks('a\nb\n', [{ ...hunks[0], newStart: 1 }]));
  assert.throws(() => applyHunks('a\nb\n', [hunks[0], hunks[0]]));
});

test('native build context is an exact public source allowlist', () => {
  const ignore = fs.readFileSync(path.join(root, 'scripts/manual-native.Dockerfile.dockerignore'), 'utf8');
  const allowed = ignore.split(/\r?\n/).filter(line => line.startsWith('!') && !line.endsWith('/')).map(line => line.slice(1));
  assert.deepEqual(allowed.sort(), ['scripts/patch-manual-native.js', 'scripts/patch-manual-composer.js',
    'scripts/manual-native.Dockerfile', 'overlay/native/ChatForm.manual-composer.patch', 'overlay/native/useManualComposer.ts'].sort());
  assert.ok(ignore.split(/\r?\n/).includes('**'));
  const recipe = fs.readFileSync(path.join(root, 'scripts/manual-native.Dockerfile'), 'utf8');
  assert.ok(recipe.indexOf('RUN node /tmp/patch-manual-native.cjs') < recipe.indexOf('RUN node /tmp/patch-manual-composer.cjs'));
  assert.match(recipe, /v0\.8\.8@sha256:[a-f0-9]{64}/);
  assert.match(recipe, /npm ci --include=dev/);
  assert.match(recipe, /npm run build:client && npm prune --omit=dev/);
});

test('pinned replay, idempotence, all-before-write checks and rollback', {
  skip: !process.env.MANUAL_NATIVE_SOURCE_ROOT && 'Set MANUAL_NATIVE_SOURCE_ROOT to an unpatched pinned source tree',
}, () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-patch-'));
  try {
    const tree = path.join(temporary, 'source');
    for (const file of new Set(patches.map(p => p.file).concat(Object.keys(fingerprints)))) {
      const target = path.join(tree, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(process.env.MANUAL_NATIVE_SOURCE_ROOT, file), target);
    }
    patchManualNative(tree);
    const paths = Object.keys(fingerprints).map(file => path.join(tree, file));
    const baseline = paths.map(file => fs.readFileSync(file));
    const restore = () => {
      paths.forEach((file, i) => fs.writeFileSync(file, baseline[i]));
      fs.rmSync(path.join(tree, hookPath), { force: true });
    };
    const unchanged = () => paths.forEach((file, i) => assert.deepEqual(fs.readFileSync(file), baseline[i]));
    patchManualComposer(tree, patchFile, hookFile);
    const final = paths.map(file => fs.readFileSync(file));
    patchManualComposer(tree, patchFile, hookFile);
    paths.forEach((file, i) => assert.deepEqual(fs.readFileSync(file), final[i]));
    restore();
    for (const malformed of [
      patch.replace(/@@ -(\d+),/, (_, n) => `@@ -${Number(n) + 1},`),
      patch.replace(/^ import /m, ' // drift '),
      patch.replace(/^\+import /m, '+// wrong result '),
    ]) {
      const candidate = path.join(temporary, 'candidate.patch');
      fs.writeFileSync(candidate, malformed);
      assert.throws(() => patchManualComposer(tree, candidate, hookFile));
      unchanged(); assert.equal(fs.existsSync(path.join(tree, hookPath)), false);
    }
    const badHook = path.join(temporary, 'hook.ts'); fs.writeFileSync(badHook, 'changed');
    assert.throws(() => patchManualComposer(tree, patchFile, badHook)); unchanged();
    fs.writeFileSync(paths[2], Buffer.concat([baseline[2], Buffer.from('// drift\n')]));
    assert.throws(() => patchManualComposer(tree, patchFile, hookFile));
    assert.deepEqual(fs.readFileSync(paths[0]), baseline[0]);
    restore(); fs.writeFileSync(paths[0], final[0]);
    assert.throws(() => patchManualComposer(tree, patchFile, hookFile));
    assert.deepEqual(fs.readFileSync(paths[1]), baseline[1]);
    restore();
    fs.writeFileSync(path.join(tree, hookPath), 'unexpected helper');
    assert.throws(() => patchManualComposer(tree, patchFile, hookFile), /helper drift/);
    unchanged(); restore();
    if (process.platform !== 'win32') {
      const external = path.join(temporary, 'outside.tsx');
      fs.writeFileSync(external, baseline[0]); fs.unlinkSync(paths[0]);
      fs.symlinkSync(external, paths[0]);
      assert.throws(() => patchManualComposer(tree, patchFile, hookFile), /Unsafe/);
      assert.deepEqual(fs.readFileSync(external), baseline[0]);
      fs.unlinkSync(paths[0]); restore();
      fs.symlinkSync(path.join(temporary, 'missing.ts'), path.join(tree, hookPath));
      assert.throws(() => patchManualComposer(tree, patchFile, hookFile), /Unsafe/);
      unchanged(); restore();
    }
    // Fail a later rename once, then permit rollback replacements.
    for (const failAt of [1, 2, 4]) {
      const rename = fs.renameSync;
      let calls = 0;
      fs.renameSync = (...args) => { if (++calls === failAt) throw Error('Synthetic write failure'); return rename(...args); };
      try { assert.throws(() => patchManualComposer(tree, patchFile, hookFile), /rolled back/); }
      finally { fs.renameSync = rename; }
      unchanged(); assert.equal(fs.existsSync(path.join(tree, hookPath)), false);
      for (const file of paths) assert.equal(fs.readdirSync(path.dirname(file)).some(name => name.includes('.manual-')), false);
    }
    const rename = fs.renameSync;
    let calls = 0;
    fs.renameSync = (...args) => { if ([2, 3].includes(++calls)) throw Error('Synthetic rollback failure'); return rename(...args); };
    try { assert.throws(() => patchManualComposer(tree, patchFile, hookFile), /rollback incomplete: client/); }
    finally { fs.renameSync = rename; restore(); }
    patchManualComposer(tree, patchFile, hookFile);
    fs.unlinkSync(path.join(tree, hookPath));
    assert.throws(() => patchManualComposer(tree, patchFile, hookFile), /helper missing/);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
});
