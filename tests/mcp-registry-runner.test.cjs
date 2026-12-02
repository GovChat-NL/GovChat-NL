'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JsTaskRunner } = require('/opt/runners/task-runner-javascript/dist/js-task-runner/js-task-runner.js');
const { createRequireResolver } = require('/opt/runners/task-runner-javascript/dist/js-task-runner/require-resolver.js');
const { applyInternalWorkflows } = require('../scripts/internal-orchestrator-workflow');
const root = path.resolve(__dirname, '..');
const load = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const registryWorkflow = applyInternalWorkflows(load('agents/mcp-hub/workflows/mcp-registry-sync.workflow.json'));
const orchestrator = applyInternalWorkflows(load('agents/n8n/workflows/algemeen/orchestrator-litellm.json'))[0];
const code = (w, name) => w.nodes.find(n => n.name === name).parameters.jsCode;
const runner = Object.create(JsTaskRunner.prototype);
const resolver = createRequireResolver({ allowedBuiltInModules: new Set(['url']), allowedExternalModules: new Set() });
const tenant = '11111111-1111-4111-8111-111111111111';
const group = '22222222-2222-4222-8222-222222222222';
const registry = () => ({ servers: [{ server_name: 'fixture', enabled: true, tenant_id: tenant, required_group_ids: [group],
  endpoint: 'https://fixture.invalid/sse', transport: 'sse', credential_id: 'synthetic-credential',
  tools: [{ name: 'fixture_read', enabled: true, description: 'Read synthetic data.', inputSchema: { type: 'object', properties: {} } }] }] });
const identity = () => ({ user_authorization_verified: true, user_authorization_mode: 'entra_delegated',
  user_internal_handle: 'synthetic-server-owned-handle', user_tid: tenant, user_oid: '33333333-3333-4333-8333-333333333333',
  user_sub: 'synthetic-subject', user_token_expires_at: Math.floor(Date.now() / 1000) + 600, user_authorized_groups: [group] });
async function run(source, input, user = identity(), env = {}, moduleResolver = resolver) {
  const context = vm.createContext({ ...runner.getNativeVariables(), require: moduleResolver,
    $env: env, $input: { first: () => ({ json: input }) },
    $: name => ({ first: () => ({ json: name === 'Webhook Orchestrator' ? { body: user } : { syntheticContext: true } }) }) });
  assert.equal(vm.runInContext('typeof URL', context), 'undefined', 'Do not inject the missing global into tests');
  const result = await vm.runInContext(runner.createVmExecutableCode(source), context, { timeout: 5000 });
  return JSON.parse(JSON.stringify(result[0].json));
}
const read = (r = registry()) => run(code(registryWorkflow, 'Approved Registry'), {}, identity(), { MCP_HUB_REGISTRY_JSON: JSON.stringify(r) });
const filter = (r, user) => run(code(orchestrator, 'Filter MCP Capabilities'), r, user);

test('pinned runner reads and filters approved registry without a global URL or broader module permissions', async () => {
  const r = await read(); assert.equal(r.servers.length, 1);
  const result = await filter(r, identity());
  assert.equal(result.mcp_registry_valid, true); assert.equal(result.mcp_enabled, true);
  assert.equal(result.mcp_capabilities.length, 1); assert.equal(result.syntheticContext, true);
});
test('regression reproduces the original silent capability loss if the explicit parser import is removed', async () => {
  const historical = source => source.replace("  const { URL } = require('url');\n", '');
  await assert.rejects(run(historical(code(registryWorkflow, 'Approved Registry')), {}, identity(),
    { MCP_HUB_REGISTRY_JSON: JSON.stringify(registry()) }), /MCP_REGISTRY_INVALID/);
  const result = await run(historical(code(orchestrator, 'Filter MCP Capabilities')), registry());
  assert.equal(result.mcp_registry_valid, false); assert.equal(result.mcp_enabled, false);
});
test('pinned runner keeps endpoint credential, query, fragment and protocol restrictions', async () => {
  for (const endpoint of ['https://user:password@fixture.invalid/sse', 'https://fixture.invalid/sse?token=x',
    'https://fixture.invalid/sse#fragment', 'file:///tmp/fixture', 'javascript:alert(1)', '/relative', 'not a URL']) {
    const r = registry(); r.servers[0].endpoint = endpoint;
    await assert.rejects(read(r), /MCP_REGISTRY_INVALID/);
    assert.equal((await filter(r, identity())).mcp_enabled, false);
  }
});
test('pinned runner preserves required group, tenant, delegated identity, handle and expiration checks', async () => {
  for (const overrides of [{ user_authorized_groups: [] }, { user_authorized_groups: [tenant] },
    { user_authorization_verified: false }, { user_authorization_mode: 'none' }, { user_internal_handle: null },
    { user_tid: group }, { user_oid: null }, { user_sub: '' }, { user_token_expires_at: 1 }]) {
    const result = await filter(registry(), { ...identity(), ...overrides });
    assert.equal(result.mcp_registry_valid, true); assert.equal(result.mcp_enabled, false);
    assert.deepEqual(result.mcp_capabilities, []);
  }
});
test('missing local registry stays empty and unavailable registry never grants capabilities', async () => {
  assert.deepEqual(await run(code(registryWorkflow, 'Approved Registry'), {}, identity(), {}), { servers: [] });
  assert.equal((await filter({ error: 'registry unavailable' }, identity())).mcp_enabled, false);
});
test('denied parser module access fails closed without expanding the runner allowlist', async () => {
  const denied = createRequireResolver({ allowedBuiltInModules: new Set(), allowedExternalModules: new Set() });
  await assert.rejects(run(code(registryWorkflow, 'Approved Registry'), {}, identity(),
    { MCP_HUB_REGISTRY_JSON: JSON.stringify(registry()) }, denied), /MCP_REGISTRY_INVALID/);
  const result = await run(code(orchestrator, 'Filter MCP Capabilities'), registry(), identity(), {}, denied);
  assert.equal(result.mcp_registry_valid, false);
  assert.equal(result.mcp_enabled, false);
  assert.deepEqual(result.mcp_capabilities, []);
});
