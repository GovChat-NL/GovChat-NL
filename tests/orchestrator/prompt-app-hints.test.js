'use strict';
// The orchestrator points to the Anonimiseren app, and only when that app is switched on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createVergelijkenSettings } = require('../../services/admin-overlay/admin/lib/vergelijken-settings');
const { ANONIMISEREN_HINT, VERTALER_HINT, ALT_TEKSTEN_HINT, VERGELIJKEN_HINT, withAppHints } = require('../../services/admin-overlay/admin/lib/orchestrator-app-hints');
const { registerPromptRoutes } = require('../../services/admin-overlay/admin/lib/orchestrator-prompt-routes');
const { createPromptStore, DEFAULT_PROMPT, MAX_PROMPT_LENGTH } = require('../../services/admin-overlay/admin/lib/orchestrator-prompt');
const { createAnonimiserenSettings } = require('../../services/admin-overlay/admin/lib/anonimiseren-settings');
const { createVertalerSettings } = require('../../services/admin-overlay/admin/lib/vertaler-settings');
const { createAltTekstenSettings } = require('../../services/admin-overlay/admin/lib/alt-teksten-settings');

test('the pointer names the app, its link and what the orchestrator must not do itself', () => {
  assert.match(ANONIMISEREN_HINT, /\[Anonimiseren\]\(\/anonimiseren\/\)/);
  assert.match(ANONIMISEREN_HINT, /Apps → Anonimiseren/);
  assert.match(ANONIMISEREN_HINT, /Lak of anonimiseer zelf geen document in de chat/);
  assert.equal(withAppHints('Prompt.'), 'Prompt.');
  assert.equal(withAppHints('Prompt.', { anonimiseren: false }), 'Prompt.');
  assert.equal(withAppHints('Prompt.', { anonimiseren: true }), `Prompt.\n\n${ANONIMISEREN_HINT}`);
  assert.ok(ANONIMISEREN_HINT.length < 1200, 'short enough to leave the master prompt its room');
  assert.ok(MAX_PROMPT_LENGTH > 0);
});

async function serve(t, env) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-hints-'));
  const settings = createAnonimiserenSettings({ dataDir, env });
  const app = express(); app.use(express.json());
  registerPromptRoutes(app, {
    store: createPromptStore({ dataDir, publishDir: path.join(dataDir, 'publish'), env: {} }),
    isAuthenticated: () => true, token: 'synthetic-token', extractToken: req => (req.get('authorization') || '').replace(/^Bearer /, ''),
    appHints: () => { const current = settings.current(); return { anonimiseren: current.enabled === true && current.orchestratorHint === true }; },
  });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (route, headers = {}) => (await fetch(base + route, { headers })).json();
  return { settings, runtime: () => get('/api/internal/orchestrator/prompt', { authorization: 'Bearer synthetic-token' }), admin: () => get('/api/orchestrator/prompt'), base };
}

test('the model gets the pointer only when the app is on and the setting allows it', async t => {
  const off = await serve(t, {});
  assert.equal((await off.runtime()).prompt, DEFAULT_PROMPT, 'app off: no pointer to a page that is not there');
  const on = await serve(t, { ANONIMISEREN_ENABLED: 'true' });
  assert.equal((await on.runtime()).prompt, `${DEFAULT_PROMPT}\n\n${ANONIMISEREN_HINT}`);
  assert.equal((await on.admin()).prompt, DEFAULT_PROMPT, 'the editor shows the master prompt of the organisation, without additions');
  const silent = await serve(t, { ANONIMISEREN_ENABLED: 'true', ANONIMISEREN_ORCHESTRATOR_HINT: 'false' });
  assert.equal((await silent.runtime()).prompt, DEFAULT_PROMPT);
  // The admin panel wins over the environment, and works from the next request.
  silent.settings.save({ orchestratorHint: true });
  assert.ok((await silent.runtime()).prompt.endsWith(ANONIMISEREN_HINT));
  on.settings.save({ enabled: false });
  assert.equal((await on.runtime()).prompt, DEFAULT_PROMPT);
});

test('an organisation prompt of its own gets the pointer too, and the internal route stays closed without the token', async t => {
  const { runtime, base } = await serve(t, { ANONIMISEREN_ENABLED: 'true' });
  const saved = await fetch(base + '/api/orchestrator/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'Eigen prompt van de organisatie.' }) });
  assert.equal(saved.status, 200);
  assert.equal((await runtime()).prompt, `Eigen prompt van de organisatie.\n\n${ANONIMISEREN_HINT}`);
  assert.equal((await fetch(base + '/api/internal/orchestrator/prompt')).status, 401);
});

test('the pointer to the Vertaler is for documents and long texts; short texts stay in the chat', () => {
  assert.match(VERTALER_HINT, /\[Vertaler\]\(\/vertaler\/\)/);
  assert.match(VERTALER_HINT, /Apps → Vertaler/);
  assert.match(VERTALER_HINT, /korte tekst die in de chat staat vertaal je gewoon zelf/);
  assert.ok(VERTALER_HINT.length < 1200);
  assert.equal(withAppHints('Prompt.', { vertaler: true }), `Prompt.\n\n${VERTALER_HINT}`);
  assert.equal(withAppHints('Prompt.', { anonimiseren: true, vertaler: true }), `Prompt.\n\n${ANONIMISEREN_HINT}\n\n${VERTALER_HINT}`);
  assert.equal(withAppHints('Prompt.', { anonimiseren: false, vertaler: false }), 'Prompt.');
});

test('the Vertaler pointer follows the app and its own setting, with the admin panel winning over the environment', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertaler-hint-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hint = settings => { const current = settings.current(); return current.enabled === true && current.orchestratorHint === true; };
  assert.equal(hint(createVertalerSettings({ dataDir: path.join(dataDir, 'a'), env: {} })), true, 'on by default, like the app itself');
  assert.equal(hint(createVertalerSettings({ dataDir: path.join(dataDir, 'b'), env: { VERTALER_ENABLED: 'false' } })), false, 'app off: no pointer');
  const silent = createVertalerSettings({ dataDir: path.join(dataDir, 'c'), env: { VERTALER_ORCHESTRATOR_HINT: 'false' } });
  assert.equal(hint(silent), false);
  silent.save({ orchestratorHint: true });
  assert.equal(hint(silent), true);
  const server = fs.readFileSync(path.join(__dirname, '../../services/admin-overlay/admin/server.js'), 'utf8');
  assert.match(server, /vertaler: vertaler\.enabled === true && vertaler\.orchestratorHint === true/);
});

test('a pointer never pushes the prompt over the limit of the orchestrator workflow', () => {
  const { MAX_MODEL_PROMPT_LENGTH } = require('../../services/admin-overlay/admin/lib/orchestrator-app-hints');
  assert.equal(MAX_MODEL_PROMPT_LENGTH, MAX_PROMPT_LENGTH, 'the same limit as the stored master prompt');
  const workflow = fs.readFileSync(path.join(__dirname, '../../scripts/orchestrator-common-prompt.js'), 'utf8');
  assert.ok(workflow.includes(`organizationPrompt.length > ${MAX_MODEL_PROMPT_LENGTH}`), 'the workflow refuses a longer prompt');
  const full = 'x'.repeat(MAX_PROMPT_LENGTH);
  assert.equal(withAppHints(full, { anonimiseren: true, vertaler: true }), full, 'a full master prompt stays as it is');
  const roomForOne = 'x'.repeat(MAX_PROMPT_LENGTH - VERTALER_HINT.length - 2);
  assert.equal(withAppHints(roomForOne, { anonimiseren: true, vertaler: true }), `${roomForOne}\n\n${VERTALER_HINT}`, 'what fits is still added');
  assert.ok(withAppHints('x'.repeat(MAX_PROMPT_LENGTH - 2000), { anonimiseren: true, vertaler: true }).length <= MAX_PROMPT_LENGTH);
});

test('the pointer to Alt-teksten is for documents and series of pictures; questions about alt texts stay in the chat', t => {
  assert.match(ALT_TEKSTEN_HINT, /\[Alt-teksten\]\(\/alt-teksten\/\)/);
  assert.match(ALT_TEKSTEN_HINT, /Apps → Alt-teksten/);
  assert.match(ALT_TEKSTEN_HINT, /beantwoord je gewoon zelf/);
  assert.ok(ALT_TEKSTEN_HINT.length < 1200);
  assert.equal(withAppHints('Prompt.', { altTeksten: true }), `Prompt.\n\n${ALT_TEKSTEN_HINT}`);
  assert.equal(withAppHints('Prompt.', { anonimiseren: true, vertaler: true, altTeksten: true }), `Prompt.\n\n${ANONIMISEREN_HINT}\n\n${VERTALER_HINT}\n\n${ALT_TEKSTEN_HINT}`);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alt-teksten-hint-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hint = settings => { const current = settings.current(); return current.enabled === true && current.orchestratorHint === true; };
  assert.equal(hint(createAltTekstenSettings({ dataDir: path.join(dataDir, 'a'), env: {} })), false, 'off by default, like the app itself');
  const on = createAltTekstenSettings({ dataDir: path.join(dataDir, 'b'), env: { ALT_TEKSTEN_ENABLED: 'true' } });
  assert.equal(hint(on), true);
  on.save({ orchestratorHint: false });
  assert.equal(hint(on), false, 'the admin panel wins over the environment');
  const server = fs.readFileSync(path.join(__dirname, '../../services/admin-overlay/admin/server.js'), 'utf8');
  assert.match(server, /altTeksten: altTeksten\.enabled === true && altTeksten\.orchestratorHint === true/);
});

test('the pointer to Vergelijken is for two versions of a document; short texts stay in the chat', t => {
  assert.match(VERGELIJKEN_HINT, /\[Vergelijken\]\(\/vergelijken\/\)/);
  assert.match(VERGELIJKEN_HINT, /Apps → Vergelijken/);
  assert.match(VERGELIJKEN_HINT, /was-wordt-tabel/);
  assert.match(VERGELIJKEN_HINT, /mag je gewoon zelf vergelijken/);
  assert.ok(VERGELIJKEN_HINT.length < 1200);
  assert.equal(withAppHints('Prompt.', { vergelijken: true }), `Prompt.\n\n${VERGELIJKEN_HINT}`);
  assert.equal(withAppHints('Prompt.', { vergelijken: false }), 'Prompt.');
  assert.equal(withAppHints('Prompt.', { anonimiseren: true, vertaler: true, altTeksten: true, vergelijken: true }), `Prompt.\n\n${ANONIMISEREN_HINT}\n\n${VERTALER_HINT}\n\n${ALT_TEKSTEN_HINT}\n\n${VERGELIJKEN_HINT}`);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vergelijken-hint-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hint = settings => { const current = settings.current(); return current.enabled === true && current.orchestratorHint === true; };
  const settings = createVergelijkenSettings({ dataDir: path.join(dataDir, 'a'), env: {} });
  assert.equal(hint(settings), true, 'on by default, like the app itself');
  settings.save({ orchestratorHint: false });
  assert.equal(hint(settings), false, 'the admin panel wins');
  assert.equal(hint(createVergelijkenSettings({ dataDir: path.join(dataDir, 'b'), env: { VERGELIJKEN_ENABLED: 'false' } })), false, 'no pointer to an app that is off');
  const server = fs.readFileSync(path.join(__dirname, '../../services/admin-overlay/admin/server.js'), 'utf8');
  assert.match(server, /vergelijken: vergelijken\.enabled === true && vergelijken\.orchestratorHint === true/);
});
