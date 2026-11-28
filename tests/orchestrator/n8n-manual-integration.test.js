"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const base = "/usr/local/lib/node_modules/n8n/node_modules/.pnpm";
const pkg = fs.readdirSync(base).find(name => name.startsWith("@n8n+n8n-nodes-langchain@"));
const { WorkflowToolService } = require(path.join(base, pkg, "node_modules/@n8n/n8n-nodes-langchain/dist/nodes/tools/ToolWorkflow/v2/utils/WorkflowToolService"));
const builder = require("../../scripts/orchestrator-manual-workflow");
const graph = { nodes: [{ id: "AIAgentOrchestrator", name: "Agent", parameters: { options: {} } }, { id: "AIAgentAuthorizedMcp", name: "Authorized", parameters: { options: {} } }], connections: {} };
builder.applyManualTool(graph);
const node = graph.nodes.find(item => item.id === "ToolManual");
const original = { headers: { "x-govchat-manual-handle": "a".repeat(43), "x-govchat-manual-request": "b".repeat(43), "x-govchat-manual-binding": "c".repeat(43) } };
let ai = {};
const context = {
  getNode: () => node,
  getInputData: () => [{ json: { query: ai } }],
  getNodeParameter: (name, index, fallback) => {
    if (name === "workflowInputs.value") return Object.fromEntries(Object.entries(node.parameters.workflowInputs.value).map(([key, expression]) => [key,
      vm.runInNewContext(expression.slice(3, -2), { $: name => { assert.equal(name, "Webhook Orchestrator"); return { first: () => ({ json: original }) }; }, $fromAI: key => ai[key] })]));
    if (name === "workflowInputs.schema") return node.parameters.workflowInputs.schema;
    return fallback;
  },
  continueOnFail: () => false,
};
test("real pinned n8n manual tool schema exposes only request, never authority proof or rights", async () => {
  const service = new WorkflowToolService(context, { returnAllItems: true });
  const tool = service.createStructuredTool("govchat_manual_tool", "Manual", async data => JSON.stringify(data));
  assert.deepEqual(Object.keys(tool.schema.shape), ["request"]);
  const parsed = JSON.parse(await tool.invoke({ request: '{"action":"search","query":"document"}', manualHandle: "forged", rights: ["ADMIN"] }));
  assert.equal(parsed.manualHandle, undefined); assert.equal(parsed.rights, undefined);
});
test("real pinned n8n maps webhook proof for both manual agent routes despite forged model fields", async () => {
  const service = new WorkflowToolService(context, { returnAllItems: true });
  ai = { request: '{"action":"get","id":"prompt-vinden"}', manualHandle: "forged", manualRequest: "forged", manualBinding: "forged" };
  const items = await service.prepareWorkflowItems(context, ai, 0, { query: ai });
  assert.equal(items[0].json.manualHandle, original.headers["x-govchat-manual-handle"]);
  assert.equal(items[0].json.manualRequest, original.headers["x-govchat-manual-request"]);
  assert.equal(items[0].json.manualBinding, original.headers["x-govchat-manual-binding"]);
  assert.equal(graph.connections.govchat_manual_tool.ai_tool[0].length, 2);
});
