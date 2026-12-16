'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { browserConfig, extractionConfig, explicitURL, privatePath } = require('../versimpelaar/live-config.cjs');
const root = path.resolve(__dirname, '../..');

test('live helpers fail closed before reading sessions, loading dependencies or contacting services', () => {
  assert.throws(() => browserConfig({}), /GOVCHAT_LIVE_TESTS=true/);
  assert.throws(() => extractionConfig({}), /GOVCHAT_LIVE_TESTS=true/);
  for (const helper of ['tests/overlay/versimpelaar-live-ui.cjs', 'tests/overlay/versimpelaar-live-launcher.cjs']) {
    const child = spawnSync(process.execPath, [path.join(root, helper)], {
      env: { PATH: process.env.PATH, PLAYWRIGHT_MODULE: 'must-not-load' }, encoding: 'utf8',
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /GOVCHAT_LIVE_TESTS=true/);
    assert.doesNotMatch(child.stderr, /Cannot find module/);
  }
  assert.match(require('../versimpelaar/live-extraction.cjs').pdf().toString(), /^%PDF-/);
});

test('integration URLs must be explicit and rejected values never appear in errors', () => {
  const enabled = { GOVCHAT_LIVE_TESTS: 'true' };
  assert.throws(() => extractionConfig(enabled), /VERSIMPELAAR_EXTRACTOR_URL/);
  assert.throws(() => browserConfig(enabled), /LIVE_ORIGIN/);
  for (const url of ['file:///tmp/test', 'https://user:example@example.invalid/', 'https://example.invalid/?key=example', 'https://example.invalid/#example']) {
    assert.throws(() => explicitURL(url, 'TEST_URL'), error => !error.message.includes(url));
  }
  assert.throws(() => explicitURL('https://example.invalid/path', 'LIVE_ORIGIN', true), /path/);
  assert.equal(explicitURL('https://example.invalid/', 'LIVE_ORIGIN', true), 'https://example.invalid');
  const config = extractionConfig({ ...enabled, VERSIMPELAAR_EXTRACTOR_URL: 'http://127.0.0.1:1234/text', JWT_SECRET: 'x'.repeat(32), VERSIMPELAAR_WEBHOOK_TOKEN: 'unused-synthetic' });
  assert.deepEqual(Object.keys(config).sort(), ['JWT_SECRET', 'VERSIMPELAAR_EXTRACTOR_URL']);
  assert.throws(() => extractionConfig({ ...enabled, VERSIMPELAAR_EXTRACTOR_URL: config.VERSIMPELAAR_EXTRACTOR_URL }), /JWT_SECRET/);
});

test('session and screenshot paths stay private and disposable sessions are validated', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'versimpelaar-live-config-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const sessionFile = path.join(directory, 'session.json');
  const env = { GOVCHAT_LIVE_TESTS: 'true', LIVE_ORIGIN: 'https://example.invalid', SYNTHETIC_SESSION: sessionFile, VERSIMPELAAR_SCREENSHOTS: path.join(directory, 'evidence') };
  assert.throws(() => privatePath(undefined, 'OUTPUT'), /explicitly configured/);
  assert.throws(() => privatePath(path.join(root, 'evidence'), 'OUTPUT'), /outside the repository/);
  const link = path.join(directory, 'source-link');
  fs.symlinkSync(root, link);
  assert.throws(() => privatePath(path.join(link, 'evidence'), 'OUTPUT'), /outside the repository/);
  fs.writeFileSync(sessionFile, JSON.stringify({ id: 'synthetic' }), { mode: 0o600 });
  assert.throws(() => browserConfig(env), /disposable session/);
  fs.writeFileSync(sessionFile, JSON.stringify({ id: 'synthetic', refreshToken: 'synthetic-not-valid' }));
  const config = browserConfig(env);
  assert.equal(config.origin, env.LIVE_ORIGIN);
  assert.ok(fs.statSync(config.out).isDirectory());
  assert.equal(fs.statSync(config.out).mode & 0o777, 0o700);
});
