"use strict";

// Eigen dashboard: indelingen controleren, eigen en standaardindeling,
// vastzetten, geen namen op schijf, en de pagina's en API in een echte server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const lib = path.resolve(__dirname, "../../services/admin-overlay/admin/lib");
const { BLOCKS, PRESETS, validateLayout, presetBlocks, createDashboardSettings, createDashboardStore } = require(path.join(lib, "dashboard"));

const PASSWORD = "fixture-only-dashboard-password";
const tempDir = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-dashboard-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test("every preset uses known blocks once, and every block has a renderer in the page", () => {
  const ids = new Set(BLOCKS.map((b) => b.id));
  assert.equal(ids.size, BLOCKS.length);
  for (const [key, preset] of Object.entries(PRESETS)) {
    assert.deepEqual(validateLayout(preset.blocks), preset.blocks.map((b) => ({ ...b })), key);
  }
  const view = fs.readFileSync(path.resolve(lib, "../views/mijn-dashboard.html"), "utf8");
  for (const id of ids) assert.match(view, new RegExp(`\\n    async ${id}\\(body\\)`), `renderer voor ${id}`);
});

test("validateLayout refuses unknown blocks, duplicates, bad sizes and too many blocks", () => {
  assert.deepEqual(validateLayout({ blocks: [{ id: "kosten" }, { id: "aandacht", size: "klein" }] }), [{ id: "kosten", size: "klein" }, { id: "aandacht", size: "klein" }]);
  assert.throws(() => validateLayout([{ id: "bestaat-niet" }]), /Onbekend blok/);
  assert.throws(() => validateLayout([{ id: "kosten" }, { id: "kosten" }]), /twee keer/);
  assert.throws(() => validateLayout([{ id: "kosten", size: "reus" }]), /grootte/);
  assert.throws(() => validateLayout("kosten"), /lijst/);
  assert.throws(() => validateLayout(new Array(31).fill(0).map((_, i) => ({ id: BLOCKS[i % BLOCKS.length].id }))), /Hoogstens 30/);
});

test("own layout wins over the standard, the standard over the preset, and locking shows the standard to everyone", (t) => {
  const dir = tempDir(t);
  const settings = createDashboardSettings({ dataDir: dir, env: { GOVCHAT_DASHBOARD_PRESET: "kosten" } });
  const store = createDashboardStore({ dataDir: dir, settings, now: () => Date.parse("2026-12-18T09:00:00Z") });
  const anna = { via: "oidc", name: "Anna Voorbeeld", subject: "sub-anna" };
  const bram = { via: "oidc", name: "Bram Voorbeeld", subject: "sub-bram" };

  assert.equal(store.layoutFor(anna).source, "voorinstelling");
  assert.deepEqual(store.layoutFor(anna).blocks, presetBlocks("kosten"));

  store.savePersonal(anna, { blocks: [{ id: "aanmeldingen", size: "breed" }] });
  assert.equal(store.layoutFor(anna).source, "eigen");
  assert.deepEqual(store.layoutFor(anna).blocks, [{ id: "aanmeldingen", size: "breed" }]);
  assert.equal(store.layoutFor(bram).source, "voorinstelling", "een eigen indeling geldt alleen voor die beheerder");

  store.saveStandard({ blocks: [{ id: "budget" }, { id: "kosten" }] }, "Beheerder A");
  assert.equal(store.layoutFor(bram).source, "standaard");
  assert.deepEqual(store.layoutFor(bram).blocks.map((b) => b.id), ["budget", "kosten"]);
  assert.equal(store.layoutFor(anna).source, "eigen");

  settings.save({ locked: true });
  assert.equal(store.layoutFor(anna).source, "standaard");
  assert.equal(store.layoutFor(anna).locked, true);
  assert.equal(store.layoutFor(anna).hasOwn, true, "de eigen indeling blijft bewaard");
  assert.throws(() => store.savePersonal(anna, { blocks: [{ id: "kosten" }] }), (e) => e.status === 409);

  settings.save({ locked: false });
  assert.equal(store.layoutFor(anna).source, "eigen");
  store.resetPersonal(anna);
  assert.equal(store.layoutFor(anna).source, "standaard");
  store.resetStandard();
  assert.equal(store.layoutFor(anna).source, "voorinstelling");

  // Op schijf: geen namen of subjects van beheerders, wel met beperkte rechten.
  store.savePersonal(anna, { blocks: [{ id: "kosten" }] });
  const raw = fs.readFileSync(store.file, "utf8");
  for (const secret of ["Anna", "sub-anna", "oidc"]) assert.doesNotMatch(raw, new RegExp(secret));
  assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
});

test("settings follow panel → environment → default, and an unreadable file is reported instead of overwritten", (t) => {
  const dir = tempDir(t);
  const settings = createDashboardSettings({ dataDir: dir, env: { GOVCHAT_DASHBOARD_HOME: "true" } });
  assert.deepEqual(settings.values(), { preset: "overzicht", locked: false, home: true });
  settings.save({ preset: "cybersecurity", home: false });
  assert.deepEqual(settings.values(), { preset: "cybersecurity", locked: false, home: false });
  assert.throws(() => settings.save({ preset: "alles" }), /moet een van deze zijn/);
  assert.throws(() => createDashboardSettings({ dataDir: dir, env: { GOVCHAT_DASHBOARD_LOCKED: "misschien" } }), /GOVCHAT_DASHBOARD_LOCKED/);

  const store = createDashboardStore({ dataDir: dir, settings });
  fs.mkdirSync(path.join(dir, "private"), { recursive: true });
  fs.writeFileSync(store.file, "{kapot");
  assert.throws(() => store.layoutFor({ name: "x" }), /onleesbaar/);
  assert.throws(() => store.savePersonal({ name: "x" }, { blocks: [] }), /onleesbaar/);
  assert.equal(fs.readFileSync(store.file, "utf8"), "{kapot");
});

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

async function startServer(t, env = {}) {
  const root = tempDir(t);
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const port = await freePort();
  const serverPath = path.resolve(lib, "../server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(serverPath)});`], {
    env: { PATH: process.env.PATH, ...(process.env.NODE_PATH ? { NODE_PATH: process.env.NODE_PATH } : {}),
      PORT: String(port), ADMIN_PASSWORD: PASSWORD, DATA_DIR: data, PUBLISH_DIR: path.join(root, "publish"),
      CRAWLER_INTERNAL_TOKEN: "fixture-only-internal-token-for-dashboard", IMAGE_JOBS_ENABLED: "false", TRANSCRIPTIE_ENABLED: "false",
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
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 500 && !ready; i++) {
    if (child.exitCode !== null) assert.fail(`Server exited: ${logs}`);
    try { await fetch(base + "/login"); ready = true; } catch { await delay(30); }
  }
  assert.equal(ready, true, logs);
  const login = async () => {
    const response = await fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });
    return { cookie: (response.headers.get("set-cookie") || "").split(";")[0], location: response.headers.get("location") };
  };
  return { base, login };
}

test("the dashboard pages and API work in a real server, with the start page as a setting", async (t) => {
  const { base, login } = await startServer(t, { GOVCHAT_DASHBOARD_HOME: "true", GOVCHAT_DASHBOARD_PRESET: "cybersecurity" });
  assert.equal((await fetch(base + "/api/admin/dashboard")).status, 401);
  const { cookie, location } = await login();
  assert.match(location, /mijn-dashboard$/, "met GOVCHAT_DASHBOARD_HOME opent het dashboard na het aanmelden");
  const headers = { cookie };
  const json = { ...headers, "content-type": "application/json" };

  for (const page of ["/mijn-dashboard", "/maandrapport"]) {
    const response = await fetch(base + page, { headers });
    assert.equal(response.status, 200, page);
    const html = await response.text();
    assert.match(html, /admin-nav|admin-side/, `${page} heeft de navigatie`);
  }

  let overview = await (await fetch(base + "/api/admin/dashboard", { headers })).json();
  assert.equal(overview.layout.source, "voorinstelling");
  assert.equal(overview.layout.preset, "cybersecurity");
  assert.equal(overview.blocks.length, BLOCKS.length);

  const put = (url, body) => fetch(base + url, { method: "PUT", headers: json, body: JSON.stringify(body) });
  assert.equal((await put("/api/admin/dashboard/indeling", { blocks: [{ id: "onbekend" }] })).status, 400);
  overview = await (await put("/api/admin/dashboard/indeling", { blocks: [{ id: "kosten", size: "breed" }] })).json();
  assert.equal(overview.layout.source, "eigen");
  assert.deepEqual(overview.layout.blocks, [{ id: "kosten", size: "breed" }]);

  const crossSite = await fetch(base + "/api/admin/dashboard/standaard", { method: "PUT", headers: { ...json, origin: "https://elders.example" }, body: JSON.stringify({ blocks: [] }) });
  assert.equal(crossSite.status, 403);

  overview = await (await put("/api/admin/dashboard/settings", { overrides: { locked: true } })).json();
  assert.equal(overview.settings.find((row) => row.key === "locked").value, true);
  assert.equal((await put("/api/admin/dashboard/indeling", { blocks: [{ id: "kosten" }] })).status, 409);
  overview = await (await put("/api/admin/dashboard/standaard", { blocks: [{ id: "aandacht" }] })).json();
  assert.equal(overview.layout.source, "standaard");
  assert.equal(overview.layout.locked, true);

  const reset = await fetch(base + "/api/admin/dashboard/settings", { method: "DELETE", headers });
  assert.equal(reset.status, 200);
  overview = await (await fetch(base + "/api/admin/dashboard", { headers })).json();
  assert.equal(overview.layout.source, "eigen", "na het losmaken geldt de eigen indeling weer");

  const audit = await (await fetch(base + "/api/admin/audit", { headers })).json().catch(() => null);
  if (audit?.entries) assert.ok(audit.entries.some((entry) => String(entry.route || "").startsWith("/api/admin/dashboard")), "wijzigingen staan in het logboek");
});
