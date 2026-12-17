'use strict';
// Elke functionaliteit voldoet aan de toets uit docs/functionaliteiten.md, en n8n-bootstrap
// publiceert de workflows van een uitgezette functionaliteit niet en haalt haar tools
// uit de orkestrator.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const lib = require('../../services/admin-overlay/admin/lib/functionaliteiten');
const bootstrap = require('../../n8n/bootstrap');

const DIR = path.join(root, 'functionaliteiten');
const MANIFESTS = lib.loadManifests(DIR);

function workflowIds() {
  const ids = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.json')) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const item of Array.isArray(data) ? data : [data]) if (item && item.id) ids.add(item.id);
      }
    }
  };
  walk(path.join(root, 'agents/n8n/workflows'));
  return ids;
}

const README_SECTIONS = ['## Use case', '**Voor wie.**', '**Wat het doet.**', '**Stappen.**', '**Wanneer werkt het goed.**',
  '## Waar gaat de data heen', '### Privacy', '### Beveiliging', '### AI Act',
  '**Functioneel beheerder.**', '**Technisch beheerder.**', '## Testgegevens en test'];
// Aantal genummerde vragen in docs/toetsvragen.md.
const TOETSVRAGEN = (fs.readFileSync(path.join(root, 'docs/toetsvragen.md'), 'utf8').match(/^\d+\. /gm) || []).length;
const SECRET = /(sk-[A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY|password\s*[:=]\s*['"][^'"]{6,}|api[_-]?key\s*[:=]\s*['"][^'"]{8,})/i;

test('er zijn functionaliteiten en elke map heeft een geldig manifest', () => {
  assert.ok(MANIFESTS.length >= 6);
  const dirs = fs.readdirSync(DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  assert.deepEqual(MANIFESTS.map((item) => item.id), dirs);
});

const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
const known = workflowIds();
const apps = JSON.parse(fs.readFileSync(path.join(root, 'overlay/defaults/apps.json'), 'utf8')).apps.map((app) => app.id);
const sources = ['services/admin-overlay/admin/server.js', ...fs.readdirSync(path.join(root, 'services/admin-overlay/admin/lib'))
  .filter((name) => name.endsWith('.js')).map((name) => `services/admin-overlay/admin/lib/${name}`)]
  .map((file) => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');

for (const manifest of MANIFESTS) {
  test(`${manifest.id}: voldoet aan de toets voor een functionaliteit`, () => {
    const dir = path.join(DIR, manifest.id);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'functionaliteit.json'), 'utf8'));
    // 1, 7, 8, 11: beschrijving met use case, data, checks en beheer.
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    for (const section of README_SECTIONS) assert.ok(readme.includes(section), `README mist ${section}`);
    // 8: antwoorden op alle toetsvragen uit docs/toetsvragen.md, met hetzelfde nummer en niet leeg.
    const toets = readme.split('\n## Toets\n')[1];
    assert.ok(toets, 'README mist ## Toets');
    const body = toets.split(/\n## /)[0];
    for (let number = 1; number <= TOETSVRAGEN; number += 1) {
      assert.match(body, new RegExp(`^${number}\\. \\S.{10,}`, 'm'), `toetsvraag ${number} is niet beantwoord`);
    }
    // 2: verzonnen testgegevens, herkenbaar als zodanig.
    assert.ok(Array.isArray(raw.testgegevens) && raw.testgegevens.length, 'testgegevens ontbreken');
    for (const file of raw.testgegevens) {
      assert.ok(fs.readFileSync(path.join(root, file), 'utf8').includes('VERZONNEN'), `${file} is niet als verzonnen gemarkeerd`);
    }
    // 3: een eigen test.
    assert.ok(Array.isArray(raw.tests) && raw.tests.length, 'tests ontbreken');
    for (const file of raw.tests) assert.ok(fs.existsSync(path.join(root, file)), `${file} bestaat niet`);
    // 4: standaard uit (validateManifest dwingt dit af).
    assert.equal(manifest.standaard, 'uit');
    // 5 en 6: alleen bestaande onderdelen; workflows, apps, profielen en API's bestaan echt.
    for (const id of manifest.workflows) assert.ok(known.has(id), `workflow ${id} bestaat niet`);
    for (const id of manifest.apps) assert.ok(apps.includes(id), `app ${id} bestaat niet`);
    for (const profile of manifest.profielen) assert.match(compose, new RegExp(`[\\[ ,-]${profile}[\\], \\n]`), `profiel ${profile} bestaat niet`);
    for (const prefix of manifest.api) assert.ok(sources.includes(`'${prefix}`) || sources.includes(`"${prefix}`), `API ${prefix} bestaat niet`);
    // 7: waar de data heen gaat.
    assert.ok(typeof manifest.data.taalmodel === 'string' && manifest.data.taalmodel, 'data.taalmodel ontbreekt');
    // 9: geen geheimen, en geen code: een pakket bevat alleen beschrijving en
    // testgegevens. Code hoort in de gewone mappen, met review en tests.
    for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const name = path.relative(dir, path.join(entry.parentPath || entry.path, entry.name));
      assert.match(name, /\.(json|md|txt|csv)$/, `${name}: alleen .json, .md, .txt en .csv horen in een functionaliteit`);
      assert.doesNotMatch(fs.readFileSync(path.join(dir, name), 'utf8'), SECRET, `${name} lijkt een geheim te bevatten`);
    }
    // 12: eigen versie en changelog.
    assert.ok(fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8').includes(`## ${manifest.versie}`), 'CHANGELOG.md noemt de versie niet');
  });

  test(`${manifest.id}: uit betekent dat n8n-bootstrap de workflows niet publiceert en de orkestrator de tools niet aanbiedt`, async () => {
    const others = MANIFESTS.map((item) => item.id).filter((id) => id !== manifest.id);
    bootstrap.resetAdminDisabledWorkflows();
    const env = { GOVCHAT_FUNCTIONALITEITEN_DIR: DIR, GOVCHAT_FUNCTIONALITEITEN: others.join(',') };
    try {
      assert.equal(await bootstrap.applyFunctionaliteiten(env, null), 'environment');
      const disabled = bootstrap.disabledWorkflowIds(env);
      for (const id of manifest.workflows) assert.ok(disabled.includes(id), `${id} wordt nog gepubliceerd`);
      const orchestrator = JSON.parse(fs.readFileSync(path.join(root, 'agents/n8n/workflows/algemeen/orchestrator-litellm.json'), 'utf8'));
      const result = bootstrap.removeToolsForDisabledWorkflows(orchestrator, env);
      const workflow = Array.isArray(result) ? result[0] : result;
      const targets = workflow.nodes.map((node) => node.parameters && node.parameters.workflowId)
        .map((ref) => (ref && typeof ref === 'object' ? ref.value : ref));
      for (const id of manifest.workflows) assert.ok(!targets.includes(id), `orkestrator biedt nog een tool voor ${id} aan`);
    } finally {
      bootstrap.resetAdminDisabledWorkflows();
    }
  });
}

test('bootstrap: zonder keuze staat alles aan, zoals voorheen', async () => {
  bootstrap.resetAdminDisabledWorkflows();
  try {
    await bootstrap.applyFunctionaliteiten({ GOVCHAT_FUNCTIONALITEITEN_DIR: DIR }, null);
    assert.deepEqual(bootstrap.disabledWorkflowIds({}), []);
    await bootstrap.applyFunctionaliteiten({ GOVCHAT_FUNCTIONALITEITEN_DIR: path.join(DIR, 'bestaat-niet'), GOVCHAT_FUNCTIONALITEITEN: '' }, null);
    assert.deepEqual(bootstrap.disabledWorkflowIds({}), []);
  } finally {
    bootstrap.resetAdminDisabledWorkflows();
  }
});

test('bootstrap: de keuze in GovChat Admin wint, een kapotte keuze stopt de herlaad', async () => {
  const env = { GOVCHAT_FUNCTIONALITEITEN_DIR: DIR, CRAWLER_ADMIN_BASE_URL: 'http://admin', CRAWLER_INTERNAL_TOKEN: 't' };
  const reply = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  bootstrap.resetAdminDisabledWorkflows();
  try {
    assert.equal(await bootstrap.applyFunctionaliteiten(env, reply(200, { aan: ['vertaler'], source: 'admin' })), 'admin');
    assert.ok(bootstrap.disabledWorkflowIds({}).includes('govchat-versimpelaar-b1-litellm'));
    assert.equal(await bootstrap.applyFunctionaliteiten(env, reply(404, {})), 'environment');
    assert.deepEqual(bootstrap.disabledWorkflowIds({}), []);
    await assert.rejects(bootstrap.applyFunctionaliteiten(env, reply(503, {})), /herstel de keuze/);
    await assert.rejects(bootstrap.applyFunctionaliteiten(env, reply(200, { aan: 'x', source: 'admin' })), /Onverwacht/);
    assert.equal(await bootstrap.applyFunctionaliteiten(env, async () => { throw new Error('weg'); }), 'environment');
  } finally {
    bootstrap.resetAdminDisabledWorkflows();
  }
});
