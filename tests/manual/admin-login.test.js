"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { adminPasswordUsable, passwordMatches, sameOriginWrite, seedJSON } = require("../../services/admin-overlay/admin/lib/admin-security");

const PASSWORD = "fixture-only-login-password";

async function startServer(t, { password = PASSWORD, seed = () => {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-admin-login-"));
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  seed(data);
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(serverPath)});`], {
    env: { PATH: process.env.PATH, ...(process.env.NODE_PATH ? { NODE_PATH: process.env.NODE_PATH } : {}),
      PORT: String(port), ADMIN_PASSWORD: password, DATA_DIR: data, PUBLISH_DIR: path.join(root, "publish"),
      CRAWLER_INTERNAL_TOKEN: "fixture-only-internal-token", IMAGE_JOBS_ENABLED: "false", TRANSCRIPTIE_ENABLED: "false",
      N8N_ORCHESTRATOR_ENABLE_NOS_NEWS: "false" },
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
  // Up to about 15 seconds: a busy CI runner can need more than 4 to start.
  for (let i = 0; i < 500 && !ready; i++) {
    if (child.exitCode !== null) assert.fail(`Server exited: ${logs}`);
    try { await fetch(base + "/login"); ready = true; } catch { await delay(30); }
  }
  assert.equal(ready, true, logs);
  const login = (value, headers = {}) => fetch(base + "/login", {
    method: "POST", redirect: "manual", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ password: value }),
  });
  return { base, data, login, logs: () => logs };
}

test("a missing or well-known password never opens the panel", async (t) => {
  for (const value of ["", "changeme", "ChangeMe", "geheim123"]) assert.equal(adminPasswordUsable(value), false, value);
  assert.equal(adminPasswordUsable(PASSWORD), true);
  assert.equal(passwordMatches(PASSWORD, PASSWORD), true);
  for (const value of ["", PASSWORD + "x", PASSWORD.slice(1), PASSWORD.toUpperCase(), [PASSWORD], undefined]) assert.equal(passwordMatches(value, PASSWORD), false);
  assert.equal(passwordMatches("", ""), false);
  for (const password of ["", "changeme"]) {
    const server = await startServer(t, { password });
    for (const attempt of ["changeme", "", password]) {
      const response = await server.login(attempt);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("set-cookie"), null);
      assert.match(await response.text(), /GOVCHAT_ADMIN_PASSWORD/);
    }
    assert.match(server.logs(), /Aanmelden staat uit/);
  }
});

test("login sets a protected session cookie and limits wrong passwords", async (t) => {
  const server = await startServer(t);
  const wrong = await server.login("changeme");
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get("set-cookie"), null);
  // A password field that is not text is refused, never compared loosely.
  assert.equal((await fetch(server.base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: [PASSWORD] }) })).status, 401);

  const plain = await server.login(PASSWORD);
  assert.equal(plain.status, 302);
  assert.match(plain.headers.get("set-cookie"), /^session=[0-9a-f]{48}; .*HttpOnly; SameSite=Strict$/);
  assert.doesNotMatch(plain.headers.get("set-cookie"), /Secure/);
  // Behind a proxy that ends TLS the cookie is only sent over HTTPS.
  const secure = await server.login(PASSWORD, { "x-forwarded-proto": "https" });
  assert.match(secure.headers.get("set-cookie"), /; Secure/);

  for (const header of [["x-content-type-options", "nosniff"], ["x-frame-options", "SAMEORIGIN"], ["referrer-policy", "same-origin"]]) {
    assert.equal(plain.headers.get(header[0]), header[1]);
  }
  assert.equal(plain.headers.get("x-powered-by"), null);

  // Successful logins do not count; the failed ones above (2) plus these reach the limit of 20.
  for (let i = 0; i < 18; i++) assert.equal((await server.login("wrong-" + i)).status, 401);
  const limited = await server.login("wrong-again");
  assert.equal(limited.status, 429);
  assert.match(await limited.text(), /Te veel mislukte pogingen/);
  // Also the right password waits now: the limit is not a way to keep guessing.
  assert.equal((await server.login(PASSWORD)).status, 429);
});

test("changes with the session cookie must come from the panel itself", async (t) => {
  const server = await startServer(t);
  const cookie = (await server.login(PASSWORD)).headers.get("set-cookie").split(";")[0];
  const host = new URL(server.base).host;
  const save = (headers) => fetch(server.base + "/api/config/apps", {
    method: "POST", redirect: "manual", headers: { "content-type": "application/json", cookie, ...headers },
    body: JSON.stringify({ title: "Opgeslagen door de test", enabled: true, apps: [] }),
  });
  assert.equal((await save({ origin: "https://evil.invalid", "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await save({ origin: "https://evil.invalid" })).status, 403);
  // A sibling host name counts as the same site for SameSite cookies, not for this check.
  assert.equal((await save({ origin: `http://${host}`, "sec-fetch-site": "same-site" })).status, 403);
  assert.equal((await save({ origin: "null" })).status, 403);
  assert.equal(fs.existsSync(path.join(server.data, "apps.json")) && JSON.parse(fs.readFileSync(path.join(server.data, "apps.json"))).title === "Opgeslagen door de test", false);
  assert.equal((await save({ origin: `http://${host}`, "sec-fetch-site": "same-origin" })).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(server.data, "apps.json"))).title, "Opgeslagen door de test");
  // Reading stays possible; without a session nothing changes either way.
  assert.equal((await fetch(server.base + "/api/crawler/config", { headers: { cookie, "sec-fetch-site": "cross-site" } })).status, 200);
  assert.equal((await fetch(server.base + "/api/config/apps", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: "{}" })).status, 302);

  const request = (headers) => ({ get: (name) => headers[name.toLowerCase()] });
  assert.equal(sameOriginWrite(request({ host: "beheer.example" })), true);
  assert.equal(sameOriginWrite(request({ host: "beheer.example", origin: "https://beheer.example", "sec-fetch-site": "same-origin" })), true);
  assert.equal(sameOriginWrite(request({ host: "beheer.example", origin: "https://beheer.example.evil.invalid" })), false);
  assert.equal(sameOriginWrite(request({ host: "beheer.example", origin: "javascript://beheer.example" })), false);
});

test("stored text cannot break out of the admin pages", async (t) => {
  const payload = "</script><script>window.pwned=1</script>";
  const pattern = "$&$`$'";
  const server = await startServer(t, {
    seed: (data) => {
      fs.writeFileSync(path.join(data, "beleidskompas-state.json"), JSON.stringify({ documents: [{ id: "d1", filename: "notitie.md", preview_text: payload + pattern }] }));
    },
  });
  const cookie = (await server.login(PASSWORD)).headers.get("set-cookie").split(";")[0];
  // apps.json is reset from the defaults at startup, so it is saved through the panel.
  const saved = await fetch(server.base + "/api/config/apps", { method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ title: `<img src=x onerror=1>${pattern}`, enabled: true, apps: [{ id: "a", name: payload + pattern, url: "/" }] }) });
  assert.equal(saved.status, 200);
  const page = async (name) => {
    const response = await fetch(server.base + name, { headers: { cookie } });
    assert.equal(response.status, 200, name);
    return response.text();
  };
  for (const name of ["/apps-editor", "/beleidskompas-editor", "/crawler-editor", "/orchestrator-editor"]) {
    const html = await page(name);
    assert.equal(html.includes("<script>window.pwned"), false, name);
    assert.equal(html.includes("{{"), false, name);
  }
  const apps = await page("/apps-editor");
  const seeded = JSON.parse(apps.match(/let data = (.*);\n/)[1]);
  assert.equal(seeded.apps[0].name, payload + pattern);
  const dashboard = await page("/dashboard");
  assert.equal(dashboard.includes("<img src=x"), false);
  assert.ok(dashboard.includes("&lt;img src=x onerror=1&gt;$&amp;$`$&#39;"));

  assert.equal(seedJSON({ a: "</script>\u2028" }), '{"a":"\\u003c/script>\\u2028"}');
  assert.deepEqual(JSON.parse(seedJSON({ a: "</script>\u2028" })), { a: "</script>\u2028" });
  // Values used inside inline handlers are quoted as JSON before they are escaped.
  for (const view of ["crawler-editor.html", "beleidskompas-editor.html"]) {
    const source = fs.readFileSync(path.resolve(__dirname, "../../services/admin-overlay/admin/views", view), "utf8");
    assert.doesNotMatch(source, /onclick="[A-Za-z]+\('\$\{/, view);
  }
});

test("internal token routes compare in constant time and the speech bridge needs a token", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../services/admin-overlay/admin/server.js"), "utf8");
  assert.doesNotMatch(source, /supplied !== CRAWLER_INTERNAL_TOKEN/);
  assert.doesNotMatch(source, /suppliedToken !== REALTIME_STT_TOKEN/);
  assert.doesNotMatch(source, /REALTIME_STT_TOKEN &&/);
  assert.doesNotMatch(source, /\|\| "changeme"/);
});
