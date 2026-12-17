"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const fixture = require("./template-fixture");

const TOKEN = "dataset-test-token";
const ALICE = "64a1b2c3d4e5f60718293a4b";
const BOB = "64a1b2c3d4e5f60718293a4c";
const TABLE = { titel: "Aanvragen per jaar", kolommen: ["Jaar", "Aanvragen"], rijen: [["2025", 120], ["2026", 135]], bron: "Verzonnen voorbeeld" };

async function startServer(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-dataset-server-"));
  const data = path.join(root, "data");
  const publish = path.join(root, "publish");
  fs.mkdirSync(data);
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(path.join(fixture.admin, "server.js"))});`], {
    env: { ...process.env, PORT: String(port), ADMIN_PASSWORD: "test-password", DATA_DIR: data, PUBLISH_DIR: publish, CRAWLER_INTERNAL_TOKEN: TOKEN,
      N8N_WEBHOOK_TOKEN: "", JWT_REFRESH_SECRET: "dataset-test-refresh-secret", IMAGE_JOBS_ENABLED: "false", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => logs += chunk);
  child.stderr.on("data", (chunk) => logs += chunk);
  t.after(async () => {
    if (child.exitCode === null) {
      const exit = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await exit;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 400 && !ready; i++) {
    if (child.exitCode !== null) assert.fail(`Server exited: ${logs}`);
    try { await fetch(base + "/login"); ready = true; } catch { await delay(50); }
  }
  assert.equal(ready, true, logs);
  const login = await fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "test-password" }) });
  const admin = login.headers.get("set-cookie").split(";")[0];
  const post = async (url, body, headers) => {
    const response = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const tool = (userId, request, headers = { authorization: `Bearer ${TOKEN}` }) => post("/api/datasets/tool", { userId, request }, headers);
  return { base, admin, data, publish, post, tool };
}

test("de datasettool vraagt het servicetoken en de gebruiker uit de workflow", async (t) => {
  const server = await startServer(t);
  assert.equal((await server.tool(ALICE, { action: "lijst" }, {})).status, 401);
  assert.equal((await server.tool(ALICE, { action: "lijst" }, { authorization: "Bearer verkeerd" })).status, 401);
  // Een beheerderssessie is geen servicetoken.
  assert.equal((await server.tool(ALICE, { action: "lijst" }, { cookie: server.admin })).status, 401);
  const missing = await server.post("/api/datasets/tool", { request: { action: "lijst" } }, { authorization: `Bearer ${TOKEN}` });
  assert.deepEqual([missing.status, missing.body.error.code], [400, "USER_REQUIRED"]);

  const saved = await server.tool(ALICE, { action: "opslaan", ...TABLE });
  assert.equal(saved.status, 200);
  const id = saved.body.dataset.dataset_id;
  const chart = await server.tool(ALICE, { action: "grafiek", dataset_id: id, type: "staaf", x: "Jaar", y: "Aanvragen" });
  assert.match(chart.body.markdown, /"waarden":\[120,135\]/);
  const other = await server.tool(BOB, { action: "bekijk", dataset_id: id });
  assert.deepEqual([other.status, other.body.error.code], [404, "DATASET_NOT_FOUND"]);

  // De Excel-tool leest dezelfde dataset via de verwijzing.
  const workbook = await server.post("/api/office/tools/excel", { userId: ALICE, request: { title: "Aanvragen", datasets: [id] } }, { authorization: `Bearer ${TOKEN}` });
  assert.equal(workbook.status, 200, JSON.stringify(workbook.body));
  assert.match(workbook.body.file.name, /\.xlsx$/);
  const stolen = await server.post("/api/office/tools/excel", { userId: BOB, request: { title: "Aanvragen", datasets: [id] } }, { authorization: `Bearer ${TOKEN}` });
  assert.deepEqual([stolen.status, stolen.body.error.code], [404, "DATASET_NOT_FOUND"]);
});

test("de beheerder stelt datasets in en dat gaat voor de omgeving", async (t) => {
  const server = await startServer(t, { GOVCHAT_DATASETS_TTL_HOURS: "6" });
  const policy = () => JSON.parse(fs.readFileSync(path.join(server.publish, "dataset-config.json"), "utf8"));
  assert.deepEqual(policy(), { schemaVersion: 1, enabled: true });
  assert.equal((await fetch(server.base + "/api/datasets/config")).status, 401);
  const current = await (await fetch(server.base + "/api/datasets/config", { headers: { cookie: server.admin } })).json();
  assert.deepEqual([current.settings.ttl_hours, current.settings.sources.ttl_hours, current.settings.max_rows], [6, "env", 5000]);

  assert.equal((await server.post("/api/datasets/config", { enabled: false }, { cookie: server.admin, origin: "https://elders.example" })).status, 403);
  assert.equal((await server.post("/api/datasets/config", { ttl_hours: 1000 }, { cookie: server.admin })).status, 400);
  const saved = await server.post("/api/datasets/config", { enabled: false, max_rows: 200 }, { cookie: server.admin });
  assert.deepEqual([saved.status, saved.body.settings.enabled, saved.body.settings.max_rows, saved.body.settings.sources.enabled], [200, false, 200, "admin"]);
  assert.deepEqual(policy(), { schemaVersion: 1, enabled: false });
  const refused = await server.tool(ALICE, { action: "lijst" });
  assert.deepEqual([refused.status, refused.body.error.code], [403, "TOOL_DISABLED"]);

  const reset = await fetch(server.base + "/api/datasets/config", { method: "DELETE", headers: { cookie: server.admin } });
  assert.equal((await reset.json()).settings.enabled, true);
  assert.deepEqual(policy(), { schemaVersion: 1, enabled: true });
  // De beheerpagina toont de instellingen.
  const page = await (await fetch(server.base + "/office-editor", { headers: { cookie: server.admin } })).text();
  for (const id of ["ds-enabled", "ds-ttl", "ds-rows", "ds-save", "ds-reset"]) assert.match(page, new RegExp(`id="${id}"`));
});
