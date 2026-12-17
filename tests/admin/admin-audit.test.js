"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { createAdminAudit, sessionCode } = require("../../services/admin-overlay/admin/lib/admin-audit");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "govchat-audit-"));

test("entries hold no content, are newest first and the file stays bounded", () => {
  const dir = tmp();
  const audit = createAdminAudit({ dataDir: dir, maxBytes: 4000 });
  audit.record({ event: "aanmelding", method: "post", route: "/login?next=x", status: 302, session: sessionCode("abc"), ip: "10.0.0.1" });
  audit.record({ event: "wijziging", method: "POST", route: "/api/config/apps\u0000evil", status: 200, session: "12345678", ip: "<script>" });
  const [latest, first] = audit.list();
  assert.equal(latest.route, "/api/config/appsevil");
  assert.equal(latest.ip, "");
  assert.equal(first.method, "POST");
  assert.equal(first.route, "/login");
  assert.equal(first.session, sessionCode("abc"));
  assert.notEqual(first.session, "abc");
  assert.throws(() => audit.record({ event: "iets anders" }), /Onbekende gebeurtenis/);
  for (let i = 0; i < 200; i++) audit.record({ event: "wijziging", method: "POST", route: "/api/x/" + i, status: 200 });
  assert.ok(fs.statSync(audit.file).size <= 4000 + 200);
  assert.equal(audit.list(1)[0].route, "/api/x/199");
  assert.equal((fs.statSync(audit.file).mode & 0o777), 0o600);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("middleware logs only changes made with an admin session, with the real status", async () => {
  const dir = tmp();
  const audit = createAdminAudit({ dataDir: dir });
  const run = (req, admin, status) => new Promise((resolve) => {
    const listeners = {};
    const res = { statusCode: status, on: (name, fn) => { listeners[name] = fn; } };
    audit.middleware({ isAdmin: () => admin, sessionOf: () => "sid" })({ method: req.method, originalUrl: req.url, ip: "127.0.0.1" }, res, () => { listeners.finish?.(); resolve(); });
  });
  await run({ method: "GET", url: "/api/config/apps" }, true, 200);
  await run({ method: "POST", url: "/api/internal/x" }, false, 200);
  await run({ method: "POST", url: "/login" }, true, 302);
  await run({ method: "POST", url: "/api/config/apps" }, true, 200);
  await run({ method: "DELETE", url: "/api/x/1" }, true, 403);
  const entries = audit.list();
  assert.deepEqual(entries.map((e) => `${e.method} ${e.route} ${e.status}`), ["DELETE /api/x/1 403", "POST /api/config/apps 200"]);
  assert.equal(entries[0].session, sessionCode("sid"));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("real server: sign-ins, a change and a sign-out end up in the log, readable only when signed in", async (t) => {
  const root = tmp();
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(serverPath)});`], {
    env: { ...process.env, PORT: String(port), ADMIN_PASSWORD: "synthetic-admin-password", DATA_DIR: data, PUBLISH_DIR: path.join(root, "publish"), CRAWLER_INTERNAL_TOKEN: "synthetic-internal-token", N8N_WEBHOOK_TOKEN: "", IMAGE_JOBS_ENABLED: "false" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (c) => logs += c); child.stderr.on("data", (c) => logs += c);
  t.after(async () => {
    if (child.exitCode === null) { const exit = new Promise((r) => child.once("exit", r)); child.kill("SIGTERM"); await exit; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 1000; i++) {
    if (child.exitCode !== null) assert.fail(logs);
    try { await fetch(base + "/login"); break; } catch { await delay(30); }
  }
  const login = (password) => fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
  assert.equal((await login("wrong-password")).status, 401);
  const ok = await login("synthetic-admin-password");
  const cookie = ok.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(base + "/api/admin/audit")).status, 401);
  const saved = await fetch(base + "/api/config/apps", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ title: "Apps", apps: [] }) });
  assert.equal(saved.status, 200);
  await fetch(base + "/logout", { headers: { cookie }, redirect: "manual" });
  const relogin = (await login("synthetic-admin-password")).headers.get("set-cookie").split(";")[0];
  const { entries } = await (await fetch(base + "/api/admin/audit", { headers: { cookie: relogin } })).json();
  assert.deepEqual(entries.map((e) => e.event).reverse(), ["mislukte aanmelding", "aanmelding", "wijziging", "afmelding", "aanmelding"]);
  const change = entries.find((e) => e.event === "wijziging");
  assert.equal(change.route, "/api/config/apps");
  assert.equal(change.status, 200);
  const raw = fs.readFileSync(path.join(data, "admin-audit.jsonl"), "utf8");
  for (const secret of ["synthetic-admin-password", "wrong-password", cookie.split("=")[1]]) assert.equal(raw.includes(secret), false);
  const page = await fetch(base + "/audit", { headers: { cookie: relogin } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Wijzigingslogboek/);
});
