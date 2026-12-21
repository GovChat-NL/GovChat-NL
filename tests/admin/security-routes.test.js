"use strict";

// De pagina Beveiliging in een echte server: echt adres achter de proxy,
// het overzicht, sessies afmelden en de toegestane netwerken.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { writeMmdb } = require("./helpers/mmdb-writer");

const PASSWORD = "fixture-only-security-password";

async function startServer(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-admin-security-"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const geoFile = path.join(root, "plaatsen.mmdb");
  fs.writeFileSync(geoFile, writeMmdb([
    { cidr: "203.0.113.0/24", record: { city: { names: { en: "Voorbeeldstad" } }, country: { iso_code: "BR", names: { en: "Brazil" } }, location: { latitude: -23.5, longitude: -46.6 } } },
  ]));
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(serverPath)});`], {
    env: { PATH: process.env.PATH, ...(process.env.NODE_PATH ? { NODE_PATH: process.env.NODE_PATH } : {}),
      PORT: String(port), ADMIN_PASSWORD: PASSWORD, DATA_DIR: data, PUBLISH_DIR: path.join(root, "publish"),
      CRAWLER_INTERNAL_TOKEN: "fixture-only-internal-token", IMAGE_JOBS_ENABLED: "false", TRANSCRIPTIE_ENABLED: "false",
      N8N_ORCHESTRATOR_ENABLE_NOS_NEWS: "false", GOVCHAT_GEOIP_DB: geoFile, ...env },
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
  async function login(from = "") {
    const response = await fetch(base + "/login", {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/json", ...(from ? { "x-forwarded-for": from } : {}) },
      body: JSON.stringify({ password: PASSWORD }),
    });
    const cookie = (response.headers.get("set-cookie") || "").split(";")[0];
    return { response, cookie };
  }
  return { base, data, login, logs: () => logs };
}

const json = (response) => response.json();

test("behind a trusted proxy the real address reaches the log, the overview and the map", async (t) => {
  const server = await startServer(t, { GOVCHAT_ADMIN_TRUSTED_PROXIES: "loopback", GOVCHAT_SECURITY_MAP_ENABLED: "true" });
  const failed = await fetch(server.base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.50" }, body: JSON.stringify({ password: "fout" }) });
  assert.equal(failed.status, 401);
  const { cookie } = await server.login("192.0.2.25");
  assert.ok(cookie.startsWith("session="));
  const headers = { cookie, "x-forwarded-for": "192.0.2.25" };

  const page = await fetch(server.base + "/beveiliging", { headers });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<h1>Beveiliging<\/h1>/);
  assert.match(html, /href="beveiliging" aria-current="page"/, "in de zijbalk");

  const overview = await fetch(server.base + "/api/admin/security", { headers }).then(json);
  assert.equal(overview.ok, true);
  assert.equal(overview.you.ip, "192.0.2.25");
  assert.deepEqual(overview.logins.counts.day, { gelukt: 1, mislukt: 1 });
  assert.equal(overview.logins.topFailedAddresses[0].ip, "203.0.113.50");
  assert.equal(overview.logins.topFailedAddresses[0].place, "Voorbeeldstad, Brazil");
  assert.equal(overview.sessions.length, 1);
  assert.equal(overview.sessions[0].ip, "192.0.2.25");
  assert.equal(overview.sessions[0].own, true);
  assert.equal(overview.checks.find(row => row.id === "proxy").state, "ok");
  assert.equal(JSON.stringify(overview).includes(PASSWORD), false);

  const map = await fetch(server.base + "/api/admin/security/kaart?dagen=7", { headers }).then(json);
  assert.equal(map.layers.beheer_mislukt.points[0].city, "Voorbeeldstad");
  assert.equal(map.layers.beheer_gelukt.onbekend, 1, "192.0.2.25 staat niet in de testdatabase");
  const shape = await fetch(server.base + "/admin-assets/wereldkaart.json", { headers });
  assert.equal(shape.status, 200);
  assert.ok((await shape.json()).views.nederland.d.length > 1000);
  assert.equal((await fetch(server.base + "/admin-assets/wereldkaart.json")).status, 401, "kaart alleen voor beheerders");

  const dashboard = await fetch(server.base + "/dashboard", { headers }).then(r => r.text());
  assert.match(dashboard, /1 mislukte aanmelding in 24 uur/);
});

test("without a trusted proxy a forwarded address is ignored", async (t) => {
  const server = await startServer(t);
  const { cookie } = await server.login("203.0.113.77");
  const overview = await fetch(server.base + "/api/admin/security", { headers: { cookie, "x-forwarded-for": "203.0.113.77" } }).then(json);
  assert.equal(overview.you.ip, "127.0.0.1");
  assert.equal(overview.sessions[0].ip, "127.0.0.1");
  assert.equal(overview.checks.find(row => row.id === "proxy").state, "waarschuwing", "kop gezien, proxy niet vertrouwd");
});

test("ending a session logs the other administrator out at once", async (t) => {
  const server = await startServer(t);
  const first = await server.login();
  const second = await server.login();
  const overview = await fetch(server.base + "/api/admin/security", { headers: { cookie: first.cookie } }).then(json);
  assert.equal(overview.sessions.length, 2);
  const other = overview.sessions.find(session => !session.own);
  const cross = await fetch(server.base + `/api/admin/security/sessies/${other.code}`, { method: "DELETE", headers: { cookie: first.cookie, origin: "https://elders.example" } });
  assert.equal(cross.status, 403, "niet vanaf een andere site");
  const ended = await fetch(server.base + `/api/admin/security/sessies/${other.code}`, { method: "DELETE", headers: { cookie: first.cookie } });
  assert.equal(ended.status, 200);
  assert.equal((await fetch(server.base + "/api/admin/security", { headers: { cookie: second.cookie } })).status, 401);
  assert.equal((await fetch(server.base + "/api/admin/security/sessies/abcdef12", { method: "DELETE", headers: { cookie: first.cookie } })).status, 404);
  const log = fs.readFileSync(path.join(server.data, "admin-audit.jsonl"), "utf8");
  assert.match(log, /"event":"sessie beëindigd"/);
});

test("allowed networks: no self-lockout, outside logins and sessions are refused", async (t) => {
  const server = await startServer(t, { GOVCHAT_ADMIN_TRUSTED_PROXIES: "loopback" });
  const { cookie } = await server.login("192.0.2.25");
  const put = (overrides) => fetch(server.base + "/api/admin/security/settings", {
    method: "PUT", headers: { cookie, "x-forwarded-for": "192.0.2.25", "content-type": "application/json" }, body: JSON.stringify({ overrides }),
  });
  const lockout = await put({ allowedNetworks: "198.51.100.0/24" });
  assert.equal(lockout.status, 400);
  assert.match((await lockout.json()).error.message, /Je eigen adres \(192\.0\.2\.25\)/);
  assert.equal((await put({ allowedNetworks: "0.0.0.0/0" })).status, 400);
  const saved = await put({ allowedNetworks: "192.0.2.0/24" });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).settings.find(row => row.key === "allowedNetworks").value, ["192.0.2.0/24"]);

  // Dezelfde sessie vanaf een ander adres werkt niet meer.
  assert.equal((await fetch(server.base + "/api/admin/security", { headers: { cookie, "x-forwarded-for": "198.51.100.3" } })).status, 401);
  assert.equal((await fetch(server.base + "/api/admin/security", { headers: { cookie, "x-forwarded-for": "192.0.2.25" } })).status, 200);
  const outside = await server.login("198.51.100.3");
  assert.equal(outside.response.status, 403);
  assert.equal(outside.cookie.startsWith("session="), false);
  const log = fs.readFileSync(path.join(server.data, "admin-audit.jsonl"), "utf8");
  assert.match(log, /"event":"toegang geweigerd".*"ip":"198\.51\.100\.3"/);
});

test("a read-only administrator sees the page but cannot change settings or end sessions", async (t) => {
  const server = await startServer(t);
  const { cookie } = await server.login();
  // De rol komt uit de identiteitsprovider; hier controleren we alleen dat de
  // routes onder volledig beheer vallen (niet in WRITE_AREAS).
  const { writeArea } = require("../../services/admin-overlay/admin/lib/admin-accounts");
  assert.equal(writeArea("/api/admin/security/settings"), "beheer");
  assert.equal(writeArea("/api/admin/security/sessies/abcdef12"), "beheer");
  assert.equal((await fetch(server.base + "/api/admin/security/settings", { headers: { cookie } })).status, 200);
});

test("paths are case sensitive: another letter case never reaches a route or skips a disabled functionality", async (t) => {
  const functionaliteiten = path.resolve(__dirname, "../../functionaliteiten");
  const server = await startServer(t, { GOVCHAT_FUNCTIONALITEITEN_DIR: functionaliteiten, GOVCHAT_FUNCTIONALITEITEN: "transcriptie" });
  // De proxy sluit /govchat-api/config/ en /govchat-api/internal/ af op de exacte schrijfwijze.
  assert.equal((await fetch(server.base + "/api/config/orchestrator")).status, 200);
  for (const route of ["/API/config/orchestrator", "/api/Config/orchestrator", "/api/config/Orchestrator", "/api/CONFIG/apps"]) {
    assert.equal((await fetch(server.base + route)).status, 404, route);
  }
  const post = (route) => fetch(server.base + route, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer fixture-only-internal-token" }, body: "{}" });
  assert.equal((await post("/api/Config/orchestrator/normalize-image")).status, 404);
  assert.notEqual((await post("/api/orchestrator/tools/time")).status, 404, "de echte route bestaat");
  assert.equal((await post("/api/Orchestrator/tools/time")).status, 404);
  assert.equal((await post("/api/orchestrator/Tools/time")).status, 404);
  // Een uitgezette functionaliteit geeft 404, ook met hoofdletters.
  for (const route of ["/api/vertaler/history", "/api/Vertaler/history", "/api/VERSIMPELAAR/history"]) {
    assert.equal((await fetch(server.base + route)).status, 404, route);
  }
  // Beheerpagina's volgen dezelfde regel.
  assert.equal((await fetch(server.base + "/Dashboard", { redirect: "manual" })).status, 404);
});
