"use strict";
// Metrics voor de eigen monitoring (#306): standaard uit, alleen met sleutel,
// geen paden, id's, codes of inhoud in een label, instelling env → beheerpaneel.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { createMetrics, registerMetricsRoutes, fromEnvironment } = require("../../services/admin-overlay/admin/lib/metrics");
const { createErrorReferences } = require("../../services/admin-overlay/admin/lib/error-references");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "govchat-metrics-"));

function listen(app) { return new Promise(resolve => { const server = http.createServer(app).listen(0, "127.0.0.1", () => resolve(server)); }); }
async function call(server, method, route, { body, headers = {} } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await response.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: response.status, text, json, headers: response.headers };
}

test("off by default; the environment can switch it on and a bad value stops startup", () => {
  assert.equal(fromEnvironment({}).values.enabled, false);
  assert.equal(fromEnvironment({ GOVCHAT_METRICS_ENABLED: "true" }).values.enabled, true);
  assert.throws(() => fromEnvironment({ GOVCHAT_METRICS_ENABLED: "ja" }), /GOVCHAT_METRICS_ENABLED/);
});

test("labels hold only fixed parts, methods, status classes and codes; never paths, ids or references", () => {
  const metrics = createMetrics({ dataDir: tmp(), env: {}, version: () => "2027.1.0" });
  try {
    metrics.observeRequest({ method: "POST", url: "/api/vertaler/jobs/3f9c2a1b-secret?naam=jan@example.nl", status: 202, seconds: 0.12 });
    metrics.observeRequest({ method: "GET", url: "/api/vertaler/jobs/3f9c2a1b-secret", status: 500, seconds: 3 });
    metrics.observeRequest({ method: "BREW", url: "/api/onbekend/x", status: 418, seconds: 0.01 });
    metrics.observeRequest({ method: "GET", url: "/gebruik", status: 200, seconds: 0.02 });
    metrics.observeError({ source: "taak", part: "vertaler", code: "PROVIDER_TIMEOUT", reference: "abcdef0123" });
    metrics.observeError({ source: "browser", part: "chat", code: "", reference: "0123456789" });
    metrics.observeError({ source: "taak", part: "x", code: "<script>" });
    const text = metrics.render();
    assert.match(text, /^govchat_http_requests_total\{part="vertaler",method="POST",status="2xx"\} 1$/m);
    assert.match(text, /^govchat_http_requests_total\{part="vertaler",method="GET",status="5xx"\} 1$/m);
    assert.match(text, /^govchat_http_requests_total\{part="overig",method="OTHER",status="4xx"\} 1$/m);
    assert.match(text, /^govchat_http_requests_total\{part="beheer",method="GET",status="2xx"\} 1$/m);
    assert.match(text, /^govchat_http_request_duration_seconds_bucket\{part="vertaler",le="0.25"\} 1$/m);
    assert.match(text, /^govchat_http_request_duration_seconds_bucket\{part="vertaler",le="\+Inf"\} 2$/m);
    assert.match(text, /^govchat_http_request_duration_seconds_count\{part="vertaler"\} 2$/m);
    assert.match(text, /^govchat_errors_total\{source="taak",part="vertaler"\} 1$/m);
    assert.match(text, /^govchat_errors_total\{source="browser",part="chat"\} 1$/m);
    assert.match(text, /^govchat_task_failures_total\{part="vertaler",code="PROVIDER_TIMEOUT"\} 1$/m);
    assert.match(text, /^govchat_task_failures_total\{part="overig",code="ONBEKEND"\} 1$/m);
    assert.match(text, /^govchat_admin_build_info\{version="2027.1.0"\} 1$/m);
    assert.doesNotMatch(text, /secret|jan@|naam|abcdef0123|0123456789|script|jobs/);
    for (const line of text.split("\n").filter(l => l && !l.startsWith("#"))) assert.match(line, /^[a-z_]+(\{[^}]*\})? [0-9.e+-]+$/, line);
  } finally { metrics.stop(); }
});

test("every error that gets a reference is counted, also when the register cannot be written", () => {
  const metrics = createMetrics({ dataDir: tmp(), env: {} });
  const root = tmp();
  const refs = createErrorReferences({ dataDir: root, publishDir: root, env: {}, logger: { error() {}, log() {} }, onRecord: metrics.observeError });
  try {
    refs.recordTaskFailure({ part: "versimpelaar", code: "MODEL_REFUSED" });
    refs.record({ reference: "a1b2c3d4e5", source: "server", route: "/api/anonimiseren/analyse", status: 502 });
    const text = metrics.render();
    assert.match(text, /govchat_task_failures_total\{part="versimpelaar",code="MODEL_REFUSED"\} 1/);
    assert.match(text, /govchat_errors_total\{source="server",part="anonimiseren"\} 1/);
    const broken = createErrorReferences({ dataDir: root, publishDir: root, env: {}, logger: { error() {}, log() {} }, onRecord: () => { throw new Error("boom"); } });
    assert.ok(broken.recordTaskFailure({ part: "vertaler", code: "X_Y" }), "a failing counter never breaks the register");
  } finally { metrics.stop(); }
});

test("/metrics: 404 while off, needs the token, the panel switch wins over the environment", async () => {
  const dataDir = tmp();
  let admin = false;
  const metrics = createMetrics({ dataDir, env: { GOVCHAT_METRICS_TOKEN: "synthetic-metrics-token" } });
  const app = express(); app.use(express.json()); app.use(metrics.middleware);
  registerMetricsRoutes(app, { metrics, isAuthenticated: () => admin });
  app.get("/api/vertaler/ping", (req, res) => res.json({ ok: true }));
  const server = await listen(app);
  const auth = { Authorization: "Bearer synthetic-metrics-token" };
  try {
    assert.equal((await call(server, "GET", "/metrics", { headers: auth })).status, 404, "off by default");
    assert.equal((await call(server, "GET", "/api/admin/metrics/settings")).status, 401);
    admin = true;
    assert.equal((await call(server, "PUT", "/api/admin/metrics/settings", { body: { overrides: { enabled: true } }, headers: { Origin: "https://elders.example" } })).status, 403);
    assert.equal((await call(server, "PUT", "/api/admin/metrics/settings", { body: { overrides: { other: true } } })).status, 400);
    const on = await call(server, "PUT", "/api/admin/metrics/settings", { body: { overrides: { enabled: true } } });
    assert.equal(on.status, 200);
    assert.equal(on.json.tokenConfigured, true);
    assert.equal(on.json.settings[0].source, "admin");
    assert.equal(fs.statSync(metrics.settingsFile).mode & 0o777, 0o600);
    await call(server, "GET", "/api/vertaler/ping");
    assert.equal((await call(server, "GET", "/metrics")).status, 401);
    assert.equal((await call(server, "GET", "/metrics", { headers: { Authorization: "Bearer wrong" } })).status, 401);
    const ok = await call(server, "GET", "/metrics", { headers: auth });
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-type"), /^text\/plain; version=0\.0\.4/);
    assert.match(ok.text, /govchat_http_requests_total\{part="vertaler",method="GET",status="2xx"\} 1/);
    assert.doesNotMatch(ok.text, /part="beheer",method="GET"[^\n]*\n[^\n]*metrics/, "scraping itself is not counted");
    assert.equal((await call(server, "DELETE", "/api/admin/metrics/settings")).json.settings[0].value, false);
    assert.equal((await call(server, "GET", "/metrics", { headers: auth })).status, 404);
  } finally { server.close(); metrics.stop(); }

  const noToken = createMetrics({ dataDir: tmp(), env: { GOVCHAT_METRICS_ENABLED: "true" } });
  const bare = express(); registerMetricsRoutes(bare, { metrics: noToken, isAuthenticated: () => true });
  const server2 = await listen(bare);
  try {
    const res = await call(server2, "GET", "/metrics", { headers: { Authorization: "Bearer " } });
    assert.equal(res.status, 503, "switched on without a token gives nothing");
  } finally { server2.close(); noToken.stop(); }
});
