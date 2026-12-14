'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { configureTopdeskIntegration } = require('../n8n/bootstrap');
const { applyInternalWorkflows } = require('../scripts/internal-orchestrator-workflow');

const base = '/usr/local/lib/node_modules/n8n/node_modules/.pnpm';
const pkg = fs.readdirSync(base).find(name => name.startsWith('@n8n+n8n-nodes-langchain@'));
assert.ok(pkg, 'requires the pinned native n8n image, never silently skip');
const dist = path.join(base, pkg, 'node_modules/@n8n/n8n-nodes-langchain/dist');
const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../agents/n8n/workflows/algemeen/orchestrator-litellm.json')));
const workflow = applyInternalWorkflows(configureTopdeskIntegration(raw, { N8N_ENABLE_TOPDESK_SEARCH: 'true' }))[0];
const node = workflow.nodes.find(n => n.name === 'topdesk_knowledge_search_tool');

test('native ToolWorkflow creates an AI schema with question only, never private handle or credentials', () => {
  const { WorkflowToolService } = require(path.join(dist, 'nodes/tools/ToolWorkflow/v2/utils/WorkflowToolService.js'));
  const service = new WorkflowToolService({ getNode: () => node });
  const tool = service.createStructuredTool(node.name, '[GOVCHAT_TOPDESK_AVAILABLE] test', async () => 'source result');
  assert.deepEqual(Object.keys(tool.schema.shape), ['question']);
  assert.doesNotMatch(JSON.stringify(tool.schema), /topdesk_handle|access_token|refresh_token|companyName/);
  assert.doesNotMatch(node.parameters.workflowInputs.value.topdesk_handle, /fromAI/);
});

test('native MCP ToolWorkflow schema contains only AI call arguments, never original webhook identity', () => {
  const mcp = workflow.nodes.find(n => n.name === 'mcp_hub');
  const { WorkflowToolService } = require(path.join(dist, 'nodes/tools/ToolWorkflow/v2/utils/WorkflowToolService.js'));
  const service = new WorkflowToolService({ getNode: () => mcp });
  const tool = service.createStructuredTool(mcp.name, '[GOVCHAT_MCP_AVAILABLE] test', async () => 'fixture result');
  assert.deepEqual(Object.keys(tool.schema.shape).sort(), ['server_name', 'tool_arguments', 'tool_name']);
  assert.doesNotMatch(JSON.stringify(tool.schema), /user_internal_handle|user_tid|user_oid|user_authorized_groups|user_token/);
});

test('actual n8n V3 binding overlay filters private tools in regular and model metadata tool sets', () => {
  const filename = path.join(dist, 'nodes/agents/Agent/agents/ToolsAgent/V3/helpers/createAgentSequence.js');
  const source = fs.readFileSync(filename, 'utf8');
  assert.match(source, /govchatPolicy\.selectTools/);
  const compiled = new Module(filename, module); compiled.filename = filename;
  compiled.paths = Module._nodeModulePaths(path.dirname(filename));
  compiled._compile(source + '\nexports.testGetAllTools = getAllTools;', filename);
  const getAllTools = compiled.exports.testGetAllTools;
  assert.equal(workflow.connections[node.name].ai_tool[0].some(n => n.node === 'AI Agent External'), false);
  for (const [name, marker] of [[node.name, 'TOPDESK'], ['mcp_hub', 'MCP']]) {
    assert.equal(workflow.connections[name].ai_tool[0].some(n => n.node === 'AI Agent Internal'), true);
    assert.equal(workflow.connections[name].ai_tool[0].some(n => n.node === 'AI Agent External'), false);
    for (const allowed of [true, false]) {
      const description = `[GOVCHAT_${marker}_${allowed ? 'AVAILABLE' : 'UNAVAILABLE'}] test`;
      const model = { metadata: { tools: [{ name, description }] } };
      const result = getAllTools(model, [{ name, description }, { name: 'ordinary_tool' }]);
      assert.equal(result.filter(t => t.name === name).length, allowed ? 2 : 0);
      assert.equal(result.some(t => t.name === 'ordinary_tool'), true);
    }
  }
});

test('native V3 binding applies local descriptions to both tool sets after access filtering', t => {
  const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'description-native-'));
  const policy = path.join(directory, 'manual.json');
  fs.writeFileSync(policy, JSON.stringify({ schemaVersion: 1, enabled: true, agentEnabled: true,
    revision: '12345678-1234-1234-1234-123456789abc' }));
  const values = { N8N_TOPDESK_TOOL_DESCRIPTION: 'Local P&O',
    N8N_MANUAL_TOOL_DESCRIPTION: 'Only GovChat', N8N_MANUAL_POLICY_FILE: policy };
  const old = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const filename = path.join(dist, 'nodes/agents/Agent/agents/ToolsAgent/V3/helpers/createAgentSequence.js');
  const compiled = new Module(filename, module); compiled.filename = filename;
  compiled.paths = Module._nodeModulePaths(path.dirname(filename));
  compiled._compile(fs.readFileSync(filename, 'utf8') + '\nexports.testGetAllTools = getAllTools;', filename);
  const makeTools = () => [
    { name: node.name, description: '[GOVCHAT_TOPDESK_AVAILABLE] Default TOPdesk' },
    { name: node.name, description: '[GOVCHAT_TOPDESK_UNAVAILABLE] Denied' },
    { name: 'govchat_manual_tool', description: 'Default manual' },
  ];
  const tools = compiled.exports.testGetAllTools({ metadata: { tools: makeTools() } }, makeTools());
  assert.equal(tools.length, 4);
  for (const tool of tools) assert.equal(tool.description, tool.name === node.name
    ? '[GOVCHAT_TOPDESK_AVAILABLE] Local P&O' : 'Only GovChat');
});
