'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SCHEMA, createAnonimiserenSettings, fromEnvironment, validateOverrides } = require('../../services/admin-overlay/admin/lib/anonimiseren-settings');

function make(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anonimiseren-settings-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir, env, settings: createAnonimiserenSettings({ dataDir, env }) };
}

test('safe defaults: the app is off and no text goes to a language model', t => {
  const { settings } = make(t);
  const values = settings.current();
  assert.equal(values.enabled, false);
  assert.equal(values.llmEnabled, false);
  assert.deepEqual(values.detectKinds, ['naam', 'adres', 'telefoon', 'email', 'bsn', 'iban', 'kenteken', 'geboortedatum', 'nummer']);
  assert.deepEqual(values.keepTerms, []);
  assert.equal(values.outputMode, 'hybride'); assert.equal(values.barStyle, 'zwart'); assert.equal(values.showGround, true);
  assert.equal(values.retentionDays, 14);
  assert.ok(settings.describe().settings.every(row => row.source === 'default'));
});

test('environment values apply, the admin panel wins, and null gives the environment back', t => {
  const { settings, dataDir, env } = make(t, { ANONIMISEREN_ENABLED: 'true', ANONIMISEREN_RETENTION_DAYS: '7', ANONIMISEREN_KEEP_TERMS: '["Maarten de Wit"]', ANONIMISEREN_DETECT_KINDS: 'bsn, naam' });
  assert.equal(settings.current().retentionDays, 7);
  assert.deepEqual(settings.current().detectKinds, ['naam', 'bsn'], 'catalogue order');
  settings.save({ retentionDays: 30, llmEnabled: true, keepTerms: ['Provinciale Staten', ' Provinciale Staten '], outputMode: 'beeld' });
  const values = settings.current();
  assert.equal(values.retentionDays, 30); assert.equal(values.llmEnabled, true); assert.equal(values.enabled, true); assert.equal(values.outputMode, 'beeld');
  assert.deepEqual(values.keepTerms, ['Provinciale Staten']);
  const row = key => settings.describe().settings.find(item => item.key === key);
  assert.equal(row('retentionDays').source, 'admin'); assert.equal(row('retentionDays').environmentValue, 7);
  assert.equal(row('enabled').source, 'environment'); assert.equal(row('model').source, 'default');
  // A second instance (restart) reads the same file; it is private.
  assert.equal(createAnonimiserenSettings({ dataDir, env }).current().retentionDays, 30);
  assert.equal(fs.statSync(settings.filename).mode & 0o777, 0o600);
  settings.save({ retentionDays: null });
  assert.equal(settings.current().retentionDays, 7);
  settings.reset();
  assert.deepEqual(settings.current().keepTerms, ['Maarten de Wit']);
});

test('invalid values are refused with the name of the setting', t => {
  const { settings } = make(t);
  for (const [overrides, pattern] of [
    [{ retentionDays: 0 }, /Bewaartermijn/], [{ outputDpi: 600 }, /Scherpte/], [{ outputMode: 'origineel' }, /Opbouw/], [{ barStyle: 'rood' }, /balk/],
    [{ detectKinds: [] }, /voorstellen/], [{ detectKinds: ['beleidsopvatting'] }, /voorstellen/], [{ keepTerms: ['x'] }, /leesbaar/], [{ keepTerms: 'geen json' }, /leesbaar/],
    [{ model: 'twee woorden' }, /Model/], [{ enabled: 'ja' }, /beschikbaar/], [{ serviceUrl: 'http://x' }, /Onbekende instelling/], [[], /object/],
  ]) assert.throws(() => settings.save(overrides), pattern);
  assert.throws(() => fromEnvironment({ ANONIMISEREN_MAX_PAGES: 'veel' }), /ANONIMISEREN_MAX_PAGES/);
  assert.deepEqual(validateOverrides({ maxPages: '50' }), { maxPages: 50 });
});

test('addresses and keys are not settings, and a broken file does not take the app down', t => {
  const { settings } = make(t, { ANONIMISEREN_ENABLED: 'true' });
  assert.ok(SCHEMA.every(row => !/URL|KEY|TOKEN|SECRET/.test(row.env)));
  assert.ok(!/litellm|token|http/i.test(JSON.stringify(settings.describe().settings.map(row => [row.key, row.value]))));
  fs.mkdirSync(path.dirname(settings.filename), { recursive: true });
  fs.writeFileSync(settings.filename, '{kapot');
  const fresh = createAnonimiserenSettings({ dataDir: path.dirname(path.dirname(settings.filename)), env: { ANONIMISEREN_ENABLED: 'true' } });
  assert.equal(fresh.current().enabled, true);
  assert.throws(() => fresh.describe(), /ongeldig of onleesbaar/);
  fresh.reset();
  assert.equal(fresh.describe().settings.length, SCHEMA.length);
});
