'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { discoverWorkflows, getWorkflowImportPlan, importVerifyAndPublish, writeRenderedWorkflow, disabledWorkflowIds } =
  require('../../n8n/bootstrap');

const directory = path.resolve(__dirname, '../../agents/n8n/workflows');
const ORCH = 'govchat-orchestrator-litellm';
const IMAGE = 'govchat-image-generator-litellm';
const base = { N8N_ENABLE_TOPDESK_SEARCH: 'false' };
const seeded = JSON.stringify({ version: 8, statisticsIntegrationVersion: 1, mcpHubVersion: 2, topdeskCompanySecurityVersion: 1, topdeskSearchEnabled: false });

function renderedOrchestrator(env) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gericht-'));
  try {
    const entry = discoverWorkflows(directory, env).find(w => w.ids.includes(ORCH));
    return [].concat(JSON.parse(fs.readFileSync(writeRenderedWorkflow(entry, env, out), 'utf8'))).find(w => w.id === ORCH);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
}

test('N8N_DISABLED_WORKFLOWS: validated, never the orchestrator', () => {
  assert.deepEqual(disabledWorkflowIds({}), []);
  assert.deepEqual(disabledWorkflowIds({ N8N_DISABLED_WORKFLOWS: ` ${IMAGE}, ${IMAGE} ,x-1` }), [IMAGE, 'x-1']);
  assert.throws(() => disabledWorkflowIds({ N8N_DISABLED_WORKFLOWS: 'a b' }), /ongeldige workflow-id/);
  assert.throws(() => disabledWorkflowIds({ N8N_DISABLED_WORKFLOWS: ORCH }), /orchestrator/);
});

test('a disabled workflow is imported but not published, and the orchestrator loses only its tool', () => {
  const before = renderedOrchestrator(base);
  const tool = before.nodes.find(n => (n.parameters?.workflowId?.value ?? n.parameters?.workflowId) === IMAGE);
  assert.ok(tool, 'orchestrator calls the image workflow');
  const env = { ...base, N8N_DISABLED_WORKFLOWS: IMAGE };
  const after = renderedOrchestrator(env);
  assert.deepEqual(before.nodes.map(n => n.name).filter(n => n !== tool.name), after.nodes.map(n => n.name));
  assert.equal(after.connections[tool.name], undefined);
  assert.ok(!JSON.stringify(after.connections).includes(`"node":"${tool.name}"`));
  assert.ok(discoverWorkflows(directory, env).find(w => w.ids.includes(IMAGE)).inactiveIds.includes(IMAGE));
});

test('AGENTS_IMPORT_FILES: only the named files plus the orchestrator, unknown files stop', () => {
  const env = { ...base, AGENTS_IMPORT_FILES: 'govchat-utility-time.json, govchat-utility-holidays.json' };
  const workflows = discoverWorkflows(directory, env);
  const plan = getWorkflowImportPlan(workflows, seeded, false, env);
  assert.deepEqual(plan.map(w => w.file).sort(), ['algemeen/orchestrator-litellm.json', 'govchat-utility-holidays.json', 'govchat-utility-time.json']);
  assert.throws(() => getWorkflowImportPlan(workflows, seeded, false, { ...base, AGENTS_IMPORT_FILES: 'bestaat-niet.json' }), /onbekende bestanden/);
});

test('a targeted reload publishes active workflows, unpublishes disabled ones and leaves the markers alone', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'gericht-run-'));
  try {
    const env = { ...base, AGENTS_IMPORT_FILES: `govchat-utility-time.json algemeen/image-generator-litellm.json`, N8N_DISABLED_WORKFLOWS: IMAGE };
    const markerFile = path.join(temporary, 'marker.json');
    fs.writeFileSync(markerFile, seeded);
    const calls = [];
    importVerifyAndPublish(discoverWorkflows(directory, env), {
      env, markerFile, internalMarkerFile: path.join(temporary, 'internal.json'), outputDir: path.join(temporary, 'out'),
      run: args => calls.push(args.join(' ')),
    });
    assert.ok(calls.includes('publish:workflow --id=govchat-utility-time'));
    assert.ok(calls.includes(`publish:workflow --id=${ORCH}`));
    assert.ok(!calls.includes(`publish:workflow --id=${IMAGE}`));
    assert.ok(calls.includes(`unpublish:workflow --id=${IMAGE}`));
    assert.equal(calls.filter(c => c.startsWith('import:workflow')).length, 3);
    assert.equal(fs.readFileSync(markerFile, 'utf8'), seeded);
    assert.ok(!fs.existsSync(path.join(temporary, 'internal.json')));
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
});

test('the admin panel list wins over N8N_DISABLED_WORKFLOWS; without an admin panel the environment stays', async (t) => {
  const { applyAdminDisabledWorkflows, resetAdminDisabledWorkflows } = require('../../n8n/bootstrap');
  t.after(resetAdminDisabledWorkflows);
  const answer = (status, body) => async (url, options) => {
    assert.equal(url, 'http://admin:3002/api/internal/n8n/disabled-workflows');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    return { ok: status === 200, status, json: async () => body };
  };
  const env = { CRAWLER_ADMIN_BASE_URL: 'http://admin:3002/', CRAWLER_INTERNAL_TOKEN: 'test-token', N8N_DISABLED_WORKFLOWS: 'env-a' };
  const run = async (fetchImpl, expected, ids, e = env) => {
    resetAdminDisabledWorkflows();
    assert.equal(await applyAdminDisabledWorkflows(e, fetchImpl), expected);
    assert.deepEqual(disabledWorkflowIds(e), ids);
    assert.equal(e.N8N_DISABLED_WORKFLOWS, 'env-a');
  };
  await run(answer(200, { ids: ['admin-a', 'admin-b'], source: 'admin' }), 'admin', ['admin-a', 'admin-b']);
  await run(answer(200, { ids: [], source: 'admin' }), 'admin', []);
  await run(answer(200, { ids: ['env-a'], source: 'environment' }), 'environment', ['env-a']);
  await run(answer(404, {}), 'environment', ['env-a']);
  await run(async () => { throw new Error('ECONNREFUSED'); }, 'environment', ['env-a']);
  await run(answer(200, {}), 'environment', ['env-a'], { N8N_DISABLED_WORKFLOWS: 'env-a' });
  resetAdminDisabledWorkflows();
  await assert.rejects(applyAdminDisabledWorkflows(env, answer(503, {})), /HTTP 503/);
  await assert.rejects(applyAdminDisabledWorkflows(env, answer(200, { ids: ['govchat-orchestrator-litellm'], source: 'admin' })), /orchestrator/);
  await assert.rejects(applyAdminDisabledWorkflows(env, answer(200, { ids: ['a b'], source: 'admin' })), /ongeldige workflow-id/);
});
