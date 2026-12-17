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
