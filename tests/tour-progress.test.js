"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createTourProgressStore, validateProgress, userKey } = require("../services/admin-overlay/admin/lib/tour-progress");
const { registerTourProgressRoutes } = require("../services/admin-overlay/admin/lib/tour-routes");

function tempStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tour-progress-"));
  return { root, store: createTourProgressStore({ dataDir: root, now: () => new Date("2026-01-02T03:04:05Z") }) };
}

test("progress per user only grows and survives a restart", t => {
  const { root, store } = tempStore();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(store.read("user-a"), { version: 1, done: false, seen: [] });
  assert.deepEqual(store.add("user-a", { seen: ["invoer", "welkom", "invoer"] }), { version: 1, done: false, seen: ["invoer", "welkom"] });
  assert.deepEqual(store.add("user-a", { done: true, seen: ["apps"] }), { version: 1, done: true, seen: ["apps", "invoer", "welkom"] });
  // A later report with less does not take anything away.
  assert.deepEqual(store.add("user-a", { seen: [] }), { version: 1, done: true, seen: ["apps", "invoer", "welkom"] });
  assert.deepEqual(store.read("user-b"), { version: 1, done: false, seen: [] });
  assert.equal(store.count(), 1);
  const again = createTourProgressStore({ dataDir: root });
  assert.deepEqual(again.read("user-a"), { version: 1, done: true, seen: ["apps", "invoer", "welkom"] });
});

test("the file is private and holds no user id, name or address", t => {
  const { root, store } = tempStore();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.add("65f0c0ffee0000000000abcd", { done: true, seen: ["welkom"] });
  const raw = fs.readFileSync(store.filename, "utf8");
  assert.doesNotMatch(raw, /65f0c0ffee0000000000abcd/);
  assert.deepEqual(JSON.parse(raw), { version: 1, users: { [userKey("65f0c0ffee0000000000abcd")]: { done: true, seen: ["welkom"], updated: "2026-01-02" } } });
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.equal(path.basename(path.dirname(store.filename)), "private");
});

test("invalid progress is rejected", () => {
  const many = Array.from({ length: 101 }, (_, index) => `stap-${index}`);
  for (const value of [null, [], {}, "done", { done: false }, { done: "true" }, { seen: "welkom" }, { seen: [1] }, { seen: ["Met Hoofdletter"] },
    { seen: ["../x"] }, { seen: ["a".repeat(41)] }, { seen: many }, { done: true, user: "ander" }]) {
    assert.throws(() => validateProgress(value), undefined, JSON.stringify(value));
  }
  assert.deepEqual(validateProgress({ done: true }), { done: true, seen: [] });
  assert.throws(() => userKey(""), /Gebruiker/);
});

test("an unreadable file is an error; one damaged entry only costs that user their progress", t => {
  const { root } = tempStore();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "private"));
  const filename = path.join(root, "private", "tour-progress.json");
  fs.writeFileSync(filename, "{");
  assert.throws(() => createTourProgressStore({ dataDir: root }).read("user-a"), /onleesbaar/);
  assert.throws(() => createTourProgressStore({ dataDir: root }).add("user-a", { done: true }), /onleesbaar/);
  assert.equal(fs.readFileSync(filename, "utf8"), "{", "an unreadable file is not overwritten");
  fs.writeFileSync(filename, JSON.stringify({ version: 1, users: { [userKey("user-a")]: { done: true, seen: ["welkom"] }, [userKey("user-b")]: { done: true, seen: ["<script>"] }, nokey: { done: true } } }));
  const store = createTourProgressStore({ dataDir: root });
  assert.equal(store.read("user-a").done, true);
  assert.deepEqual(store.read("user-b"), { version: 1, done: false, seen: [] });
  assert.equal(store.count(), 1);
});

test("the store refuses symlinked storage", t => {
  const { root, store } = tempStore();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "private"));
  fs.writeFileSync(path.join(root, "elsewhere.json"), '{"version":1,"users":{}}');
  fs.symlinkSync(path.join(root, "elsewhere.json"), store.filename);
  assert.throws(() => store.read("user-a"), /symlink/);
});

test("routes need a signed-in user, take the user from the session and block cross-site writes", async t => {
  const { root, store } = tempStore();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let user = null;
  const app = express();
  app.use(express.json());
  registerTourProgressRoutes(app, { store, requireUser: (req, res, next) => {
    if (!user) return res.status(401).json({ error: "Niet ingelogd" });
    req.librechatUser = { id: user };
    next();
  } });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/tour-progress`;
  const post = (body, headers = {}) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await post({ done: true })).status, 401);
  user = "user-a";
  const initial = await fetch(base);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.ok(initial.headers.get("ratelimit-policy"), "route is rate-limited");
  assert.deepEqual(await initial.json(), { version: 1, done: false, seen: [] });
  assert.equal((await post({ done: true }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ done: true }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  // The proxy passes the host with its port (localhost:3080), so the page's own origin is
  // accepted, and the same host on another port is not.
  const port = server.address().port;
  const ownOrigin = await post({ seen: ["welkom"] }, { Origin: `http://127.0.0.1:${port}`, "Sec-Fetch-Site": "same-origin" });
  assert.equal(ownOrigin.status, 200);
  assert.equal((await post({ done: true }, { Origin: `http://127.0.0.1:${port + 1}` })).status, 403);
  assert.equal((await post({ done: true }, { Origin: "http://127.0.0.1" })).status, 403);
  assert.equal((await fetch(base, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "done=true" })).status, 415);
  assert.equal((await post({ done: false })).status, 400);
  assert.equal((await post({ done: true, userId: "user-b" })).status, 400);
  assert.deepEqual(await (await post({ done: true, seen: ["welkom"] })).json(), { version: 1, done: true, seen: ["welkom"] });
  // Another user does not see or change this progress.
  user = "user-b";
  assert.deepEqual(await (await fetch(base)).json(), { version: 1, done: false, seen: [] });
  // Only "seen" (a step without finishing the tour) is how the chat reports most steps.
  const onlySeen = await post({ seen: ["apps"] });
  assert.equal(onlySeen.status, 200);
  assert.deepEqual(await onlySeen.json(), { version: 1, done: false, seen: ["apps"] });
  assert.deepEqual(await (await fetch(base)).json(), { version: 1, done: false, seen: ["apps"] });
  user = "user-a";
  assert.deepEqual(await (await fetch(base)).json(), { version: 1, done: true, seen: ["welkom"] });
  // There is no way to delete or reset through this route.
  assert.notEqual((await fetch(base, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 200);
  assert.deepEqual(await (await fetch(base)).json(), { version: 1, done: true, seen: ["welkom"] });
});
