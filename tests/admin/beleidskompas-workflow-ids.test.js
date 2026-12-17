"use strict";
// Workflow-id's van het Beleidskompas worden bestandsnamen. Een id met / of ..
// mag nooit buiten de map met gegenereerde workflows schrijven.
const test = require("node:test");
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

async function freePort() {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function startServer(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-bk-ids-"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const port = await freePort();
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: geen uitgaand verzoek')}; require(${JSON.stringify(serverPath)});`], {
    env: { ...process.env, PORT: String(port), ADMIN_PASSWORD: "test-wachtwoord", DATA_DIR: data, PUBLISH_DIR: path.join(root, "publish"), IMAGE_JOBS_ENABLED: "false" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", chunk => logs += chunk);
  child.stderr.on("data", chunk => logs += chunk);
  t.after(async () => {
    if (child.exitCode === null) { const exit = new Promise(resolve => child.once("exit", resolve)); child.kill("SIGTERM"); await exit; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 1000 && !ready; i++) {
    if (child.exitCode !== null) assert.fail(`Server gestopt: ${logs}`);
    try { await fetch(base + "/login"); ready = true; } catch { await delay(30); }
  }
  assert.ok(ready, logs);
  const login = await fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "test-wachtwoord" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  return { root, data, base, cookie };
}

test("onveilige workflow-id's vallen terug op de standaard en schrijven niet buiten de workflowmap", async t => {
  const server = await startServer(t);
  const state = await (await fetch(server.base + "/api/beleidskompas/state", { headers: { cookie: server.cookie } })).json();
  const flow = structuredClone(state.state.draft);
  flow.orchestrator_workflow_id = "../../ontsnapt-hoofd";
  flow.steps[0].workflow_id = "../ontsnapt-stap";
  flow.steps[1].workflow_id = "eigen_stap-2";
  const response = await fetch(server.base + "/api/beleidskompas/draft", {
    method: "POST", headers: { "content-type": "application/json", cookie: server.cookie }, body: JSON.stringify({ flow }),
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.draft.orchestrator_workflow_id, "govchat-beleidskompas-hoofdagent");
  assert.match(body.draft.steps[0].workflow_id, /^govchat-beleidskompas-step-[a-z0-9-]+$/);
  assert.equal(body.draft.steps[1].workflow_id, "eigen_stap-2");
  const all = fs.readdirSync(server.root, { recursive: true }).map(String);
  assert.ok(!all.some(name => name.includes("ontsnapt")), all.join("\n"));
  for (const step of body.workflow_manifest.steps) assert.doesNotMatch(step.file, /\.\./);
});
