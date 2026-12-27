"use strict";

// De pagina Signalering in een echte server: mislukte aanmeldingen geven een
// melding per mail en gaan naar de SIEM, sleutels staan zonder waarde in het
// overzicht, en de instellingen volgen dezelfde regels als elders.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const dgram = require("node:dgram");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { startFakeSmtp } = require("./helpers/fake-smtp");

const PASSWORD = "fixture-only-signalering-password";
const TOKEN = "fixture-only-internal-token-for-signalering";

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

async function startServer(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-admin-signalering-"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const port = await freePort();
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(serverPath)});`], {
    env: { PATH: process.env.PATH, ...(process.env.NODE_PATH ? { NODE_PATH: process.env.NODE_PATH } : {}),
      PORT: String(port), ADMIN_PASSWORD: PASSWORD, DATA_DIR: data, PUBLISH_DIR: path.join(root, "publish"),
      CRAWLER_INTERNAL_TOKEN: TOKEN, IMAGE_JOBS_ENABLED: "false", TRANSCRIPTIE_ENABLED: "false",
      N8N_ORCHESTRATOR_ENABLE_NOS_NEWS: "false", GOVCHAT_GEOIP_DB: "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => { logs += chunk; });
  child.stderr.on("data", (chunk) => { logs += chunk; });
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
  for (let i = 0; i < 500 && !ready; i++) {
    if (child.exitCode !== null) assert.fail(`Server exited: ${logs}`);
    try { await fetch(base + "/login"); ready = true; } catch { await delay(30); }
  }
  assert.equal(ready, true, logs);
  const post = (password) => fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
  async function login() {
    const response = await post(PASSWORD);
    return (response.headers.get("set-cookie") || "").split(";")[0];
  }
  return { base, data, post, login, logs: () => logs };
}

async function until(check, what) {
  for (let i = 0; i < 200; i++) { if (check()) return; await delay(25); }
  assert.fail(`timeout: ${what}`);
}

test("failed logins raise a mail and reach the SIEM; the overview shows signals and keys without values", async (t) => {
  const smtp = await startFakeSmtp();
  t.after(() => smtp.close());
  const syslog = dgram.createSocket("udp4");
  await new Promise((resolve) => syslog.bind(0, "127.0.0.1", resolve));
  t.after(() => syslog.close());
  const received = [];
  syslog.on("message", (message) => received.push(message.toString()));
  const server = await startServer(t, {
    GOVCHAT_ALERTS_ENABLED: "true", GOVCHAT_ALERT_RECIPIENTS: "soc@example.org", GOVCHAT_ALERT_FAILED_LOGINS_PER_HOUR: "2",
    GOVCHAT_SMTP_HOST: "127.0.0.1", GOVCHAT_SMTP_PORT: String(smtp.port), GOVCHAT_SMTP_FROM: "govchat@example.org", GOVCHAT_SMTP_ALLOW_PLAIN: "true",
    GOVCHAT_SIEM_SYSLOG: `127.0.0.1:${syslog.address().port}`, GOVCHAT_SECRET_EXPIRY: "AZURE_API_KEY=2020-01-01",
  });
  assert.equal((await server.post("fout-1")).status, 401);
  assert.equal((await server.post("fout-2")).status, 401);
  await until(() => smtp.messages.length === 1, "mail");
  assert.match(smtp.messages[0].data, /mislukte aanmeldingen op het beheerpaneel/);
  await until(() => received.some((line) => line.includes("mislukte aanmelding")), "syslog");
  assert.match(received.find((line) => line.includes("mislukte aanmelding")), /^<108>1 /);

  const cookie = await server.login();
  assert.equal((await fetch(server.base + "/signalering", { headers: { cookie } })).status, 200);
  const unauth = await fetch(server.base + "/api/admin/alerts");
  assert.equal(unauth.status, 401);
  const overview = await (await fetch(server.base + "/api/admin/alerts", { headers: { cookie } })).json();
  assert.equal(overview.ok, true);
  const failed = overview.signals.find((s) => s.id === "aanmelden-mislukt");
  assert.equal(failed.state, "waarschuwing");
  assert.equal(failed.value, 2);
  assert.equal(overview.signals.find((s) => s.id === "kosten").state, "onbekend");
  const names = overview.secrets.map((row) => row.name);
  assert.ok(names.includes("ADMIN_PASSWORD") && names.includes("CRAWLER_INTERNAL_TOKEN"));
  assert.equal(overview.secrets[0].name, "AZURE_API_KEY");
  assert.equal(overview.secrets[0].state, "ernstig");
  const text = JSON.stringify(overview);
  assert.ok(!text.includes(PASSWORD) && !text.includes(TOKEN), "geen sleutels in het antwoord");
  assert.equal(overview.history[0].rule, "aanmelden-mislukt");
  assert.equal(overview.history[0].delivered.mail, "verstuurd");
  assert.equal(overview.channels.siem.configured, true);
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => (item.isDirectory() ? files(path.join(dir, item.name)) : [path.join(dir, item.name)]));
  const onDisk = files(server.data).map((file) => fs.readFileSync(file, "utf8")).join("\n");
  assert.ok(!onDisk.includes(PASSWORD) && !onDisk.includes(TOKEN), "geen sleutels op schijf");

  const tested = await (await fetch(server.base + "/api/admin/alerts/test", { method: "POST", headers: { cookie } })).json();
  assert.equal(tested.alert.delivered.mail, "verstuurd");
  assert.equal(tested.alert.delivered.webhook, "niet ingesteld");
  await until(() => smtp.messages.length === 2, "testmail");
  assert.equal((await fetch(server.base + "/api/admin/alerts/test", { method: "POST", headers: { cookie, origin: "https://elders.example" } })).status, 403);
});

test("settings: panel wins, invalid input is refused, unknown keys too", async (t) => {
  const server = await startServer(t, { GOVCHAT_ALERT_COST_FACTOR: "4" });
  const cookie = await server.login();
  const headers = { cookie, "content-type": "application/json" };
  const described = await (await fetch(server.base + "/api/admin/alerts/settings", { headers })).json();
  const cost = described.settings.find((row) => row.key === "costFactor");
  assert.equal(cost.value, 4);
  assert.equal(cost.source, "environment");
  assert.equal(described.environmentOnly.smtp.configured, false);
  const bad = await fetch(server.base + "/api/admin/alerts/settings", { method: "PUT", headers, body: JSON.stringify({ overrides: { recipients: "geen-adres" } }) });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error.message, /geen e-mailadres/);
  assert.equal((await fetch(server.base + "/api/admin/alerts/settings", { method: "PUT", headers, body: JSON.stringify({ overrides: { webhook: "https://x" } }) })).status, 400);
  const saved = await (await fetch(server.base + "/api/admin/alerts/settings", { method: "PUT", headers, body: JSON.stringify({ overrides: { costFactor: 2, secretExpiry: "AZURE_API_KEY=2030-01-01" } }) })).json();
  assert.equal(saved.settings.find((row) => row.key === "costFactor").source, "admin");
  const overview = await (await fetch(server.base + "/api/admin/alerts", { headers: { cookie } })).json();
  assert.equal(overview.secrets.find((row) => row.name === "AZURE_API_KEY").expires, "2030-01-01");
  // De wijziging staat in het logboek en geeft (standaard) geen mail, wel een regel in de geschiedenis.
  assert.equal(overview.history[0].rule, "gevoelige-wijziging");
  assert.equal(overview.history[0].delivered.mail, "uit");
  const reset = await (await fetch(server.base + "/api/admin/alerts/settings", { method: "DELETE", headers: { cookie } })).json();
  assert.equal(reset.settings.find((row) => row.key === "costFactor").value, 4);
});

test("usage: apps outside the chat work without the conversation database; quality explains what is missing", async (t) => {
  const server = await startServer(t, { GOVCHAT_USAGE_MONTHLY_BUDGET: "500" });
  const cookie = await server.login();
  const apps = await fetch(server.base + "/api/admin/insights/usage/apps?dagen=7", { headers: { cookie } });
  assert.equal(apps.status, 200);
  const body = await apps.json();
  assert.equal(body.days.length, 7);
  assert.deepEqual(body.apps.map((a) => a.key), ["vertaler", "versimpelaar", "anonimiseren", "alt-teksten", "vergelijken", "transcriptie", "office"]);
  const quality = await fetch(server.base + "/api/admin/insights/usage/kwaliteit", { headers: { cookie } });
  assert.equal(quality.status, 503);
  assert.equal((await quality.json()).error.code, "NOT_CONFIGURED");
  const described = await (await fetch(server.base + "/api/admin/insights/usage/settings", { headers: { cookie } })).json();
  assert.equal(described.settings.find((row) => row.key === "monthlyBudget").value, 500);
  assert.equal((await fetch(server.base + "/api/admin/insights/usage/apps")).status, 401);
});
