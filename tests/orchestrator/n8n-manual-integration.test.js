"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const base = "/usr/local/lib/node_modules/n8n/node_modules/.pnpm";
const core = fs.readdirSync(base).find(name => name.startsWith("n8n-core@"));
const builtin = fs.readdirSync(base).find(name => name.startsWith("n8n-nodes-base@"));
const { createNodeAsTool } = require(path.join(base, core, "node_modules/n8n-core/dist/execution-engine/node-execution-context/utils/create-node-as-tool"));
const { HttpRequest } = require(path.join(base, builtin, "node_modules/n8n-nodes-base/dist/nodes/HttpRequest/HttpRequest.node"));
const builder = require("../../scripts/orchestrator-manual-workflow");
const graph = { nodes: [{ id: "AIAgentOrchestrator", name: "Agent", parameters: { options: {} } }, { id: "AIAgentAuthorizedMcp", name: "Authorized", parameters: { options: {} } }], connections: {} };
builder.applyManualTool(graph);
const node = graph.nodes.find(item => item.id === "ToolManual");
const original = { headers: { "x-govchat-manual-handle": "a".repeat(43), "x-govchat-manual-request": "b".repeat(43), "x-govchat-manual-binding": "c".repeat(43) } };
const http = new HttpRequest().getNodeType(4.2);
function toolFor(headers = original.headers) {
  const requests = [];
  const tool = createNodeAsTool({ node, nodeType: http, handleToolInvocation: async ai => {
    const evaluate = value => {
      if (typeof value === "string" && value.startsWith("={{")) return vm.runInNewContext(value.slice(3, -2), {
        $env: { CRAWLER_INTERNAL_TOKEN: "synthetic-service-token" },
        $: name => { assert.equal(name, "Webhook Orchestrator"); return { first: () => ({ json: { headers } }) }; },
        $fromAI: key => ai[key],
      });
      if (Array.isArray(value)) return value.map(evaluate);
      if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, evaluate(v)]));
      return value;
    };
    const context = {
      getNode: () => node, getInputData: () => [{ json: {} }],
      getNodeParameter: (name, index, fallback) => {
        const raw = name.split(".").reduce((o, key) => o?.[key], node.parameters);
        return raw === undefined ? ({ authentication: "none", sendQuery: false, provideSslCertificates: false }[name] ?? fallback) : evaluate(raw);
      },
      getCredentials: () => { throw new Error("must not use runner credentials"); },
      continueOnFail: () => false, getMode: () => "internal", getContext: () => ({}),
      isToolExecution: () => true, sendMessageToUI: () => {}, addExecutionHints: () => {}, logger: { info: () => {} },
      helpers: { request: async options => { requests.push(options); return { body: { ok: true, contextScope: "user", title: "Published source", href: "/handleiding#bron" }, headers: { "content-type": "application/json" }, statusCode: 200, statusMessage: "OK" }; } },
    };
    return JSON.stringify(await http.execute.call(context));
  } }).response;
  return { tool, requests };
}
test("real pinned builtin n8n tool schema exposes only a request string, never proof, headers, URL or rights", async () => {
  const { tool } = toolFor();
  assert.deepEqual(Object.keys(tool.schema.shape), ["request"]);
  assert.equal(tool.schema.safeParse({ request: { action: "toc" } }).success, false);
  const parsed = tool.schema.parse({ request: '{"action":"toc"}', manualHandle: "forged", rights: ["ADMIN"], url: "http://forged.invalid" });
  assert.deepEqual(Object.keys(parsed), ["request"]);
});
test("real builtin HTTP invocation sends explicit JSON with server Bearer and hidden webhook proof despite model forgery", async () => {
  const { tool, requests } = toolFor();
  const request = '{"action":"get","id":"prompt-vinden","revision":"published"}';
  const output = await tool.invoke({ request, manualHandle: "forged", manualRequest: "forged", manualBinding: "forged", Authorization: "forged", url: "http://forged.invalid" });
  assert.ok(output.includes("Published source")); assert.ok(!output.includes("synthetic-service-token"));
  assert.equal(requests.length, 1);
  const sent = requests[0];
  assert.equal(sent.uri, "http://govchat-overlay-admin:3002/api/internal/manual"); assert.equal(sent.method, "POST");
  assert.deepEqual(JSON.parse(JSON.stringify(sent.body)), JSON.parse(request));
  assert.equal(sent.headers[Object.keys(sent.headers).find(k => k.toLowerCase() === "authorization")], "Bearer synthetic-service-token");
  for (const [key, value] of Object.entries(original.headers)) assert.equal(sent.headers[Object.keys(sent.headers).find(k => k.toLowerCase() === key)], value);
  assert.equal(sent.json, true); assert.equal(sent.simple, false);
  assert.equal(graph.connections.govchat_manual_tool.ai_tool[0].length, 2);
});
test("missing webhook proof remains empty and malformed JSON never produces an HTTP call", async () => {
  const { tool, requests } = toolFor({});
  await tool.invoke({ request: '{"action":"toc"}', manualHandle: "forged" });
  for (const [name, value] of Object.entries(requests[0].headers)) if (name.toLowerCase().startsWith("x-govchat-manual-")) assert.equal(value, "");
  await assert.rejects(tool.invoke({ request: "not JSON" })); assert.equal(requests.length, 1);
});
