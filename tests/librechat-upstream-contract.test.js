'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { inspect, render, checkNativeFile, OK, DRIFT, BROKEN } = require('../scripts/librechat-upstream-contract');

const script = path.join(__dirname, '../scripts/librechat-upstream-contract.js');
const sha256 = text => createHash('sha256').update(text).digest('hex');

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-upstream-contract-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

test('a client file is ok, drifted or broken depending on fingerprint and anchors', t => {
  const original = 'import a;\nconst x = 1;\n';
  const patch = { file: 'client/File.tsx', sha256: sha256(original), changes: [['const x = 1;', 'const x = 2;']] };
  const cases = [
    [original, OK],
    ['// new upstream comment\n' + original, DRIFT],
    ['import a;\nconst x = 3;\n', BROKEN],
    [original + 'const x = 1;\n', BROKEN],
  ];
  for (const [content, expected] of cases) {
    const root = tree({ 'client/File.tsx': content });
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    assert.equal(checkNativeFile(root, patch).status, expected);
  }
  const empty = tree({});
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  assert.equal(checkNativeFile(empty, patch).status, BROKEN);
});

test('a tree without the hooks is reported as broken, never as ok', t => {
  const root = tree({
    'package.json': JSON.stringify({ version: 'v9.9.9' }),
    'api/package.json': '{}',
    'Dockerfile': 'FROM docker.io/library/node:99-alpine AS node\n',
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const report = inspect(root);
  assert.equal(report.info.version, 'v9.9.9');
  assert.equal(report.info.nodeImage, 'docker.io/library/node:99-alpine');
  assert.equal(report.totals.ok, 0);
  assert.equal(report.totals.broken, report.results.length);
  assert.ok(report.results.some(result => result.id === 'api/server/controllers/agents/callbacks.js'));
  assert.ok(report.results.some(result => result.id.startsWith('native:')));
  assert.ok(report.results.some(result => result.id.startsWith('composer:')));
  assert.match(render(report), /0 ok, 0 drift .*broken/);
  assert.throws(() => inspect(root, { release: 'v0.0.1' }), /No native patch set/);
});

test('the command fails closed on a broken tree and on wrong usage', t => {
  const root = tree({ 'package.json': '{}', 'api/package.json': '{}' });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const broken = spawnSync(process.execPath, [script, root, '--json'], { encoding: 'utf8' });
  assert.equal(broken.status, 1);
  assert.equal(JSON.parse(broken.stdout).totals.ok, 0);
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, os.tmpdir() + '/does-not-exist'], { encoding: 'utf8' }).status, 2);
});
