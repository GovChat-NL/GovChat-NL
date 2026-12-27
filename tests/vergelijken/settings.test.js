'use strict';
// Settings of Vergelijken: defaults, environment, admin panel wins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SCHEMA, createVergelijkenSettings, fromEnvironment, validateOverrides } = require('../../services/admin-overlay/admin/lib/vergelijken-settings');

function make(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vergelijken-settings-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir, env, settings: createVergelijkenSettings({ dataDir, env }) };
}

test('defaults: the app is off; once on, the explanation by AI is offered but not ticked', t => {
  const { settings } = make(t);
  const values = settings.current();
  assert.deepEqual([values.enabled, values.orchestratorHint, values.aiEnabled, values.aiDefault], [false, true, true, false]);
  assert.deepEqual([values.labelOld, values.labelNew, values.model], ['Was', 'Wordt', 'govchat-default']);
  assert.deepEqual([values.maxChars, values.maxUploadBytes, values.retentionDays, values.historyLimit, values.maxExplainRows], [200000, 10485760, 30, 25, 200]);
  assert.ok(settings.describe().settings.every(row => row.source === 'default'));
});

test('environment values apply, the admin panel wins, and null gives the environment back', t => {
  const { settings, dataDir, env } = make(t, { VERGELIJKEN_LABEL_OLD: 'Huidige tekst', VERGELIJKEN_RETENTION_DAYS: '7', VERGELIJKEN_AI_ENABLED: 'false' });
  assert.deepEqual([settings.current().labelOld, settings.current().retentionDays, settings.current().aiEnabled], ['Huidige tekst', 7, false]);
  settings.save({ retentionDays: 14, labelNew: '  Voorgestelde tekst ' });
  assert.deepEqual([settings.current().retentionDays, settings.current().labelNew], [14, 'Voorgestelde tekst']);
  const row = key => settings.describe().settings.find(item => item.key === key);
  assert.equal(row('retentionDays').source, 'admin'); assert.equal(row('retentionDays').environmentValue, 7);
  assert.equal(row('labelOld').source, 'environment'); assert.equal(row('model').source, 'default');
  assert.equal(createVergelijkenSettings({ dataDir, env }).current().retentionDays, 14, 'kept over a restart');
  assert.equal(fs.statSync(settings.filename).mode & 0o777, 0o600);
  settings.save({ retentionDays: null });
  assert.equal(settings.current().retentionDays, 7);
  settings.reset();
  assert.equal(settings.current().labelNew, 'Wordt');
});

test('invalid values are refused with the name of the setting', t => {
  const { settings } = make(t);
  for (const [overrides, pattern] of [
    [{ retentionDays: 0 }, /Bewaartermijn/], [{ labelOld: '' }, /Kop/], [{ labelNew: '<b>Wordt</b>' }, /Kop/], [{ labelOld: 'Tekst', labelNew: 'tekst' }, /verschillende kop/],
    [{ model: 'twee woorden' }, /Model/], [{ enabled: 'ja' }, /beschikbaar/], [{ litellmUrl: 'http://x' }, /Onbekende instelling/], [[], /object/],
    [{ maxUploadBytes: 60 * 1024 * 1024 }, /bestandsgrootte/], [{ maxChars: 5000000 }, /tekstlengte/], [{ maxExplainRows: 0 }, /toelichting/],
  ]) assert.throws(() => settings.save(overrides), pattern, JSON.stringify(overrides));
  assert.equal(settings.current().labelOld, 'Was', 'a refused save changes nothing');
  assert.throws(() => fromEnvironment({ VERGELIJKEN_MAX_CHARS: 'veel' }), /VERGELIJKEN_MAX_CHARS/);
  assert.deepEqual(validateOverrides({ historyLimit: '50' }), { historyLimit: 50 });
});

test('addresses and keys are not settings; every variable is documented', () => {
  assert.ok(SCHEMA.every(row => !/URL|KEY|TOKEN|SECRET/.test(row.env)));
  const root = path.resolve(__dirname, '../..');
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const ruleText = JSON.stringify(JSON.parse(read('env-regels.json')));
  const panel = JSON.parse(read('docs/beheerpaneel-instellingen.json'));
  for (const name of [...SCHEMA.map(row => row.env), 'VERGELIJKEN_LITELLM_URL', 'VERGELIJKEN_LITELLM_API_KEY', 'VERGELIJKEN_EXTRACTOR_URL']) {
    for (const file of ['.env.example', 'docker-compose.yml', 'docs/vergelijken.md', 'services/admin-overlay/README.md']) assert.ok(read(file).includes(name), `${name} ontbreekt in ${file}`);
    assert.ok(ruleText.includes(`"${name}"`), `${name} ontbreekt in env-regels.json`);
    assert.ok(JSON.stringify(panel).includes(`"${name}"`), `${name} ontbreekt in docs/beheerpaneel-instellingen.json`);
    // No deployment values in the repository: the example file leaves every value empty.
    assert.match(read('.env.example'), new RegExp(`^${name}=''`, 'm'), `${name} heeft een waarde in .env.example`);
  }
  for (const row of SCHEMA) assert.ok(read('docs/vergelijken.md').includes(`| ${row.label} | \`${row.env}\` |`), `${row.label} staat niet met zijn variabele in docs/vergelijken.md`);
});
