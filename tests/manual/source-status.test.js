"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), http = require("node:http"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const express = require("express");
const { createManualStore } = require("../../services/admin-overlay/admin/lib/manual-store");
const { registerManualRoutes } = require("../../services/admin-overlay/admin/lib/manual-routes");
const { createSourceStatus } = require("../../services/admin-overlay/admin/lib/manual-source-status");
const { compile, resolve, CAPABILITIES, RIGHTS } = require("../../services/admin-overlay/admin/lib/manual-model");
const env = { GOVCHAT_MANUAL_OBV_STATS_URL: "http://statistics.invalid:8092", GOVCHAT_MANUAL_OBV_STATS_TOKEN: "test-service-token" };
const model = () => resolve({ enabled: true });
const document = (capabilities = CAPABILITIES, audience = "browser") => compile(model(), { capabilities, rights: RIGHTS, audience });
const json = value => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });

test("fresh bounded authenticated source-status counts are projected only into permitted known sources; agent/user parity", async () => {
  const calls = []; let n = 12;
  const adapter = createSourceStatus({ env, fetchImpl: async (url, options) => {
    calls.push([url, options]);
    return json(JSON.parse(options.body).operation === "count" ? { operation: "count", source_kind: "qdrant_exact_metadata", exact: true, cached: false, truncated: false, matched_documents: n, query_as_of: new Date().toISOString(), scope: { collection: "private-do-not-project" }, secrets: "never project" } : { operation: "status", source_kind: "sqlite_readonly_checkpoint", query_as_of: new Date().toISOString(), exact: true, status: { available: true, last_updated_checkpoint_at: "2026-01-01T10:00:00Z", last_successful_full_sync_at: null, nextPlannedAt: "2099-01-01T10:00:00Z" } });
  } });
  const browserStatus = await adapter.read(document());
  assert.equal(browserStatus.openbesluitvorming.indexedItems, 12);
  assert.equal(browserStatus.openbesluitvorming.lastUpdatedAt, "2026-01-01T10:00:00.000Z");
  assert.equal(browserStatus.openbesluitvorming.nextPlannedAt, null);
  assert.equal(browserStatus.topdesk.indexedItems, null);
  const rendered = compile(model(), { capabilities: CAPABILITIES, rights: RIGHTS, sourceStatus: browserStatus });
  const source = rendered.passages.find(p => p.id === "bron-openbesluitvorming");
  assert.match(source.text, /items.*12/); assert.match(source.text, /Geplande volgende update: niet beschikbaar/);
  const tool = rendered.passages.find(p => p.id === "apps-openbesluitvorming");
  assert.match(tool.text, /Bron en dekking/); assert.match(tool.text, /items.*12/);
  assert.doesNotMatch(JSON.stringify(rendered), /private-do-not-project|never project|test-service-token|2099/);
  n = 13;
  assert.equal((await adapter.read(document())).openbesluitvorming.indexedItems, 13, "not a persisted or cached counter");
  const agentStatus = await adapter.read(document(CAPABILITIES, "agent"));
  const agentSource = compile(model(), { capabilities: CAPABILITIES, rights: RIGHTS, audience: "agent", sourceStatus: agentStatus }).passages.find(p => p.id === source.id);
  assert.equal(agentSource.text.replace(/Geteld op: [^.]+\.\d+Z/, "timestamp"), compile(model(), { capabilities: CAPABILITIES, rights: RIGHTS, sourceStatus: agentStatus }).passages.find(p => p.id === source.id).text.replace(/Geteld op: [^.]+\.\d+Z/, "timestamp"));
  for (const [url, options] of calls) {
    assert.equal(url, "http://statistics.invalid:8092/query"); assert.equal(options.redirect, "error"); assert.ok(options.signal);
    assert.equal(options.headers.authorization, "Bearer test-service-token"); assert.deepEqual(Object.keys(JSON.parse(options.body)), ["operation"]);
  }
  const before = calls.length;
  assert.deepEqual(await adapter.read(document(["chat"])), {});
  assert.equal(calls.length, before, "no probe for hidden sources");
  const hiddenModel = model(); hiddenModel.visibility.topics["bron-openbesluitvorming"] = false;
  const hiddenSource = compile(hiddenModel, { capabilities: CAPABILITIES, rights: RIGHTS, sourceStatus: browserStatus });
  assert.doesNotMatch(hiddenSource.passages.find(p => p.id === "apps-openbesluitvorming").text, /Actueel bronoverzicht|items.*12/);
  await adapter.read(hiddenSource); assert.equal(calls.length, before, "tool visibility alone cannot authorize a source count probe");
});

test("unavailable/malformed/partial/oversized statistics never fabricate zero or timestamps; TOPdesk never probed", async () => {
  for (const response of [null, { exact: false, matched_documents: 400 }, { operation: "count", source_kind: "qdrant_exact_metadata", exact: true, cached: true, truncated: false, matched_documents: 400, query_as_of: new Date().toISOString() }, { operation: "count", source_kind: "qdrant_exact_metadata", exact: true, cached: false, truncated: false, matched_documents: -1, query_as_of: "tomorrow" }, { operation: "status", source_kind: "sqlite_readonly_checkpoint", exact: true, status: { available: true, last_updated_checkpoint_at: "2099-01-01T00:00:00Z", last_successful_full_sync_at: "2026-01-01" } }]) {
    const adapter = createSourceStatus({ env, fetchImpl: async () => response ? json(response) : Promise.reject(new Error("private upstream diagnostic")) });
    const status = await adapter.read(document()); assert.equal(status.openbesluitvorming.indexedItems, null); assert.equal(status.openbesluitvorming.lastUpdatedAt, null); assert.equal(status.openbesluitvorming.lastSuccessfulSyncAt, null);
  }
  for (const url of ["", "http://user:pass@statistics.invalid", "http://statistics.invalid/query", "http://statistics.invalid?url=private", "file:///private", "http://statistics.invalid/#secret"]) {
    const adapter = createSourceStatus({ env: { ...env, GOVCHAT_MANUAL_OBV_STATS_URL: url }, fetchImpl: () => { throw new Error("must not call"); } });
    assert.equal((await adapter.read(document())).openbesluitvorming.indexedItems, null);
  }
  const oversized = createSourceStatus({ env, fetchImpl: async () => new Response("x".repeat(32769)) });
  assert.equal((await oversized.read(document())).openbesluitvorming.indexedItems, null);
  const stale = createSourceStatus({ env, fetchImpl: async () => json({ operation: "count", source_kind: "qdrant_exact_metadata", exact: true, cached: false, truncated: false, matched_documents: 800, query_as_of: "2020-01-01T00:00:00Z" }) });
  assert.equal((await stale.read(document())).openbesluitvorming.indexedItems, null);
  let calls = 0;
  const adapter = createSourceStatus({ env, fetchImpl: async () => { calls++; throw new Error("must not call for private TOPdesk"); } });
  assert.equal((await adapter.read(document(["chat", "topdesk"]))).topdesk.indexedItems, null); assert.equal(calls, 0);
  const injected = compile(model(), { capabilities: CAPABILITIES, rights: RIGHTS, sourceStatus: { openbesluitvorming: { indexedItems: '<script>bad()</script>', lastUpdatedAt: '<a href="javascript:x">secret</a>', nextPlannedAt: "2099-01-01T10:00:00Z" }, "unknown-id": { indexedItems: 999 } } });
  assert.doesNotMatch(JSON.stringify(injected), /bad\(\)|javascript:x|2099|999|unknown-id/);
});

test("HTTP routes inject live source status for authenticated browser and internal agent only, never metadata/hidden sources", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "manual-status-route-"));
  const store = createManualStore({ dataDir: path.join(root, "private"), publishDir: path.join(root, "public") }); store.init(); store.publish(store.save(model(), store.adminState()));
  let calls = 0, n = 17;
  const sourceStatus = createSourceStatus({ env, fetchImpl: async (_, options) => { calls++; return json({ operation: JSON.parse(options.body).operation, source_kind: "qdrant_exact_metadata", exact: true, cached: false, truncated: false, matched_documents: n, query_as_of: new Date().toISOString() }); } });
  const context = { user: async req => req.get("authorization") === "Bearer current" ? { capabilities: ["chat", "openbesluitvorming"], rights: [], toolAvailability: { openbesluitvorming: "available" } } : req.get("authorization") === "Bearer restricted" ? { capabilities: ["chat"], rights: [] } : null, agent: async () => ({ scope: "user", capabilities: ["chat", "openbesluitvorming"], rights: [] }) };
  const app = express(); app.use(express.json()); registerManualRoutes(app, { store, context, isAuthenticated: () => false, token: "internal", sourceStatus });
  const server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const meta = await (await fetch(base + "/api/manual/config")).json(); assert.equal(calls, 0); assert.doesNotMatch(JSON.stringify(meta), /indexed|openbesluitvorming|statistics/);
  assert.equal((await fetch(base + "/api/manual/document")).status, 401); assert.equal(calls, 0);
  const hidden = await (await fetch(base + "/api/manual/document", { headers: { authorization: "Bearer restricted" } })).json(); assert.doesNotMatch(JSON.stringify(hidden), /Actueel bronoverzicht|bron-openbesluitvorming/); assert.equal(calls, 0);
  const browser = await (await fetch(base + "/api/manual/get?id=bron-openbesluitvorming", { headers: { authorization: "Bearer current" } })).json(); assert.match(browser.passage.text, /items.*17/); assert.equal(calls, 2);
  n = 18;
  const agent = await (await fetch(base + "/api/internal/manual", { method: "POST", headers: { authorization: "Bearer internal", "content-type": "application/json" }, body: '{"action":"get","id":"bron-openbesluitvorming"}' })).json(); assert.match(agent.passage.text, /items.*18/); assert.equal(agent.revision, browser.revision); assert.equal(calls, 4);
  assert.equal((await fetch(base + "/api/manual/get?id=bron-openbesluitvorming&url=http://attacker.invalid", { headers: { authorization: "Bearer current" } })).status, 400);
  assert.equal(calls, 4, "invalid requests do not probe the source service");
  store.disable(store.adminState());
  assert.equal((await fetch(base + "/api/manual/document", { headers: { authorization: "Bearer current" } })).status, 404); assert.equal(calls, 4);
});

test("real upstream stalled response is bounded by the short timeout and leaves explicit unknown status", async t => {
  const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.write('{"operation":'); });
  server.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const adapter = createSourceStatus({ env: { ...env, GOVCHAT_MANUAL_OBV_STATS_URL: `http://127.0.0.1:${server.address().port}` } });
  const start = Date.now(); const status = await adapter.read(document());
  assert.equal(status.openbesluitvorming.indexedItems, null); assert.ok(Date.now() - start < 3500, "timeout also covers streamed body reads");
});
