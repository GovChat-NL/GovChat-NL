"use strict";

// Fouten per soort en aanroepen van hulpmiddelen: tellen zonder inhoud,
// groeperen per foutcode, een signaal bij veel mislukte aanroepen, en de
// routes in een echte server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const lib = path.resolve(__dirname, "../../services/admin-overlay/admin/lib");
const { summarizeErrors, labelOf } = require(path.join(lib, "error-kinds"));
const { createToolCalls } = require(path.join(lib, "tool-calls"));
const { computeSignals } = require(path.join(lib, "security-signals"));
const express = require("express");

const NOW = Date.parse("2026-12-18T12:00:00Z");
const tempDir = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-fouten-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const at = (hoursAgo) => new Date(NOW - hoursAgo * 3_600_000).toISOString();

test("errors are grouped per code, or per status without a code, within the period", () => {
  const entries = [
    { at: at(1), code: "CONTENT_FILTERED", part: "vertaler", source: "taak" },
    { at: at(2), code: "CONTENT_FILTERED", part: "versimpelaar", source: "taak" },
    { at: at(3), code: "CONTENT_FILTERED", part: "vertaler", source: "taak" },
    { at: at(30), code: "", status: 502, part: "chat", source: "browser" },
    { at: at(50), code: "SOURCE_UNAVAILABLE", part: "overig", source: "server" },
    { at: at(24 * 10), code: "OUD", part: "chat", source: "server" },
    { at: "geen datum", code: "KAPOT" },
  ];
  const result = summarizeErrors(entries, { days: 7, now: NOW });
  assert.equal(result.total, 5);
  assert.deepEqual(result.kinds.map((k) => [k.key, k.count]), [["CONTENT_FILTERED", 3], ["HTTP 502", 1], ["SOURCE_UNAVAILABLE", 1]]);
  const filtered = result.kinds[0];
  assert.equal(filtered.label, "Tegengehouden door het filter van de AI-aanbieder");
  assert.deepEqual(filtered.parts, [{ part: "vertaler", count: 2 }, { part: "versimpelaar", count: 1 }]);
  assert.equal(filtered.series.length, 7);
  assert.equal(filtered.series.reduce((a, b) => a + b, 0), 3);
  assert.equal(result.perDay.reduce((a, b) => a + b, 0), 5);
  assert.equal(labelOf("HTTP 502"), "Serverfout zonder code (502)");
  assert.equal(summarizeErrors(entries, { days: 1, now: NOW }).total, 3, "24 uur: alleen vandaag");
});

test("tool calls are counted per tool with outcome, code and duration, and nothing else is stored", (t) => {
  const dir = tempDir(t);
  let now = NOW;
  const calls = createToolCalls({ dataDir: dir, now: () => now, saveDelayMs: 10_000 });
  for (let i = 0; i < 8; i++) calls.record({ tool: "wetten", ok: true, durationMs: 800 });
  calls.record({ tool: "wetten", ok: false, code: "SOURCE_UNAVAILABLE", durationMs: 5000 });
  calls.record({ tool: "wetten", ok: false, code: "SOURCE_UNAVAILABLE" });
  calls.record({ tool: "pdok", ok: false, code: "niet geldig" });
  calls.record({ tool: "Wat is de hoofdstad?", ok: true });
  now -= 40 * 86_400_000; calls.record({ tool: "cbs_statline", ok: true }); now = NOW;
  const summary = calls.summary({ days: 30 });
  assert.equal(summary.calls, 11);
  assert.equal(summary.failed, 3);
  const wetten = summary.tools.find((tool) => tool.key === "wetten");
  assert.equal(wetten.label, "Wetten en regelgeving");
  assert.deepEqual([wetten.calls, wetten.ok, wetten.failed, wetten.failureRate], [10, 8, 2, 20]);
  assert.deepEqual(wetten.codes, [{ code: "SOURCE_UNAVAILABLE", count: 2 }]);
  assert.equal(wetten.medianSeconds, 1);
  assert.deepEqual(summary.tools.find((tool) => tool.key === "pdok").codes, [{ code: "ONBEKEND", count: 1 }]);
  assert.equal(summary.tools.some((tool) => tool.key.includes("hoofdstad")), false, "geen vrije tekst als naam");
  assert.equal(summary.tools.some((tool) => tool.key === "cbs_statline"), false, "buiten de periode");

  calls.flush();
  const raw = fs.readFileSync(calls.file, "utf8");
  assert.doesNotMatch(raw, /hoofdstad|niet geldig/);
  assert.equal(fs.statSync(calls.file).mode & 0o777, 0o600);
  const again = createToolCalls({ dataDir: dir, now: () => NOW });
  assert.equal(again.summary({ days: 30 }).calls, 11, "tellingen overleven een herstart");
});

test("the middleware records the outcome and error code of a tool route, and skips refused tokens", async (t) => {
  const dir = tempDir(t);
  const calls = createToolCalls({ dataDir: dir });
  const app = express();
  app.post("/tools/:tool", calls.middleware((req) => req.params.tool), (req, res) => {
    if (req.params.tool === "geweigerd") return res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED" } });
    if (req.params.tool === "kapot") return res.status(502).json({ ok: false, error: { code: "SOURCE_UNAVAILABLE", message: "x" } });
    res.json({ ok: true });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const tool of ["time", "time", "kapot", "geweigerd"]) await fetch(`${base}/tools/${tool}`, { method: "POST" });
  await delay(20);
  const summary = calls.summary({ days: 1 });
  assert.deepEqual(summary.tools.map((tool) => [tool.key, tool.calls, tool.failed]), [["time", 2, 0], ["kapot", 1, 1]]);
  assert.deepEqual(summary.tools[1].codes, [{ code: "SOURCE_UNAVAILABLE", count: 1 }]);
});

test("a tool with many failed calls gives a signal; few calls or a low rate do not", () => {
  const settings = { failedLoginsPerHour: 20, errorsPerHour: 50, filterBlocksPerDay: 10, costFactor: 0, secretMaxAgeDays: 365, secretWarnDays: 30 };
  const tools = { calls: 40, tools: [
    { key: "wetten", label: "Wetten en regelgeving", calls: 20, failed: 6, failureRate: 30, codes: [{ code: "SOURCE_UNAVAILABLE", count: 6 }] },
    { key: "pdok", label: "PDOK", calls: 5, failed: 4, failureRate: 80, codes: [] },
    { key: "time", label: "Tijd", calls: 15, failed: 1, failureRate: 6.7, codes: [] },
  ] };
  const signal = computeSignals({ settings, tools, now: NOW }).find((s) => s.id === "hulpmiddelen");
  assert.equal(signal.state, "waarschuwing");
  assert.match(signal.detail, /Wetten en regelgeving: 30% van 20 aanroepen mislukt \(vooral SOURCE_UNAVAILABLE\)/);
  assert.doesNotMatch(signal.detail, /PDOK/);
  const quiet = computeSignals({ settings, tools: { calls: 15, tools: [tools.tools[2]] }, now: NOW }).find((s) => s.id === "hulpmiddelen");
  assert.equal(quiet.state, "ok");
});

async function freePort() {
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

test("a real server counts tool calls and shows them and the error kinds to an admin", async (t) => {
  const root = tempDir(t);
  const data = path.join(root, "data");
  fs.mkdirSync(data);
  const port = await freePort();
  const PASSWORD = "fixture-only-fouten-password", TOKEN = "fixture-only-internal-token-for-fouten";
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(path.resolve(lib, "../server.js"))});`], {
    env: { PATH: process.env.PATH, ...(process.env.NODE_PATH ? { NODE_PATH: process.env.NODE_PATH } : {}),
      PORT: String(port), ADMIN_PASSWORD: PASSWORD, DATA_DIR: data, PUBLISH_DIR: path.join(root, "publish"),
      CRAWLER_INTERNAL_TOKEN: TOKEN, IMAGE_JOBS_ENABLED: "false", TRANSCRIPTIE_ENABLED: "false", N8N_ORCHESTRATOR_ENABLE_NOS_NEWS: "false", GOVCHAT_GEOIP_DB: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (c) => { logs += c; }); child.stderr.on("data", (c) => { logs += c; });
  t.after(async () => { if (child.exitCode === null) { const exit = new Promise((r) => child.once("exit", r)); child.kill("SIGTERM"); await exit; } });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 500 && !ready; i++) { if (child.exitCode !== null) assert.fail(logs); try { await fetch(base + "/login"); ready = true; } catch { await delay(30); } }
  assert.equal(ready, true, logs);

  const call = (tool, token = TOKEN) => fetch(`${base}/api/orchestrator/tools/${tool}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({}) });
  await call("time"); await call("time"); await call("bestaat_niet"); await call("time", "fout-token");
  const login = await fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });
  const headers = { cookie: (login.headers.get("set-cookie") || "").split(";")[0] };

  const tools = await (await fetch(base + "/api/admin/insights/usage/hulpmiddelen?dagen=7", { headers })).json();
  assert.equal(tools.ok, true);
  assert.equal(tools.calls, 3, "de aanroep met een fout token telt niet");
  assert.deepEqual(tools.tools.find((tool) => tool.key === "bestaat_niet").codes, [{ code: "UNKNOWN_TOOL", count: 1 }]);
  assert.equal(tools.tools.find((tool) => tool.key === "time").calls, 2);
  assert.equal((await fetch(base + "/api/admin/insights/usage/hulpmiddelen")).status, 401);

  const kinds = await (await fetch(base + "/api/admin/error-references/soorten?dagen=30", { headers })).json();
  assert.equal(kinds.ok, true);
  assert.equal(kinds.days.length, 30);
  assert.ok(Array.isArray(kinds.kinds));
  assert.equal((await fetch(base + "/api/admin/error-references/soorten")).status, 401);

  const custom = await (await fetch(base + "/api/admin/insights/usage/hulpmiddelen?van=2026-01-01&tot=2026-01-03", { headers })).json();
  assert.deepEqual([custom.calls, custom.days.length, custom.period.custom, custom.previous.calls], [0, 3, true, 0]);
  const wrong = await fetch(base + "/api/admin/error-references/soorten?van=2026-01-05&tot=2026-01-01", { headers });
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json()).error.code, "INVALID_PERIOD");
  const timeline = await (await fetch(base + "/api/admin/dashboard/tijdlijn?dagen=30", { headers })).json();
  assert.equal(timeline.days.length, 30);
  assert.equal(timeline.calls.reduce((a, b) => a + b, 0), 3, "de aanroepen van vandaag staan op de tijdlijn");
  assert.equal(timeline.errors.length, 30);
  assert.equal((await fetch(base + "/api/admin/dashboard/tijdlijn")).status, 401);
  // Mogelijke aanvallen: de aanmelding van deze test is geen aanval; de grenzen van wat te zien is staan erbij.
  const attacks = await fetch(base + "/api/admin/security/aanvallen?dagen=7", { headers });
  if (attacks.status === 409) assert.equal((await attacks.json()).error.code, "DISABLED");
  else {
    const body = await attacks.json();
    assert.equal(body.ok, true); assert.deepEqual(body.findings, []); assert.equal(body.days.length, 7);
    assert.ok(body.limits.some((l) => l.title === "IP-spoofing"));
    assert.equal((await fetch(base + "/api/admin/security/aanvallen?dagen=1&van=2026-01-05&tot=2026-01-01", { headers })).status, 400);
  }
  assert.equal((await fetch(base + "/api/admin/security/aanvallen")).status, 401);
});

test("the pages with the new cards have no duplicate ids", () => {
  for (const view of ["foutmeldingen", "gebruik", "mijn-dashboard", "maandrapport"]) {
    const html = fs.readFileSync(path.resolve(lib, "../views", `${view}.html`), "utf8");
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], view);
  }
});

test("a period is a number of days up to today or a valid custom range, with an equally long previous period", () => {
  const { periodFromQuery } = require(path.join(lib, "period"));
  const now = Date.parse("2026-12-18T12:00:00Z");
  const week = periodFromQuery({ dagen: "7" }, { now });
  assert.deepEqual([week.from, week.to, week.days.length, week.previous[0], week.previous.at(-1)], ["2026-12-12", "2026-12-18", 7, "2026-12-05", "2026-12-11"]);
  assert.equal(periodFromQuery({ dagen: "13" }, { now, fallback: 30 }).days.length, 30, "onbekend aantal dagen valt terug");
  const custom = periodFromQuery({ van: "2026-11-30", tot: "2026-12-02" }, { now });
  assert.deepEqual([custom.days, custom.previous, custom.custom], [["2026-11-30", "2026-12-01", "2026-12-02"], ["2026-11-27", "2026-11-28", "2026-11-29"], true]);
  for (const [query, message] of [[{ van: "2026-12-05", tot: "2026-12-01" }, /na de einddatum/], [{ van: "2026-12-01", tot: "2026-12-30" }, /toekomst/], [{ van: "2026-02-30", tot: "2026-03-01" }, /JJJJ-MM-DD/], [{ van: "2025-01-01", tot: "2026-12-01" }, /hooguit 400/], [{ van: "2026-12-01" }, /JJJJ-MM-DD/]]) {
    assert.throws(() => periodFromQuery(query, { now }), (error) => error.code === "INVALID_PERIOD" && message.test(error.message));
  }
});

test("tool calls and errors follow a custom period and report the previous period", (t) => {
  const dir = tempDir(t);
  let now = Date.parse("2026-12-10T10:00:00Z");
  const calls = createToolCalls({ dataDir: dir, now: () => now });
  calls.record({ tool: "pdok", ok: false, code: "SOURCE_UNAVAILABLE" });
  now = Date.parse("2026-12-03T10:00:00Z"); calls.record({ tool: "pdok", ok: true });
  const summary = calls.summary({ dayKeys: ["2026-12-09", "2026-12-10"] });
  assert.deepEqual([summary.calls, summary.failed, summary.days], [1, 1, ["2026-12-09", "2026-12-10"]]);
  assert.equal(calls.summary({ dayKeys: ["2026-12-03"] }).calls, 1);
  const errors = summarizeErrors([{ at: "2026-12-09T08:00:00Z", code: "TIMEOUT" }, { at: "2026-12-01T08:00:00Z", code: "TIMEOUT" }], { dayKeys: ["2026-12-08", "2026-12-09"] });
  assert.deepEqual([errors.total, errors.perDay], [1, [0, 1]]);
});

test("tool counters stay bounded and name tools that have no short label of their own", (t) => {
  const dir = tempDir(t);
  const calls = createToolCalls({ dataDir: dir, now: () => NOW });
  for (let index = 0; index < 200; index++) calls.record({ tool: `verzonnen_${index}`, ok: false, code: "TOOL_NOT_FOUND" });
  calls.record({ tool: "rechtspraak" });
  const summary = calls.summary({ days: 1 });
  assert.equal(summary.calls, 201, "elke aanroep telt mee");
  assert.ok(summary.tools.length <= 81, "hooguit 80 namen per dag plus overig");
  const other = summary.tools.find((tool) => tool.key === "overig");
  assert.equal(other.label, "Overige hulpmiddelen");
  assert.equal(other.calls, 121);
  const fresh = createToolCalls({ dataDir: tempDir(t), now: () => NOW });
  fresh.record({ tool: "rechtspraak" });
  assert.equal(fresh.summary({ days: 1 }).tools[0].label, "Open data van de Rechtspraak");
});
