'use strict';
// The orchestrator points to the Anonimiseren app, and only when that app is switched on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { ANONIMISEREN_HINT, withAppHints } = require('../../services/admin-overlay/admin/lib/orchestrator-app-hints');
const { registerPromptRoutes } = require('../../services/admin-overlay/admin/lib/orchestrator-prompt-routes');
const { createPromptStore, DEFAULT_PROMPT, MAX_PROMPT_LENGTH } = require('../../services/admin-overlay/admin/lib/orchestrator-prompt');
const { createAnonimiserenSettings } = require('../../services/admin-overlay/admin/lib/anonimiseren-settings');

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
