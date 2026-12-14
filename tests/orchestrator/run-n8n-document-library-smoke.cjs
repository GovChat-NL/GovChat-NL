"use strict";
// Only disposable n8n CLI with a private temporary DB and synthetic loopback HTTP.
// No deployment URL, real credential, existing DB or public port is used.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), http = require("node:http");
const { spawn } = require("node:child_process"), assert = require("node:assert/strict");
const builder = require("../../scripts/orchestrator-document-library-workflow");
const runtime = require("../../scripts/n8n-orchestrator-tool-policy");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-document-library-smoke-"));
const source = JSON.parse(fs.readFileSync("agents/n8n/workflows/algemeen/orchestrator-litellm.json"))[0];
const agent = structuredClone(source.nodes.find(node => node.id === "AIAgentOrchestrator"));
agent.parameters.text = "Read the synthetic central library, using only exact returned document/version/passage IDs.";
agent.parameters.options.systemMessage = builder.RULE;
agent.parameters.options.enableStreaming = false;
const model = structuredClone(source.nodes.find(node => node.id === "ChatModelOrchestrator"));
model.parameters.options.baseURL = "http://127.0.0.1:18081/v1";
model.parameters.model.value = "gpt-4o-mini"; model.parameters.responsesApiEnabled = false;
model.parameters.options.maxRetries = 0; model.parameters.options.timeout = 15000;
model.credentials.openAiApi = { id: "dl-smoke-model", name: "Synthetic DL model" };
const tool = structuredClone(source.nodes.find(node => node.id === "ToolDocumentLibrary"));
const workflow = { id: "govchat-document-library-smoke", name: "GovChat isolated library smoke", active: false,
  nodes: [{ id: "start", name: "Smoke Start", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} }, agent, model, tool],
  connections: { "Smoke Start": { main: [[{ node: agent.name, type: "main", index: 0 }]] }, [model.name]: { ai_languageModel: [[{ node: agent.name, type: "ai_languageModel", index: 0 }]] }, [tool.name]: { ai_tool: [[{ node: agent.name, type: "ai_tool", index: 0 }]] } }, settings: { executionOrder: "v1" } };
fs.writeFileSync(path.join(directory, "workflows.json"), JSON.stringify([workflow, builder.documentLibraryWorkflow()]));
fs.writeFileSync(path.join(directory, "credentials.json"), JSON.stringify([{ id: "dl-smoke-model", name: "Synthetic DL model", type: "openAiApi", data: { apiKey: "synthetic-model-key", url: "http://127.0.0.1:18081/v1" } }]));
const env = { ...process.env, N8N_USER_FOLDER: path.join(directory, "user"), N8N_DIAGNOSTICS_ENABLED: "false",
  HTTP_PROXY: "", HTTPS_PROXY: "", ALL_PROXY: "", http_proxy: "", https_proxy: "", all_proxy: "", NO_PROXY: "*",
  N8N_SSRF_ALLOWED_IP_RANGES: "127.0.0.0/8", N8N_SSRF_ALLOWED_HOSTNAMES: "127.0.0.1",
  N8N_RUNNERS_MODE: "internal", N8N_RUNNERS_ENABLED: "true", N8N_BLOCK_ENV_ACCESS_IN_NODE: "false",
  NODE_FUNCTION_ALLOW_BUILTIN: "url",
  N8N_ORCHESTRATOR_POLICY_FILE: path.join(directory, "policy.json"), CRAWLER_ADMIN_BASE_URL: "http://127.0.0.1:18081", CRAWLER_INTERNAL_TOKEN: "synthetic-utility-token",
  API_PROXY_TOKEN: "synthetic-utility-token",
  N8N_LOG_LEVEL: "info", N8N_TASKS_BROKER_PORT: "18082" };
for (const key of Object.keys(env)) if (key.startsWith("DOCUMENT_LIBRARY_") || key === "N8N_MANUAL_TOOL_DESCRIPTION" || key === "N8N_TOPDESK_TOOL_DESCRIPTION") delete env[key];
const doc = "11111111-1111-4111-8111-111111111111", ver = "22222222-2222-4222-8222-222222222222";
const passage = { version_id: ver, passage_id: ver + ":0", ordinal: 0, text: "Synthetic policy: build accessible housing." };
const results = { catalog: { documents: [{ id: doc, version_id: ver, filename: "synthetic.txt", title: "Synthetic policy", description: "Test only", size: 48, mime: "text/plain", created: 1, updated: 2 }], next_cursor: null },
  search: { matches: [{ id: doc, ...passage, title: "Synthetic policy", filename: "synthetic.txt", score: 0.9 }], candidate_limit: 50, note: "Synthetic current-version filter" },
  read: { id: doc, version_id: ver, passages: [passage], next_offset: null } };
let scenario = "chain", modelCalls = 0, gatewayCalls = 0, fixtureError;
function resultFromMessage(message) {
  let value = JSON.parse(message.content);
  if (Array.isArray(value)) value = value[0];
  if (value.response) value = JSON.parse(value.response);
  return value;
}
const server = http.createServer(async (req, res) => {
  try {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); res.setHeader("content-type", "application/json");
    if (req.url === "/v1/chat/completions") {
      modelCalls++;
      assert.doesNotMatch(JSON.stringify(body), /synthetic-utility-token|DOCUMENT_LIBRARY_.*TOKEN/);
      const hidden = ["disabled", "missing"].includes(scenario);
      assert.deepEqual((body.tools || []).map(item => item.function.name), hidden ? [] : [builder.TOOL_NAME]);
      const messages = body.messages.filter(message => message.role === "tool");
      const step = messages.length;
      if (step) {
        const value = resultFromMessage(messages.at(-1));
        if (scenario === "chain") assert.deepEqual(value, results[["catalog", "search", "read"][step - 1]]);
        else assert.equal(value.error.code, scenario === "gateway-disabled" ? "TOOL_DISABLED" : "stale_version");
      }
      const done = hidden || step >= (scenario === "chain" ? 3 : 1);
      const action = scenario === "chain" ? ["catalog", "search", "read"][step] : "read";
      const request = action === "read" ? { action, document_id: doc, version_id: ver, passage_id: ver + ":0" } : { action, ...(action === "search" ? { query: "accessible housing", limit: 5 } : { limit: 25 }) };
      const message = done ? { role: "assistant", content: `smoke-success-${scenario}` } : { role: "assistant", content: null, tool_calls: [{ id: "call_dl_" + step, type: "function", function: { name: builder.TOOL_NAME, arguments: JSON.stringify({ request: JSON.stringify(request) }) } }] };
      res.end(JSON.stringify({ id: "chatcmpl-dl-smoke", object: "chat.completion", created: 1, model: "gpt-4o-mini", choices: [{ index: 0, message, finish_reason: done ? "stop" : "tool_calls" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    } else {
      assert.equal(req.url, "/api/document-library/tools"); assert.equal(req.method, "POST"); assert.equal(req.headers.authorization, "Bearer synthetic-utility-token");
      builder.validateRequest(raw); gatewayCalls++;
      if (scenario === "gateway-disabled" || scenario === "stale") { res.statusCode = scenario === "stale" ? 409 : 403; res.end(JSON.stringify({ ok: false, error: { code: scenario === "stale" ? "stale_version" : "TOOL_DISABLED", message: "Synthetic safe failure" } })); }
      else res.end(JSON.stringify(results[body.action]));
    }
  } catch (error) { fixtureError = error; res.statusCode = 500; res.end(JSON.stringify({ error: "fixture_failed" })); }
});
async function cli(args) {
  const child = spawn("n8n", args, { env }); let output = "";
  child.stdout.on("data", chunk => output += chunk); child.stderr.on("data", chunk => output += chunk);
  const timer = setTimeout(() => child.kill("SIGKILL"), 90000);
  const code = await new Promise(resolve => child.on("exit", resolve)); clearTimeout(timer);
  if (fixtureError) throw fixtureError;
  if (code !== 0) throw new Error(`n8n ${args[0]} failed (${code}): ${output.slice(-16000)}`);
  return output;
}
async function main() {
  await new Promise(resolve => server.listen(18081, "127.0.0.1", resolve));
  try {
    await cli(["import:credentials", "--input=" + path.join(directory, "credentials.json")]);
    await cli(["import:workflow", "--input=" + path.join(directory, "workflows.json")]);
    await cli(["publish:workflow", "--id=" + builder.ID]);
    for (scenario of ["chain", "disabled", "missing", "gateway-disabled", "stale"]) {
      if (scenario === "missing") fs.unlinkSync(env.N8N_ORCHESTRATOR_POLICY_FILE);
      else fs.writeFileSync(env.N8N_ORCHESTRATOR_POLICY_FILE, JSON.stringify({ tools: Object.fromEntries(Object.values(runtime.TOOL_KEYS).map(key => [key, false])), default_timezone: "Europe/Amsterdam", features: { document_library: scenario !== "disabled" } }));
      const before = gatewayCalls, output = await cli(["execute", "--id=" + workflow.id, "--rawOutput"]);
      assert.match(output, new RegExp("smoke-success-" + scenario)); assert.doesNotMatch(output, /executionError|errorMessage/);
      assert.equal(gatewayCalls - before, scenario === "chain" ? 3 : ["missing", "disabled"].includes(scenario) ? 0 : 1);
      console.log("PASS actual n8n agent/library: " + scenario);
    }
    assert.equal(gatewayCalls, 5); assert.equal(modelCalls, 10);
    console.log(`PASS 5 scenarios, ${gatewayCalls} synthetic gateway calls, ${modelCalls} model calls; exact versions/passages and utility bearer only`);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(directory, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
