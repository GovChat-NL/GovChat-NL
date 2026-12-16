"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createModelStore, environmentDefaults, validateConfig, validatePublicMetadata, resolveModel } =
  require("../../services/admin-overlay/admin/lib/orchestrator-models");
const { registerModelRoutes } = require("../../services/admin-overlay/admin/lib/orchestrator-model-routes");
const { createLitellmModelCatalog, checkModels } = require("../../services/admin-overlay/admin/lib/litellm-model-catalog");
const { applyModels, overlayAppConfig, readModels } = require("../../scripts/librechat-orchestrator-name");

const spec = model => ({ name: model, label: model, preset: { endpoint: "govchat-orchestrator", model } });
function tempStore(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "models-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return createModelStore({ dataDir: root, publishDir: path.join(root, "publish"), env });
}

test("environment defaults: GovChat standard, overridable per field, invalid values fail closed", () => {
  const base = environmentDefaults({});
  assert.equal(base.enabled, true);
  assert.equal(base.default, "luna");
  assert.deepEqual(Object.fromEntries(Object.entries(base.models).map(([k, v]) => [k, v.litellm_model])),
    { luna: "gpt-5.4", terra: "govchat-terra", sol: "govchat-sol" });
  const env = environmentDefaults({ GOVCHAT_MODEL_CHOICE_ENABLED: "false", GOVCHAT_MODEL_DEFAULT: "terra",
    N8N_ORCHESTRATOR_MODEL_SOL: "azure/sol-x", GOVCHAT_MODEL_SOL_LABEL: "Zon", GOVCHAT_MODEL_SOL_VISIBLE: "false" });
  assert.equal(env.enabled, false);
  assert.equal(env.default, "terra");
  assert.deepEqual(env.models.sol, { label: "Zon", description: base.models.sol.description, litellm_model: "azure/sol-x", visible: false });
  for (const bad of [{ GOVCHAT_MODEL_CHOICE_ENABLED: "yes" }, { GOVCHAT_MODEL_DEFAULT: "mars" }, { N8N_ORCHESTRATOR_MODEL_LUNA: "bad model" },
    { GOVCHAT_MODEL_TERRA_LABEL: "<b>x</b>" }, { GOVCHAT_MODEL_LUNA_VISIBLE: "false" }]) {
    assert.throws(() => environmentDefaults(bad));
  }
});

test("validation rejects unknown fields, missing slots, unsafe text and a hidden default", () => {
  const good = environmentDefaults({});
  assert.deepEqual(validateConfig(structuredClone(good)), good);
  const mutate = fn => { const value = structuredClone(good); fn(value); return value; };
  for (const bad of [
    mutate(v => { v.extra = 1; }), mutate(v => { delete v.models.sol; }), mutate(v => { v.models.mars = v.models.sol; }),
    mutate(v => { v.models.luna.label = ""; }), mutate(v => { v.models.luna.label = "x".repeat(41); }),
    mutate(v => { v.models.luna.description = "a\nb"; }), mutate(v => { v.models.terra.litellm_model = "../x y"; }),
    mutate(v => { v.models.terra.visible = "true"; }), mutate(v => { v.default = "sol"; v.models.sol.visible = false; }),
    mutate(v => { v.models.luna.secret = "x"; }), mutate(v => { v.enabled = 1; }),
  ]) assert.throws(() => validateConfig(bad));
});

test("store: admin override > environment, reset, public metadata never contains LiteLLM models", t => {
  const store = tempStore(t, { N8N_ORCHESTRATOR_MODEL_SOL: "env-sol" });
  assert.equal(store.read().source, "environment");
  assert.equal(store.read().models.sol.litellm_model, "env-sol");
  const next = structuredClone(store.read());
  delete next.source; delete next.defaults;
  next.models.sol.litellm_model = "admin-sol"; next.models.terra.visible = false; next.models.luna.label = "Maan";
  const saved = store.save(next);
  assert.equal(saved.source, "admin");
  assert.equal(saved.models.sol.litellm_model, "admin-sol");
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  const published = fs.readFileSync(store.publicFilename, "utf8");
  assert.ok(!published.includes("admin-sol") && !published.includes("litellm"));
  const metadata = validatePublicMetadata(JSON.parse(published));
  assert.deepEqual(metadata.models.map(m => [m.name, m.label, m.visible]), [["luna", "Maan", true], ["terra", "Terra", false], ["sol", "Sol", true]]);
  assert.equal(store.reset().source, "environment");
  assert.ok(!fs.readdirSync(path.dirname(store.filename)).includes(path.basename(store.filename)));
  assert.equal(validatePublicMetadata(JSON.parse(fs.readFileSync(store.publicFilename, "utf8"))).models[0].label, "Luna");
});

test("store: a corrupt override needs a reset; a symlinked override is refused", t => {
  const corrupt = tempStore(t);
  corrupt.read();
  fs.mkdirSync(path.dirname(corrupt.filename), { recursive: true });
  fs.writeFileSync(corrupt.filename, "{}", { flag: "wx" });
  assert.throws(() => corrupt.read(), /reset vereist/);
  assert.equal(corrupt.reset().source, "environment");
  const linked = tempStore(t);
  const value = structuredClone(linked.read()); delete value.source; delete value.defaults;
  fs.mkdirSync(path.dirname(linked.filename), { recursive: true });
  fs.symlinkSync(linked.publicFilename, linked.filename);
  assert.throws(() => linked.save(value));
});

test("runtime resolution: chosen visible slot, otherwise the default slot", () => {
  const config = environmentDefaults({});
  assert.deepEqual(resolveModel(config, "sol"), { slot: "sol", litellm_model: "govchat-sol" });
  assert.deepEqual(resolveModel(config, " TERRA "), { slot: "terra", litellm_model: "govchat-terra" });
  for (const requested of ["", undefined, "mars", "constructor", "__proto__", "govchat-sol"]) assert.equal(resolveModel(config, requested).slot, "luna");
  assert.equal(resolveModel({ ...config, models: { ...config.models, sol: { ...config.models.sol, visible: false } } }, "sol").slot, "luna");
  assert.equal(resolveModel({ ...config, enabled: false, default: "terra" }, "sol").slot, "terra");
});

test("LibreChat overlay applies labels, visibility, default and on/off from the published metadata", t => {
  const store = tempStore(t);
  const list = [spec("luna"), spec("terra"), spec("sol"), { name: "other", label: "Other", preset: { endpoint: "other" } }];
  const value = structuredClone(store.read()); delete value.source; delete value.defaults;
  value.models.terra.visible = false; value.models.sol.label = "Zon"; value.default = "sol";
  store.save(value);
  const metadata = readModels({ filename: store.publicFilename });
  const applied = applyModels(list, metadata);
  assert.deepEqual(applied.map(s => [s.name, s.label, s.default]), [["luna", "Luna", false], ["sol", "Zon", true], ["other", "Other", undefined]]);
  const result = overlayAppConfig({ modelSpecs: { list } }, "LAICA", metadata);
  assert.deepEqual(result.modelSpecs.list.filter(s => s.preset.endpoint === "govchat-orchestrator").map(s => [s.label, s.preset.modelLabel]),
    [["Luna", "LAICA"], ["Zon", "LAICA"]]);
  value.enabled = false;
  store.save(value);
  const off = overlayAppConfig({ modelSpecs: { list } }, "LAICA", readModels({ filename: store.publicFilename }));
  assert.deepEqual(off.modelSpecs.list.map(s => [s.name, s.label]), [["sol", "LAICA"], ["other", "Other"]], "one choice left: it is the assistant");
  assert.equal(applyModels(list, null), list, "no published metadata: librechat.yaml as-is");
  assert.equal(readModels({ filename: path.join(os.tmpdir(), "absent-models.json") }), null);
  fs.writeFileSync(store.publicFilename, JSON.stringify({ version: 1 }));
  assert.throws(() => readModels({ filename: store.publicFilename }));
});

test("routes: admin session for management, bearer token for n8n, which only learns its own model", async t => {
  const store = tempStore(t);
  const app = express();
  app.use("/api/orchestrator/models", express.json());
  let admin = false;
  registerModelRoutes(app, { store, isAuthenticated: () => admin, token: "secret-token", extractToken: req => (req.get("authorization") || "").replace(/^Bearer /, "") });
  const server = app.listen(0); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base + "/api/orchestrator/models")).status, 401);
  assert.equal((await fetch(base + "/api/internal/orchestrator/models?model=sol")).status, 401);
  const runtime = await fetch(base + "/api/internal/orchestrator/models?model=sol", { headers: { authorization: "Bearer secret-token" } });
  assert.deepEqual(await runtime.json(), { slot: "sol", litellm_model: "govchat-sol" });
  admin = true;
  const current = await (await fetch(base + "/api/orchestrator/models")).json();
  assert.equal(current.source, "environment");
  const body = { enabled: current.enabled, default: current.default, models: current.models };
  body.models.sol.litellm_model = "admin-sol";
  assert.equal((await fetch(base + "/api/orchestrator/models", { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify(body) })).status, 403);
  assert.equal((await fetch(base + "/api/orchestrator/models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, extra: 1 }) })).status, 400);
  const saved = await fetch(base + "/api/orchestrator/models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).source, "admin");
  const after = await fetch(base + "/api/internal/orchestrator/models?model=sol", { headers: { authorization: "Bearer secret-token" } });
  assert.equal((await after.json()).litellm_model, "admin-sol");
  assert.equal((await (await fetch(base + "/api/orchestrator/models", { method: "DELETE" })).json()).source, "environment");
});

test("routes: a model LiteLLM does not serve is refused, reported in the admin view and logged at startup", async t => {
  const store = tempStore(t);
  const app = express();
  app.use("/api/orchestrator/models", express.json());
  let served = ["voorbeeld-luna", "voorbeeld-zon"];
  const catalog = { list: async () => ({ status: "ok", models: served }) };
  const logged = [];
  const log = { error: m => logged.push(["error", m]), warn: m => logged.push(["warn", m]), log: m => logged.push(["log", m]) };
  const startup = await registerModelRoutes(app, { store, isAuthenticated: () => true, token: "secret-token",
    extractToken: () => "", catalog, log });
  assert.equal(startup.status, "missing");
  assert.match(logged[0][1], /LiteLLM kent deze gekozen modellen niet: gpt-5\.4 \(luna\), govchat-terra \(terra\), govchat-sol \(sol\)/);
  assert.match(logged[0][1], /voorbeeld-luna, voorbeeld-zon/);
  const server = app.listen(0); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const current = await (await fetch(base + "/api/orchestrator/models")).json();
  assert.equal(current.modelCheck.status, "missing");
  assert.deepEqual(current.modelCheck.available, served);
  const body = { enabled: current.enabled, default: current.default, models: current.models };
  body.models.luna.litellm_model = "voorbeeld-luna";
  body.models.terra.litellm_model = "voorbeeld-luna";
  const refused = await fetch(base + "/api/orchestrator/models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /LiteLLM kent deze modellen niet: govchat-sol \(sol\)/);
  assert.equal(store.read().source, "environment");
  body.models.sol.litellm_model = "voorbeeld-zon";
  const saved = await fetch(base + "/api/orchestrator/models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).modelCheck.status, "ok");
  // LiteLLM down: never blocks saving, the check says it could not run.
  catalog.list = async () => ({ status: "unavailable", reason: "LiteLLM onbereikbaar" });
  body.models.sol.litellm_model = "nog-onbekend";
  const offline = await fetch(base + "/api/orchestrator/models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal(offline.status, 200);
  assert.equal((await offline.json()).modelCheck.status, "unavailable");
});

test("LiteLLM catalog: reads only model ids, caches, and reports outages without throwing", async () => {
  let calls = 0; let clock = 0;
  const seen = [];
  const fetchImpl = async (url, options) => {
    calls++; seen.push([url, options.headers.Authorization]);
    return { ok: true, status: 200, json: async () => ({ data: [{ id: "b" }, { id: "a" }, { id: 7 }, { id: "a" }] }) };
  };
  const catalog = createLitellmModelCatalog({ url: "http://litellm:4000/v1/", key: "test-key", fetchImpl, now: () => clock });
  assert.deepEqual(await catalog.list(), { status: "ok", models: ["a", "b"] });
  await catalog.list();
  assert.equal(calls, 1);
  clock = 61_000; await catalog.list();
  assert.equal(calls, 2);
  assert.deepEqual(seen[0], ["http://litellm:4000/v1/models", "Bearer test-key"]);
  assert.equal((await createLitellmModelCatalog({ url: "http://x", key: "" }).list()).status, "unavailable");
  const down = createLitellmModelCatalog({ url: "http://x", key: "k", fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  assert.deepEqual(await down.list(), { status: "unavailable", reason: "LiteLLM onbereikbaar" });
  const denied = createLitellmModelCatalog({ url: "http://x", key: "k", fetchImpl: async () => ({ ok: false, status: 401 }) });
  assert.equal((await denied.list()).reason, "LiteLLM gaf HTTP 401");
  assert.equal(checkModels(environmentDefaults({}), null).status, "unavailable");
});

test("published model choice: only Luna/Terra/Sol in the selector, also with a YAML without specs", t => {
  const store = tempStore(t);
  store.read();
  const metadata = readModels({ filename: store.publicFilename });
  // An older or server-specific librechat.yaml: no modelSpecs and the endpoint selector on.
  const config = { interfaceConfig: { modelSelect: true, parameters: true }, endpoints: { custom: [{ name: "govchat-orchestrator" }] } };
  const result = overlayAppConfig(config, "LAICA", metadata);
  assert.equal(result.interfaceConfig.modelSelect, false);
  assert.equal(result.interfaceConfig.parameters, true);
  assert.equal(result.modelSpecs.prioritize, true);
  assert.deepEqual(result.modelSpecs.list.map(s => [s.name, s.label, s.preset.endpoint, s.preset.model, s.preset.modelLabel, s.default]), [
    ["luna", "Luna", "govchat-orchestrator", "luna", "LAICA", true],
    ["terra", "Terra", "govchat-orchestrator", "terra", "LAICA", false],
    ["sol", "Sol", "govchat-orchestrator", "sol", "LAICA", false],
  ]);
  assert.equal(config.interfaceConfig.modelSelect, true, "the LibreChat config object itself is not mutated");
  // YAML specs keep their own fields; only missing slots are added.
  const partial = overlayAppConfig({ modelSpecs: { list: [{ ...spec("luna"), iconURL: "/custom.svg" }] } }, "LAICA", metadata);
  assert.deepEqual(partial.modelSpecs.list.map(s => [s.name, s.iconURL]), [["luna", "/custom.svg"], ["terra", "/assets/logo.svg"], ["sol", "/assets/logo.svg"]]);
  // Without published metadata (no GovChat Admin) librechat.yaml stays authoritative.
  assert.equal(overlayAppConfig(config, "LAICA", null).interfaceConfig.modelSelect, true);
  assert.equal(overlayAppConfig(config, "LAICA", null).modelSpecs, undefined);
});

test("librechat.yaml never fetches bridge routes into the orchestrator model list", () => {
  const yaml = fs.readFileSync(path.join(__dirname, "../../librechat.yaml"), "utf8");
  const block = yaml.slice(yaml.indexOf("- name: govchat-orchestrator"), yaml.indexOf("- name: govchat-beleidskompas"));
  assert.match(block, /fetch: false/);
  assert.doesNotMatch(block, /beleidskompas/);
});
