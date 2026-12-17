"use strict";
// Vectordatabases synchroniseren: het beheerpaneel is een vaste proxy naar de
// dienst vector-sync. Geen token of URL naar de browser, alleen bekende velden
// terug, en alleen schema-instellingen zijn vanuit het paneel te wijzigen.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { registerVectorSyncRoutes, sanitizeStatus, validateSettings } = require("../../services/admin-overlay/admin/lib/vector-sync");

const TOKEN = "verzonnen-vector-sync-token-0123456789";

function upstream(handler) {
  return new Promise(resolve => {
    const calls = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", chunk => { body += chunk; });
      req.on("end", () => { calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body }); handler(req, res, body); });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

function panel(env) {
  const app = express();
  app.use("/api/vector-sync", express.json({ limit: "4kb", strict: true }));
  registerVectorSyncRoutes(app, { requireAuth: (req, res, next) => next(), sendView: (res, name) => res.send(name), env });
  return new Promise(resolve => { const server = app.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })); });
}

const STATUS = {
  mode: "pull", repo: "voorbeeld-org/vectoren", token_configured: true, state_dir_configured: true, collections: ["limburg_test"], running: false,
  settings: { schedule: "weekly", hour: 5, weekday: 7, keep_releases: 4, keep_collections: 1, pin_tag: "" },
  sources: { schedule: "admin", hour: "environment", weekday: "default", keep_releases: "default", keep_collections: "default", pin_tag: "default" },
  status: { active_tag: "vectoren-20261217t030000z", active: { limburg_test: "limburg_test__20261217t030000z" }, previous: { limburg_test: "limburg_test__20261210t030000z" },
    last_run: { action: "pull", result: "ok", started_at: "2026-12-17T04:00:00Z", ended_at: "2026-12-17T04:31:00Z", tag: "vectoren-20261217t030000z",
      bytes: 6442450944, collections: [{ alias: "limburg_test", collection: "limburg_test__20261217t030000z", points_count: 56475 }], geheim: "mag niet mee" } },
  token: "mag nooit mee",
};

test("status is passed through with only known fields and without tokens", async t => {
  const up = await upstream((req, res) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(STATUS)); });
  const admin = await panel({ VECTOR_SYNC_URL: up.url, VECTOR_SYNC_API_TOKEN: TOKEN });
  t.after(() => { up.server.close(); admin.server.close(); });
  const response = await fetch(admin.url + "/api/vector-sync");
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(up.calls[0].auth, `Bearer ${TOKEN}`);
  assert.equal(up.calls[0].url, "/status");
  assert.equal(data.mode, "pull");
  assert.equal(data.active_tag, "vectoren-20261217t030000z");
  assert.deepEqual(data.previous, [{ alias: "limburg_test", collection: "limburg_test__20261210t030000z" }]);
  assert.equal(data.last_run.collections[0].points_count, 56475);
  const text = JSON.stringify(data);
  assert.doesNotMatch(text, /mag nooit mee|mag niet mee|verzonnen-vector-sync-token/);
});

test("settings are validated before they reach the service", async t => {
  const up = await upstream((req, res) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(STATUS)); });
  const admin = await panel({ VECTOR_SYNC_URL: up.url, VECTOR_SYNC_API_TOKEN: TOKEN });
  t.after(() => { up.server.close(); admin.server.close(); });
  const put = body => fetch(admin.url + "/api/vector-sync/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await put({ repo: "ander/repo" })).status, 400);
  assert.equal((await put({ hour: 24 })).status, 400);
  assert.equal((await put({ pin_tag: "../../x" })).status, 400);
  assert.equal(up.calls.length, 0, "ongeldige invoer bereikt de dienst niet");
  assert.equal((await put({ schedule: "daily", hour: 4 })).status, 200);
  assert.deepEqual(JSON.parse(up.calls[0].body), { schedule: "daily", hour: 4 });
  assert.equal(up.calls[0].method, "PUT");
});

test("run and rollback start the service action; refusals keep their message", async t => {
  const up = await upstream((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/run") { res.statusCode = 202; return res.end(JSON.stringify({ started: "pull" })); }
    res.statusCode = 400; res.end(JSON.stringify({ error: "Er is geen vorige versie om naar terug te gaan" }));
  });
  const admin = await panel({ VECTOR_SYNC_URL: up.url, VECTOR_SYNC_API_TOKEN: TOKEN });
  t.after(() => { up.server.close(); admin.server.close(); });
  const run = await fetch(admin.url + "/api/vector-sync/run", { method: "POST" });
  assert.equal(run.status, 202);
  assert.deepEqual(await run.json(), { started: "pull" });
  const rollback = await fetch(admin.url + "/api/vector-sync/rollback", { method: "POST" });
  assert.equal(rollback.status, 400);
  assert.match((await rollback.json()).error, /geen vorige versie/);
});

test("without token the page says the service is not set up; a broken service gives a fixed message", async t => {
  const admin = await panel({ VECTOR_SYNC_URL: "http://127.0.0.1:9", VECTOR_SYNC_API_TOKEN: "" });
  t.after(() => admin.server.close());
  assert.deepEqual(await (await fetch(admin.url + "/api/vector-sync")).json(), { configured: false });
  const broken = await panel({ VECTOR_SYNC_URL: "http://127.0.0.1:9", VECTOR_SYNC_API_TOKEN: TOKEN });
  t.after(() => broken.server.close());
  const response = await fetch(broken.url + "/api/vector-sync/run", { method: "POST" });
  assert.equal(response.status, 503);
  assert.doesNotMatch(JSON.stringify(await response.json()), /127\.0\.0\.1|verzonnen/);
  const odd = await panel({ VECTOR_SYNC_URL: "http://user:pw@vector-sync:8093/pad", VECTOR_SYNC_API_TOKEN: TOKEN });
  t.after(() => odd.server.close());
  assert.deepEqual(await (await fetch(odd.url + "/api/vector-sync")).json(), { configured: false });
});

test("sanitizers drop unknown modes, names and settings", () => {
  const data = sanitizeStatus({ mode: "steal", collections: ["ok_name", "../bad"], settings: { schedule: "hourly", hour: "5" }, sources: { schedule: "evil" },
    status: { active: { "a": "b", "../x": "y" } } });
  assert.equal(data.mode, "off");
  assert.deepEqual(data.collections, ["ok_name"]);
  assert.equal(data.settings.schedule, "off");
  assert.equal(data.settings.hour, null);
  assert.equal(data.sources.schedule, "default");
  assert.deepEqual(data.active, [{ alias: "a", collection: "b" }]);
  assert.deepEqual(validateSettings({ pin_tag: "", schedule: null }), { pin_tag: "", schedule: null });
  assert.throws(() => validateSettings({}), /Alleen/);
});
