"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createDisabledWorkflowsStore, registerDisabledWorkflowRoutes, parseIds } =
  require("../../services/admin-overlay/admin/lib/disabled-workflows");

function tempStore(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "disabled-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return createDisabledWorkflowsStore({ dataDir: root, env });
}

test("ids: deduplicated, validated, never the orchestrator", () => {
  assert.deepEqual(parseIds(" a-1, b_2\nb_2 "), ["a-1", "b_2"]);
  assert.deepEqual(parseIds(["x"]), ["x"]);
  assert.throws(() => parseIds("a b/c"), /ongeldige workflow-id/);
  assert.throws(() => parseIds("govchat-orchestrator-litellm"), /orchestrator/);
  assert.throws(() => parseIds([1]), /lijst/);
});

test("store: admin override wins over the environment, reset returns to it", t => {
  const store = tempStore(t, { N8N_DISABLED_WORKFLOWS: "env-a,env-b" });
  assert.deepEqual(store.read(), { ids: ["env-a", "env-b"], source: "environment", environment: ["env-a", "env-b"] });
  assert.deepEqual(store.save(["admin-a"]).ids, ["admin-a"]);
  assert.equal(store.read().source, "admin");
  const fd = fs.openSync(store.filename, "r");
  try { assert.equal(fs.fstatSync(fd).mode & 0o777, 0o600); } finally { fs.closeSync(fd); }
  // An empty admin list is a deliberate choice too: nothing stays off.
  assert.deepEqual(store.save([]), { ids: [], source: "admin", environment: ["env-a", "env-b"] });
  assert.equal(store.reset().source, "environment");
  assert.equal(tempStore(t).read().source, "none");
  const broken = tempStore(t);
  broken.save(["x"]);
  const handle = fs.openSync(broken.filename, "r+");
  try { fs.ftruncateSync(handle, 0); fs.writeSync(handle, "{kapot"); } finally { fs.closeSync(handle); }
  assert.throws(() => broken.read(), /herstel of reset/);
});

test("routes: admin session to manage, bearer token for the bootstrap", async t => {
  const store = tempStore(t, { N8N_DISABLED_WORKFLOWS: "env-a" });
  const app = express();
  app.use("/api/n8n/disabled-workflows", express.json());
  let admin = false;
  registerDisabledWorkflowRoutes(app, { store, isAuthenticated: () => admin, token: "test-token",
    extractToken: req => (req.get("authorization") || "").replace(/^Bearer /, "") });
  const server = app.listen(0); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const runtime = () => fetch(base + "/api/internal/n8n/disabled-workflows", { headers: { authorization: "Bearer test-token" } });
  assert.equal((await fetch(base + "/api/n8n/disabled-workflows")).status, 401);
  assert.equal((await fetch(base + "/api/internal/n8n/disabled-workflows")).status, 401);
  assert.deepEqual(await (await runtime()).json(), { ids: ["env-a"], source: "environment" });
  admin = true;
  const post = (body, headers = {}) => fetch(base + "/api/n8n/disabled-workflows", { method: "POST",
    headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await post({ ids: ["x"] }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ ids: ["govchat-orchestrator-litellm"] })).status, 400);
  assert.equal((await post({ ids: ["admin-a"] })).status, 200);
  assert.deepEqual(await (await runtime()).json(), { ids: ["admin-a"], source: "admin" });
  assert.equal((await (await fetch(base + "/api/n8n/disabled-workflows", { method: "DELETE" })).json()).source, "environment");
});
