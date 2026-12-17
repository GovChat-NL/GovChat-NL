"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createLearningLinksStore, registerLearningLinksRoutes, validateLinks, linksFromEnv, LIMITS } = require("../services/admin-overlay/admin/lib/learning-links");
const { createManualContext } = require("../services/admin-overlay/admin/lib/manual-context");
const manualModel = require("../services/admin-overlay/admin/lib/manual-model");

// Made-up courses; no real organisation or intranet address.
const COURSE = { title: "Leerplatform voor de overheid", description: "Gratis e-learnings over AI en data.", url: "https://leren.example.org/ai" };
const INTERNAL = { title: "Interne cursus", url: "https://intranet.example.org/cursus" };

function tempStore(env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "learning-"));
  return { root, store: createLearningLinksStore({ dataDir: root, publishDir: path.join(root, "publish"), env }) };
}

test("empty by default; the environment fills the list and the admin panel wins, also with an empty list", t => {
  const env = {};
  const { root, store } = tempStore(env);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(store.read(), { version: 1, links: [], source: "default" });
  assert.equal(store.hasLinks(), false);
  env.GOVCHAT_LEARNING_LINKS = JSON.stringify([COURSE]);
  assert.deepEqual(store.read(), { version: 1, links: [COURSE], source: "environment" });
  assert.equal(store.hasLinks(), true);
  assert.deepEqual(store.save([INTERNAL, COURSE]).links.map(link => link.title), ["Interne cursus", COURSE.title]);
  assert.equal(store.read().source, "admin");
  assert.equal(store.read().links[0].description, "", "a missing description becomes empty");
  // Saving an empty list hides the links although the environment has some.
  assert.deepEqual(store.save([]), { version: 1, links: [], source: "admin" });
  assert.equal(store.hasLinks(), false);
  assert.deepEqual(store.reset(), { version: 1, links: [COURSE], source: "environment" });
});

test("only the list in effect is published; what the administrator saved stays private", t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.save([COURSE]);
  assert.deepEqual(JSON.parse(fs.readFileSync(store.publicFilename, "utf8")), { version: 1, links: [COURSE], source: "admin" });
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.ok(!store.filename.startsWith(path.dirname(store.publicFilename) + path.sep));
  assert.throws(() => createLearningLinksStore({ dataDir: path.join(root, "publish"), publishDir: path.join(root, "publish") }), /niet publiek/);
});

test("titles and addresses are checked: plain text, ordinary web addresses, no credentials, no duplicates", () => {
  assert.deepEqual(validateLinks([{ title: "  Cursus \n AI‮ ", url: "https://example.org/a" }]), [{ title: "Cursus AI", description: "", url: "https://example.org/a" }]);
  const bad = [
    "geen lijst", [null], [{ url: "https://example.org" }], [{ title: "x", url: "" }],
    [{ title: "x", url: "javascript:alert(1)" }], [{ title: "x", url: "ftp://example.org" }], [{ title: "x", url: "data:text/html,hoi" }],
    [{ title: "x", url: "https://naam:geheim@example.org" }], [{ title: "x", url: "niet een adres" }],
    [{ title: "x".repeat(LIMITS.title + 1), url: "https://example.org" }], [{ title: "x", description: "y".repeat(LIMITS.description + 1), url: "https://example.org" }],
    [{ title: "x", url: "https://example.org", extra: 1 }], [{ title: "x", url: "https://example.org" }, { title: "y", url: "https://example.org" }],
    Array.from({ length: LIMITS.links + 1 }, (_, i) => ({ title: `t${i}`, url: `https://example.org/${i}` })),
  ];
  for (const value of bad) assert.throws(() => validateLinks(value), undefined, JSON.stringify(value).slice(0, 80));
  assert.throws(() => linksFromEnv({ GOVCHAT_LEARNING_LINKS: "[{" }), /GOVCHAT_LEARNING_LINKS/);
  assert.throws(() => linksFromEnv({ GOVCHAT_LEARNING_LINKS: JSON.stringify([{ title: "x", url: "javascript:x" }]) }), /GOVCHAT_LEARNING_LINKS: Link 1/);
});

test("a broken environment value is reported, not silently replaced; the panel can still save", t => {
  const { root, store } = tempStore({ GOVCHAT_LEARNING_LINKS: "geen json" });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => store.read(), /GOVCHAT_LEARNING_LINKS/);
  assert.equal(store.hasLinks(), false);
  assert.match(store.environment().error, /GOVCHAT_LEARNING_LINKS/);
  assert.equal(store.save([COURSE]).source, "admin");
});

test("admin routes need a session, refuse cross-site writes and validate the list", async t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let authenticated = false;
  const app = express();
  app.use(express.json());
  registerLearningLinksRoutes(app, { store, isAuthenticated: () => authenticated });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/learning-links`;
  const post = (body, headers = {}) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await post({ links: [COURSE] })).status, 401);
  authenticated = true;
  const initial = await fetch(base);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.deepEqual((await initial.json()).links, []);
  assert.equal((await post({ links: [COURSE] }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await fetch(base, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "x" })).status, 415);
  const refused = await post({ links: [{ title: "x", url: "javascript:alert(1)" }] });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /https/);
  const saved = await (await post({ links: [COURSE] })).json();
  assert.equal(saved.source, "admin");
  assert.deepEqual(saved.links, [COURSE]);
  assert.equal(saved.limits.links, LIMITS.links);
  const reset = await (await fetch(base, { method: "DELETE" })).json();
  assert.deepEqual(reset.links, []);
});

test("the manual shows 'Meer leren over AI' only when there are links", () => {
  for (const links of [false, true]) {
    const context = createManualContext({ baseUrl: "http://librechat.invalid", hasLearningLinks: () => links });
    assert.equal(context.general().capabilities.includes("learning"), links);
  }
  // A failing check shows nothing rather than breaking the manual.
  const failing = createManualContext({ baseUrl: "http://librechat.invalid", hasLearningLinks: () => { throw new Error("stuk"); } });
  assert.equal(failing.general().capabilities.includes("learning"), false);
  assert.ok(manualModel.CAPABILITIES.includes("learning"));
  const content = JSON.parse(fs.readFileSync(path.join(__dirname, "../docs/manual-content.json"), "utf8"));
  const topic = content.flatMap(section => section.items).find(item => item.id === "meer-leren-over-ai");
  assert.deepEqual(topic.requires, ["learning"]);
});
