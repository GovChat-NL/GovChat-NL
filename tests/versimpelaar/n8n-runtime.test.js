const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const builder = require('../../scripts/versimpelaar-workflow');
const base = '/usr/local/lib/node_modules/n8n/node_modules/.pnpm';
const installed = fs.existsSync(base);
test('pinned n8n evaluator rejects nested outer expression but preserves fixed child expressions', { skip: !installed }, () => {
  const pkg = fs.readdirSync(base).find(p => p.startsWith('n8n-workflow@'));
  const { Expression } = require(path.join(base, pkg, 'node_modules/n8n-workflow'));
  const expression = new Expression();
  const child = builder.toolWorkflow();
  const legacy = '={{ JSON.stringify(' + JSON.stringify(child) + ') }}';
  assert.throws(() => expression.resolveSimpleParameterValue(legacy, {}), /invalid syntax/);
  const orchestrator = { nodes: [{ name: 'versimpelaar_b1_tool' }] };
  builder.applyVersimpelaarTool(orchestrator);
  const serialized = expression.resolveSimpleParameterValue(JSON.stringify(child), {});
  assert.deepEqual(JSON.parse(serialized), child);
  const http = JSON.parse(serialized).nodes.find(n => n.id === 'http');
  assert.equal(http.parameters.headerParameters.parameters[0].value, '={{ $env.VERSIMPELAAR_WEBHOOK_TOKEN }}');
  assert.equal(expression.resolveSimpleParameterValue(http.parameters.jsonBody, { $json: { request: { text: '15 december 2026: 250 euro', level: 'B2' } } }), JSON.stringify({ text: '15 december 2026: 250 euro', level: 'B2' }));
});
test('pinned n8n Code sandbox validates inline tool output against its prepared request', { skip: !installed }, async () => {
  const pkg = fs.readdirSync(base).find(p => p.startsWith('n8n-nodes-base@'));
  const { JavaScriptSandbox } = require(path.join(base, pkg, 'node_modules/n8n-nodes-base/dist/nodes/Code/JavaScriptSandbox'));
  const request = { text: 'U krijgt 14 dagen.', level: 'B1', preserved_words: [] };
  const helpers = { normalizeItems: items => items };
  const code = builder.toolWorkflow().nodes.find(n => n.id === 'return').parameters.jsCode;
  const output = { ok: true, text: request.text, level: 'B1', status: 'unchanged', changes: [], warnings: [],
    checks: { numbers: true, terminology: true, legal_references: true, factual_equivalence: true } };
  const context = { $json: output, $: name => {
    assert.equal(name, 'Prepare Request'); return { first: () => ({ json: { request } }) };
  }, helpers };
  const result = await new JavaScriptSandbox(context, code, helpers).runCodeAllItems();
  assert.deepEqual(JSON.parse(result[0].json.response), output);
  context.$json = { ...output, text: 'U krijgt 99 dagen.', status: 'simplified' };
  await assert.rejects(() => new JavaScriptSandbox(context, code, helpers).runCodeAllItems(), /changed/);
});
test('pinned n8n Code sandbox executes shared core with real helper interface', { skip: !installed }, async () => {
  const pkg = fs.readdirSync(base).find(p => p.startsWith('n8n-nodes-base@'));
  const { JavaScriptSandbox } = require(path.join(base, pkg, 'node_modules/n8n-nodes-base/dist/nodes/Code/JavaScriptSandbox'));
  let calls = 0;
  const helpers = { normalizeItems: items => items, httpRequest: async options => {
    calls++; assert.equal(options.body.response_format.type, 'json_object');
    const body = calls === 1 ? { text: 'Uw rechten', level: 'B2', changes: [], warnings: [] } : { equivalent: true, legal_equivalent: true, complete: true, no_added_facts: true, discrepancies: [] };
    return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(body) } }] };
  } };
  const sandbox = new JavaScriptSandbox({ $json: { request: { text: 'Uw rechten', level: 'B2' } }, $env: { LITELLM_API_KEY: 'synthetic-key' }, helpers }, builder.executionCode(), helpers);
  const output = await sandbox.runCodeAllItems();
  assert.equal(output[0].json.ok, true); assert.equal(calls, 1); // unchanged text needs no verification call
  assert.equal(output[0].json.status, 'unchanged');
});
test('pinned n8n structured tool maps B1/B2 request and parses inline workflow string', { skip: !installed }, async () => {
  const pkg = fs.readdirSync(base).find(p => p.startsWith('@n8n+n8n-nodes-langchain@'));
  const { WorkflowToolService } = require(path.join(base, pkg, 'node_modules/@n8n/n8n-nodes-langchain/dist/nodes/tools/ToolWorkflow/v2/utils/WorkflowToolService'));
  const orchestrator = { nodes: [{ name: 'versimpelaar_b1_tool', parameters: {} }] }; builder.applyVersimpelaarTool(orchestrator);
  const node = orchestrator.nodes[0]; const request = JSON.stringify({ text: 'Kop', level: 'B2', preserved_words: ['Kop'] });
  const context = {
    getNode: () => node, getInputData: () => [{ json: { request } }], continueOnFail: () => false,
    getNodeParameter: (name, index, fallback) => {
      if (name === 'workflowInputs.value') return { request };
      if (name === 'workflowInputs.schema') return node.parameters.workflowInputs.schema;
      return fallback;
    },
  };
  const service = new WorkflowToolService(context, { returnAllItems: true });
  const tool = service.createStructuredTool(node.name, node.parameters.description, async () => 'synthetic');
  assert.ok(tool.schema.shape.request); await tool.invoke({ request });
  const items = await service.prepareWorkflowItems(context, { request }, 0, { request });
  assert.equal(items[0].json.request, request);
  const workflowPkg = fs.readdirSync(base).find(p => p.startsWith('n8n-workflow@'));
  const { Expression } = require(path.join(base, workflowPkg, 'node_modules/n8n-workflow'));
  const serialized = new Expression().resolveSimpleParameterValue(JSON.stringify(builder.toolWorkflow()), {});
  assert.equal(typeof serialized, 'string'); assert.equal(JSON.parse(serialized).id, undefined);
  context.getNodeParameter = name => name === 'workflowJson' ? serialized : undefined;
  const info = await service.getSubWorkflowInfo(context, 'parameter', 0, { $workflow: { id: 'synthetic-parent' } });
  assert.deepEqual(info.workflowInfo.code, builder.toolWorkflow());
  const { getPublishedWorkflowData } = require('/usr/local/lib/node_modules/n8n/dist/workflow-execute-additional-data');
  const runtime = await getPublishedWorkflowData(info.workflowInfo, 'synthetic-parent', {});
  assert.equal(runtime.id, 'synthetic-parent');
});
test('pinned createTool clones and evaluates real arguments before preparing workflow items', { skip: !installed }, async () => {
  const pkg = fs.readdirSync(base).find(p => p.startsWith('@n8n+n8n-nodes-langchain@'));
  const { WorkflowToolService } = require(path.join(base, pkg, 'node_modules/@n8n/n8n-nodes-langchain/dist/nodes/tools/ToolWorkflow/v2/utils/WorkflowToolService'));
  const workflowPkg = fs.readdirSync(base).find(p => p.startsWith('n8n-workflow@'));
  const { Expression } = require(path.join(base, workflowPkg, 'node_modules/n8n-workflow'));
  const expression = new Expression();
  const orchestrator = { nodes: [{ name: 'versimpelaar_b1_tool', parameters: {} }] };
  builder.applyVersimpelaarTool(orchestrator);
  const node = orchestrator.nodes[0]; let captured; let clones = 0;
  function context(items = []) {
    return {
      getNode: () => node, getInputData: () => items, continueOnFail: () => false,
      cloneWith: ({ inputData }) => { clones++; return context(inputData[0]); },
      getNodeParameter: (name, index, fallback, options) => {
        const value = name.split('.').reduce((v, k) => v?.[k], node.parameters) ?? fallback;
        if (options?.rawExpressions) return structuredClone(value);
        if (name === 'workflowInputs.value') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expression.resolveSimpleParameterValue(v, { $json: items[index].json })]));
        return value;
      },
      getWorkflowDataProxy: () => ({ $execution: { id: 'synthetic-execution' }, $workflow: { id: 'synthetic-parent' } }),
      executeWorkflow: async (info, items) => {
        assert.equal(info.id, 'govchat-versimpelaar-b1-litellm'); captured = items;
        require('../../services/admin-overlay/admin/lib/versimpelaar-core').createVersimpelaarCore().input(items[0].json.request);
        return { executionId: 'synthetic-child', data: [[{ json: { ok: true } }]] };
      },
      addOutputData: () => {},
    };
  }
  const ctx = context(); const service = new WorkflowToolService(ctx, { returnAllItems: true });
  const tool = await service.createTool({ ctx, name: node.name, description: node.parameters.description, itemIndex: 0 });
  assert.ok(tool.schema.shape.request);
  for (const level of ['B1', 'B2']) {
    const value = { text: 'Subsidie: 15 december 2026, maximaal 250 euro.', level, preserved_words: ['Subsidie'] };
    const result = await tool.invoke({ request: JSON.stringify(value) });
    assert.doesNotMatch(result, /There was an error/); assert.deepEqual(captured[0].json.request, value);
  }
  const result = await tool.invoke({ request: JSON.stringify({ text: 'Kop', level: 'C1' }) });
  // The installed evaluator returns null for throwing expressions; the shared
  // workflow core must reject that null rather than invoke the model.
  assert.match(result, /Expected text, level and optional preserved_words/); assert.equal(clones, 3);
});
