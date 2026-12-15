"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createTourStore, settingsFromEnv, validateOverride } = require("../services/admin-overlay/admin/lib/tour");
const { registerTourRoutes } = require("../services/admin-overlay/admin/lib/tour-routes");

function tempStore(env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tour-"));
  return { root, store: createTourStore({ dataDir: root, publishDir: path.join(root, "publish"), env }) };
}

test("default is a tour on first use with questions; environment and admin override take precedence in that order", t => {
  const env = {};
  const { root, store } = tempStore(env);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(store.read(), { version: 1, mode: "first-use", quiz: true, sources: { mode: "default", quiz: "default" } });
  env.GOVCHAT_TOUR_MODE = " On-Request ";
  env.GOVCHAT_TOUR_QUIZ = "false";
  assert.deepEqual(store.read(), { version: 1, mode: "on-request", quiz: false, sources: { mode: "environment", quiz: "environment" } });
  // An override of one setting leaves the other following the environment.
  assert.deepEqual(store.save({ quiz: true }), { version: 1, mode: "on-request", quiz: true, sources: { mode: "environment", quiz: "admin" } });
  assert.deepEqual(store.save({ mode: "off" }), { version: 1, mode: "off", quiz: true, sources: { mode: "admin", quiz: "admin" } });
  env.GOVCHAT_TOUR_MODE = "first-use";
  assert.equal(store.read().mode, "off", "admin wins over a changed environment");
  assert.deepEqual(store.reset(), { version: 1, mode: "first-use", quiz: false, sources: { mode: "environment", quiz: "environment" } });
  env.GOVCHAT_TOUR_MODE = "  "; env.GOVCHAT_TOUR_QUIZ = "";
  assert.deepEqual(store.read().sources, { mode: "default", quiz: "default" });
});

test("invalid values are rejected instead of silently replaced", () => {
  assert.throws(() => settingsFromEnv({ GOVCHAT_TOUR_MODE: "altijd" }), /first-use, on-request, off/);
  assert.throws(() => settingsFromEnv({ GOVCHAT_TOUR_QUIZ: "ja" }), /GOVCHAT_TOUR_QUIZ/);
  for (const value of [null, [], {}, { mode: "aan" }, { quiz: "true" }, { mode: "off", extra: 1 }, "off"]) {
    assert.throws(() => validateOverride(value), undefined, JSON.stringify(value));
  }
  assert.deepEqual(validateOverride({ mode: "OFF", quiz: false }), { mode: "off", quiz: false });
});

test("only effective values and their origin are published; the override stays private", t => {
  const { root, store } = tempStore({ GOVCHAT_TOUR_MODE: "on-request" });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.save({ quiz: false });
  const published = JSON.parse(fs.readFileSync(store.publicFilename, "utf8"));
  assert.deepEqual(published, { version: 1, mode: "on-request", quiz: false, sources: { mode: "environment", quiz: "admin" } });
  assert.deepEqual(JSON.parse(fs.readFileSync(store.filename, "utf8")), { version: 1, quiz: false });
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.ok(!store.filename.startsWith(path.dirname(store.publicFilename) + path.sep));
  assert.throws(() => createTourStore({ dataDir: path.join(root, "publish"), publishDir: path.join(root, "publish") }), /niet publiek/);
});

test("a damaged override is an error, not a silent fall back; reset repairs it", t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.save({ quiz: false });
  fs.writeFileSync(path.join(root, "private", "tour.json"), '{"version":1,"mode":"altijd"}');
  assert.throws(() => store.read(), /herstel of reset/);
  assert.deepEqual(store.reset().sources, { mode: "default", quiz: "default" });
});

test("the store refuses symlinked storage", t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.read();
  fs.mkdirSync(path.join(root, "private"), { recursive: true });
  fs.writeFileSync(path.join(root, "elsewhere.json"), "{}");
  fs.symlinkSync(path.join(root, "elsewhere.json"), store.filename);
  assert.throws(() => store.read(), /symlink/);
  assert.throws(() => store.save({ mode: "off" }), /symlink/);
});

test("admin routes require a session, block cross-site writes and only accept the two settings", async t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let authenticated = false;
  const app = express();
  app.use(express.json());
  registerTourRoutes(app, { store, isAuthenticated: () => authenticated });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/tour`;
  const post = (body, headers = {}) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await post({ mode: "off" })).status, 401);
  authenticated = true;
  const initial = await fetch(base);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.ok(initial.headers.get("ratelimit-policy"), "admin route is rate-limited");
  const data = await initial.json();
  assert.equal(data.mode, "first-use");
  assert.deepEqual(data.choices.map(choice => choice.value), ["first-use", "on-request", "off"]);
  assert.equal((await post({ mode: "off" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ mode: "off" }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await post({ mode: "off", extra: true })).status, 400);
  assert.equal((await post({ mode: "soms" })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await fetch(base, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "mode=off" })).status, 415);
  const saved = await post({ mode: "on-request", quiz: false });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).sources, { mode: "admin", quiz: "admin" });
  const reset = await (await fetch(base, { method: "DELETE" })).json();
  assert.equal(reset.mode, "first-use");
  assert.equal(reset.quiz, true);
});
