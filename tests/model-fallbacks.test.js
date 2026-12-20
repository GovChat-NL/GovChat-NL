"use strict";
// Uitwijkmodel in GovChat Admin (docs/uitwijkmodel.md): voorrang, publicatie
// voor de LiteLLM-callback, de statusregel en de beheerroutes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const express = require("express");
const { createModelFallbackSettings, registerModelFallbackRoutes, fallbacks, formatFallbacks, readUsage } =
  require("../services/admin-overlay/admin/lib/model-fallbacks");
const { createSystemStatus, summarize } = require("../services/admin-overlay/admin/lib/system-status");

const NOW = Date.parse("2026-12-18T12:00:00Z");

function make(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "uitwijkmodel-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, "data"), configDir = path.join(root, "uitwijkmodel");
  const settings = createModelFallbackSettings({ dataDir, configDir, env, now: () => NOW });
  return { root, dataDir, configDir, settings, published: path.join(configDir, "instellingen", "uitwijkmodel.json") };
}
const row = (settings, key) => settings.describe().settings.find(item => item.key === key);
function usage(configDir, name, events) {
  fs.mkdirSync(path.join(configDir, "gebruik"), { recursive: true });
  fs.writeFileSync(path.join(configDir, "gebruik", name), JSON.stringify({ version: 1, events }));
}

test("standaard geen uitwijkmodel, niets gepubliceerd en geen regel op de statuspagina", t => {
  const { settings, published } = make(t);
  settings.init();
  const described = settings.describe();
  assert.equal(described.active, false);
  assert.deepEqual(row(settings, "fallbacks").value, {});
  assert.equal(row(settings, "fallbacks").source, "default");
  assert.equal(row(settings, "retries").value, 2);
  assert.equal(fs.existsSync(published), false);
  assert.equal(settings.statusItem(), null);
});

test("omgeving levert de standaard; het paneel wint en publiceert alleen zijn eigen keuze", t => {
  const { settings, published } = make(t, { LITELLM_FALLBACKS: "govchat-default=govchat-uitwijk", LITELLM_FALLBACK_RETRIES: "1" });
  settings.init();
  assert.equal(fs.existsSync(published), false, "omgevingswaarden leest LiteLLM zelf");
  assert.equal(row(settings, "fallbacks").source, "environment");
  assert.equal(row(settings, "fallbacks").text, "govchat-default=govchat-uitwijk");
  assert.equal(settings.describe().active, true);

  settings.save({ fallbacks: "govchat-default=reserve-a, reserve-b; govchat-terra=reserve-a" });
  assert.deepEqual(JSON.parse(fs.readFileSync(published, "utf8")),
    { version: 1, overrides: { fallbacks: { "govchat-default": ["reserve-a", "reserve-b"], "govchat-terra": ["reserve-a"] } } });
  assert.equal(row(settings, "fallbacks").source, "admin");
  assert.equal(row(settings, "fallbacks").environmentText, "govchat-default=govchat-uitwijk");
  assert.equal(row(settings, "retries").source, "environment");

  // Bewust uitzetten in het paneel, ondanks de omgeving.
  settings.save({ fallbacks: "" });
  assert.deepEqual(JSON.parse(fs.readFileSync(published, "utf8")).overrides.fallbacks, {});
  assert.equal(settings.describe().active, false);

  settings.reset();
  assert.equal(fs.existsSync(published), false);
  assert.equal(row(settings, "fallbacks").source, "environment");
});

test("ongeldige invoer wordt geweigerd met een begrijpelijke melding", t => {
  const { settings } = make(t);
  for (const [input, message] of [
    [{ fallbacks: "govchat-default" }, /mist een "="/],
    [{ fallbacks: "govchat-default=govchat-default" }, /naar zichzelf/],
    [{ fallbacks: "a=b; a=c" }, /twee keer/],
    [{ fallbacks: "<b>=c" }, /geen geldige modelnaam/],
    [{ retries: 9 }, /0 tot en met 5/],
    [{ onbekend: 1 }, /Onbekende instelling/],
  ]) assert.throws(() => settings.save(input), error => error.status === 400 && message.test(error.message));
});

test("de regels voor de invoer zijn gelijk aan die van de LiteLLM-callback", () => {
  const cases = ["a=b, c; d=e\nf=g", "azure/gpt-5.4=gpt-5.4-eu", "x=y y", ""];
  const python = JSON.parse(execFileSync("python3", ["-c", `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("m", "litellm/govchat_uitwijkmodel.py")
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
print(json.dumps([m.parse_fallbacks(c) for c in json.loads(sys.argv[1])]))`, JSON.stringify(cases)], { cwd: path.join(__dirname, ".."), encoding: "utf8" }));
  assert.deepEqual(cases.map(fallbacks), python);
  assert.equal(formatFallbacks(fallbacks("a=b,c; d=e")), "a=b,c; d=e");
});

test("statuspagina: ingesteld maar niet nodig, en uitgeweken met tellingen per model", t => {
  const { settings, configDir } = make(t, { LITELLM_FALLBACKS: "govchat-default=govchat-uitwijk" });
  assert.equal(settings.statusItem().state, "ok");
  assert.match(settings.statusItem().detail, /niet nodig geweest/);
  usage(configDir, "gebruik-litellm-1.json", [
    { tijd: "2026-12-18T11:00:00Z", van: "govchat-default", naar: "govchat-uitwijk" },
    { tijd: "2026-12-18T11:30:00Z", van: "govchat-default", naar: "govchat-uitwijk" },
    { tijd: "2026-12-10T11:30:00Z", van: "govchat-default", naar: "govchat-uitwijk" },
  ]);
  usage(configDir, "gebruik-litellm-2.json", [{ tijd: "2026-12-18T11:45:00Z", van: "govchat-terra", naar: "govchat-uitwijk" }]);
  fs.writeFileSync(path.join(configDir, "gebruik", "gebruik-kapot.json"), "{");
  const item = settings.statusItem();
  assert.equal(item.state, "uitgeweken");
  assert.match(item.detail, /3 keer uitgeweken: govchat-default → govchat-uitwijk \(2×\), govchat-terra → govchat-uitwijk \(1×\)/);
  assert.equal(item.lastAt, "2026-12-18T11:45:00.000Z");
  assert.equal(summarize([{ state: "ok" }, item]).state, "uitgeweken");
  assert.equal(summarize([{ state: "storing" }, item]).state, "storing");
});

test("ook zonder instelling toont de status recent uitwijken (bijvoorbeeld net uitgezet)", t => {
  const { settings, configDir } = make(t);
  usage(configDir, "gebruik-a.json", [{ tijd: "2026-12-18T11:00:00Z", van: "a", naar: "b" }]);
  assert.equal(settings.statusItem().state, "uitgeweken");
});

test("gebruik leest alleen geldige gebeurtenissen en nooit inhoud", t => {
  const { configDir } = make(t);
  usage(configDir, "gebruik-a.json", [{ tijd: "2026-12-18T11:00:00Z", van: "a", naar: "b", inhoud: "geheim" }, { tijd: "nooit", van: "a", naar: "b" }, { tijd: "2026-12-18T11:00:00Z", van: "<x>", naar: "b" }]);
  fs.writeFileSync(path.join(configDir, "gebruik", "iets-anders.json"), JSON.stringify({ events: [{ tijd: "2026-12-18T11:00:00Z", van: "a", naar: "b" }] }));
  const result = readUsage(path.join(configDir, "gebruik"), NOW);
  assert.equal(result.last24h, 1);
  assert.deepEqual(Object.keys(result.pairs[0]).sort(), ["count", "from", "lastAt", "to"]);
});

test("de statuspagina neemt de regel van het uitwijkmodel op", async t => {
  const { settings, configDir } = make(t, { LITELLM_FALLBACKS: "a=b" });
  usage(configDir, "gebruik-a.json", [{ tijd: new Date(Date.now() - 60_000).toISOString(), van: "a", naar: "b" }]);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "status-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const live = createModelFallbackSettings({ dataDir: path.dirname(configDir), configDir, env: { LITELLM_FALLBACKS: "a=b" } });
  const status = createSystemStatus({ env: {}, dataDir, fetchImpl: async () => new Response("ok"), version: () => null, extraItems: () => [live.statusItem()] });
  const result = await status.check();
  assert.equal(result.components.find(item => item.id === "uitwijkmodel").state, "uitgeweken");
  assert.equal(result.summary.state, "uitgeweken");
  assert.ok(settings);
});

test("beheerroutes: sessie vereist, cross-site geweigerd, waarschuwing voor modellen die LiteLLM niet kent", async t => {
  const { settings } = make(t);
  const app = express();
  app.use(express.json());
  let authenticated = false;
  registerModelFallbackRoutes(app, { settings, isAuthenticated: () => authenticated,
    catalog: { list: async () => ({ status: "ok", models: ["govchat-default", "govchat-uitwijk"] }) } });
  const server = http.createServer(app).listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/admin/model-fallbacks`;
  const put = (body, headers = {}) => fetch(base, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  assert.equal((await fetch(base)).status, 401);
  authenticated = true;
  assert.equal((await put({ overrides: { fallbacks: "a=b" } }, { origin: "https://elders.example" })).status, 403);
  assert.equal((await put({ overrides: { fallbacks: "a" } })).status, 400);

  let response = await put({ overrides: { fallbacks: "govchat-default=govchat-uitwijk, onbekend-model" } });
  let body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.active, true);
  assert.deepEqual(body.check, { status: "missing", missing: ["onbekend-model"] });

  response = await fetch(base, { method: "DELETE" });
  body = await response.json();
  assert.equal(body.active, false);
  assert.equal(body.check.status, "ok");
});
