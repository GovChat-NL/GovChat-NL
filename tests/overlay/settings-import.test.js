'use strict';

// Instellingen overzetten van een (verzonnen) testserver naar productie.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportSettings, main } = require('../../services/admin-overlay/admin/lib/settings-export');
const { merge, plan, listBackups } = require('../../services/admin-overlay/admin/lib/settings-import');

function dataDir(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-import-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify(content));
  }
  return dir;
}

function run(dir, argv, input) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'settings-import-in-')), 'export.json');
  fs.writeFileSync(file, JSON.stringify(input));
  let text = '';
  const code = main(argv, { dataDir: dir, stdin: file, out: { write: (chunk) => { text += chunk; } }, now: () => new Date('2026-12-16T12:00:00Z') });
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  return { code, text };
}

const read = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));

function servers(t) {
  const test = dataDir(t, {
    'orchestrator-config.json': { features: { chart: false }, webhook_token: 'test-synthetic-token', savedAt: 'gisteren' },
    'private/orchestrator-prompt.json': { prompt: 'Geteste instructie.' },
    'private/announcement-settings.json': { overrides: { text: 'Alleen op de testserver' } },
    'private/functionaliteiten.json': { vertaler: { enabled: true } },
    'private/app-access.json': { rules: { vertaler: ['grp-test'] } },
  });
  const prod = dataDir(t, {
    'orchestrator-config.json': { features: { chart: true }, webhook_token: 'prod-synthetic-token', savedAt: 'vandaag' },
    'private/orchestrator-name.json': { version: 1, display_name: 'Oude naam' },
    'private/app-access.json': { rules: { vertaler: ['grp-prod'] } },
  });
  return { test, prod, exported: exportSettings(test) };
}

test('merging keeps secrets and volatile fields of this server and refuses gaps', () => {
  assert.deepEqual(merge({ a: 1, token: '<verwijderd>', list: ['<verwijderd>', 'x'] }, { token: 'hier', revision: 4, list: ['mail-hier', 'y'], weg: true }).value,
    { a: 1, token: 'hier', list: ['mail-hier', 'x'], revision: 4 });
  assert.throws(() => merge({ token: '<verwijderd>' }, {}), /token/);
});

test('a dry run shows the changes per section and writes nothing', (t) => {
  const { prod, exported } = servers(t);
  const before = fs.readdirSync(prod, { recursive: true }).sort();
  const { code, text } = run(prod, ['importeer'], exported);
  assert.equal(code, 0);
  assert.match(text, /^orkestrator: verandert\n  - orchestrator-config\.json: gewijzigd: features\.chart \(1 weggelaten waarde blijft van deze server\)$/m);
  assert.match(text, /^orkestrator-prompt: verandert\n  - private\/orchestrator-prompt\.json: nieuw opgeslagen$/m);
  assert.match(text, /^orkestrator-naam: verandert\n  - private\/orchestrator-name\.json: terug naar de standaard$/m);
  assert.match(text, /^mededelingen: overgeslagen \(standaard uit: /m);
  assert.match(text, /^functionaliteiten: overgeslagen \(standaard uit: .*toetsing/m);
  assert.match(text, /^toegang-apps: niet over te zetten /m);
  assert.match(text, /^handleiding: niet over te zetten /m);
  assert.match(text, /^modelkeuze: gelijk$/m);
  assert.match(text, /--ja=[0-9a-f]{10}/);
  assert.deepEqual(fs.readdirSync(prod, { recursive: true }).sort(), before);
});

test('with the right code the import writes, backs up, logs and can be rolled back', (t) => {
  const { prod, exported } = servers(t);
  const original = fs.readFileSync(path.join(prod, 'orchestrator-config.json'), 'utf8');
  const codeFromPlan = plan(prod, exported).code;
  const wrong = run(prod, ['importeer', '--ja=0000000000'], exported);
  assert.equal(wrong.code, 1);
  assert.match(wrong.text, /klopt niet/);
  assert.equal(fs.readFileSync(path.join(prod, 'orchestrator-config.json'), 'utf8'), original);

  const done = run(prod, ['importeer', `--ja=${codeFromPlan}`], exported);
  assert.equal(done.code, 0, done.text);
  assert.match(done.text, /Overgezet: orkestrator, orkestrator-prompt, orkestrator-naam\./);
  assert.deepEqual(read(prod, 'orchestrator-config.json'), { features: { chart: false }, webhook_token: 'prod-synthetic-token', savedAt: 'vandaag' });
  assert.deepEqual(read(prod, 'private/orchestrator-prompt.json'), { prompt: 'Geteste instructie.' });
  assert.equal(fs.existsSync(path.join(prod, 'private/orchestrator-name.json')), false);
  assert.equal(fs.existsSync(path.join(prod, 'private/announcement-settings.json')), false);
  assert.deepEqual(read(prod, 'private/app-access.json'), { rules: { vertaler: ['grp-prod'] } });
  const log = fs.readFileSync(path.join(prod, 'admin-audit.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(log.at(-1).actor, 'Opdrachtregel');
  assert.match(log.at(-1).route, /^importeer orkestrator,orkestrator-prompt,orkestrator-naam$/);

  // Een tweede keer is er niets meer te doen.
  assert.match(run(prod, ['importeer'], exported).text, /Er is niets over te zetten/);

  const [backup] = listBackups(prod);
  assert.equal(backup.name, '20261216T120000Z-import');
  const restored = run(prod, ['terugzetten', backup.name], {});
  assert.equal(restored.code, 0, restored.text);
  assert.equal(fs.readFileSync(path.join(prod, 'orchestrator-config.json'), 'utf8'), original);
  assert.deepEqual(read(prod, 'private/orchestrator-name.json'), { version: 1, display_name: 'Oude naam' });
  assert.equal(fs.existsSync(path.join(prod, 'private/orchestrator-prompt.json')), false);
  assert.equal(listBackups(prod).length, 2);
  assert.throws(() => run(prod, ['terugzetten', '../../etc'], {}), /naam van een reservekopie/);
});

test('sections that differ per server only move when named, and gaps block a section', (t) => {
  const { prod, exported } = servers(t);
  const named = plan(prod, exported, { only: new Set(['mededelingen']) });
  assert.deepEqual(named.sections.filter((row) => row.uitkomst === 'verandert').map((row) => row.onderdeel), ['mededelingen']);
  assert.equal(named.sections.find((row) => row.onderdeel === 'orkestrator').uitkomst, 'overgeslagen');
  assert.throws(() => run(prod, ['importeer', '--onderdelen=bestaat-niet'], exported), /Onbekend onderdeel/);

  // Productie heeft geen token: de weggelaten waarde is nergens te vinden.
  fs.writeFileSync(path.join(prod, 'orchestrator-config.json'), JSON.stringify({ features: {} }));
  const gap = plan(prod, exported);
  const row = gap.sections.find((item) => item.onderdeel === 'orkestrator');
  assert.equal(row.uitkomst, 'kan-niet');
  assert.match(row.reden, /webhook_token/);
  assert.ok(!gap.writes.some((write) => write.file === 'orchestrator-config.json'));
  assert.throws(() => plan(prod, { sections: {} }), /geen export/);
});
