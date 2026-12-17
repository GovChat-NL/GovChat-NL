"use strict";
// Tekstherkenning in documentuploads: instellingen in GovChat Admin (docs/tekstherkenning.md).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { createDocumentOcrSettings, registerDocumentOcrAdminRoutes, fromEnvironment, validateOverrides } =
  require("../services/admin-overlay/admin/lib/document-ocr");

function make(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "document-ocr-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, "data"), configDir = path.join(root, "document-ocr");
  return { dataDir, configDir, env, settings: createDocumentOcrSettings({ dataDir, configDir, env }) };
}
const row = (settings, key) => settings.describe().settings.find(item => item.key === key);

test("safe default: Tesseract, nothing leaves the server and nothing is shared", t => {
  const { settings } = make(t);
  const described = settings.describe();
  assert.equal(described.method, "tesseract");
  assert.equal(row(settings, "provider").value, "tesseract");
  assert.equal(row(settings, "max_pages").value, 50);
  assert.ok(described.settings.every(item => item.source === "default"));
  settings.init();
  assert.equal(fs.existsSync(settings.sharedFile), false);
});

test("environment applies, the panel wins and only panel choices are shared", t => {
  const { settings, dataDir, configDir, env } = make(t, { DOCUMENT_OCR_PROVIDER: "litellm", DOCUMENT_OCR_MODEL: "azure-read", DOCUMENT_OCR_MAX_PAGES: "20" });
  assert.equal(settings.describe().method, "litellm");
  assert.equal(row(settings, "model").source, "environment");
  settings.save({ provider: "tesseract", max_pages: 100 });
  assert.equal(settings.describe().method, "tesseract");
  assert.equal(row(settings, "provider").source, "admin");
  assert.equal(row(settings, "provider").environmentValue, "litellm");
  assert.equal(row(settings, "model").value, "azure-read");
  // The extractor reads exactly this file: version 1 with the panel overrides only.
  assert.deepEqual(JSON.parse(fs.readFileSync(settings.sharedFile, "utf8")), { version: 1, overrides: { provider: "tesseract", max_pages: 100 } });
  assert.equal(fs.statSync(settings.privateFile).mode & 0o777, 0o600);
  assert.equal(fs.statSync(settings.sharedFile).mode & 0o777, 0o644, "the extractor runs as another user");
  // Restart reads the same choice.
  assert.equal(createDocumentOcrSettings({ dataDir, configDir, env }).describe().method, "tesseract");
  settings.reset();
  assert.equal(settings.describe().method, "litellm");
  assert.equal(fs.existsSync(settings.sharedFile), false);
  assert.equal(fs.existsSync(settings.privateFile), false);
});

test("null removes one panel choice", t => {
  const { settings } = make(t, { DOCUMENT_OCR_TIMEOUT_MS: "60000" });
  settings.save({ timeout_ms: 90000, model: "mistral-ocr" });
  settings.save({ timeout_ms: null, model: "mistral-ocr" });
  assert.equal(row(settings, "timeout_ms").value, 60000);
  assert.equal(row(settings, "timeout_ms").source, "environment");
});

test("validation matches the extractor", () => {
  for (const bad of [{ provider: "azure" }, { model: "met spatie" }, { model: "-start" }, { max_pages: 0 }, { max_pages: 2001 },
    { timeout_ms: 4999 }, { timeout_ms: 240001 }, { unknown: 1 }, [], null]) {
    assert.throws(() => validateOverrides(bad), undefined, JSON.stringify(bad));
  }
  assert.deepEqual(validateOverrides({ provider: "litellm", model: " azure_ai/read-eu ", max_pages: "30", timeout_ms: 5000 }),
    { provider: "litellm", model: "azure_ai/read-eu", max_pages: 30, timeout_ms: 5000 });
  assert.throws(() => fromEnvironment({ DOCUMENT_OCR_PROVIDER: "cloud" }), /DOCUMENT_OCR_PROVIDER/);
  assert.equal(fromEnvironment({ DOCUMENT_OCR_MODEL: "" }).sources.model, "default");
});

test("figure descriptions: on by default with the assistant's vision model", t => {
  const { settings } = make(t, { N8N_ORCHESTRATOR_VISION_MODEL: "assistent-vision" });
  const described = settings.describe();
  assert.equal(described.figures, true);
  assert.equal(row(settings, "figures_enabled").value, true);
  assert.equal(row(settings, "figures_model").value, "assistent-vision");
  assert.equal(row(settings, "figures_model").source, "default");
  // Without any vision model nothing is described, and a broken value does not stop the panel.
  assert.equal(make(t).settings.describe().figures, false);
  assert.equal(make(t, { N8N_ORCHESTRATOR_VISION_MODEL: "met spatie" }).settings.describe().figures, false);
  // An own model wins; null removes the panel choice again.
  settings.save({ figures_model: "eigen-vision" });
  assert.equal(row(settings, "figures_model").value, "eigen-vision");
  settings.save({ figures_model: null });
  assert.equal(row(settings, "figures_model").value, "assistent-vision");
});

test("figure descriptions: env and panel like the OCR settings", t => {
  const { settings } = make(t, { DOCUMENT_FIGURES_ENABLED: "true", DOCUMENT_FIGURES_MODEL: "vision-eu" });
  assert.equal(settings.describe().figures, true);
  assert.equal(row(settings, "figures_enabled").source, "environment");
  settings.save({ figures_enabled: false });
  assert.equal(settings.describe().figures, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings.sharedFile, "utf8")), { version: 1, overrides: { figures_enabled: false } });
  const plain = make(t).settings.describe();
  assert.equal(plain.figures, false, "on, but no vision model");
  assert.equal(plain.settings.find(item => item.key === "figures_enabled").value, true);
  assert.equal(plain.settings.find(item => item.key === "figures_max_pages").value, 10);
  for (const bad of [{ figures_enabled: "ja" }, { figures_enabled: 1 }, { figures_max_pages: 0 }, { figures_max_pages: 51 },
    { figures_timeout_ms: 4999 }, { figures_timeout_ms: 180001 }, { figures_model: "met spatie" }]) {
    assert.throws(() => validateOverrides(bad), undefined, JSON.stringify(bad));
  }
  assert.deepEqual(validateOverrides({ figures_enabled: "true", figures_max_pages: "3" }), { figures_enabled: true, figures_max_pages: 3 });
  assert.throws(() => fromEnvironment({ DOCUMENT_FIGURES_ENABLED: "ja" }), /DOCUMENT_FIGURES_ENABLED/);
});

test("a broken saved choice removes the shared file, so documents stay local", t => {
  const { settings } = make(t);
  settings.save({ provider: "litellm", model: "azure-read" });
  fs.writeFileSync(settings.privateFile, "{broken");
  assert.throws(() => settings.init(), /ongeldig/);
  assert.equal(fs.existsSync(settings.sharedFile), false);
});

test("admin routes need a session, refuse cross-site writes and save choices", async t => {
  const { settings } = make(t);
  let loggedIn = false;
  const app = express();
  app.use(express.json());
  registerDocumentOcrAdminRoutes(app, { settings, isAuthenticated: () => loggedIn });
  const server = http.createServer(app).listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/admin/document-ocr`;
  const put = (body, headers = {}) => fetch(base, { method: "PUT", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  loggedIn = true;
  const initial = await (await fetch(base)).json();
  assert.equal(initial.method, "tesseract");
  assert.equal((await put({ overrides: { provider: "litellm", model: "azure-read" } }, { Origin: "https://elders.example" })).status, 403);
  assert.equal((await put({ overrides: { provider: "azure" } })).status, 400);
  const saved = await (await put({ overrides: { provider: "litellm", model: "azure-read" } })).json();
  assert.equal(saved.method, "litellm");
  const reset = await (await fetch(base, { method: "DELETE" })).json();
  assert.equal(reset.method, "tesseract");
});

test("editor shows sources, saves all values and resets", async () => {
  const vm = require("node:vm");
  const html = fs.readFileSync(path.join(__dirname, "../services/admin-overlay/admin/views/orchestrator-editor.html"), "utf8");
  const elements = new Map();
  for (const match of html.matchAll(/id="([^"]+)"/g)) elements.set(match[1], { value: "", checked: false, disabled: false, hidden: false, textContent: "", type: "text", checkValidity: () => true });
  elements.get("orchestrator-seed").textContent = "{}";
  for (const key of ["max_pages", "timeout_ms", "figures_max_pages", "figures_timeout_ms"]) elements.get("ocr-" + key).type = "number";
  elements.get("ocr-figures_enabled").type = "checkbox";
  const describe = (provider, source) => ({ ok: true, method: provider === "litellm" ? "litellm" : "tesseract", figures: provider === "litellm", settings: [
    { key: "figures_enabled", value: provider === "litellm", source, environmentValue: false },
    { key: "figures_model", value: provider === "litellm" ? "vision" : "", source, environmentValue: "" },
    { key: "figures_max_pages", value: 10, source: "default", environmentValue: 10 },
    { key: "figures_timeout_ms", value: 90000, source: "default", environmentValue: 90000 },
    { key: "provider", value: provider, source, environmentValue: "tesseract" }, { key: "model", value: provider === "litellm" ? "azure-read" : "", source, environmentValue: "" },
    { key: "max_pages", value: 50, source: "default", environmentValue: 50 }, { key: "timeout_ms", value: 120000, source: "default", environmentValue: 120000 }] });
  const calls = [];
  const context = vm.createContext({
    document: { getElementById: id => elements.get(id), createElement: () => ({ remove() {} }), body: { appendChild() {} } },
    confirm: () => true, setTimeout: () => {},
    fetch: async (url, options = {}) => {
      calls.push({ url, options });
      const body = url.endsWith("/document-ocr") ? (options.method === "PUT" ? describe("litellm", "admin") : describe("tesseract", "default")) : {};
      return { ok: true, json: async () => body };
    },
  });
  // Only the page's own inline scripts, not the JSON seed block; this is a test fixture, not a filter.
  const inline = html.split("<script>").slice(1).map(part => part.slice(0, part.indexOf("</script>")));
  vm.runInContext(inline.join("\n"), context);
  await vm.runInContext("loadOcr()", context);
  assert.match(elements.get("ocrStatus").textContent, /Tesseract/);
  assert.match(elements.get("figuresStatus").textContent, /^Uit/);
  assert.equal(elements.get("ocr-figures_enabled").checked, false);
  assert.equal(elements.get("ocrSave").disabled, false);
  elements.get("ocr-figures_enabled").checked = true;
  elements.get("ocr-figures_model").value = "vision";
  elements.get("ocr-figures_max_pages").value = "5";
  elements.get("ocr-figures_timeout_ms").value = "60000";
  elements.get("ocr-provider").value = "litellm";
  elements.get("ocr-model").value = " azure-read ";
  elements.get("ocr-max_pages").value = "30";
  elements.get("ocr-timeout_ms").value = "60000";
  await vm.runInContext("changeOcr('PUT')", context);
  const put = calls.find(call => call.options.method === "PUT");
  assert.equal(put.url, "api/admin/document-ocr");
  assert.deepEqual(JSON.parse(put.options.body), { overrides: { provider: "litellm", model: "azure-read", max_pages: 30, timeout_ms: 60000,
    figures_enabled: true, figures_model: "vision", figures_max_pages: 5, figures_timeout_ms: 60000 } });
  assert.match(elements.get("ocrStatus").textContent, /LiteLLM/);
  assert.match(elements.get("ocr-provider-source").textContent, /keuze in dit paneel \(server: tesseract\)/);
  assert.match(elements.get("ocr-figures_enabled-source").textContent, /keuze in dit paneel \(server: uit\)/);
  assert.equal(elements.get("ocr-figures_enabled").checked, true);
  assert.match(elements.get("figuresStatus").textContent, /^Actief/);
  // An unchanged default vision model is not stored, so a later server value still applies.
  await vm.runInContext("renderOcr(" + JSON.stringify({ ...describe("tesseract", "default"), settings: describe("tesseract", "default").settings.map(item => item.key === "figures_model" ? { ...item, value: "assistent-vision", environmentValue: "assistent-vision" } : item) }) + ")", context);
  await vm.runInContext("changeOcr('PUT')", context);
  assert.equal(JSON.parse(calls.filter(call => call.options.method === "PUT").at(-1).options.body).overrides.figures_model, null);
  await vm.runInContext("changeOcr('DELETE')", context);
  assert.equal(calls.at(-1).options.method, "DELETE");
});
