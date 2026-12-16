"use strict";
// Referentiecodes bij foutmeldingen: het register in GovChat Admin, de
// middleware die de code van de proxy overneemt en de beheer- en meldroutes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const refs = require("../../services/admin-overlay/admin/lib/error-references");
const { registerErrorReferenceRoutes } = require("../../services/admin-overlay/admin/lib/error-reference-routes");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "govchat-refs-"));
const quiet = { error() {}, log() {} };

test("codes are ten hex characters and typed variants are accepted", () => {
  assert.match(refs.newReference(), refs.FORMAT);
  assert.equal(refs.normalizeReference(" 3F9A-1C07-BE "), "3f9a1c07be");
  assert.equal(refs.normalizeReference("Referentiecode: 3f9a1c07be"), "3f9a1c07be");
  assert.equal(refs.normalizeReference("3f9a1c07b"), "");
  assert.equal(refs.normalizeReference("3f9a1c07bz"), "");
  assert.equal(refs.normalizeReference(null), "");
});

test("routes in the register keep fixed words only", () => {
  assert.equal(refs.maskRoute("/api/vertaler/jobs/8c1f0e2a-77/cancel?name=Jan"), "/api/vertaler/jobs/:id/cancel");
  assert.equal(refs.maskRoute("/api/transcriptie/sessions/AbC_123/upload"), "/api/transcriptie/sessions/:id/upload");
  assert.equal(refs.maskRoute("/api/anonimiseren/documents/jan@example.org"), "/api/anonimiseren/documents/:id");
  assert.equal(refs.partOf("/api/vertaler/jobs/:id"), "vertaler");
  assert.equal(refs.partOf("/api/admin/vertaler"), "vertaler");
  assert.equal(refs.partOf("/api/config/apps"), "beheer");
  assert.equal(refs.partOf("/api/image-jobs"), "overig");
});

test("settings: environment is the default, the admin panel wins, the browser gets only on/off", () => {
  const dataDir = tmp(), publishDir = tmp();
  const store = refs.createErrorReferences({ dataDir, publishDir, env: { GOVCHAT_ERROR_REFERENCE_ENABLED: "false", GOVCHAT_ERROR_REFERENCE_RETENTION_DAYS: "7" }, logger: quiet });
  let described = store.describe().settings;
  assert.deepEqual(described.map(row => [row.key, row.value, row.source]), [["enabled", false, "environment"], ["retentionDays", 7, "environment"]]);
  store.publish();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(publishDir, refs.PUBLISHED), "utf8")), { version: 1, enabled: false });
  described = store.save({ enabled: true, retentionDays: 30 }).settings;
  assert.deepEqual(described.map(row => [row.value, row.source]), [[true, "admin"], [30, "admin"]]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(publishDir, refs.PUBLISHED), "utf8")), { version: 1, enabled: true });
  assert.equal(fs.statSync(store.settingsFile).mode & 0o777, 0o600);
  assert.throws(() => store.save({ retentionDays: 0 }), /1 tot en met 90/);
  assert.throws(() => store.save({ other: 1 }), /Onbekende instelling/);
  store.reset();
  assert.equal(store.values().enabled, false);
  assert.throws(() => refs.fromEnvironment({ GOVCHAT_ERROR_REFERENCE_ENABLED: "ja" }), /GOVCHAT_ERROR_REFERENCE_ENABLED/);
});

test("the register holds no user data, survives a restart and forgets after the retention period", () => {
  const dataDir = tmp(), publishDir = tmp();
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const make = () => refs.createErrorReferences({ dataDir, publishDir, env: { GOVCHAT_ERROR_REFERENCE_RETENTION_DAYS: "2" }, now: () => clock, logger: quiet });
  const store = make();
  const entry = store.record({ reference: "3F9A1C07BE", method: "POST", route: "/api/vertaler/jobs/abc123?text=geheim", status: 503, code: "MODEL_UNAVAILABLE", durationMs: 120.4, user: "jan", ip: "10.0.0.1", message: "geheim" });
  assert.deepEqual(Object.keys(entry).sort(), ["at", "code", "durationMs", "method", "part", "reference", "route", "source", "status"]);
  assert.equal(entry.route, "/api/vertaler/jobs/:id");
  assert.equal(entry.part, "vertaler");
  const raw = fs.readFileSync(store.registerFile, "utf8");
  for (const word of ["geheim", "jan", "10.0.0.1"]) assert.doesNotMatch(raw, new RegExp(word));
  assert.equal(fs.statSync(store.registerFile).mode & 0o777, 0o600);
  store.record({ reference: "aaaaaaaaaa", code: "not a code <script>", status: 9999 });
  const restarted = make();
  assert.equal(restarted.find("3f9a-1c07-be").length, 1);
  assert.equal(restarted.recent(1)[0].reference, "aaaaaaaaaa");
  assert.equal(restarted.recent(1)[0].code, "");
  assert.equal(restarted.recent(1)[0].status, null);
  clock += 3 * 86_400_000;
  assert.equal(restarted.prune(), 2);
  assert.equal(make().find("3f9a1c07be").length, 0);
  assert.throws(() => store.record({ reference: "nope" }), /Ongeldige referentiecode/);
});

test("the register stays bounded", () => {
  const store = refs.createErrorReferences({ dataDir: tmp(), publishDir: tmp(), env: {}, logger: quiet, maxEntries: 50 });
  for (let i = 0; i < 200; i++) store.record({ reference: refs.newReference(), status: 500 });
  assert.ok(store.recent(500).length <= 55);
  assert.ok(fs.readFileSync(store.registerFile, "utf8").trim().split("\n").length <= 55);
});

function listen(app) {
  return new Promise(resolve => { const server = http.createServer(app).listen(0, "127.0.0.1", () => resolve(server)); });
}
async function call(server, method, route, { headers = {}, body } = {}) {
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await response.text();
  let json = null; try { json = JSON.parse(text); } catch { /* geen JSON */ }
  return { status: response.status, headers: response.headers, json };
}

test("middleware takes the proxy code, returns it, prefixes log lines and records server errors", async () => {
  const lines = [];
  const logger = { error: (...args) => lines.push(args.join(" ")), log() {} };
  const store = refs.createErrorReferences({ dataDir: tmp(), publishDir: tmp(), env: {}, logger });
  const fakeConsole = { log: (...args) => lines.push(args.join(" ")), info() {}, warn() {}, error: (...args) => lines.push(args.join(" ")) };
  refs.prefixConsole(fakeConsole);
  const app = express();
  app.use(store.middleware);
  app.get("/api/vertaler/jobs/:id", (req, res) => { fakeConsole.error("upstream weg"); res.status(503).json({ ok: false, error: { code: "MODEL_UNAVAILABLE" } }); });
  app.get("/api/own", (req, res) => { fakeConsole.error("[ref aaaaaaaaaa] taak mislukt"); res.json({ ok: true }); });
  app.get("/api/ok", (req, res) => res.json({ ok: true, reference: refs.currentReference() }));
  app.get("/api/bad", (req, res) => res.status(400).json({ ok: false, error: { code: "INVALID_INPUT" } }));
  const server = await listen(app);
  try {
    const failed = await call(server, "GET", "/api/vertaler/jobs/xyz123?q=geheim", { headers: { "X-Request-Id": "3f9a1c07be" } });
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get("x-request-id"), "3f9a1c07be");
    await new Promise(resolve => setImmediate(resolve));
    const [entry] = store.find("3f9a1c07be");
    assert.equal(entry.code, "MODEL_UNAVAILABLE");
    assert.equal(entry.route, "/api/vertaler/jobs/:id");
    assert.ok(lines.some(line => line === "[ref 3f9a1c07be] upstream weg"), lines.join("\n"));
    assert.ok(lines.some(line => line.startsWith("[ref 3f9a1c07be] GET /api/vertaler/jobs/:id 503 MODEL_UNAVAILABLE")), lines.join("\n"));
    assert.ok(lines.every(line => !line.includes("geheim")));

    await call(server, "GET", "/api/own", { headers: { "X-Request-Id": "bbbbbbbbbb" } });
    assert.ok(lines.includes("[ref aaaaaaaaaa] taak mislukt"), "a line with its own code is not prefixed twice");
    const ok = await call(server, "GET", "/api/ok", { headers: { "X-Request-Id": "<script>" } });
    assert.match(ok.headers.get("x-request-id"), refs.FORMAT);
    assert.equal(ok.json.reference, ok.headers.get("x-request-id"));
    await call(server, "GET", "/api/bad");
    assert.equal(store.recent(10).length, 1, "only status 500 and higher is recorded");
  } finally { server.close(); }
});

test("task failures get their own code", () => {
  const lines = [];
  const store = refs.createErrorReferences({ dataDir: tmp(), publishDir: tmp(), env: {}, logger: { error: line => lines.push(line) } });
  const reference = store.recordTaskFailure({ part: "vertaler", code: "MODEL_UNAVAILABLE" });
  assert.match(reference, refs.FORMAT);
  assert.deepEqual(store.find(reference).map(entry => [entry.source, entry.part, entry.code]), [["taak", "vertaler", "MODEL_UNAVAILABLE"]]);
  assert.equal(lines[0], `[ref ${reference}] taak vertaler mislukt MODEL_UNAVAILABLE`);
});

test("admin search, settings and the chat report route", async () => {
  const store = refs.createErrorReferences({ dataDir: tmp(), publishDir: tmp(), env: {}, logger: quiet });
  store.record({ reference: "3f9a1c07be", route: "/api/vertaler/jobs", method: "POST", status: 503 });
  let admin = false, user = true;
  const app = express();
  app.use(express.json());
  registerErrorReferenceRoutes(app, {
    references: store,
    requireAdmin: (req, res, next) => (admin ? next() : res.status(302).end()),
    isAuthenticated: () => admin,
    requireUser: (req, res, next) => (user ? next() : res.status(401).json({ error: "Niet ingelogd" })),
    sendView: (res, name) => res.send(name),
  });
  const server = await listen(app);
  try {
    assert.equal((await call(server, "GET", "/api/admin/error-references?code=3f9a1c07be")).status, 401);
    admin = true;
    const found = await call(server, "GET", "/api/admin/error-references?code=3F9A-1C07-BE");
    assert.equal(found.json.entries.length, 1);
    assert.equal(found.json.command, "make referentie CODE=3f9a1c07be");
    assert.equal((await call(server, "GET", "/api/admin/error-references?code=hallo")).status, 400);
    assert.equal((await call(server, "GET", "/api/admin/error-references")).json.entries[0].reference, "3f9a1c07be");
    assert.equal((await call(server, "PUT", "/api/admin/error-references/settings", { body: { overrides: { enabled: false } }, headers: { Origin: "https://elders.example" } })).status, 403);
    const saved = await call(server, "PUT", "/api/admin/error-references/settings", { body: { overrides: { enabled: false } } });
    assert.equal(saved.json.settings[0].value, false);
    assert.equal((await call(server, "PUT", "/api/admin/error-references/settings", { body: { overrides: { retentionDays: 500 } } })).status, 400);

    assert.equal((await call(server, "POST", "/api/error-references", { body: { reference: "bbbbbbbbbb", part: "chat", status: 200 } })).status, 204);
    assert.equal((await call(server, "POST", "/api/error-references", { body: { reference: "bbbbbbbbbb", part: "chat", status: 200 } })).status, 204);
    assert.deepEqual(store.find("bbbbbbbbbb").map(entry => [entry.source, entry.part, entry.status]), [["browser", "chat", 200]]);
    assert.equal((await call(server, "POST", "/api/error-references", { body: { reference: "cccccccccc", part: "beheer" } })).status, 400);
    assert.equal((await call(server, "POST", "/api/error-references", { body: { reference: "cccccccccc", part: "chat", status: "x" } })).status, 400);
    assert.equal((await call(server, "POST", "/api/error-references", { body: { reference: "cccccccccc", part: "chat" }, headers: { Origin: "https://elders.example" } })).status, 403);
    user = false;
    assert.equal((await call(server, "POST", "/api/error-references", { body: { reference: "dddddddddd", part: "chat" } })).status, 401);
    assert.equal(store.find("dddddddddd").length, 0);
  } finally { server.close(); }
});
