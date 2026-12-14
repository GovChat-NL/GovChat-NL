"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const root = path.resolve(__dirname, "../..");
const { renderWorkflowTemplate } = require("../../n8n/bootstrap");
const { RULE, USER_RULE } = require("../../scripts/orchestrator-manual-workflow");
const source = fs.readFileSync(path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8");
for (const enabled of ["true", "false"]) test("deployment bootstrap restores exactly one manual wrapper and direct tool on both branches with TOPdesk=" + enabled, () => {
  const stale = JSON.parse(source);
  for (const agent of stale[0].nodes.filter(n => ["AIAgentOrchestrator", "AIAgentAuthorizedMcp"].includes(n.id))) agent.parameters.options.systemMessage = "={{ $json.orchestratorPrompt }}";
  const env = { N8N_ENABLE_TOPDESK_SEARCH: enabled, INTERNAL_COMPANY_POLICY_ENABLED: "false" };
  const first = renderWorkflowTemplate(JSON.stringify(stale), env);
  assert.equal(renderWorkflowTemplate(first, env), first);
  const workflow = JSON.parse(first)[0], agents = workflow.nodes.filter(n => ["AIAgentOrchestrator", "AIAgentAuthorizedMcp", "AIAgentInternal"].includes(n.id));
  assert.equal(agents.length, 2);
  for (const agent of agents) {
    const message = new Function("$json", "return " + agent.parameters.options.systemMessage.slice(3, -2))({ orchestratorPrompt: "Current organization policy", mcp_capabilities: [], body: { streamId: "12345678-1234-4123-8123-123456789abc" } });
    assert.ok(message.startsWith("Current organization policy"));
    assert.equal(message.split(RULE).length, 2); assert.equal(message.split(USER_RULE).length, 2);
    assert.match(message, /OBV SEARCH CONFIRMATION/);
    assert.ok(message.endsWith("\n[govchat-stream-id:12345678-1234-4123-8123-123456789abc]"));
  }
  const tool = workflow.nodes.filter(n => n.id === "ToolManual"); assert.equal(tool.length, 1); assert.equal(tool[0].name, "govchat_manual_tool");
  assert.equal(tool[0].type, "n8n-nodes-base.httpRequestTool");
  assert.deepEqual(workflow.connections.govchat_manual_tool.ai_tool[0].map(e => e.node), agents.map(a => a.name));
  for (const name of ["mcp_hub", "topdesk_knowledge_search_tool"]) if (workflow.connections[name]) assert.deepEqual(workflow.connections[name].ai_tool[0].map(e => e.node), ["AI Agent Internal"]);
});
test("native preload has every readonly module dependency and the same trusted workflow/image/TOPdesk configuration as admin", () => {
  const compose = fs.readFileSync(path.join(root, "docker-compose.yml"), "utf8");
  const native = compose.split(/\r?\n  (?=[a-zA-Z0-9_-]+:\r?\n)/).find(section => section.startsWith("librechat:"));
  assert.ok(native);
  for (const name of ["librechat-manual-context-preload", "librechat-manual-lifecycle", "manual-request-authority", "manual-context", "manual-tools", "manual-features"]) {
    const line = native.split(/\r?\n/).find(line => line.includes(`/app/govchat-overlay/${name}.js:ro`)); assert.ok(line, name);
    const local = line.trim().slice(2).split(":/app/")[0]; assert.ok(fs.statSync(path.join(root, local)).isFile());
  }
  assert.ok(native.includes("orchestrator-litellm.json:/app/configured-orchestrator.json:ro"));
  assert.ok(native.includes("GOVCHAT_ORCHESTRATOR_WORKFLOW_FILE: /app/configured-orchestrator.json"));
  for (const flag of ["N8N_ENABLE_IMAGE_TOOL", "N8N_ENABLE_TOPDESK_SEARCH"]) assert.ok(native.includes(`${flag}: \${${flag}:-false}`));
  assert.ok(!native.split(/\r?\n/).some(line => /^\s*-/.test(line) && line.includes("3091")));
  assert.ok(native.includes("/overlay/publish:/app/govchat-public:ro"));
  assert.ok(!native.split(/\r?\n/).some(line => /^\s*-/.test(line) && line.includes("overlay/data/private")));
});
