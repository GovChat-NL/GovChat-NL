'use strict';
// Settings of Alt-teksten: safe defaults, environment, admin panel wins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SCHEMA, createAltTekstenSettings, fromEnvironment, validateOverrides } = require('../../services/admin-overlay/admin/lib/alt-teksten-settings');
const core = require('../../services/admin-overlay/admin/lib/alt-teksten-core');

function make(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alt-teksten-settings-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir, env, settings: createAltTekstenSettings({ dataDir, env }) };
}

test('safe defaults: the app is off, the model counts as external and the built-in rules apply', t => {
  const { settings } = make(t);
  const values = settings.current();
  assert.equal(values.enabled, false);
  assert.equal(values.externalModel, true, 'warn users unless the administrator says the model runs inside');
  assert.equal(values.instruction, '');
  assert.equal(values.model, 'govchat-default');
  assert.equal(values.defaultContext, 'website');
  assert.equal(values.maxAltChars, 150);
  assert.equal(values.retentionDays, 7);
  const described = settings.describe();
  assert.ok(described.settings.every(row => row.source === 'default'));
  assert.equal(described.defaultInstruction, core.DEFAULT_INSTRUCTION, 'the panel can fill in the built-in rules as a start');
});

test('environment values apply, the admin panel wins, and null gives the environment back', t => {
  const { settings, dataDir, env } = make(t, { ALT_TEKSTEN_ENABLED: 'true', ALT_TEKSTEN_RETENTION_DAYS: '3', ALT_TEKSTEN_MODEL: 'vision-intern', ALT_TEKSTEN_EXTERNAL_MODEL: 'false' });
  assert.deepEqual([settings.current().enabled, settings.current().retentionDays, settings.current().model, settings.current().externalModel], [true, 3, 'vision-intern', false]);
  settings.save({ retentionDays: 14, instruction: '  Schrijfwijzer van de organisatie.  ', defaultContext: 'rapport' });
  const values = settings.current();
  assert.deepEqual([values.retentionDays, values.instruction, values.defaultContext], [14, 'Schrijfwijzer van de organisatie.', 'rapport']);
  const row = key => settings.describe().settings.find(item => item.key === key);
  assert.equal(row('retentionDays').source, 'admin'); assert.equal(row('retentionDays').environmentValue, 3);
  assert.equal(row('model').source, 'environment'); assert.equal(row('maxImages').source, 'default');
  assert.equal(createAltTekstenSettings({ dataDir, env }).current().retentionDays, 14, 'kept over a restart');
  assert.equal(fs.statSync(settings.filename).mode & 0o777, 0o600);
  settings.save({ retentionDays: null });
  assert.equal(settings.current().retentionDays, 3);
  settings.reset();
  assert.equal(settings.current().instruction, '');
});

test('invalid values are refused with the name of the setting', t => {
  const { settings } = make(t);
  for (const [overrides, pattern] of [
    [{ retentionDays: 0 }, /Bewaartermijn/], [{ maxAltChars: 20 }, /lengte/], [{ defaultContext: 'billboard' }, /Plek/], [{ instruction: 'x'.repeat(6001) }, /Schrijfwijzer/],
    [{ model: 'twee woorden' }, /Model/], [{ enabled: 'ja' }, /beschikbaar/], [{ litellmUrl: 'http://x' }, /Onbekende instelling/], [[], /object/],
    [{ maxUploadBytes: 60 * 1024 * 1024 }, /bestandsgrootte/],
  ]) assert.throws(() => settings.save(overrides), pattern);
  assert.throws(() => fromEnvironment({ ALT_TEKSTEN_MAX_IMAGES: 'veel' }), /ALT_TEKSTEN_MAX_IMAGES/);
  assert.deepEqual(validateOverrides({ maxImages: '50' }), { maxImages: 50 });
});

test('addresses and keys are not settings; every variable is documented', t => {
  assert.ok(SCHEMA.every(row => !/URL|KEY|TOKEN|SECRET/.test(row.env)));
  const root = path.resolve(__dirname, '../..');
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const rules = JSON.parse(read('env-regels.json'));
  const ruleText = JSON.stringify(rules);
  for (const name of [...SCHEMA.map(row => row.env), 'ALT_TEKSTEN_LITELLM_URL', 'ALT_TEKSTEN_LITELLM_API_KEY']) {
    for (const file of ['.env.example', 'docker-compose.yml', 'docs/alt-teksten.md', 'services/admin-overlay/README.md']) assert.ok(read(file).includes(name), `${name} ontbreekt in ${file}`);
    assert.ok(ruleText.includes(`"${name}"`), `${name} ontbreekt in env-regels.json`);
  }
  const { settings } = make(t, { ALT_TEKSTEN_ENABLED: 'true' });
  fs.mkdirSync(path.dirname(settings.filename), { recursive: true });
  fs.writeFileSync(settings.filename, '{kapot');
  const fresh = createAltTekstenSettings({ dataDir: path.dirname(path.dirname(settings.filename)), env: { ALT_TEKSTEN_ENABLED: 'true' } });
  assert.equal(fresh.current().enabled, true, 'a broken file does not take the app down');
});
