"use strict";

// Inrichtingsoverzicht op het dashboard: welke onderdelen nog op de
// GovChat-standaard staan, en de keuze "bewust zo gelaten".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { ITEMS, createSetupOverview, parseAccepted } = require("../../services/admin-overlay/admin/lib/admin-setup");
const { NAV_GROUPS } = require("../../services/admin-overlay/admin/lib/admin-shell");

const PASSWORD = "fixture-only-admin-password";

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "admin-setup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("every item in the overview points to an existing page in the menu", () => {
  const pages = new Set(NAV_GROUPS.flatMap(group => group.items.map(item => item.page)));
  const views = path.resolve(__dirname, "../../services/admin-overlay/admin/views");
  assert.ok(ITEMS.length >= 8);
  assert.equal(new Set(ITEMS.map(item => item.key)).size, ITEMS.length);
  for (const item of ITEMS) {
    assert.ok(pages.has(item.page), `${item.key}: ${item.page} staat niet in het menu`);
    assert.ok(fs.existsSync(path.join(views, `${item.page}.html`)), `${item.key}: ${item.page}.html ontbreekt`);
    assert.ok(item.label && item.hint, item.key);
  }
  // Elke controle in server.js hoort bij een onderdeel, en elk onderdeel heeft een controle.
  const server = fs.readFileSync(path.resolve(__dirname, "../../services/admin-overlay/admin/server.js"), "utf8");
  const block = server.slice(server.indexOf("createSetupOverview({"), server.indexOf("const SETUP_STATES"));
  for (const item of ITEMS) assert.match(block, new RegExp(`\\n    ${item.key}: \\(\\) =>`), item.key);
});

test("states follow the checks, and accepted items stop nagging", (t) => {
  const dataDir = tempDir(t);
  let named = false;
  const overview = createSetupOverview({ dataDir, env: { GOVCHAT_ADMIN_SETUP_ACCEPTED: "toegang, onbekend" },
    checks: { naam: () => named, rondleiding: () => { throw new Error("stuk"); } }, now: () => new Date("2026-12-16T10:00:00Z") });
  let state = Object.fromEntries(overview.describe().items.map(item => [item.key, item]));
  assert.equal(state.naam.state, "standaard");
  assert.equal(state.rondleiding.state, "onbekend");
  assert.equal(state.toegang.state, "bewust");
  assert.equal(state.toegang.source, "environment");
  named = true;
  overview.setAccepted("masterprompt", true, "Fictieve Beheerder");
  overview.setAccepted("toegang", false, "Fictieve Beheerder");
  const result = overview.describe();
  state = Object.fromEntries(result.items.map(item => [item.key, item]));
  assert.equal(state.naam.state, "ingesteld");
  assert.equal(state.masterprompt.state, "bewust");
  assert.equal(state.masterprompt.acceptedBy, "Fictieve Beheerder");
  assert.equal(state.toegang.state, "standaard");
  assert.equal(state.toegang.source, "admin");
  assert.equal(result.open, ITEMS.length - 2);
  assert.equal(fs.statSync(overview.file).mode & 0o777, 0o600);
  overview.setAccepted("toegang", null);
  overview.setAccepted("masterprompt", null);
  assert.equal(fs.existsSync(overview.file), false);
  assert.throws(() => overview.setAccepted("iets", true), /Onbekend/);
  assert.throws(() => overview.setAccepted("naam", "ja"), /true, false of null/);
  assert.deepEqual([...parseAccepted("naam;APPS  beheerders")], ["naam", "apps", "beheerders"]);
  // Alleen onderdelen op zichtbare pagina's.
  assert.deepEqual(overview.describe({ visible: page => page === "help-editor" }).items.map(item => item.key), ["contact", "transparantie"]);
});

test("the dashboard shows the overview, reads the real settings and remembers a deliberate default", async (t) => {
  const root = tempDir(t);
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: geen uitgaand verkeer')};require(${JSON.stringify(serverPath)})`], {
    env: { PATH: process.env.PATH, ...(process.env.NODE_PATH ? { NODE_PATH: process.env.NODE_PATH } : {}),
      PORT: String(port), ADMIN_PASSWORD: PASSWORD, DATA_DIR: path.join(root, "data"), PUBLISH_DIR: path.join(root, "publish"),
      CRAWLER_INTERNAL_TOKEN: "fixture-only-internal-token", IMAGE_JOBS_ENABLED: "false", TRANSCRIPTIE_ENABLED: "false",
      N8N_ORCHESTRATOR_ENABLE_NOS_NEWS: "false", N8N_ORCHESTRATOR_DISPLAY_NAME: "Fictieve Assistent" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", chunk => { logs += chunk; });
  child.stderr.on("data", chunk => { logs += chunk; });
  t.after(async () => { if (child.exitCode === null) { const exit = new Promise(resolve => child.once("exit", resolve)); child.kill("SIGTERM"); await exit; } });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) assert.fail(logs);
    try { if ((await fetch(base + "/login")).status === 200) break; } catch { await delay(30); }
  }
  const login = await fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });
  const headers = { cookie: login.headers.get("set-cookie").split(";")[0] };

  const html = await (await fetch(base + "/dashboard", { headers })).text();
  assert.match(html, /<h2 id="setup-title">Inrichting<\/h2>/);
  assert.match(html, /setup-ingesteld"><span class="setup-state">Ingesteld<\/span><div class="setup-text"><a href="orchestrator-editor">Naam van de assistent/);
  assert.match(html, /setup-standaard[^]*?href="help-editor">Organisatie en contactgegevens/);
  assert.match(html, new RegExp(`Nog ${ITEMS.length - 1} van de ${ITEMS.length} onderdelen`));
  assert.match(html, /data-key="contact" data-accept="true"/);

  const put = (key, body) => fetch(base + "/api/admin/setup/" + key, { method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await put("contact", { accepted: true })).status, 200);
  assert.equal((await put("bestaat-niet", { accepted: true })).status, 400);
  const api = await (await fetch(base + "/api/admin/setup", { headers })).json();
  assert.equal(api.items.find(item => item.key === "contact").state, "bewust");
  assert.equal(api.items.find(item => item.key === "contact").acceptedBy, "Gedeeld wachtwoord");
  const after = await (await fetch(base + "/dashboard", { headers })).text();
  assert.match(after, new RegExp(`Nog ${ITEMS.length - 2} van de ${ITEMS.length} onderdelen`));
  assert.match(after, /setup-bewust/);
  assert.equal((await fetch(base + "/api/admin/setup")).status, 401);
});
