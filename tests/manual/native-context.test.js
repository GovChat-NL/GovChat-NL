"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), Module = require("node:module");

test("pinned native configuration middleware injects request-only proof without mutating cache or model data", async t => {
  const root = process.env.GOVCHAT_TEST_LIBRECHAT_ROOT || "/app";
  const filename = path.join(root, "api/server/middleware/config/app.js");
  if (!fs.existsSync(filename)) return t.skip("requires pinned native LibreChat source/runtime");
  require("module-alias").addAlias("~", path.join(root, "api"));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "native-manual-proof-"));
  const policy = path.join(directory, "policy.json"); fs.writeFileSync(policy, JSON.stringify({ enabled: true, agentEnabled: true }));
  const source = { endpoints: { custom: [{ name: "govchat-orchestrator", apiKey: "synthetic-server-key", baseURL: "http://n8n-openai-bridge:3333/v1", models: { fetch: false }, headers: { "X-Existing": "preserved" } }] } };
  const original = Module._load;
  Module._load = function (name, parent, main) {
    if (name === "~/server/services/Config") return { getAppConfig: async () => source };
    return original.apply(this, arguments);
  };
  let reads = 0;
  const runtime = require("../../scripts/librechat-manual-context-preload").install({ token: "native-service", port: 0, policyFile: policy,
    context: { user: async req => { reads++; return req.get("authorization") === "Bearer current-native-token" ? { userId: "native-user", capabilities: ["chat", "prompts"], rights: ["prompts.use"] } : null; } } });
  await new Promise(resolve => runtime.server.once("listening", resolve));
  t.after(async () => { Module._load = original; await new Promise(resolve => runtime.server.close(resolve)); fs.rmSync(directory, { recursive: true, force: true }); });
  delete require.cache[filename];
  const middleware = require(filename);
  const ordinary = { body: { endpoint: "unrelated-chat" }, user: { id: "native-user" }, headers: { authorization: "Bearer current-native-token" } };
  await new Promise((resolve, reject) => middleware(ordinary, {}, error => error ? reject(error) : resolve()));
  assert.equal(reads, 0);
  const req = { body: { endpoint: "govchat-orchestrator", messages: [{ role: "user", content: "Leg prompts uit" }] }, user: { id: "native-user" }, headers: { authorization: "Bearer current-native-token" } };
  await new Promise((resolve, reject) => middleware(req, {}, error => error ? reject(error) : resolve()));
  const headers = req.config.endpoints.custom[0].headers;
  assert.match(headers["x-govchat-manual-handle"], /^[A-Za-z0-9_-]{43}$/);
  assert.equal(headers["X-Existing"], "preserved");
  assert.deepEqual(source.endpoints.custom[0].headers, { "X-Existing": "preserved" });
  const initialized = await require("@librechat/api").initializeCustom({ endpoint: "govchat-orchestrator", req,
    model_parameters: { model: "govchat-orchestrator" }, db: { getUserKey: async () => "", getUserKeyValues: async () => ({}) } });
  assert.equal(initialized.configOptions.defaultHeaders["x-govchat-manual-handle"], headers["x-govchat-manual-handle"]);
  assert.equal(initialized.configOptions.defaultHeaders["x-govchat-manual-request"], headers["x-govchat-manual-request"]);
  assert.ok(!JSON.stringify(req.body).includes("current-native-token"));
  assert.ok(!JSON.stringify(req.body).includes(headers["x-govchat-manual-handle"]));
  fs.writeFileSync(policy, JSON.stringify({ enabled: false, agentEnabled: true }));
  const beforeDisabled = reads;
  const disabled = { ...req, config: undefined };
  await new Promise((resolve, reject) => middleware(disabled, {}, error => error ? reject(error) : resolve()));
  assert.equal(disabled.config.endpoints.custom[0].headers["x-govchat-manual-handle"], undefined);
  assert.equal(reads, beforeDisabled);
});
