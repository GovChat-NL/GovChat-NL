'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const { syncAppsDefaults, markAppsCustomized, clearAppsCustomized } = require(path.join(root, 'services/admin-overlay/admin/lib/apps-defaults.js'));

const app = (id, extra = {}) => ({ id, name: id, target: 'navigate', url: `/${id}/`, ...extra });

function setup(defaults) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-defaults-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir);
  const defaultsFile = path.join(dir, 'defaults-apps.json');
  const writeDefaults = value => fs.writeFileSync(defaultsFile, JSON.stringify(value));
  writeDefaults(defaults);
  const stored = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'apps.json'), 'utf8'));
  // What the Apps editor does on save: write the file, then mark it.
  const save = value => {
    fs.writeFileSync(path.join(dataDir, 'apps.json'), JSON.stringify(value));
    markAppsCustomized({ dataDir, defaultsFile, stored: value });
  };
  return { dataDir, defaultsFile, writeDefaults, stored, save, sync: () => syncAppsDefaults({ dataDir, defaultsFile }) };
}

test('an installation that never saved the editor follows the defaults on every start', () => {
  const t = setup({ title: 'Apps', apps: [app('chat')] });
  assert.equal(t.sync(), 'defaults');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat']);
  // An older volume with a stale entry and no marker is replaced as before.
  fs.writeFileSync(path.join(t.dataDir, 'apps.json'), JSON.stringify({ apps: [app('chat', { url: 'https://old.example/webhook' })] }));
  t.writeDefaults({ title: 'Apps', apps: [app('chat'), app('vertaler')] });
  assert.equal(t.sync(), 'defaults');
  assert.deepEqual(t.stored().apps.map(a => a.url), ['/chat/', '/vertaler/']);
});

test('what an administrator saved in the editor survives a restart', () => {
  const t = setup({ title: 'Apps', landing: { enabled: true, apps: ['chat', 'vertaler'] }, apps: [app('chat'), app('vertaler')] });
  t.sync();
  const saved = { title: 'Onze apps', landing: { enabled: true, title: 'Welkom', apps: ['chat'] }, apps: [app('chat', { description: 'Eigen tekst' })] };
  t.save(saved);
  assert.equal(t.sync(), 'kept');
  assert.deepEqual(t.stored(), saved);
  // The removed Vertaler does not come back, also not after another restart.
  assert.equal(t.sync(), 'kept');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat']);
});

test('an app that a later release adds is appended once, also to the start page', () => {
  const t = setup({ apps: [app('chat')], landing: { enabled: true, apps: ['chat'] } });
  t.sync();
  t.save({ title: 'Onze apps', landing: { enabled: true, apps: ['chat'] }, apps: [app('chat', { name: 'Vraag het' })] });
  t.writeDefaults({ apps: [app('chat'), app('vertaler'), app('afbeelding', { target: 'imagegen' })], landing: { enabled: true, apps: ['chat', 'vertaler'] } });
  assert.equal(t.sync(), 'merged');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat', 'vertaler', 'afbeelding']);
  assert.equal(t.stored().apps[0].name, 'Vraag het');
  assert.deepEqual(t.stored().landing.apps, ['chat', 'vertaler']);
  // The administrator removes the new app again; it stays away.
  t.save({ ...t.stored(), apps: t.stored().apps.filter(a => a.id !== 'vertaler'), landing: { enabled: true, apps: ['chat'] } });
  assert.equal(t.sync(), 'kept');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat', 'afbeelding']);
});

test('a damaged saved file or a reset falls back to the defaults', () => {
  const t = setup({ apps: [app('chat')] });
  t.sync();
  t.save({ apps: [app('eigen')] });
  fs.writeFileSync(path.join(t.dataDir, 'apps.json'), '{ niet af');
  assert.equal(t.sync(), 'defaults');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat']);

  t.save({ apps: [app('eigen')] });
  clearAppsCustomized({ dataDir: t.dataDir });
  assert.equal(t.sync(), 'defaults');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['chat']);
  clearAppsCustomized({ dataDir: t.dataDir });
});

test('missing defaults leave the stored file alone', () => {
  const t = setup({ apps: [app('chat')] });
  t.save({ apps: [app('eigen')] });
  fs.rmSync(t.defaultsFile);
  assert.equal(t.sync(), 'missing');
  assert.deepEqual(t.stored().apps.map(a => a.id), ['eigen']);
});

test('the admin server uses this at startup, on save and on reset, and never publishes the marker', () => {
  const server = fs.readFileSync(path.join(root, 'services/admin-overlay/admin/server.js'), 'utf8');
  assert.doesNotMatch(server, /copyFileSync\(appsSource/);
  assert.match(server, /syncAppsDefaults\(\{ dataDir: DATA_DIR, defaultsFile: APPS_DEFAULTS_FILE, env: process\.env \}\)/);
  assert.match(server, /writeJSON\("apps\.json", stored\);\s*markAppsCustomized\(/);
  assert.match(server, /app\.post\("\/api\/config\/apps\/reset", requireAuth/);
  assert.doesNotMatch(server, /publishFile\("apps-customized\.json"/);
  const editor = fs.readFileSync(path.join(root, 'services/admin-overlay/admin/views/apps-editor.html'), 'utf8');
  assert.match(editor, /api\/config\/apps\/reset/);
});

const { normalizeLanding, applyLandingEnv } = require(path.join(root, 'services/admin-overlay/admin/lib/apps-defaults.js'));

test('a saved start page keeps only real tiles, single-line texts and a real boolean', () => {
  const config = { apps: [app('start'), app('chat'), app('vertaler'), app('afbeelding', { target: 'imagegen' }), app('leeg', { url: '' })],
    landing: { enabled: 'nee', title: '  Welkom\n<b>bij</b>   ons  ', subtitle: 'x'.repeat(400), apps: ['vertaler', 'start', 'afbeelding', 'leeg', 'bestaat-niet', 'vertaler', 'chat'], extra: 'weg' } };
  const { landing } = normalizeLanding(config);
  assert.deepEqual(landing.apps, ['vertaler', 'chat']);
  assert.equal(landing.enabled, true);
  assert.equal(landing.title, 'Welkom <b>bij</b> ons');
  assert.equal(landing.subtitle.length, 160);
  assert.deepEqual(Object.keys(landing).sort(), ['actionLists', 'apps', 'documents', 'enabled', 'greeting', 'prompt', 'recent', 'savedPrompts', 'subtitle', 'suggestions', 'title', 'tools', 'topics', 'topicsPrompt']);
  // A start page saved before the question field existed gets it switched on, without examples.
  assert.deepEqual([landing.prompt, landing.recent, landing.suggestions], [true, true, []]);
  assert.equal(landing.savedPrompts, false, 'saved prompts stay off until an administrator switches them on');
  assert.equal(normalizeLanding({ apps: [app('chat')], landing: { enabled: false, apps: ['chat'] } }).landing.enabled, false);
  // No "landing" stays no "landing"; other fields are untouched.
  const plain = { title: 'Apps', apps: [app('chat')] };
  assert.deepEqual(normalizeLanding(plain), plain);
});

test('GOVCHAT_START_* set the defaults of the start page and a saved editor wins', () => {
  const defaults = { apps: [app('start'), app('chat'), app('vertaler')], landing: { enabled: true, title: 'Welkom bij GovChat-NL', subtitle: 'Kies.', apps: ['chat', 'vertaler'] } };
  assert.equal(applyLandingEnv(defaults, {}), defaults);
  assert.equal(applyLandingEnv(defaults, { GOVCHAT_START_ENABLED: 'misschien', GOVCHAT_START_TITLE: '  ' }), defaults);
  const changed = applyLandingEnv(defaults, { GOVCHAT_START_ENABLED: 'FALSE', GOVCHAT_START_TITLE: 'Welkom bij de gemeente', GOVCHAT_START_SUBTITLE: 'Waar wil je mee beginnen?' });
  assert.deepEqual(changed.landing, { enabled: false, title: 'Welkom bij de gemeente', subtitle: 'Waar wil je mee beginnen?', apps: ['chat', 'vertaler'] });
  // Defaults without a start page get one with every page app as a tile.
  assert.deepEqual(applyLandingEnv({ apps: [app('start'), app('chat'), app('x', { target: 'blank' })] }, { GOVCHAT_START_ENABLED: 'true' }).landing, { enabled: true, title: '', subtitle: '', apps: ['chat'] });

  const t = setup(defaults);
  const env = { GOVCHAT_START_TITLE: 'Welkom bij de gemeente' };
  const sync = () => syncAppsDefaults({ dataDir: t.dataDir, defaultsFile: t.defaultsFile, env });
  assert.equal(sync(), 'defaults');
  assert.equal(t.stored().landing.title, 'Welkom bij de gemeente');
  assert.equal(t.stored().landing.subtitle, 'Kies.');
  t.save({ ...t.stored(), landing: { enabled: true, title: 'Eigen titel', subtitle: '', apps: ['vertaler'] } });
  assert.equal(sync(), 'kept');
  assert.equal(t.stored().landing.title, 'Eigen titel');
});

test('the question field, its examples and recent work are stored as booleans and a short list of plain lines', () => {
  const config = { apps: [app('chat')], landing: { apps: ['chat'], prompt: false, recent: 0,
    suggestions: ['  Schrijf een e-mail\nover  ', '', 42, 'Schrijf een e-mail over', 'y'.repeat(200), 'c', 'd', 'e', 'f', 'g'] } };
  const { landing } = normalizeLanding(config);
  assert.equal(landing.prompt, false);
  assert.equal(landing.recent, true, 'only a real false switches a block off');
  assert.deepEqual(landing.suggestions, ['Schrijf een e-mail over', 'y'.repeat(80), 'c', 'd', 'e', 'f']);
  assert.deepEqual(normalizeLanding({ apps: [app('chat')], landing: { suggestions: 'geen lijst' } }).landing.suggestions, []);
});

test('GOVCHAT_START_PROMPT_ENABLED, _SUGGESTIONS and _RECENT_ENABLED set the defaults of the new blocks', () => {
  const defaults = { apps: [app('chat')], landing: { enabled: true, title: 'Welkom', subtitle: '', prompt: true, suggestions: ['Standaard'], recent: true, apps: ['chat'] } };
  assert.equal(applyLandingEnv(defaults, { GOVCHAT_START_PROMPT_ENABLED: 'ja', GOVCHAT_START_SUGGESTIONS: ' | ', GOVCHAT_START_RECENT_ENABLED: '' }), defaults);
  const changed = applyLandingEnv(defaults, { GOVCHAT_START_PROMPT_ENABLED: 'false', GOVCHAT_START_SUGGESTIONS: 'Vat samen: | Schrijf een brief over |', GOVCHAT_START_RECENT_ENABLED: 'False' });
  assert.deepEqual(changed.landing, { enabled: true, title: 'Welkom', subtitle: '', prompt: false, suggestions: ['Vat samen:', 'Schrijf een brief over'], recent: false, apps: ['chat'] });
  assert.deepEqual(defaults.landing.suggestions, ['Standaard'], 'the defaults themselves are not changed');

  const t = setup(defaults);
  const sync = () => syncAppsDefaults({ dataDir: t.dataDir, defaultsFile: t.defaultsFile, env: { GOVCHAT_START_RECENT_ENABLED: 'false' } });
  assert.equal(sync(), 'defaults');
  assert.equal(t.stored().landing.recent, false);
  t.save({ ...t.stored(), landing: { ...t.stored().landing, recent: true } });
  assert.equal(sync(), 'kept');
  assert.equal(t.stored().landing.recent, true, 'what the administrator saved wins over the environment');
});

test('saved prompts are off by default and switched on by the editor or GOVCHAT_START_SAVED_PROMPTS_ENABLED', () => {
  const base = { apps: [app('chat')], landing: { apps: ['chat'] } };
  assert.equal(normalizeLanding(base).landing.savedPrompts, false);
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], savedPrompts: 'true' } }).landing.savedPrompts, false, 'only a real true switches it on');
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], savedPrompts: true } }).landing.savedPrompts, true);
  assert.equal(applyLandingEnv(base, { GOVCHAT_START_SAVED_PROMPTS_ENABLED: 'aan' }), base);
  assert.equal(applyLandingEnv(base, { GOVCHAT_START_SAVED_PROMPTS_ENABLED: 'true' }).landing.savedPrompts, true);
  const shipped = JSON.parse(fs.readFileSync(path.join(root, 'overlay/defaults/apps.json'), 'utf8'));
  assert.equal(shipped.landing.savedPrompts, false);
});

test('the document block is off by default and switched on by the editor or GOVCHAT_START_DOCUMENTS_ENABLED', () => {
  const base = { apps: [app('chat')], landing: { apps: ['chat'] } };
  assert.equal(normalizeLanding(base).landing.documents, false);
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], documents: 'true' } }).landing.documents, false, 'only a real true switches it on');
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], documents: true } }).landing.documents, true);
  assert.equal(applyLandingEnv(base, { GOVCHAT_START_DOCUMENTS_ENABLED: 'ja' }), base);
  assert.equal(applyLandingEnv(base, { GOVCHAT_START_DOCUMENTS_ENABLED: 'true' }).landing.documents, true);
  const shipped = JSON.parse(fs.readFileSync(path.join(root, 'overlay/defaults/apps.json'), 'utf8'));
  assert.equal(shipped.landing.documents, false);
  const editor = fs.readFileSync(path.join(root, 'services/admin-overlay/admin/views/apps-editor.html'), 'utf8');
  assert.match(editor, /landing\.documents = document\.getElementById\("landing-documents"\)\.checked;/);
});

test('followed topics are off by default; their question needs a place for the topic', () => {
  const base = { apps: [app('chat')], landing: { apps: ['chat'] } };
  const plain = normalizeLanding(base).landing;
  assert.deepEqual([plain.topics, plain.topicsPrompt], [false, '']);
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], topics: 1 } }).landing.topics, false, 'only a real true switches it on');
  const saved = normalizeLanding({ ...base, landing: { apps: ['chat'], topics: true, topicsPrompt: '  Wat speelt er\nrond {onderwerp}?  ' } }).landing;
  assert.deepEqual([saved.topics, saved.topicsPrompt], [true, 'Wat speelt er rond {onderwerp}?']);
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], topicsPrompt: 'Zonder plek' } }).landing.topicsPrompt, '');
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], topicsPrompt: 'x'.repeat(295) + '{onderwerp}' } }).landing.topicsPrompt, '', 'a cut-off placeholder does not count');
  assert.equal(applyLandingEnv(base, { GOVCHAT_START_TOPICS_ENABLED: 'ja', GOVCHAT_START_TOPICS_PROMPT: 'Zonder plek' }), base);
  const fromEnv = applyLandingEnv(base, { GOVCHAT_START_TOPICS_ENABLED: 'true', GOVCHAT_START_TOPICS_PROMPT: 'Nieuws over {onderwerp}?' }).landing;
  assert.deepEqual([fromEnv.topics, fromEnv.topicsPrompt], [true, 'Nieuws over {onderwerp}?']);
  const shipped = JSON.parse(fs.readFileSync(path.join(root, 'overlay/defaults/apps.json'), 'utf8'));
  assert.deepEqual([shipped.landing.topics, shipped.landing.topicsPrompt], [false, '']);
  const editor = fs.readFileSync(path.join(root, 'services/admin-overlay/admin/views/apps-editor.html'), 'utf8');
  assert.match(editor, /landing\.topics = document\.getElementById\("landing-topics"\)\.checked;/);
  assert.match(editor, /landing\.topicsPrompt = document\.getElementById\("landing-topics-prompt"\)\.value\.trim\(\);/);
});

test('action lists are off by default and switched on by the editor or GOVCHAT_START_ACTION_LISTS_ENABLED', () => {
  const base = { apps: [app('chat')], landing: { apps: ['chat'] } };
  assert.equal(normalizeLanding(base).landing.actionLists, false);
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], actionLists: 'true' } }).landing.actionLists, false, 'only a real true switches it on');
  assert.equal(normalizeLanding({ ...base, landing: { apps: ['chat'], actionLists: true } }).landing.actionLists, true);
  assert.equal(applyLandingEnv(base, { GOVCHAT_START_ACTION_LISTS_ENABLED: 'ja' }), base);
  assert.equal(applyLandingEnv(base, { GOVCHAT_START_ACTION_LISTS_ENABLED: 'true' }).landing.actionLists, true);
  const shipped = JSON.parse(fs.readFileSync(path.join(root, 'overlay/defaults/apps.json'), 'utf8'));
  assert.equal(shipped.landing.actionLists, false);
  const editor = fs.readFileSync(path.join(root, 'services/admin-overlay/admin/views/apps-editor.html'), 'utf8');
  assert.match(editor, /landing\.actionLists = document\.getElementById\("landing-action-lists"\)\.checked;/);
});

test('the admin server validates the start page on save and passes the environment on', () => {
  const server = fs.readFileSync(path.join(root, 'services/admin-overlay/admin/server.js'), 'utf8');
  assert.match(server, /const stored = normalizeLanding\(sanitizeAppsConfig\(req\.body\)\);\s*writeJSON\("apps\.json", stored\);/);
  assert.equal(server.match(/syncAppsDefaults\(\{ dataDir: DATA_DIR, defaultsFile: APPS_DEFAULTS_FILE, env: process\.env \}\)/g).length, 2);
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  for (const name of ['GOVCHAT_START_ENABLED', 'GOVCHAT_START_TITLE', 'GOVCHAT_START_SUBTITLE', 'GOVCHAT_START_PROMPT_ENABLED', 'GOVCHAT_START_SUGGESTIONS', 'GOVCHAT_START_RECENT_ENABLED', 'GOVCHAT_START_SAVED_PROMPTS_ENABLED', 'GOVCHAT_START_DOCUMENTS_ENABLED', 'GOVCHAT_START_TOPICS_ENABLED', 'GOVCHAT_START_TOPICS_PROMPT', 'GOVCHAT_START_ACTION_LISTS_ENABLED']) {
    assert.match(compose, new RegExp(`- ${name}=\\$\\{${name}:-\\}`));
    assert.match(example, new RegExp(`^${name}=''$`, 'm'));
  }
});

test('the greeting is on by default and switched off by the editor or GOVCHAT_START_GREETING_ENABLED', () => {
  const config = { apps: [app('chat')], landing: { apps: ['chat'] } };
  assert.equal(normalizeLanding(config).landing.greeting, true);
  assert.equal(normalizeLanding({ ...config, landing: { ...config.landing, greeting: 'nee' } }).landing.greeting, true, 'only a real false switches it off');
  assert.equal(normalizeLanding({ ...config, landing: { ...config.landing, greeting: false } }).landing.greeting, false);
  const defaults = { apps: [app('chat')], landing: { enabled: true, title: 'Welkom', subtitle: '', apps: ['chat'] } };
  assert.equal(applyLandingEnv(defaults, { GOVCHAT_START_GREETING_ENABLED: 'misschien' }), defaults);
  assert.equal(applyLandingEnv(defaults, { GOVCHAT_START_GREETING_ENABLED: 'false' }).landing.greeting, false);
});

test('the tools block is on by default and switched off by the editor or GOVCHAT_START_TOOLS_ENABLED', () => {
  const config = { apps: [app('chat')], landing: { apps: ['chat'] } };
  assert.equal(normalizeLanding(config).landing.tools, true);
  assert.equal(normalizeLanding({ ...config, landing: { ...config.landing, tools: false } }).landing.tools, false);
  const defaults = { apps: [app('chat')], landing: { enabled: true, title: 'Welkom', subtitle: '', apps: ['chat'] } };
  assert.equal(applyLandingEnv(defaults, { GOVCHAT_START_TOOLS_ENABLED: 'ja' }), defaults);
  assert.equal(applyLandingEnv(defaults, { GOVCHAT_START_TOOLS_ENABLED: 'false' }).landing.tools, false);
});

test('a list without a start page gets the default start page, also after the editor was saved', () => {
  const pages = [app('start'), app('chat'), app('versimpelaar'), app('vertaler'), app('afbeelding', { target: 'imagegen' })];
  // An older defaults folder without "landing": the built-in start page, on.
  const t = setup({ title: 'Apps', apps: pages });
  assert.equal(t.sync(), 'defaults');
  assert.equal(t.stored().landing.enabled, true);
  assert.equal(t.stored().landing.title, 'Waarmee kan ik je helpen?');
  assert.deepEqual(t.stored().landing.apps, ['versimpelaar', 'vertaler']);

  // A file saved in the Apps editor before the start page existed gets the
  // start page of the defaults once; the rest of the saved file stays.
  const u = setup({ apps: pages, landing: { enabled: true, title: 'Uit de standaard', apps: ['vertaler', 'versimpelaar'] } });
  u.sync();
  u.save({ title: 'Onze apps', apps: pages.map(a => a.id === 'chat' ? { ...a, name: 'Vraag het' } : a) });
  assert.equal(u.sync(), 'landing');
  assert.equal(u.stored().title, 'Onze apps');
  assert.equal(u.stored().apps[1].name, 'Vraag het');
  assert.equal(u.stored().landing.title, 'Uit de standaard');
  assert.deepEqual(u.stored().landing.apps, ['vertaler', 'versimpelaar']);
  assert.equal(u.sync(), 'kept');

  // A start page the administrator switched off stays off.
  u.save({ ...u.stored(), landing: { ...u.stored().landing, enabled: false } });
  assert.equal(u.sync(), 'kept');
  assert.equal(u.stored().landing.enabled, false);
});

test('GOVCHAT_START_ENABLED=false keeps the start page off where it is added by default', () => {
  const pages = [app('chat'), app('vertaler')];
  const env = { GOVCHAT_START_ENABLED: 'false', GOVCHAT_START_TITLE: 'Welkom' };
  const t = setup({ apps: pages });
  assert.equal(syncAppsDefaults({ dataDir: t.dataDir, defaultsFile: t.defaultsFile, env }), 'defaults');
  assert.deepEqual([t.stored().landing.enabled, t.stored().landing.title, t.stored().landing.apps], [false, 'Welkom', ['vertaler']]);
  t.save({ apps: pages });
  assert.equal(syncAppsDefaults({ dataDir: t.dataDir, defaultsFile: t.defaultsFile, env }), 'landing');
  assert.equal(t.stored().landing.enabled, false);
});
