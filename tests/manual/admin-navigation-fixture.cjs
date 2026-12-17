"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

async function listen(server) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

async function startFixture({ jobs } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "admin-navigation-"));
  const password = "fixture-only-admin-password";
  const token = "fixture-only-history-token".repeat(2);
  fs.writeFileSync(path.join(root, "token"), token, { mode: 0o600 });
  const controller = http.createServer((req, res) => {
    if (req.headers.authorization !== "Bearer " + token || req.method !== "GET") {
      res.writeHead(401); return res.end();
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ jobs: jobs || [
      { source: "topdesk", day: "2025-01-01", session_status: "success" },
      { source: "openbesluitvorming", day: "2025-01-01", session_status: "success" },
    ], has_more: false }));
  });
  const controllerBase = await listen(controller);
  const reservation = http.createServer();
  const base = await listen(reservation);
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw Error('Fixture blocks outbound fetch')};require(${JSON.stringify(serverPath)})`], {
    cwd: path.resolve(__dirname, "../.."),
    env: { PATH: process.env.PATH, ...(process.env.NODE_PATH ? { NODE_PATH: process.env.NODE_PATH } : {}),
      PORT: String(port), ADMIN_PASSWORD: password, DATA_DIR: path.join(root, "data"),
      PUBLISH_DIR: path.join(root, "publish"), PUBLIC_BASE_URL: "", GOVCHAT_MANUAL_CONFIG_FILE: "",
      GOVCHAT_MANUAL_HARD_DISABLED: "false", IMAGE_JOBS_ENABLED: "false", CRAWLER_INTERNAL_TOKEN: "fixture-only",
      N8N_ORCHESTRATOR_ENABLE_NOS_NEWS: "false", INGEST_HISTORY_TOKEN_FILE: path.join(root, "token"),
      INGEST_HISTORY_CONTROLLER_URL: controllerBase },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", data => { logs += data; });
  child.stderr.on("data", data => { logs += data; });
  const proxy = http.createServer((req, res) => {
    const prefix = ["/management/", "/nested/admin/"].find(prefix => req.url.startsWith(prefix));
    if (!prefix) { res.writeHead(404); return res.end(); }
    const upstream = http.request(base + "/" + req.url.slice(prefix.length), {
      method: req.method, headers: req.headers,
    }, response => { res.writeHead(response.statusCode, response.headers); response.pipe(res); });
    upstream.on("error", () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    for (const server of [proxy, controller]) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (child.exitCode === null) {
      const exit = new Promise(resolve => child.once("exit", resolve)); child.kill("SIGTERM"); await exit;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
  try {
    let ready = false;
    // A busy CI runner (the regression suite runs files in parallel) can need more
    // than a few seconds to start the server; wait up to 30 seconds, stop at once on exit.
    for (let i = 0; i < 1000; i++) {
      assert.equal(child.exitCode, null, logs);
      try { ready = (await fetch(base + "/login")).status === 200; if (ready) break; } catch {}
      await delay(30);
    }
    assert(ready, logs);
    const proxyBase = await listen(proxy);
    return { password, bases: [base, proxyBase + "/management", proxyBase + "/nested/admin"], close };
  } catch (error) { await close(); throw error; }
}

module.exports = { startFixture };
