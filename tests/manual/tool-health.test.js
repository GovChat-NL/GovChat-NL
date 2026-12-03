"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), http = require("node:http");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), express = require("express");
const { compile, resolve, CAPABILITIES, RIGHTS } = require("../../services/admin-overlay/admin/lib/manual-model");
const { createSourceStatus } = require("../../services/admin-overlay/admin/lib/manual-source-status");
const { HEALTH_EVIDENCE, eligibleObv, projectToolHealth } = require("../../services/admin-overlay/admin/lib/manual-tool-health");
const { createManualStore } = require("../../services/admin-overlay/admin/lib/manual-store");
const { registerManualRoutes } = require("../../services/admin-overlay/admin/lib/manual-routes");
const env = { GOVCHAT_MANUAL_OBV_STATS_URL: "http://statistics.invalid:8092", GOVCHAT_MANUAL_OBV_STATS_TOKEN: "private-test-token" };
const availability = Object.fromEntries(["calculator", "time", "holidays", "nos_news", "l1_news", "image", "simplifier", "transcript", "openbesluitvorming", "topdesk"].map(key => [key, "available"]));
const document = (model = resolve({ enabled: true }), options = {}) => compile(model, { capabilities: CAPABILITIES, rights: RIGHTS, toolAvailability: availability, ...options });
const obv = doc => doc.tools.find(tool => tool.id === "openbesluitvorming");
const json = data => new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });
const exact = (n = 0, at = new Date().toISOString()) => ({ operation: "count", source_kind: "qdrant_exact_metadata", exact: true, truncated: false, cached: false, matched_documents: n, query_as_of: at, scope: { privateCollection: "secret-collection" } });

test("availability is unchanged; only fresh verified source observations are green, with narrow scope", async () => {
  const doc = document();
  const adapter = createSourceStatus({ env, fetchImpl: async () => json(exact()) });
  const statuses = await adapter.read(doc);
  const projected = projectToolHealth(doc, statuses);
  assert.equal(statuses.openbesluitvorming.indexedItems, 0, "zero is a valid exact count, not an outage");
  assert.equal(obv(projected).status, "available");
  assert.equal(obv(projected).health.state, "healthy");
  assert.equal(obv(projected).health.label, "Bronstatus bereikbaar");
  assert.match(obv(projected).health.scope, /geen zoek-, RAG- of modeltest/);
  assert.ok(Date.parse(obv(projected).health.checkedAt) <= Date.now());
  for (const tool of projected.tools.filter(tool => tool.id !== "openbesluitvorming")) assert.deepEqual(tool.health, { state: "unknown", label: "Niet getest", checkedAt: null });
  assert.deepEqual(projected.tools.map(({ health, ...tool }) => tool), doc.tools);
  assert.doesNotMatch(JSON.stringify(statuses), /healthy|checkedAt|secret-collection|private-test-token/);
  assert.doesNotMatch(JSON.stringify(projected), /secret-collection|private-test-token|statistics:8092/);
  const forged = { openbesluitvorming: { state: "healthy", checkedAt: new Date().toISOString(), indexedItems: 100 } };
  assert.equal(obv(projectToolHealth(doc, forged)).health.state, "unknown", "plain data/config cannot manufacture backend evidence");
  for (const [state, checkedAt] of [["healthy", "tomorrow"], ["healthy", "2099-01-01T00:00:00Z"], ["bogus", new Date().toISOString()]]) {
    const invalid = { openbesluitvorming: { [HEALTH_EVIDENCE]: { state, checkedAt } } };
    assert.equal(obv(projectToolHealth(doc, invalid)).health.state, "unknown");
  }
  for (const options of [{ audience: "agent" }, { audience: "admin", preview: true }]) {
    const otherAudience = document(undefined, options);
    assert.equal(projectToolHealth(otherAudience, statuses), otherAudience);
    assert.doesNotMatch(JSON.stringify(otherAudience), /"health"|"checkedAt"/);
  }
  const checkpoint = createSourceStatus({ env, fetchImpl: async () => json({ operation: "status", source_kind: "sqlite_readonly_checkpoint", exact: true, query_as_of: new Date().toISOString(), status: { available: true } }) });
  assert.equal(obv(projectToolHealth(doc, await checkpoint.read(doc))).health.state, "healthy");
});

test("missing/invalid config, malformed, stale, cached, invalid counts and unknown failures stay unknown", async () => {
  const doc = document();
  for (const value of [{}, { ...exact(), matched_documents: -1 }, { ...exact(), matched_documents: null }, { ...exact(), cached: true }, { ...exact(), exact: false }, { ...exact(), truncated: true }, { ...exact(), source_kind: "provider_models" }, exact(1, "2020-01-01T00:00:00Z"), exact(1, "2099-01-01T00:00:00Z")]) {
    const adapter = createSourceStatus({ env, fetchImpl: async () => json(value) });
    assert.equal(obv(projectToolHealth(doc, await adapter.read(doc))).health.state, "unknown");
  }
  for (const fetchImpl of [async () => new Response("{invalid private message"), async () => new Response("x".repeat(32769)), async () => { throw new Error("secret arbitrary diagnostic"); }]) {
    assert.equal(obv(projectToolHealth(doc, await createSourceStatus({ env, fetchImpl }).read(doc))).health.checkedAt, null);
  }
  for (const config of [{}, { ...env, GOVCHAT_MANUAL_OBV_STATS_URL: "https://user:pass@host.invalid" }, { ...env, GOVCHAT_MANUAL_OBV_STATS_URL: "http://host.invalid/health?url=http://private" }, { ...env, GOVCHAT_MANUAL_OBV_STATS_TOKEN: "bad\r\nsecret" }]) {
    const adapter = createSourceStatus({ env: config, fetchImpl: () => assert.fail("invalid/unset operator config cannot probe") });
    assert.equal(obv(projectToolHealth(doc, await adapter.read(doc))).health.state, "unknown");
  }
});

test("explicit HTTP/auth and DNS/connect failures are red without upstream diagnostics", async () => {
  const doc = document();
  for (const fetchImpl of [async () => new Response("private auth error and token", { status: 401 }), async () => new Response("private HTTP failure", { status: 503 }), async () => { throw new TypeError("private hostname", { cause: { code: "ENOTFOUND" } }); }, async () => { throw new TypeError("private connection", { cause: { code: "ECONNREFUSED" } }); }]) {
    const start = Date.now();
    const result = projectToolHealth(doc, await createSourceStatus({ env, fetchImpl }).read(doc));
    const health = obv(result).health;
    assert.equal(health.state, "unhealthy");
    assert.equal(health.label, "Bronstatus niet bereikbaar");
    assert.ok(Date.parse(health.checkedAt) >= start);
    assert.doesNotMatch(JSON.stringify(result), /private auth|private HTTP|private hostname|private connection|private-test-token/);
  }
});

test("account-isolated 20s cache coalesces reads; disabled/denied/hidden never consume cached evidence", async t => {
  let calls = 0;
  const doc = document();
  const adapter = createSourceStatus({ env, fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url, "http://statistics.invalid:8092/query");
    assert.equal(options.redirect, "error");
    assert.deepEqual(Object.keys(JSON.parse(options.body)), ["operation"]);
    return json(exact());
  } });
  const reads = await Promise.all(Array.from({ length: 10 }, () => adapter.read(doc, { cacheKey: "account-a/revision" })));
  assert.equal(calls, 2);
  await adapter.read(doc, { cacheKey: "account-b/revision" }); assert.equal(calls, 4);
  await adapter.read(doc, { cacheKey: "account-a/new-revision" }); assert.equal(calls, 6);
  for (const status of ["disabled", "denied", "unknown"]) {
    const closed = document(undefined, { toolAvailability: { ...availability, openbesluitvorming: status } });
    assert.equal(eligibleObv(closed), false);
    await adapter.read(closed, { probeAllowed: eligibleObv(closed), cacheKey: "account-a/revision" });
    await adapter.read(closed, { cacheKey: "account-a/revision" });
    assert.equal(obv(projectToolHealth(closed, reads[0])).health.state, "unknown");
  }
  const hidden = resolve({ enabled: true }); hidden.visibility.topics["bron-openbesluitvorming"] = false;
  const closed = document(hidden);
  assert.equal(eligibleObv(closed), false);
  await adapter.read(closed, { probeAllowed: eligibleObv(closed), cacheKey: "account-a/revision" });
  assert.equal(obv(projectToolHealth(closed, reads[0])).health.checkedAt, null);
  assert.equal(calls, 6);
  const now = Date.now(); t.mock.method(Date, "now", () => now + 31000);
  assert.equal(obv(projectToolHealth(doc, reads[0])).health.state, "unknown", "stale cached observation cannot render");
  await adapter.read(doc, { cacheKey: "account-a/revision" }); assert.equal(calls, 8, "expired entry requires new observation");
});

test("real stalled body timeout is red, bounded and never leaks body/headers", async t => {
  const server = http.createServer((req, res) => { res.writeHead(200); res.write('{"private":"secret'); });
  server.listen(0, "127.0.0.1"); await new Promise(resolve => server.once("listening", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const doc = document(), start = Date.now();
  const statuses = await createSourceStatus({ env: { ...env, GOVCHAT_MANUAL_OBV_STATS_URL: `http://127.0.0.1:${server.address().port}` } }).read(doc);
  assert.ok(Date.now() - start < 3500);
  assert.equal(obv(projectToolHealth(doc, statuses)).health.state, "unhealthy");
  assert.doesNotMatch(JSON.stringify(statuses), /secret|private|checkedAt/);
});

test("total deadline also bounds a response stream whose read and cancellation never settle", async () => {
  const adapter = createSourceStatus({ env, fetchImpl: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"private":"secret')); },
    cancel() { return new Promise(() => {}); },
  })) });
  const doc = document(), start = Date.now();
  const statuses = await adapter.read(doc);
  assert.ok(Date.now() - start < 3500);
  assert.equal(obv(projectToolHealth(doc, statuses)).health.state, "unhealthy");
  assert.doesNotMatch(JSON.stringify(statuses), /secret|private|checkedAt/);
});

test("health exists only on authenticated document; topic clicks reuse reads and all privacy gates precede probes", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "manual-health-"));
  const store = createManualStore({ dataDir: path.join(root, "private"), publishDir: path.join(root, "public") });
  store.init(); store.publish(store.save(resolve({ enabled: true }), store.adminState()));
  let calls = 0;
  const sourceStatus = createSourceStatus({ env, fetchImpl: async () => { calls++; return json(exact(2)); } });
  const trusted = { userId: "account-a", capabilities: CAPABILITIES, rights: RIGHTS, toolAvailability: availability };
  const context = { user: async req => req.get("authorization") === "Bearer user" ? trusted : null,
    agent: async () => ({ ...trusted, scope: "user" }), general: () => ({ capabilities: CAPABILITIES, rights: RIGHTS }) };
  const app = express(); app.use(express.json());
  registerManualRoutes(app, { store, context, sourceStatus, toolHealthEnabled: true, token: "internal", isAuthenticated: req => req.get("authorization") === "Bearer admin" });
  const server = app.listen(0, "127.0.0.1"); await new Promise(resolve => server.once("listening", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  // Catalog regeneration is synchronous and can outlive an idle keep-alive socket.
  // Use fresh loopback connections; do not retry or suppress route failures.
  const get = async (route, auth = "user") => (await fetch(base + route, { headers: { authorization: "Bearer " + auth, connection: "close" } })).json();
  await get("/api/manual/config"); await get("/api/manual/document", "anonymous"); assert.equal(calls, 0);
  const doc = await get("/api/manual/document"); assert.equal(obv(doc).health.state, "healthy"); assert.equal(calls, 2);
  for (const route of ["/api/manual/toc", "/api/manual/get?id=apps-openbesluitvorming", "/api/manual/search?query=OpenBesluitvorming"]) {
    assert.doesNotMatch(JSON.stringify(await get(route)), /"health"|"checkedAt"|"healthy"/);
  }
  assert.equal(calls, 2, "no extra health or source requests on topic navigation");
  for (const route of ["/api/manual/config", "/api/admin/manual", "/api/admin/manual/export"]) assert.doesNotMatch(JSON.stringify(await get(route, "admin")), /"health"|"checkedAt"|"healthy"/);
  const internal = await (await fetch(base + "/api/internal/manual", { method: "POST", headers: { authorization: "Bearer internal", "content-type": "application/json" }, body: '{"action":"toc"}' })).json();
  assert.doesNotMatch(JSON.stringify(internal), /"health"|"checkedAt"|"healthy"/);
  const before = calls;
  for (const status of ["disabled", "denied", "unknown"]) {
    trusted.toolAvailability = { ...availability, openbesluitvorming: status };
    assert.equal(obv(await get("/api/manual/document")).health.state, "unknown");
    assert.equal(calls, before);
  }
  trusted.toolAvailability = availability;
  const hidden = resolve({ enabled: true }); hidden.visibility.topics["bron-openbesluitvorming"] = false;
  store.publish(store.save(hidden, store.adminState()));
  const closed = await get("/api/manual/document"); assert.equal(obv(closed).health.checkedAt, null); assert.equal(calls, before);
  assert.doesNotMatch(JSON.stringify(closed), /Bronstatus bereikbaar|secret-collection/);
  store.disable(store.adminState()); await get("/api/manual/document"); assert.equal(calls, before);
});

test("connection-health projection is disabled by default while permitted tools remain listed", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "manual-plain-tools-"));
  const store = createManualStore({ dataDir: path.join(root, "private"), publishDir: path.join(root, "public") });
  store.init(); store.publish(store.save(resolve({ enabled: true }), store.adminState()));
  const trusted = { userId: "plain-list-account", capabilities: CAPABILITIES, rights: RIGHTS, toolAvailability: availability };
  const context = { user: async req => req.get("authorization") === "Bearer user" ? trusted : null };
  const sourceStatus = createSourceStatus({ env, fetchImpl: async () => json(exact(2)) });
  const app = express(); app.use(express.json());
  registerManualRoutes(app, { store, context, sourceStatus, token: "internal", isAuthenticated: () => false });
  const server = app.listen(0, "127.0.0.1"); await new Promise(resolve => server.once("listening", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/manual/document`, { headers: { authorization: "Bearer user" } });
  assert.equal(response.status, 200);
  const doc = await response.json();
  assert.ok(Array.isArray(doc.tools) && doc.tools.length > 0);
  assert.ok(doc.tools.every(tool => !Object.hasOwn(tool, "health")));
  assert.doesNotMatch(JSON.stringify(doc.tools), /Bronstatus bereikbaar|Niet getest|checkedAt/);
});
