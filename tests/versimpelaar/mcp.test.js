// The Versimpelaar contract served as an MCP server: authentication, protocol
// messages, every tool, and that users never see each other's work.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createVersimpelaarService } = require('../../services/admin-overlay/admin/lib/versimpelaar-service');
const { registerVersimpelaarRoutes } = require('../../services/admin-overlay/admin/lib/versimpelaar-routes');
const { createVersimpelaarContract, validate } = require('../../services/admin-overlay/admin/lib/versimpelaar-contract');

const checks = { numbers: true, terminology: true, legal_references: true, factual_equivalence: true };

function setup(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'versimpelaar-mcp-'));
  const calls = [];
  const service = createVersimpelaarService({
    dataDir,
    env: { VERSIMPELAAR_WEBHOOK_TOKEN: 'synthetic-webhook', VERSIMPELAAR_MCP_TOKEN: 'synthetic-mcp-token', JWT_SECRET: 'a'.repeat(32), ...env },
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body); calls.push(body);
      const text = body.revision ? `${body.text} Kort.` : body.text;
      return Response.json({ ok: true, text, level: body.level, status: body.revision ? 'simplified' : 'unchanged', changes: body.revision ? ['Korter gemaakt'] : [], warnings: [], checks });
    },
  });
  const app = express();
  registerVersimpelaarRoutes(app, { service, publicBaseUrl: 'https://govchat.test', requireUser: (req, res) => res.status(401).end() });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { service.close(); server.closeAllConnections(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const url = () => `http://127.0.0.1:${server.address().port}/api/internal/versimpelaar/mcp`;
  const headers = (user = 'alice') => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer synthetic-mcp-token', 'x-govchat-user-id': user });
  let id = 0;
  const rpc = async (method, params, user = 'alice') => {
    const res = await fetch(url(), { method: 'POST', headers: headers(user), body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    assert.equal(res.status, 200); return res.json();
  };
  const tool = async (name, args, user) => (await rpc('tools/call', { name, arguments: args }, user)).result;
  return { service, server, url, headers, rpc, tool, calls, ready: new Promise(r => server.once('listening', r)) };
}

test('MCP endpoint needs its own token and a user', async t => {
  const s = setup(t); await s.ready;
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal((await fetch(s.url(), { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401);
  assert.equal((await fetch(s.url(), { method: 'POST', headers: { ...s.headers(), authorization: 'Bearer synthetic-webhook' }, body })).status, 401);
  assert.equal((await fetch(s.url(), { method: 'POST', headers: { ...s.headers(), 'x-govchat-user-id': '' }, body })).status, 401);
  assert.equal((await fetch(s.url(), { method: 'POST', headers: { ...s.headers(), 'x-govchat-user-id': '../alice' }, body })).status, 401);
  assert.equal((await fetch(s.url(), { method: 'GET', headers: s.headers() })).status, 405);
  assert.equal((await fetch(s.url(), { method: 'POST', headers: { ...s.headers(), 'mcp-protocol-version': '1999-01-01' }, body })).status, 400);
  assert.equal((await fetch(s.url(), { method: 'POST', headers: s.headers(), body: '{bad' })).status, 400);
  assert.equal((await fetch(s.url(), { method: 'POST', headers: s.headers(), body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }]) })).status, 400);
});

test('MCP is off without a token', async t => {
  const s = setup(t, { VERSIMPELAAR_MCP_TOKEN: '' }); await s.ready;
  assert.equal((await fetch(s.url(), { method: 'POST', headers: s.headers(), body: '{}' })).status, 404);
});

test('initialize, notifications, ping and tools/list follow the protocol', async t => {
  const s = setup(t); await s.ready;
  const init = await s.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });
  assert.equal(init.result.serverInfo.name, 'govchat-versimpelaar');
  assert.match(init.result.instructions, /open_url/);
  assert.equal((await s.rpc('initialize', { protocolVersion: '2099-01-01' })).result.protocolVersion, '2025-11-25');
  const note = await fetch(s.url(), { method: 'POST', headers: s.headers(), body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  assert.equal(note.status, 202);
  assert.deepEqual((await s.rpc('ping')).result, {});
  assert.equal((await s.rpc('resources/list')).error.code, -32601);
  const { tools } = (await s.rpc('tools/list')).result;
  assert.deepEqual(tools.map(x => x.name), ['versimpelaar_vereenvoudigen', 'versimpelaar_status', 'versimpelaar_herschrijven', 'versimpelaar_analyseren', 'versimpelaar_woordsuggesties', 'versimpelaar_documenten']);
  for (const x of tools) {
    assert.equal(x.inputSchema.type, 'object'); assert.equal(x.outputSchema.type, 'object');
    assert.ok(x.description.length > 60, x.name);
    assert.ok(!JSON.stringify(x.inputSchema).match(/user|owner/i), `${x.name} must not take a user`);
  }
  assert.equal((await s.rpc('tools/call', { name: 'bestaat_niet', arguments: {} })).error.code, -32602);
});

test('simplify, status and revise work per user and link to the app', async t => {
  const s = setup(t); await s.ready;
  const done = await s.tool('versimpelaar_vereenvoudigen', { text: 'U dient het formulier te retourneren.', wait_seconds: 5 });
  assert.equal(done.isError, false);
  const job = done.structuredContent;
  assert.equal(job.status, 'completed');
  assert.equal(job.text, 'U dient het formulier te retourneren.');
  assert.equal(job.open_url, `https://govchat.test/versimpelaar/#open=${job.job_id}`);
  assert.deepEqual(JSON.parse(done.content[0].text), job);
  assert.equal((await s.tool('versimpelaar_status', { job_id: job.job_id })).structuredContent.status, 'completed');
  const other = await s.tool('versimpelaar_status', { job_id: job.job_id }, 'bob');
  assert.equal(other.isError, true); assert.match(other.content[0].text, /NOT_FOUND/);
  const revised = (await s.tool('versimpelaar_herschrijven', { job_id: job.job_id, instruction: 'Korter' })).structuredContent;
  assert.notEqual(revised.job_id, job.job_id);
  assert.match(revised.text, /Kort\.$/);
  assert.match(revised.title, /herschreven/);
  const sent = s.calls.at(-1);
  assert.deepEqual(sent.revision, { current: job.text, instruction: 'Korter' });
  assert.equal(sent.text, 'U dient het formulier te retourneren.');
  assert.equal(s.service.history('alice').length, 2);
  assert.equal(s.service.history('bob').length, 0);
});

test('a long job returns a link instead of waiting', async t => {
  const s = setup(t); await s.ready;
  s.service.config.webhookToken = 'synthetic-webhook';
  const pending = await s.tool('versimpelaar_vereenvoudigen', { text: 'Tekst.', wait_seconds: 0 });
  assert.ok(['queued', 'running', 'completed'].includes(pending.structuredContent.status));
  assert.match(pending.structuredContent.open_url, /#open=/);
});

test('invalid input is a tool error the model can fix', async t => {
  const s = setup(t); await s.ready;
  for (const args of [{}, { text: 'x', document_id: '00000000-0000-0000-0000-000000000000' }, { text: 'x', level: 'C2' }, { text: 'x', userId: 'bob' }, { text: 'x', wait_seconds: 999 }]) {
    const result = await s.tool('versimpelaar_vereenvoudigen', args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /INVALID_INPUT/);
  }
  const tooLong = await s.tool('versimpelaar_analyseren', { text: 'x'.repeat(100001) });
  assert.equal(tooLong.isError, true);
});

test('analyse and word suggestions run without a model', async t => {
  const s = setup(t); await s.ready;
  const analysis = (await s.tool('versimpelaar_analyseren', { text: 'Teneinde uw aanvraag in behandeling te kunnen nemen, dient u het formulier te retourneren.' })).structuredContent;
  assert.equal(analysis.target_level, 'B1');
  assert.equal(analysis.meets_target, false);
  assert.ok(analysis.official_words.some(w => w.word === 'teneinde'), JSON.stringify(analysis.official_words));
  const words = (await s.tool('versimpelaar_woordsuggesties', { text: 'U krijgt hulp. Daarvoor zorgt de Regionale Uitvoeringsdienst Zuid-Limburg.' })).structuredContent;
  assert.ok(words.suggestions.some(w => w.includes('Regionale Uitvoeringsdienst')), JSON.stringify(words.suggestions));
  assert.ok(Array.isArray(words.default_preserved_words));
  assert.equal(s.calls.length, 0);
  assert.deepEqual((await s.tool('versimpelaar_documenten', {})).structuredContent.documents, []);
});

test('the contract validator follows the schemas', () => {
  const service = { config: { maxChars: 100, enabled: true, defaultPreservedWords: [] }, core: {} };
  const { tools } = createVersimpelaarContract({ service });
  const schema = tools.find(x => x.name === 'versimpelaar_analyseren').inputSchema;
  assert.doesNotThrow(() => validate(schema, { text: 'Hallo', level: 'B2', preserved_words: ['Wmo'] }));
  assert.throws(() => validate(schema, { text: 'x'.repeat(101) }), /hooguit 100/);
  assert.throws(() => validate(schema, { level: 'B1' }), /text ontbreekt/);
  assert.throws(() => validate(schema, { text: 'x', preserved_words: [''] }), /leeg/);
});

test('the workflow code rewrites with an instruction when the request has a revision', async () => {
  const builder = require('../../scripts/versimpelaar-workflow');
  const AsyncFunction = (async () => {}).constructor;
  const prompts = [];
  const helpers = { httpRequest: async options => {
    prompts.push(options.body.messages);
    const body = prompts.length === 1
      ? { text: 'Stuur het formulier terug.', level: 'B1', changes: ['Korter gemaakt'], warnings: [] }
      : { equivalent: true, legal_equivalent: true, complete: true, no_added_facts: true, discrepancies: [] };
    return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(body) } }] };
  } };
  const run = new AsyncFunction('$json', '$env', builder.executionCode());
  const request = { text: 'U dient het formulier te retourneren.', level: 'B1', revision: { current: 'U moet het formulier terugsturen.', instruction: 'Korter' } };
  const [{ json }] = await run.call({ helpers }, { request }, { LITELLM_API_KEY: 'synthetic-key' });
  assert.equal(json.ok, true, JSON.stringify(json));
  assert.equal(json.text, 'Stuur het formulier terug.');
  const asked = JSON.parse(prompts[0].at(-1).content);
  assert.equal(asked.current_version, 'U moet het formulier terugsturen.');
  assert.equal(asked.instruction, 'Korter');
  const [{ json: tooLong }] = await run.call({ helpers }, { request: { ...request, revision: { current: 'x'.repeat(16001), instruction: 'Korter' } } }, { LITELLM_API_KEY: 'synthetic-key' });
  assert.equal(tooLong.error.code, 'REVISE_TOO_LONG');
});
