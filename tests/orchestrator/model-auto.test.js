"use strict";
// Keuze Auto in de modelkiezer: instellingen, indeling, opslag, routes, de workflow en LibreChat.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const lib = "../../services/admin-overlay/admin/lib/";
const auto = require(lib + "auto-model");
const { autoModelSignals } = require(lib + "auto-model-signals");
const { createModelStore, environmentDefaults: modelDefaults } = require(lib + "orchestrator-models");
const { registerModelRoutes } = require(lib + "orchestrator-model-routes");
const { applyAuto, overlayAppConfig, readAuto } = require("../../scripts/librechat-orchestrator-name");
const generator = require("../../scripts/orchestrator-auto-model-workflow");
const { cases } = require("./model-auto-cases.json");

const root = path.resolve(__dirname, "../..");
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-model-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const on = { GOVCHAT_MODEL_AUTO_ENABLED: "true" };

test("off by default; the environment turns it on and invalid values fail closed", () => {
  assert.deepEqual(auto.environmentDefaults({}), { enabled: false, default: false, label: "Auto", description: auto.DEFAULTS.description, models: ["luna", "terra", "sol"] });
  const env = auto.environmentDefaults({ ...on, GOVCHAT_MODEL_AUTO_DEFAULT: "true", GOVCHAT_MODEL_AUTO_LABEL: "Automatisch", GOVCHAT_MODEL_AUTO_MODELS: "sol, luna" });
  assert.deepEqual([env.enabled, env.default, env.label, env.models], [true, true, "Automatisch", ["luna", "sol"]]);
  for (const bad of [{ GOVCHAT_MODEL_AUTO_ENABLED: "ja" }, { GOVCHAT_MODEL_AUTO_DEFAULT: "true" }, { ...on, GOVCHAT_MODEL_AUTO_MODELS: "mars" },
    { ...on, GOVCHAT_MODEL_AUTO_MODELS: "luna,luna" }, { ...on, GOVCHAT_MODEL_AUTO_MODELS: "," }, { ...on, GOVCHAT_MODEL_AUTO_LABEL: "<b>Auto</b>" }]) {
    assert.throws(() => auto.environmentDefaults(bad), JSON.stringify(bad));
  }
  const good = auto.environmentDefaults(on);
  for (const bad of [{ ...good, extra: 1 }, { ...good, models: [] }, { ...good, enabled: "true" }, { ...good, description: "a\nb" }, { ...good, label: "x".repeat(41) }]) {
    assert.throws(() => auto.validateSettings(bad));
  }
});

test("every example question gets the expected level, and a conversation never scales down", () => {
  assert.ok(cases.length >= 12);
  for (const item of cases) {
    const signals = autoModelSignals(item.berichten);
    assert.equal(auto.classify(signals).level, item.niveau, `${item.naam}: ${JSON.stringify(signals)}`);
  }
  assert.ok([0, 1, 2].every(level => cases.some(item => item.niveau === level)), "elk niveau komt voor");
});

test("length, attachments and long conversations raise the level without any signal word", () => {
  const user = content => ({ role: "user", content });
  assert.equal(auto.classify(autoModelSignals([user("x ".repeat(350))])).level, 1);
  assert.equal(auto.classify(autoModelSignals([user("x ".repeat(3100))])).level, 2);
  assert.equal(auto.classify(autoModelSignals([user([{ type: "text", text: "Kijk" }, { type: "file", file: {} }, { type: "file", file: {} }])])).level, 2);
  assert.equal(auto.classify(autoModelSignals(Array.from({ length: 8 }, () => user("Ok")))).level, 1);
  assert.equal(auto.classify(autoModelSignals([user("Hoi"), { role: "assistant", content: "y".repeat(41000) }, user("Dank")])).level, 2);
  // Kapotte of vijandige invoer geeft het lichtste niveau en nooit een fout.
  for (const bad of [null, "tekst", [null, 5, { role: "user" }, { role: "user", content: [null, { type: "text" }] }]]) {
    assert.equal(auto.classify(autoModelSignals(bad)).level, 0);
  }
  assert.deepEqual(auto.normalizeSignals({ turns: "3", chars: "-5", heavy: ["1", "2"], lastHeavy: "true", vreemd: "x", maxChars: "1e99" }),
    { turns: 3, chars: 0, maxChars: 100000000, totalChars: 0, attachments: 0, images: 0, heavy: 0, medium: 0, lastHeavy: true, lastMedium: false });
});

test("signals are numbers and flags only: no text of the conversation leaves n8n", () => {
  const signals = autoModelSignals([{ role: "user", content: "Analyseer het dossier van mevrouw Voorbeeld, BSN 000000000." }]);
  for (const value of Object.values(signals)) assert.ok(typeof value === "number" || typeof value === "boolean");
  assert.doesNotMatch(JSON.stringify(signals), /Voorbeeld|000000000|dossier/);
});

test("the level maps onto the allowed, visible models from light to heavy", () => {
  const config = modelDefaults({});
  const pick = (models, level, visible = {}) => {
    const next = structuredClone(config);
    for (const [slot, value] of Object.entries(visible)) next.models[slot].visible = value;
    return auto.chooseSlot(next, { models }, { heavy: level === 2 ? 1 : 0, medium: level === 1 ? 1 : 0 }).slot;
  };
  assert.deepEqual([0, 1, 2].map(level => pick(["luna", "terra", "sol"], level)), ["luna", "terra", "sol"]);
  assert.deepEqual([0, 1, 2].map(level => pick(["luna", "sol"], level)), ["luna", "luna", "sol"]);
  assert.deepEqual([0, 1, 2].map(level => pick(["terra"], level)), ["terra", "terra", "terra"]);
  assert.deepEqual([0, 1, 2].map(level => pick(["luna", "terra", "sol"], level, { sol: false })), ["luna", "luna", "terra"], "een verborgen model wordt nooit gekozen");
  assert.equal(pick(["sol"], 2, { sol: false }), "luna", "niets toegestaan: de standaardkeuze");
});

test("store: a damaged settings file is reported and reset restores the environment", t => {
  const dir = temp(t);
  const store = auto.createAutoModelStore({ dataDir: dir, publishDir: path.join(dir, "publish"), env: on });
  store.save({ ...auto.DEFAULTS, enabled: true, models: ["luna"] });
  fs.writeFileSync(store.filename, "{kapot");
  assert.throws(() => store.read(), /herstel of reset/);
  assert.equal(store.reset().source, "environment");
});

test("store: panel wins over the environment, reset, public file without the allowed models, counts only", t => {
  const dir = temp(t);
  let now = Date.parse("2026-12-20T10:00:00Z");
  const store = auto.createAutoModelStore({ dataDir: dir, publishDir: path.join(dir, "publish"), env: on, now: () => now });
  assert.equal(store.read().source, "environment");
  assert.deepEqual(JSON.parse(fs.readFileSync(store.publicFilename, "utf8")), { version: 1, enabled: true, default: false, label: "Auto", description: auto.DEFAULTS.description });
  const saved = store.save({ enabled: true, default: true, label: "Slim", description: "Kiest zelf.", models: ["sol", "luna"] });
  assert.deepEqual([saved.source, saved.default, saved.models], ["admin", true, ["luna", "sol"]]);
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(store.publicFilename, "utf8")).label, "Slim");
  assert.doesNotMatch(fs.readFileSync(store.publicFilename, "utf8"), /models|luna|sol/);
  store.save({ ...auto.DEFAULTS, models: ["luna"] });
  assert.deepEqual(JSON.parse(fs.readFileSync(store.publicFilename, "utf8")), { version: 1, enabled: false });
  assert.equal(store.reset().source, "environment");

  store.record({ slot: "luna", level: 0 }); store.record({ slot: "luna", level: 0 }); store.record({ slot: "sol", level: 2 });
  store.record({ slot: "mars", level: 0 }); store.record({ slot: "luna", level: 9 });
  now += 40 * 86_400_000;
  store.record({ slot: "terra", level: 1 });
  assert.deepEqual(store.summary({ days: 30 }).slots, { luna: 0, terra: 1, sol: 0 });
  assert.deepEqual(store.summary({ days: 60 }).slots, { luna: 2, terra: 1, sol: 1 });
  assert.equal(store.summary({ days: 60 }).total, 4);
  store.flush();
  assert.equal(fs.statSync(store.countsFilename).mode & 0o777, 0o600);
  const again = auto.createAutoModelStore({ dataDir: dir, publishDir: path.join(dir, "publish"), env: on, now: () => now });
  assert.equal(again.summary({ days: 60 }).total, 4, "tellingen overleven een herstart");
});

async function panel(t, env = {}) {
  const dir = temp(t);
  const publishDir = path.join(dir, "publish");
  const app = express();
  app.use(express.json());
  const autoStore = auto.createAutoModelStore({ dataDir: dir, publishDir, env });
  await registerModelRoutes(app, { store: createModelStore({ dataDir: dir, publishDir, env: {} }), auto: autoStore,
    isAuthenticated: req => req.get("x-admin") === "1", requireUser: (req, res, next) => (req.get("x-user") === "1" ? next() : res.status(401).json({ ok: false })), token: "intern-token", extractToken: req => (req.get("authorization") || "").replace(/^Bearer /, ""), log: { error() {}, warn() {}, log() {} } });
  const server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, options = {}) => { const response = await fetch(base + url, options); return { status: response.status, body: await response.json() }; };
  const runtime = query => call(`/api/internal/orchestrator/models?${query}`, { headers: { authorization: "Bearer intern-token" } });
  const admin = (method, body) => call("/api/orchestrator/models/auto", { method, headers: { "x-admin": "1", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { runtime, admin, call, autoStore };
}

test("runtime route: auto picks a model from the signals; off or unknown falls back to the default", async t => {
  const { runtime, admin, call } = await panel(t);
  assert.deepEqual((await runtime("model=auto&heavy=1")).body, { slot: "luna", litellm_model: "gpt-5.4" }, "Auto uit: de standaardkeuze");
  assert.equal((await admin("POST", { ...auto.DEFAULTS, enabled: true, models: ["luna", "terra", "sol"] })).status, 200);
  assert.deepEqual((await runtime("model=auto")).body, { slot: "luna", litellm_model: "gpt-5.4", auto: true });
  assert.deepEqual((await runtime("model=auto&medium=1&lastMedium=true")).body, { slot: "terra", litellm_model: "govchat-terra", auto: true });
  assert.deepEqual((await runtime("model=AUTO&heavy=1")).body, { slot: "sol", litellm_model: "govchat-sol", auto: true });
  assert.deepEqual((await runtime("model=sol&heavy=0")).body, { slot: "sol", litellm_model: "govchat-sol" }, "handmatig kiezen blijft werken");
  assert.equal((await call("/api/internal/orchestrator/models?model=auto&heavy=1")).status, 401);
  const described = (await admin("GET")).body;
  assert.deepEqual(described.usage.slots, { luna: 1, terra: 1, sol: 1 });
  assert.equal(described.rules.heavyChars, 6000);
});

test("the chat can ask which model Auto chose for a conversation: logged-in users only, the name and never the LiteLLM model", async t => {
  const { runtime, admin, call } = await panel(t);
  const chat = "3f2b8c1e-5a4d-4e6f-9a7b-0c1d2e3f4a5b", other = "00000000-0000-4000-8000-000000000000";
  const ask = (id, headers = { "x-user": "1" }) => call(`/api/orchestrator/auto-choice?chat=${id}`, { headers });
  assert.equal((await admin("POST", { ...auto.DEFAULTS, enabled: true })).status, 200);
  assert.equal((await ask(chat, {})).status, 401);
  assert.deepEqual((await ask(chat)).body, { slot: null });
  await runtime(`model=auto&heavy=1&chat=${chat}`);
  const found = (await ask(chat.toUpperCase())).body;
  assert.deepEqual([found.slot, found.label], ["sol", "Sol"]);
  assert.ok(Number.isFinite(found.at));
  assert.doesNotMatch(JSON.stringify(found), /govchat-sol|litellm/);
  await runtime(`model=auto&chat=${chat}`);
  assert.equal((await ask(chat)).body.slot, "luna", "alleen de laatste keuze van het gesprek");
  assert.deepEqual((await ask(other)).body, { slot: null });
  await runtime("model=sol&chat=" + other);
  assert.deepEqual((await ask(other)).body, { slot: null }, "een vaste keuze wordt niet onthouden");
  assert.deepEqual((await ask("geen-nummer")).body, { slot: null });
});

test("the choice memory keeps only valid conversation ids, forgets after a while and stays small", () => {
  let now = 1_000_000;
  const memory = auto.createAutoChoiceMemory({ now: () => now, ttlMs: 1000, max: 2 });
  const id = n => `00000000-0000-4000-8000-00000000000${n}`;
  assert.equal(memory.remember("../../etc/passwd", "sol"), false);
  assert.equal(memory.remember(id(1), "mars"), false);
  assert.equal(memory.remember(id(1), "luna"), true);
  memory.remember(id(2), "terra"); memory.remember(id(3), "sol");
  assert.equal(memory.size(), 2);
  assert.equal(memory.get(id(1)), null, "de oudste vervalt");
  assert.deepEqual(memory.get(id(3)), { slot: "sol", at: now });
  now += 1001;
  assert.equal(memory.get(id(3)), null);
  memory.remember(id(4), "luna");
  assert.equal(memory.size(), 1);
});

test("admin route: needs a session, validates, and reset returns to the environment", async t => {
  const { admin, call } = await panel(t, on);
  assert.equal((await call("/api/orchestrator/models/auto")).status, 401);
  assert.equal((await admin("GET")).body.source, "environment");
  assert.equal((await admin("POST", { ...auto.DEFAULTS, default: true })).status, 400, "standaard zonder aan");
  assert.equal((await admin("POST", { ...auto.DEFAULTS, models: ["mars"] })).status, 400);
  assert.equal((await admin("POST", { ...auto.DEFAULTS, enabled: true, default: true })).body.source, "admin");
  assert.equal((await call("/api/orchestrator/models/auto", { method: "POST", headers: { "x-admin": "1", "content-type": "application/json", origin: "https://elders.example" }, body: "{}" })).status, 403);
  assert.deepEqual([(await admin("DELETE")).body.source, (await admin("GET")).body.enabled], ["environment", true]);
});

test("the workflow block is generated, sends only signals and keeps the manual choice unchanged", () => {
  const filename = path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json");
  const before = fs.readFileSync(filename, "utf8");
  const data = JSON.parse(before);
  for (const workflow of data) generator.applyAutoModel(workflow);
  assert.equal(JSON.stringify(data, null, 2) + "\n", before, "draai node scripts/orchestrator-auto-model-workflow.js en commit het resultaat");
  const code = data[0].nodes.find(node => node.id === "DetectImageMessages").parameters.jsCode;
  assert.ok(code.includes(autoModelSignals.toString()), "de functie in de workflow is die uit het beheerpaneel");
  assert.equal(code.split(generator.BLOCK_BEGIN).length, 2);

  // Voer het blok uit zoals n8n dat doet, met een nagemaakt beheerpaneel.
  const run = async (slot, messages, sessionId = "3f2b8c1e-5a4d-4e6f-9a7b-0c1d2e3f4a5b") => {
    const urls = [];
    const body = `const isObj = v => v && typeof v === 'object' && !Array.isArray(v);\n${generator.BLOCK}\nreturn { orchestratorModel, urls };`;
    const requestJson = async url => { urls.push(url); return { litellm_model: "gekozen-model" }; };
    const fn = new (Object.getPrototypeOf(async () => {}).constructor)("raw", "messages", "requestJson", "overlayBaseUrl", "promptToken", "urls", "payload", body);
    return fn({ query: { model: slot } }, messages, requestJson, "http://paneel", "token", urls, { sessionId });
  };
  return Promise.all([run("auto", [{ role: "user", content: "Analyseer het dossier van mevrouw Voorbeeld." }]), run("sol", [{ role: "user", content: "Analyseer dit." }])]).then(([viaAuto, manual]) => {
    assert.equal(viaAuto.orchestratorModel, "gekozen-model");
    const url = new URL(viaAuto.urls[0]);
    assert.equal(url.searchParams.get("model"), "auto");
    assert.equal(url.searchParams.get("heavy"), "1");
    assert.equal(url.searchParams.get("lastHeavy"), "true");
    assert.doesNotMatch(viaAuto.urls[0], /Voorbeeld|dossier/i);
    assert.equal(url.searchParams.get("chat"), "3f2b8c1e-5a4d-4e6f-9a7b-0c1d2e3f4a5b", "het gespreksnummer gaat mee voor de regel onder het antwoord");
    assert.equal(manual.urls[0], "http://paneel/api/internal/orchestrator/models?model=sol");
    return run("auto", [{ role: "user", content: "Hallo" }], "geen nummer&model=sol");
  }).then(odd => {
    assert.equal(new URL(odd.urls[0]).searchParams.has("chat"), false, "alleen een geldig gespreksnummer gaat mee");
    assert.equal(new URL(odd.urls[0]).searchParams.get("model"), "auto");
  });
});

test("LibreChat shows Auto first when it is on, as default when chosen, and never when it is off", t => {
  const spec = model => ({ name: model, label: model, default: model === "luna", preset: { endpoint: "govchat-orchestrator", model } });
  const models = { enabled: true, default: "luna", models: ["luna", "terra", "sol"].map(name => ({ name, label: name, description: name, visible: true })) };
  const list = ["luna", "terra", "sol"].map(spec);
  assert.deepEqual(applyAuto(list, models, null), list);
  assert.deepEqual(applyAuto([...list, spec("auto")], models, null).map(item => item.name), ["luna", "terra", "sol"], "een Auto uit YAML verdwijnt als Auto uit staat");
  const shown = applyAuto(list, models, { default: false, label: "Auto", description: "Kiest zelf." });
  assert.deepEqual(shown.map(item => [item.name, item.default]), [["auto", false], ["luna", true], ["terra", false], ["sol", false]]);
  assert.deepEqual(shown[0].preset, { endpoint: "govchat-orchestrator", model: "auto" });
  const asDefault = applyAuto(list, models, { default: true, label: "Auto", description: "Kiest zelf." });
  assert.deepEqual(asDefault.filter(item => item.default).map(item => item.name), ["auto"]);
  assert.deepEqual(applyAuto(list, { ...models, enabled: false }, { default: true, label: "Auto", description: "x" }).map(item => item.name), ["luna", "terra", "sol"], "zonder kiezer geen Auto");

  const config = { endpoints: { custom: [{ name: "govchat-orchestrator", models: { default: ["luna", "terra", "sol"], fetch: false } }] }, modelSpecs: { list } };
  const result = overlayAppConfig(config, "Assistent", models, { default: false, label: "Auto", description: "Kiest zelf." });
  assert.ok(result.endpoints.custom[0].models.default.includes("auto"));
  assert.equal(result.modelSpecs.list[0].preset.modelLabel, "Assistent");
  assert.deepEqual(overlayAppConfig(config, "Assistent", models, null).endpoints.custom[0].models.default, ["luna", "terra", "sol"]);

  const dir = temp(t);
  const file = path.join(dir, "orchestrator-auto.json");
  assert.equal(readAuto({ filename: file }), null, "geen bestand: geen Auto");
  fs.writeFileSync(file, JSON.stringify({ version: 1, enabled: false }));
  assert.equal(readAuto({ filename: file }), null);
  fs.writeFileSync(file, JSON.stringify(auto.publicMetadata(auto.environmentDefaults(on))));
  assert.deepEqual(readAuto({ filename: file }), { default: false, label: "Auto", description: auto.DEFAULTS.description });
  for (const bad of ["{kapot", JSON.stringify({ version: 1, enabled: true, default: false, label: "<img>", description: "x" }), JSON.stringify({ version: 1, enabled: true, default: false, label: "Auto", description: "x", litellm_model: "geheim" })]) {
    fs.writeFileSync(file, bad);
    assert.throws(() => readAuto({ filename: file }), /ongeldig of onleesbaar/);
  }
  fs.symlinkSync(file, path.join(dir, "link.json"));
  assert.throws(() => readAuto({ filename: path.join(dir, "link.json") }));
});

test("bridge and librechat.yaml know the route for auto", () => {
  const routes = JSON.parse(fs.readFileSync(path.join(root, "bridge/models.json"), "utf8"));
  assert.equal(routes.auto, "http://n8n:5678/webhook/orchestrator?model=auto");
  assert.match(fs.readFileSync(path.join(root, "librechat.yaml"), "utf8"), /\n {10}- sol\n {10}- auto\n/);
});
