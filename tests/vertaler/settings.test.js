'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SCHEMA, fromEnvironment, validateOverrides, createVertalerSettings } = require('../../services/admin-overlay/admin/lib/vertaler-settings');

function setup(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertaler-settings-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir, settings: createVertalerSettings({ dataDir, env }) };
}

test('every setting has an environment variable, a default and a Dutch label', () => {
  assert.equal(new Set(SCHEMA.map(row => row.env)).size, SCHEMA.length);
  for (const row of SCHEMA) { assert.match(row.env, /^VERTALER_[A-Z_]+$/); assert.ok(row.label && row.group); assert.deepEqual(row.parse(row.fallback), row.fallback); }
  // Addresses and keys are deployment secrets: never an admin-panel setting.
  assert.ok(!SCHEMA.some(row => /URL|KEY|SECRET|TOKEN/.test(row.env)));
});

test('environment values are parsed, empty means default and an invalid value stops startup with its name', () => {
  const { values, sources } = fromEnvironment({ VERTALER_LANGUAGES: 'de, nl,en', VERTALER_MAX_CHARS: '5000', VERTALER_ENABLED: 'false', VERTALER_DEFAULT_PRESERVED_WORDS: '[" Awb ","Awb"]', VERTALER_MODEL: '' });
  assert.deepEqual(values.languages, ['nl', 'en', 'de']); assert.equal(values.maxChars, 5000); assert.equal(values.enabled, false);
  assert.deepEqual(values.defaultPreservedWords, ['Awb']); assert.equal(values.model, 'govchat-default');
  assert.deepEqual([sources.languages, sources.model, sources.timeoutMs], ['environment', 'default', 'default']);
  for (const [name, value] of [['VERTALER_LANGUAGES', 'nl'], ['VERTALER_LANGUAGES', 'nl,xx'], ['VERTALER_MAX_CHARS', '12.5'], ['VERTALER_MAX_CHARS', '99999999'], ['VERTALER_ENABLED', 'ja'], ['VERTALER_DEFAULT_TONE', 'boos'], ['VERTALER_DEFAULT_PRESERVED_WORDS', 'Awb'], ['VERTALER_MODEL', 'model met spaties'], ['VERTALER_DEFAULT_TARGET_LANGUAGE', 'xx']]) {
    assert.throws(() => fromEnvironment({ [name]: value }), new RegExp(`Ongeldige ${name}`), `${name}=${value}`);
  }
  assert.throws(() => createVertalerSettings({ dataDir: os.tmpdir(), env: { VERTALER_LANGUAGES: 'nl,de', VERTALER_DEFAULT_TARGET_LANGUAGE: 'en' } }), /doeltaal/);
});

test('a value saved in the admin panel wins over the environment, applies at once and can be removed again', t => {
  const { settings, dataDir } = setup(t, { VERTALER_RETENTION_DAYS: '14', VERTALER_DEFAULT_TARGET_LANGUAGE: 'de' });
  assert.equal(settings.current().retentionDays, 14);
  const saved = settings.save({ retentionDays: 7, languages: ['en', 'de', 'nl'], model: null });
  const row = key => saved.settings.find(item => item.key === key);
  assert.deepEqual([row('retentionDays').value, row('retentionDays').source, row('retentionDays').environmentValue], [7, 'admin', 14]);
  assert.deepEqual(row('languages').value, ['nl', 'en', 'de']); assert.equal(row('model').source, 'default');
  assert.equal(row('defaultTargetLanguage').source, 'environment');
  assert.equal(settings.current().retentionDays, 7);
  // A new process reads the same saved values; the file is private.
  assert.equal(createVertalerSettings({ dataDir, env: { VERTALER_RETENTION_DAYS: '14' } }).current().retentionDays, 7);
  assert.equal(fs.statSync(settings.filename).mode & 0o077, 0);
  assert.ok(settings.filename.includes(`${path.sep}private${path.sep}`));
  assert.equal(settings.save({}).settings.find(item => item.key === 'retentionDays').source, 'environment');
  settings.save({ retentionDays: 3 });
  assert.equal(settings.reset().settings.find(item => item.key === 'retentionDays').value, 14);
  assert.ok(!fs.existsSync(settings.filename));
});

test('invalid admin input is refused with the label of the setting and changes nothing', t => {
  const { settings } = setup(t);
  assert.throws(() => settings.save({ retentionDays: 0 }), /Bewaartermijn/);
  assert.throws(() => settings.save({ secret: 'x' }), /Onbekende instelling/);
  assert.throws(() => settings.save({ languages: ['nl', 'de'] }), /doeltaal/);
  assert.throws(() => settings.save([]), /object/);
  assert.throws(() => validateOverrides({ model: 'http://example.invalid/v1 key' }), /Model/);
  assert.equal(settings.current().retentionDays, 30); assert.ok(!fs.existsSync(settings.filename));
});

test('a damaged override file never takes the app down and is reported to the administrator', t => {
  const { settings } = setup(t, { VERTALER_RETENTION_DAYS: '14' });
  fs.mkdirSync(path.dirname(settings.filename), { recursive: true });
  fs.writeFileSync(settings.filename, '{"version":1,"overrides":{"retentionDays":"veel"}}');
  assert.equal(settings.current().retentionDays, 14);
  assert.throws(() => settings.describe(), /ongeldig of onleesbaar/);
  assert.equal(settings.reset().settings.find(item => item.key === 'retentionDays').value, 14);
});

test('an override file that is a symbolic link is never followed', t => {
  const { dataDir } = setup(t);
  const elsewhere = path.join(dataDir, 'elsewhere.json');
  fs.writeFileSync(elsewhere, JSON.stringify({ version: 1, overrides: { retentionDays: 7 } }));
  fs.mkdirSync(path.join(dataDir, 'private'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(dataDir, 'private', 'vertaler-settings.json'));
  const settings = createVertalerSettings({ dataDir, env: {} });
  assert.equal(settings.current().retentionDays, 30);
  assert.throws(() => settings.describe(), /ongeldig of onleesbaar/);
});
