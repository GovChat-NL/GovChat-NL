"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), http = require("node:http");
const root = path.resolve(__dirname, "../..");
const lib = path.join(root, "services/admin-overlay/admin/lib");
const features = require(path.join(lib, "manual-features"));
const config = require(path.join(lib, "orchestrator-config"));
const runtime = require(path.join(root, "scripts/n8n-orchestrator-tool-policy"));
const builder = require(path.join(root, "scripts/orchestrator-document-library-workflow"));
const model = require(path.join(lib, "manual-model"));
const tools = require(path.join(lib, "manual-tools"));
const adminRequire = require("node:module").createRequire(path.join(root, "services/admin-overlay/admin/package.json"));
const express = adminRequire("express");
const { registerDocumentLibraryRoutes } = require(path.join(lib, "document-library-routes"));
const { configuration, createClient, toolBody } = require(path.join(lib, "document-library"));
const doc = "11111111-1111-4111-8111-111111111111", ver = "22222222-2222-4222-8222-222222222222";
const enabled = () => config.mergeConfig({ features: { document_library: true } }, {});
const load = () => JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json")))[0];
const read = { action: "read", document_id: doc, version_id: ver, passage_id: ver + ":0" };
const fullRequest = { action: "read_full", document_id: doc, version_id: ver };
function fullResponse(text = "BEGIN 😀\nMIDDLE café\nEND 中", width = 7, limit = 200000) {
  const chars = Array.from(text), ranges = [];
  for (let offset = 0; offset < chars.length; offset += width) ranges.push({ ordinal: ranges.length, passage_id: `${ver}:${ranges.length}`, start_char: offset, end_char: Math.min(chars.length, offset + width) });
  return { id: doc, version_id: ver, completeness: true, total_chars: chars.length, total_passages: ranges.length, limit_chars: limit, text, passage_ranges: ranges };
}
const passage = { version_id: ver, passage_id: ver + ":0", ordinal: 0, text: "Synthetic woonbeleid." };
const responses = {
  catalog: { documents: [{ id: doc, version_id: ver, filename: "beleid.txt", title: "Beleid", description: "Synthetic", size: 30, mime: "text/plain", created: 1, updated: 2 }], next_cursor: null },
  search: { matches: [{ id: doc, ...passage, title: "Beleid", filename: "beleid.txt", score: 0.8 }], candidate_limit: 50, note: "Only current published versions are returned; stale candidates may reduce result count." },
  read: { id: doc, version_id: ver, passages: [passage], next_offset: null },
};

test("explicit feature toggle defaults disabled and partial saves preserve old config", () => {
  assert.equal(config.environmentDefaults({}).features.document_library, false);
  assert.equal(config.normalizeConfig({}).features.document_library, false);
  const current = config.mergeConfig({ tools: { time: false }, image_max_resolution_px: 2048, features: { document_library: true } }, {});
  const saved = config.mergeConfig({ tools: { nos_news: false } }, current);
  assert.equal(saved.features.document_library, true); assert.equal(saved.tools.time, false); assert.equal(saved.image_max_resolution_px, 2048);
  assert.equal(config.mergeConfig({ features: { document_library: false } }, saved).features.document_library, false);
});
test("feature policy rejects malformed and unknown toggle values", () => {
  for (const value of [null, [], "true", 1, { document_library: "true" }, { invented: true }]) assert.throws(() => config.mergeConfig({ features: value }, {}));
});
test("Admin and n8n resolve absent, disabled, enabled and malformed policy identically", () => {
  for (const policy of [undefined, null, [], {}, { features: {} }, { features: null }, { features: [] }, { features: { document_library: false } }, { features: { document_library: true } }, { features: { document_library: "true" } }]) {
    assert.equal(runtime.resolveFeatureState(policy, "document_library"), features.resolveFeatureState(policy, "document_library"));
  }
});
test("model selection is disabled/missing-config fail closed without changing overrides/MCP/old tools", () => {
  const candidates = [{ name: builder.TOOL_NAME }, { name: "unrelated" }, { name: "mcp_hub", description: "[GOVCHAT_MCP_AVAILABLE] Approved" }, { name: "topdesk_knowledge_search_tool", description: "[GOVCHAT_TOPDESK_AVAILABLE] Default" }];
  assert.equal(runtime.selectTools(candidates, null).length, 3);
  assert.equal(runtime.selectTools(candidates, config.normalizeConfig({})).length, 3);
  assert.equal(runtime.selectTools(candidates, enabled(), { N8N_TOPDESK_TOOL_DESCRIPTION: "Local description" }).length, 4);
  assert.equal(candidates[3].description, "[GOVCHAT_TOPDESK_AVAILABLE] Local description");
});
test("already-bound tool rechecks current atomic policy at every invocation", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-library-policy-")), previous = process.env.N8N_ORCHESTRATOR_POLICY_FILE;
  process.env.N8N_ORCHESTRATOR_POLICY_FILE = path.join(dir, "orchestrator-config.json");
  let calls = 0;
  try {
    const tool = runtime.guardTool({ name: builder.TOOL_NAME, _call: async () => ++calls });
    await assert.rejects(tool._call(read), { code: "CONFIG_UNAVAILABLE" });
    config.atomicWriteJSON(dir, "orchestrator-config.json", enabled()); assert.equal(await tool._call(read), 1);
    config.atomicWriteJSON(dir, "orchestrator-config.json", config.normalizeConfig({})); await assert.rejects(tool._call(read), { code: "TOOL_DISABLED" });
    fs.writeFileSync(process.env.N8N_ORCHESTRATOR_POLICY_FILE, "invalid"); await assert.rejects(tool._call(read), { code: "CONFIG_UNAVAILABLE" });
    config.atomicWriteJSON(dir, "orchestrator-config.json", enabled()); assert.equal(await tool._call(read), 2);
    assert.equal(calls, 2);
  } finally { if (previous === undefined) delete process.env.N8N_ORCHESTRATOR_POLICY_FILE; else process.env.N8N_ORCHESTRATOR_POLICY_FILE = previous; fs.rmSync(dir, { recursive: true, force: true }); }
});
test("workflow export is reproducible and tool applies to both trusted chat branches", () => {
  const workflow = load(), copy = structuredClone(workflow);
  builder.applyDocumentLibraryTool(copy); assert.deepEqual(copy, workflow);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/govchat-document-library.json"))), [builder.documentLibraryWorkflow()]);
  const destinations = workflow.connections[builder.TOOL_NAME].ai_tool[0].map(edge => edge.node).sort();
  assert.deepEqual(destinations, workflow.nodes.filter(node => ["AIAgentOrchestrator", "AIAgentAuthorizedMcp", "AIAgentInternal"].includes(node.id)).map(node => node.name).sort());
  assert.doesNotMatch(JSON.stringify(builder.documentLibraryWorkflow()), /DOCUMENT_LIBRARY_(ADMIN|TOOL)_TOKEN|\/v1\/tools|user_internal_handle|user_tid|user_oid/);
  assert.match(builder.DESCRIPTION, /Passages zijn geen pagina/);
  assert.equal(builder.documentLibraryWorkflow().settings.saveDataSuccessExecution, "none");
});
test("workflow Code source is identical for LF and CRLF checkouts", () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.join(root, "scripts/orchestrator-document-library-workflow.js"), "utf8").replace(/\r\n?/g, "\n");
  const generate = text => {
    const context = { module: { exports: {} }, require: require("node:module").createRequire(path.join(root, "scripts/orchestrator-document-library-workflow.js")), Buffer };
    vm.runInNewContext(text, context);
    return JSON.parse(JSON.stringify(context.module.exports.documentLibraryWorkflow()));
  };
  const expected = generate(source);
  assert.deepEqual(generate(source.replace(/\n/g, "\r\n")), expected);
  for (const node of expected.nodes) if (node.parameters.jsCode) assert.doesNotMatch(node.parameters.jsCode, /\r/);
});
test("applicator is idempotent and preserves unrelated tools, MCP, descriptions and explicit disable", () => {
  const original = load(); original.nodes.find(node => node.id === "ToolDocumentLibrary").disabled = true;
  original.nodes.find(node => node.id === "ToolManual").parameters.toolDescription = "Synthetic custom manual override";
  const before = structuredClone(original), copy = builder.applyDocumentLibraryTool(original);
  builder.applyDocumentLibraryTool(copy); assert.deepEqual(copy, before);
});
test("manual availability requires current toggle and correct connected workflow", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-library-workflow-")), filename = path.join(dir, "workflow.json");
  try {
    const workflow = load(), write = () => fs.writeFileSync(filename, JSON.stringify([workflow])); write();
    assert.equal(features.configuredFeatures({ filename }).toolAvailability.document_library, "disabled");
    assert.equal(features.configuredFeatures({ filename, policy: enabled() }).document_library, true);
    assert.equal(features.configuredFeatures({ filename, policy: null }).toolAvailability.document_library, "unknown");
    workflow.nodes.find(node => node.id === "ToolDocumentLibrary").parameters.workflowId.value = "wrong-workflow"; write();
    assert.equal(features.configuredFeatures({ filename, policy: enabled() }).document_library, false);
    workflow.nodes.find(node => node.id === "ToolDocumentLibrary").parameters.workflowId.value = builder.ID;
    delete workflow.connections[builder.TOOL_NAME]; write(); assert.equal(features.configuredFeatures({ filename, policy: enabled() }).document_library, false);
    fs.writeFileSync(filename, "invalid"); assert.equal(features.configuredFeatures({ filename, policy: enabled() }).toolAvailability.document_library, "unknown");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("manual topic and public catalog remain filtered by current feature and visibility", () => {
  const availability = tools.configuredToolAvailability({ features: { toolAvailability: { document_library: "available" } }, tools: enabled() });
  const manual = model.resolve({ enabled: true });
  const compiled = model.compile(manual, { capabilities: ["chat", "history", "document_library"], toolAvailability: availability });
  assert.equal(compiled.tools.find(tool => tool.id === "document_library").status, "available");
  assert.ok(compiled.passages.some(item => item.id === "tools-document-library"));
  const absent = model.compile(manual, { toolAvailability: tools.configuredToolAvailability({ features: { toolAvailability: { document_library: "available" } }, tools: {} }) });
  assert.equal(absent.tools.find(tool => tool.id === "document_library").status, "disabled");
  assert.ok(!absent.passages.some(item => item.id === "tools-document-library"));
  const hiddenModel = model.resolve({ enabled: true }); hiddenModel.visibility.topics["tools-document-library"] = false;
  assert.equal(model.compile(hiddenModel, { capabilities: ["document_library"], toolAvailability: availability }).tools.find(tool => tool.id === "document_library").status, "disabled");
});
test("catalog/search/read use the exact bounded backend contract", () => {
  for (const value of [{ action: "catalog", limit: 100, cursor: doc, query: "woonbeleid" }, { action: "search", query: "woonbeleid", limit: 20 }, read, { action: "read", document_id: doc, version_id: ver, offset: 2000, limit: 10 }]) assert.deepEqual({ ...builder.validateRequest(JSON.stringify(value)) }, toolBody(value));
});
test("request rejects management actions, credentials, nested/duplicate keys and out-of-bound values", () => {
  const invalid = [{ action: "delete", document_id: doc }, { action: "catalog", limit: 101 }, { action: "search", query: " " }, { action: "search", query: "x".repeat(1001) }, { action: "search", query: "x", limit: 21 }, { ...read, limit: 11 }, { ...read, offset: -1 }, { ...read, version_id: "invented" }, { ...read, passage_id: doc + ":0" }, { ...read, page: 1 }, { action: "catalog", token: "secret" }];
  for (const value of invalid) assert.throws(() => builder.validateRequest(JSON.stringify(value)), /INVALID_INPUT/);
  assert.throws(() => builder.validateRequest('{"action":"catalog","query":""}'), /INVALID_INPUT/);
  for (const raw of ['[]', '{}', '{"action":"catalog","action":"catalog"}', '{"action":"catalog","\\u0061ction":"catalog"}', '{"action":"catalog","query":{}}', ' '.repeat(16385)]) assert.throws(() => builder.validateRequest(raw), /INVALID_INPUT/);
});
test("source formatter preserves exact versions/passages without creating pages or source links", () => {
  for (const action of ["catalog", "search", "read"]) assert.deepEqual(JSON.parse(builder.formatResult(responses[action], action === "read" ? read : { action })), responses[action]);
  const result = JSON.parse(builder.formatResult({ ...responses.read, token: "secret", page: 7 }, read));
  assert.deepEqual(result, responses.read);
  assert.doesNotMatch(JSON.stringify(result), /secret|page|href/);
});
test("formatter distinguishes errors from empty results and rejects wrong-version or fabricated passages", () => {
  for (const code of ["stale_version", "document_not_published", "TOOL_DISABLED", "CONFIG_UNAVAILABLE", "UPSTREAM_TIMEOUT"]) {
    const result = JSON.parse(builder.formatResult({ ok: false, error: { code, message: "private-detail" } }, read)); assert.equal(result.error.code, code); assert.doesNotMatch(JSON.stringify(result), /private-detail/);
  }
  assert.deepEqual(JSON.parse(builder.formatResult({ matches: [] }, { action: "search" })).matches, []);
  assert.equal(JSON.parse(builder.formatResult({ ok: false, error: { code: "private-diagnostic-secret" } }, read)).error.code, "DOCUMENT_LIBRARY_UNAVAILABLE");
  for (const value of [{}, { ...responses.read, version_id: doc }, { ...responses.read, passages: [{ ...passage, passage_id: ver + ":1" }] }, { ...responses.read, passages: [{ ...passage, text: "x".repeat(4001) }] }]) assert.throws(() => builder.formatResult(value, read), /INVALID_RESPONSE/);
});
test("inline n8n preparation uses only utility token and operator gateway URL", async () => {
  const inline = new Function("$json", "$env", "Buffer", "require", builder.documentLibraryWorkflow().nodes[1].parameters.jsCode);
  const fn = (input, env, buffer) => inline(input, env, buffer, require);
  const result = fn({ request: JSON.stringify(read), token: "AI-selected" }, { CRAWLER_INTERNAL_TOKEN: "synthetic-utility", DOCUMENT_LIBRARY_TOOL_TOKEN: "forbidden-backend" }, Buffer)[0].json;
  assert.equal(result.token, "synthetic-utility"); assert.equal(result.url, "http://govchat-overlay-admin:3002/api/document-library/tools");
  assert.equal(fn({ request: '{"action":"catalog"}' }, { API_PROXY_TOKEN: "proxy-token", CRAWLER_INTERNAL_TOKEN: "legacy-token" }, Buffer)[0].json.token, "proxy-token");
  assert.throws(() => fn({ request: '{"action":"catalog"}' }, {}, Buffer), /AUTH_UNAVAILABLE/);
  // Het gedeelde webhooktoken is geen terugval meer voor de kennisbanktool.
  assert.throws(() => fn({ request: '{"action":"catalog"}' }, { N8N_WEBHOOK_TOKEN: "fallback" }, Buffer), /AUTH_UNAVAILABLE/);
  assert.throws(() => fn({ request: '{"action":"catalog"}' }, { CRAWLER_INTERNAL_TOKEN: "x", CRAWLER_ADMIN_BASE_URL: "http://example.invalid/path" }, Buffer), /CONFIG_UNAVAILABLE/);
});

async function listen(server) { await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); return `http://127.0.0.1:${server.address().port}`; }
async function close(server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
test("real loopback gateway enforces utility bearer, current toggle, TOOL-only backend and stale version", async () => {
  let policy = enabled(), calls = 0, stale = false;
  const backend = http.createServer(async (req, res) => {
    assert.equal(req.url, "/v1/tools"); assert.equal(req.method, "POST"); assert.equal(req.headers.authorization, "Bearer " + "t".repeat(32)); calls++;
    let raw = ""; for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw); res.setHeader("content-type", "application/json");
    if (stale) { res.statusCode = 409; res.end(JSON.stringify({ error: "stale_version" })); } else res.end(JSON.stringify(responses[request.action]));
  });
  const backendUrl = await listen(backend);
  const cfg = configuration({ DOCUMENT_LIBRARY_URL: backendUrl, DOCUMENT_LIBRARY_ADMIN_TOKEN: "a".repeat(32), DOCUMENT_LIBRARY_TOOL_TOKEN: "t".repeat(32) });
  const app = express(); registerDocumentLibraryRoutes(app, { isAuthenticated: () => false, getSession: () => null, requireUser: (req, res) => res.sendStatus(401), token: "synthetic-utility", config: cfg, client: createClient(cfg), readFeatures: () => features.configuredFeatures({ filename: path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json"), policy }) });
  const gateway = http.createServer(app), url = await listen(gateway);
  const post = (body, token = "synthetic-utility") => fetch(url + "/api/document-library/tools", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  try {
    assert.equal((await post(read, "wrong")).status, 401); assert.equal(calls, 0);
    for (const action of ["catalog", "search", "read"]) { const request = action === "read" ? read : { action, ...(action === "search" ? { query: "woonbeleid" } : {}) }; const response = await post(request); assert.equal(response.status, 200); assert.deepEqual(await response.json(), responses[action]); }
    policy = config.normalizeConfig({}); assert.equal((await post(read)).status, 403); assert.equal(calls, 3);
    policy = null; assert.equal((await post(read)).status, 403); assert.equal(calls, 3);
    policy = enabled(); assert.equal((await post('{"action":"catalog","action":"read"}')).status, 400); assert.equal(calls, 3);
    stale = true; const response = await post(read); assert.equal(response.status, 409); assert.equal((await response.json()).error.code, "stale_version"); assert.equal(calls, 4);
  } finally { await close(gateway); await close(backend); }
});
test("generator hook exists after internal prompt reset", () => {
  const source = fs.readFileSync(path.join(root, "scripts/update-orchestrator-workflow.js"), "utf8");
  assert.ok(source.lastIndexOf("libraryBuilder.applyDocumentLibraryTool(wf)") > source.lastIndexOf("applyInternalWorkflows(data)"));
  assert.match(source, /libraryBuilder\.documentLibraryWorkflow\(\)/);
});
test("full read flat schema requires exact version and rejects action-specific or duplicate arguments", () => {
  assert.deepEqual({ ...builder.validateRequest(JSON.stringify(fullRequest)) }, toolBody(fullRequest));
  for (const change of [{ version_id: undefined }, { offset: 0 }, { limit: 1 }, { passage_id: ver + ":0" }, { query: "x" }, { user: "admin" }]) {
    const request = { ...fullRequest, ...change };
    assert.throws(() => builder.validateRequest(JSON.stringify(request)), /INVALID_INPUT/);
    assert.throws(() => toolBody(request), /INVALID_INPUT/);
  }
  assert.throws(() => builder.validateRequest(JSON.stringify(fullRequest).replace('"read_full"', '"read_full","action":"read_full"')), /INVALID_INPUT/);
});
test("full formatter and exported n8n Code node preserve exact Unicode text and contiguous ranges", () => {
  const response = fullResponse();
  const inline = new Function("$json", "$", "Buffer", builder.documentLibraryWorkflow().nodes[3].parameters.jsCode);
  const run = value => JSON.parse(inline(value, () => ({ first: () => ({ json: { request: JSON.stringify(fullRequest) } }) }), Buffer)[0].json.response);
  assert.deepEqual(run(response), response);
  assert.deepEqual(JSON.parse(builder.formatResult(response, fullRequest)), response);
  const bad = [ { completeness: false }, { total_chars: response.text.length }, { total_passages: 1 }, { text: response.text.slice(0, -1) }, { version_id: doc }, { limit_chars: 1 }, { next_cursor: null }, { text: "partial", completeness: true },
    { passage_ranges: response.passage_ranges.slice(1) }, { passage_ranges: response.passage_ranges.map((r, i) => i === 1 ? { ...r, ordinal: 0, passage_id: `${ver}:0` } : r) },
    { passage_ranges: response.passage_ranges.map((r, i) => i === 1 ? { ...r, start_char: r.start_char + 1 } : r) } ];
  for (const delta of bad) {
    assert.throws(() => run({ ...response, ...delta }), /INVALID_RESPONSE/);
    assert.throws(() => builder.formatResult({ ...response, ...delta }, fullRequest), /INVALID_RESPONSE/);
  }
  assert.match(builder.RULE, /catalog.*read_full/); assert.match(builder.RULE, /contextgrootte is onbekend/);
});
test("full refusal formatter exposes only fixed size limits, never partial text or upstream details", () => {
  const body = { ok: false, error: { code: "FULL_DOCUMENT_TOO_LARGE", total_chars: 200001, total_passages: 101, limit_chars: 200000, text: "DO NOT LEAK", message: "private" } };
  const result = JSON.parse(builder.formatResult(body, fullRequest));
  assert.equal(result.error.code, "FULL_DOCUMENT_TOO_LARGE"); assert.equal(result.error.total_chars, 200001);
  assert.doesNotMatch(JSON.stringify(result), /DO NOT LEAK|private|completeness/);
  assert.throws(() => builder.formatResult({ ...body, error: { ...body.error, limit_chars: 400001 } }, fullRequest), /INVALID_RESPONSE/);
});
test("full-read dedicated gateway budget exceeds regular 1 MiB but is bounded and policy revalidated", async () => {
  let mode = "full", available = true, calls = 0;
  // Six-byte JSON escapes produce >1MiB while text stays under the default char bound.
  const complete = fullResponse("\u0001".repeat(190000), 2000);
  assert.ok(Buffer.byteLength(JSON.stringify(complete)) > 1048576);
  const backend = http.createServer(async (req, res) => {
    calls++; assert.equal(req.headers.authorization, "Bearer " + "t".repeat(32));
    res.setHeader("content-type", "application/json");
    if (mode === "revoke") available = false;
    if (mode === "large") { res.statusCode = 413; return res.end(JSON.stringify({ error: "FULL_DOCUMENT_TOO_LARGE", total_chars: 200001, total_passages: 101, limit_chars: 200000, text: "private" })); }
    if (mode === "overflow") return res.end(JSON.stringify({ text: "x".repeat(4194304) }));
    res.end(JSON.stringify(mode === "invalid" ? { ...complete, completeness: false } : complete));
  });
  const cfg = configuration({ DOCUMENT_LIBRARY_URL: await listen(backend), DOCUMENT_LIBRARY_ADMIN_TOKEN: "a".repeat(32), DOCUMENT_LIBRARY_TOOL_TOKEN: "t".repeat(32) });
  const app = express(); registerDocumentLibraryRoutes(app, { isAuthenticated: () => false, getSession: () => null, requireUser: (req, res) => res.sendStatus(401), token: "utility", config: cfg, readFeatures: () => ({ toolAvailability: { document_library: available ? "available" : "disabled" } }) });
  const gateway = http.createServer(app), url = await listen(gateway);
  const post = body => fetch(url + "/api/document-library/tools", { method: "POST", headers: { authorization: "Bearer utility", "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    let response = await post(fullRequest); assert.equal(response.status, 200); assert.deepEqual(await response.json(), complete);
    response = await post(read); assert.equal(response.status, 502); // regular budget unchanged
    mode = "large"; response = await post(fullRequest); assert.equal(response.status, 413); const error = await response.json(); assert.equal(error.error.code, "FULL_DOCUMENT_TOO_LARGE"); assert.doesNotMatch(JSON.stringify(error), /private/);
    mode = "overflow"; response = await post(fullRequest); assert.equal(response.status, 502);
    mode = "invalid"; response = await post(fullRequest); assert.notEqual(response.status, 200); assert.doesNotMatch(JSON.stringify(await response.json()), /completeness|passage_ranges/);
    mode = "revoke"; response = await post(fullRequest); assert.equal(response.status, 403); assert.equal((await response.json()).error.code, "TOOL_DISABLED");
    const before = calls; assert.equal((await post(fullRequest)).status, 403); assert.equal(calls, before);
  } finally { await close(gateway); await close(backend); }
  assert.equal(configuration({ DOCUMENT_LIBRARY_FULL_READ_MAX_CHARS: "400001" }).toolConfigured, false);
});
test("utility API proxy alias reaches gateway/n8n/runners without service tokens", () => {
  const compose = fs.readFileSync(path.join(root, "docker-compose.yml"), "utf8");
  for (const [start, end] of [["\n  n8n:", "\n  n8n-log-pruner:"], ["\n  n8n-runners:", "\n  n8n-bootstrap:"]]) {
    const section = compose.slice(compose.indexOf(start), compose.indexOf(end) > compose.indexOf(start) ? compose.indexOf(end) : compose.indexOf(start) + 7000);
    assert.match(section, /API_PROXY_TOKEN:/); assert.doesNotMatch(section, /DOCUMENT_LIBRARY_(?:ADMIN|TOOL)_TOKEN/);
  }
  const server = fs.readFileSync(path.join(root, "services/admin-overlay/admin/server.js"), "utf8");
  assert.match(server, /token: String\(process\.env\.API_PROXY_TOKEN \|\| CRAWLER_INTERNAL_TOKEN\)\.trim\(\)/);
  assert.match(server.slice(server.indexOf("registerDocumentLibraryRoutes(app"), server.indexOf('app.use("/api/internal/manual"')), /policy: readOrchestratorConfig\(\)/);
});
