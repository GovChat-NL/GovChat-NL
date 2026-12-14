"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const express = require("express");
const { createSpeechLanguageStore, validateLanguage, languageFromEnv } = require("../services/admin-overlay/admin/lib/speech-language");
const { registerSpeechLanguageRoutes } = require("../services/admin-overlay/admin/lib/speech-language-routes");
const { readLanguage, effectiveLanguage, overlaySpeechLanguage, installSpeechLanguageOverlay } = require("../scripts/librechat-speech-language");

function tempStore(env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "speech-language-"));
  return { root, store: createSpeechLanguageStore({ dataDir: root, publishDir: path.join(root, "publish"), env }) };
}

test("default is Dutch; environment and admin override take precedence in that order", t => {
  const env = {};
  const { root, store } = tempStore(env);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(store.read(), { version: 1, language: "nl-NL", source: "default" });
  env.GOVCHAT_STT_DEFAULT_LANGUAGE = "en-gb";
  assert.deepEqual(store.read(), { version: 1, language: "en-GB", source: "environment" });
  assert.deepEqual(store.save("auto"), { version: 1, language: "auto", source: "admin" });
  assert.deepEqual(JSON.parse(fs.readFileSync(store.publicFilename, "utf8")), { version: 1, language: "auto", source: "admin" });
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.equal(store.reset().source, "environment");
  env.GOVCHAT_STT_DEFAULT_LANGUAGE = "  ";
  assert.equal(store.read().language, "nl-NL");
});

test("validation accepts language codes and auto only", () => {
  assert.equal(validateLanguage("NL"), "nl");
  assert.equal(validateLanguage(" nl-nl "), "nl-NL");
  assert.equal(validateLanguage("AUTO"), "auto");
  for (const bad of ["", "nederlands", "nl_NL", "nl-NL-x", "<script>", 5, null]) assert.throws(() => validateLanguage(bad));
  assert.throws(() => languageFromEnv({ GOVCHAT_STT_DEFAULT_LANGUAGE: "Nederlands" }));
});

test("overlay sets the LibreChat default without touching switched-off speech or shared config", () => {
  const empty = {};
  assert.deepEqual(overlaySpeechLanguage(empty, "nl-NL").speech.speechTab.speechToText, { languageSTT: "nl-NL" });
  assert.deepEqual(empty, {});
  const configured = { speech: { stt: { openai: {} }, speechTab: { advancedMode: true, speechToText: { engineSTT: "external", languageSTT: "en-US" } } } };
  const result = overlaySpeechLanguage(configured, "nl-NL");
  assert.deepEqual(result.speech.speechTab, { advancedMode: true, speechToText: { engineSTT: "external", languageSTT: "nl-NL" } });
  assert.deepEqual(result.speech.stt, { openai: {} });
  assert.equal(configured.speech.speechTab.speechToText.languageSTT, "en-US");
  assert.deepEqual(overlaySpeechLanguage({ speech: { speechTab: { speechToText: true } } }, "nl-NL").speech.speechTab.speechToText, { languageSTT: "nl-NL" });
  const off = { speech: { speechTab: { speechToText: false } } };
  assert.equal(overlaySpeechLanguage(off, "nl-NL"), off);
  assert.equal(overlaySpeechLanguage(empty, "auto"), empty);
});

test("LibreChat reads the published file, falls back to env and fails closed on corrupt metadata", t => {
  const { root, store } = tempStore({ GOVCHAT_STT_DEFAULT_LANGUAGE: "de-DE" });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(readLanguage({ filename: path.join(root, "missing.json"), env: {} }), "nl-NL");
  assert.equal(readLanguage({ filename: path.join(root, "missing.json"), env: { GOVCHAT_STT_DEFAULT_LANGUAGE: "fr-FR" } }), "fr-FR");
  store.read();
  assert.equal(readLanguage({ filename: store.publicFilename, env: {} }), "de-DE");
  fs.writeFileSync(store.publicFilename, "{\"version\":1,\"language\":\"nl-NL\",\"source\":\"admin\",\"extra\":1}");
  assert.throws(() => readLanguage({ filename: store.publicFilename, env: {} }), /ongeldig/);
  const link = path.join(root, "link.json");
  fs.symlinkSync(store.publicFilename, link);
  assert.throws(() => readLanguage({ filename: link, env: {} }), /ongeldig/);
  // The chat keeps working: no default language instead of a failing config request.
  const error = console.error; console.error = () => {};
  try {
    assert.equal(effectiveLanguage({ filename: store.publicFilename, env: {} }), "auto");
    assert.equal(effectiveLanguage({ filename: path.join(root, "missing.json"), env: { GOVCHAT_STT_DEFAULT_LANGUAGE: "Nederlands" } }), "auto");
  } finally { console.error = error; }
});

test("runtime loader applies admin save/reset on the next config request", async t => {
  const { root, store } = tempStore({});
  store.read();
  const previousFile = process.env.GOVCHAT_SPEECH_LANGUAGE_FILE;
  process.env.GOVCHAT_SPEECH_LANGUAGE_FILE = store.publicFilename;
  const originalLoad = Module._load;
  const originalResolve = Module._resolveFilename;
  const cached = { interface: {} };
  const app = { getAppConfig: async () => cached };
  Module._load = function (request) { return request === "fixture-app" ? app : originalLoad.apply(this, arguments); };
  Module._resolveFilename = function (request) {
    return request === "fixture-app" ? "/app/api/server/services/Config/app.js" : originalResolve.apply(this, arguments);
  };
  t.after(() => {
    Module._load = originalLoad; Module._resolveFilename = originalResolve;
    if (previousFile === undefined) delete process.env.GOVCHAT_SPEECH_LANGUAGE_FILE;
    else process.env.GOVCHAT_SPEECH_LANGUAGE_FILE = previousFile;
    fs.rmSync(root, { recursive: true, force: true });
  });
  installSpeechLanguageOverlay();
  const runtime = Module._load("fixture-app", module, false);
  const first = runtime.getAppConfig;
  Module._load("fixture-app", module, false);
  assert.equal(runtime.getAppConfig, first, "do not wrap twice");
  const language = async () => (await runtime.getAppConfig()).speech?.speechTab?.speechToText?.languageSTT;
  assert.equal(await language(), "nl-NL");
  store.save("en-GB");
  assert.equal(await language(), "en-GB");
  store.save("auto");
  assert.equal(await language(), undefined);
  store.reset();
  assert.equal(await language(), "nl-NL");
  assert.deepEqual(cached, { interface: {} });
});

test("admin routes require a session, block cross-site writes and only accept a language", async t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let authenticated = false;
  const app = express();
  app.use(express.json());
  registerSpeechLanguageRoutes(app, { store, isAuthenticated: () => authenticated });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/speech/language`;
  const post = (body, headers = {}) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  authenticated = true;
  const initial = await fetch(base);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  const data = await initial.json();
  assert.equal(data.language, "nl-NL");
  assert.ok(data.choices.some(choice => choice.value === "auto"));
  assert.equal((await post({ language: "en-GB" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ language: "en-GB", extra: true })).status, 400);
  assert.equal((await post({ language: "Engels" })).status, 400);
  assert.ok(initial.headers.get("ratelimit-policy"), "admin route is rate-limited");
  const saved = await post({ language: "en-GB" });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).source, "admin");
  const reset = await fetch(base, { method: "DELETE" });
  assert.equal((await reset.json()).language, "nl-NL");
});
