"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const express = require("express");
const m = require("../../services/admin-overlay/admin/lib/manual-model");
const { createManualStore } = require("../../services/admin-overlay/admin/lib/manual-store");
const { registerManualRoutes, readManual } = require("../../services/admin-overlay/admin/lib/manual-routes");
const { fixture } = require("./fixture");

test("browser compiler excludes catalog, aliases and hidden reference labels; agent/admin remain distinct", () => {
  const v = fixture();
  v.errorCategories[0].articles[0].aliases = ["technical-alias"];
  v.sections[0].content = '<p>Help <a href="manual:technical-alias"><strong>Private technical title</strong> secret details</a> safe.</p>';
  v.sections[0].related = ["err1", "technical-alias"];
  const browser = m.compile(v, { capabilities: m.CAPABILITIES, rights: m.RIGHTS });
  assert.deepEqual(browser.errorCategories, []);
  assert.doesNotMatch(JSON.stringify(browser), /err1|technical-alias|Private technical title|secret details|bad_document/);
  for (const id of ["err1", "technical-alias"]) assert.throws(() => readManual(browser, { action: "get", id }), e => e.code === "PASSAGE_NOT_FOUND");
  assert.equal(readManual(browser, { action: "search", query: "bad_document" }).total, 0);
  const agent = m.compile(v, { capabilities: m.CAPABILITIES, rights: m.RIGHTS, audience: "agent" });
  assert.equal(readManual(agent, { action: "get", id: "technical-alias" }, true).passage.id, "err1");
  assert.match(readManual(agent, { action: "get", id: "technical-alias" }, true).passage.href, /manual=toc&manualRevision=/);
  const defaultAgent = m.compile(m.resolve({ enabled: true }), { capabilities: m.CAPABILITIES, rights: m.RIGHTS, audience: "agent" });
  assert.ok(defaultAgent.passages.filter(p => p.kind === "articles").every(p => p.href.includes("manual=problemen&manualRevision=")));
  assert.throws(() => readManual(agent, { action: "toc" }), e => e.code === "MANUAL_UNAVAILABLE");
  for (const mutate of [x => { x.visibility.errors = false; }, x => { x.visibility.categories.category = false; }, x => { x.visibility.articles.err1 = false; }, x => { x.errorCategories[0].articles[0].rights = ["prompts.sharePublic"]; }]) {
    const hidden = m.clone(v); mutate(hidden);
    const doc = m.compile(hidden, { capabilities: ["chat", "upload"], rights: [], audience: "agent" });
    assert.doesNotMatch(JSON.stringify(doc), /err1|technical-alias|Private technical title|secret details|bad_document/);
    assert.ok(m.compile(hidden, { preview: true }).passages.some(p => p.id === "err1" && p.hiddenReasons.length));
  }
  assert.throws(() => m.compile(v, { audience: "public" }));
  assert.throws(() => m.compile(v, { audience: "browser", preview: true }));
});

test("HTTP: every browser read and print document exclude errors; internal get/search/toc and private admin retain catalog", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "manual-audience-"));
  const store = createManualStore({ dataDir: path.join(root, "private"), publishDir: path.join(root, "public") }); store.init();
  const v = fixture(); v.sections[0].content = '<p>Help <a href="manual:err1">Private technical label</a></p>'; v.sections[0].related = ["err1"];
  store.publish(store.save(v, store.adminState()));
  const trusted = { capabilities: m.CAPABILITIES, rights: m.RIGHTS, scope: "user" };
  const app = express(); app.use(express.json());
  registerManualRoutes(app, { store, context: { user: async req => req.get("authorization") === "Bearer user" ? trusted : null, agent: async () => trusted, general: () => trusted }, token: "internal", isAuthenticated: req => req.get("cookie") === "session=admin", sourceStatus: { read: async () => ({}) } });
  const server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(url, options, status = 200) { const r = await fetch(base + url, options); assert.equal(r.status, status, url); assert.match(r.headers.get("cache-control"), /no-store/); return r.json(); }
  const user = { headers: { authorization: "Bearer user" } };
  for (const url of ["/api/manual/config", "/api/manual/toc", "/api/manual/document", "/api/manual/document?audience=agent&agent=true&preview=true", "/api/manual/search?query=bad_document", "/api/manual/get?id=intro", "/api/manual/get?id=err1"]) {
    const data = await request(url, user, url.endsWith("id=err1") ? 404 : 200);
    assert.doesNotMatch(JSON.stringify(data), /err1|bad_document|Private technical label|"id":"category"/);
    assert.deepEqual(data.errorCategories || [], []);
    if (data.tools) assert.ok(data.tools.every(tool => ["action", "retrieval"].includes(tool.category)));
  }
  await request("/api/manual/search?query=x&audience=agent", user, 400);
  // Only the four known actions are routes; anything else is not found.
  for (const url of ["/api/manual/delete", "/api/manual/tocx", "/api/manual/toc/extra"]) assert.equal((await fetch(base + url, user)).status, 404, url);
  for (const body of [{ action: "toc" }, { action: "search", query: "bad_document" }, { action: "get", id: "err1" }]) {
    const data = await request("/api/internal/manual", { method: "POST", headers: { authorization: "Bearer internal", "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.match(JSON.stringify(data), /err1|category/);
  }
  const admin = { cookie: "session=admin", "content-type": "application/json" };
  assert.match(JSON.stringify(await request("/api/admin/manual/export", { headers: admin })), /bad_document/);
  const preview = await request("/api/admin/manual/preview", { method: "POST", headers: admin, body: JSON.stringify({ model: v }) });
  assert.equal(preview.audience, "admin"); assert.match(JSON.stringify(preview), /bad_document/);
  const state = store.save({ ...v, visibility: { ...v.visibility, errors: false } }, store.adminState()); store.publish(state);
  await request("/api/internal/manual", { method: "POST", headers: { authorization: "Bearer internal", "content-type": "application/json" }, body: '{"action":"get","id":"err1"}' }, 404);
});
