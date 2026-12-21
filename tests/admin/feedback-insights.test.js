"use strict";
// Overzicht van waarderingen (#336): alleen tellingen, kleine groepen verborgen,
// markeringen uit het wijzigingslogboek, instellingen env → beheerpaneel.
// De echte MongoDB-query is lokaal tegen mongo:8.0.20 gecontroleerd; hier
// controleren we de pipeline op inhoud en de verwerking van de uitkomst.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const fi = require("../../services/admin-overlay/admin/lib/feedback-insights");
const { createInsightsSettings, fromEnvironment } = require("../../services/admin-overlay/admin/lib/insights-settings");
const { createInsightsSource } = require("../../services/admin-overlay/admin/lib/insights-source");
const { registerFeedbackInsightsRoutes } = require("../../services/admin-overlay/admin/lib/feedback-insights-routes");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "govchat-inzicht-"));

test("weeks start on Monday in Dutch time", () => {
  assert.equal(fi.weekStart(Date.parse("2026-12-16T12:00:00Z")), "2026-12-14");
  assert.equal(fi.weekStart(Date.parse("2026-12-13T23:30:00Z")), "2026-12-14", "Sunday 23:30 UTC is already Monday in Amsterdam");
  assert.equal(fi.weekStart(Date.parse("2026-03-29T12:00:00Z")), "2026-03-23", "across the change to summer time");
  assert.deepEqual(fi.weekList(Date.parse("2026-12-16T12:00:00Z"), 3), ["2026-11-30", "2026-12-07", "2026-12-14"]);
});

test("the query never asks for text and only returns counts", () => {
  const pipeline = fi.pipeline({ since: new Date(0), recentFrom: new Date(0) });
  const text = JSON.stringify(pipeline);
  const projected = Object.keys(pipeline[1].$project);
  assert.deepEqual(projected.sort(), ["_id", "app", "at", "model", "rating", "tools", "user", "week"].sort());
  assert.doesNotMatch(text, /"\$text"|"\$feedback\.text"|"\$feedback\.tag"|email|name"\s*:\s*1/);
  assert.match(text, /"\$\$part\.tool_call\.name"/);
  for (const facet of Object.values(pipeline[2].$facet)) {
    const last = facet[facet.length - 1].$project;
    assert.equal(last.users.$size, "$users", "the list of user ids is reduced to a count before it leaves the database");
  }
});

test("small groups are hidden, empty weeks are zero", () => {
  const result = [{
    weeks: [{ week: "2026-12-07", up: 9, down: 3, users: 6 }, { week: "2026-12-14", up: 2, down: 1, users: 2 }],
    model: [{ key: "gpt-5.4", recent: true, up: 9, down: 3, users: 6 }, { key: "govchat-sol", recent: true, up: 2, down: 1, users: 2 }],
    app: [{ key: "chat", recent: true, up: 11, down: 4, users: 8 }, { key: "govchat-beleidskompas", recent: false, up: 1, down: 0, users: 1 }],
    tool: [],
  }];
  const out = fi.summarize(result, { weeks: ["2026-11-30", "2026-12-07", "2026-12-14"], minGroup: 5 });
  assert.deepEqual(out.weeks, [{ week: "2026-11-30", up: 0, down: 0 }, { week: "2026-12-07", up: 9, down: 3 }, { week: "2026-12-14", hidden: true }]);
  assert.deepEqual(out.groups.model.map(g => [g.label, g.recent]), [["gpt-5.4", { up: 9, down: 3 }], ["govchat-sol", { hidden: true }]]);
  assert.deepEqual(out.groups.app.map(g => g.label), ["Chat", "Beleidskompas"]);
  assert.equal(JSON.stringify(out).includes("users"), false, "no user counts leave the server");
  assert.deepEqual(fi.summarize([], { weeks: ["2026-12-14"], minGroup: 5 }).weeks, [{ week: "2026-12-14", up: 0, down: 0 }]);
});

test("markers come from successful changes to the assistant, once per kind per day", () => {
  const since = Date.parse("2026-12-01T00:00:00Z");
  const markers = fi.markersFrom([
    { event: "wijziging", route: "/api/orchestrator/prompt", status: 200, at: "2026-12-10T09:00:00Z" },
    { event: "wijziging", route: "/api/orchestrator/prompt", status: 200, at: "2026-12-10T10:00:00Z" },
    { event: "wijziging", route: "/api/orchestrator/models", status: 400, at: "2026-12-11T10:00:00Z" },
    { event: "wijziging", route: "/api/config/apps", status: 200, at: "2026-12-11T10:00:00Z" },
    { event: "aanmelding", route: "/login", status: 302, at: "2026-12-11T10:00:00Z" },
    { event: "wijziging", route: "/api/orchestrator/models", status: 200, at: "2026-11-11T10:00:00Z" },
    { event: "wijziging", route: "/api/orchestrator/models", status: 200, at: "2026-12-12T10:00:00Z" },
  ], since);
  assert.deepEqual(markers.map(m => [m.week, m.label]), [["2026-12-07", "Masterprompt gewijzigd"], ["2026-12-07", "Modelkeuze gewijzigd"]]);
});

test("settings: environment first, the admin panel wins, bad values are refused", () => {
  assert.throws(() => fromEnvironment({ GOVCHAT_INSIGHTS_MIN_GROUP: "1" }), /GOVCHAT_INSIGHTS_MIN_GROUP/);
  const settings = createInsightsSettings({ dataDir: tmp(), env: { GOVCHAT_FEEDBACK_INSIGHTS_ENABLED: "false", GOVCHAT_INSIGHTS_MIN_GROUP: "10" } });
  assert.deepEqual(settings.values(), { feedbackEnabled: false, minGroup: 10, weeks: 12, suggestionsEnabled: false, suggestionsPerConversation: 1, usageEnabled: true, usageMonths: 12, slowFactor: 150, targetUsers: 0, monthlyBudget: 0 });
  settings.save({ feedbackEnabled: true });
  assert.equal(settings.describe(["feedbackEnabled"])[0].source, "admin");
  assert.equal(settings.values().minGroup, 10);
  assert.throws(() => settings.save({ weeks: 2 }), /4 tot en met 52/);
  assert.equal(fs.statSync(settings.filename).mode & 0o777, 0o600);
  settings.reset(["feedbackEnabled"]);
  assert.equal(settings.values().feedbackEnabled, false);
});

test("the source refuses other collections and says when it is not configured", async () => {
  await assert.rejects(createInsightsSource({ env: {} }).aggregate("messages", []), { code: "NOT_CONFIGURED" });
  const source = createInsightsSource({ env: { GOVCHAT_INSIGHTS_MONGO_URI: "mongodb://x" }, connect: async () => ({ db: () => ({ collection: () => ({ aggregate: () => ({ toArray: async () => [1] }) }) }) }) });
  assert.deepEqual(await source.aggregate("messages", []), [1]);
  await assert.rejects(source.aggregate("users", []), /niet toegestaan/);
  const down = createInsightsSource({ env: { GOVCHAT_INSIGHTS_MONGO_URI: "mongodb://x" }, connect: async () => { throw new Error("ECONNREFUSED secret@host"); } });
  await assert.rejects(down.aggregate("messages", []), error => error.code === "UNAVAILABLE" && !/secret/.test(error.message));
});

function listen(app) { return new Promise(resolve => { const server = http.createServer(app).listen(0, "127.0.0.1", () => resolve(server)); }); }
async function call(server, method, route, body, headers = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, json: await response.json().catch(() => null) };
}

test("routes need an admin session and explain an unconnected database", async () => {
  const settings = createInsightsSettings({ dataDir: tmp(), env: {} });
  let admin = false, calls = 0;
  const source = { aggregate: async () => { calls++; return [{ weeks: [{ week: fi.weekStart(Date.now()), up: 6, down: 1, users: 5 }], model: [], app: [], tool: [] }]; } };
  const app = express(); app.use(express.json());
  registerFeedbackInsightsRoutes(app, {
    insights: fi.createFeedbackInsights({ source, settings, audit: { list: () => [] } }), settings, configured: true,
    requireAdmin: (req, res, next) => (admin ? next() : res.status(302).end()), isAuthenticated: () => admin, sendView: (res, name) => res.send(name),
  });
  const server = await listen(app);
  try {
    assert.equal((await call(server, "GET", "/api/admin/insights/feedback")).status, 401);
    admin = true;
    const ok = await call(server, "GET", "/api/admin/insights/feedback");
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.weeks.at(-1), { week: fi.weekStart(Date.now()), up: 6, down: 1 });
    await call(server, "GET", "/api/admin/insights/feedback");
    assert.equal(calls, 1, "the result is cached for a few minutes");
    assert.equal((await call(server, "PUT", "/api/admin/insights/feedback/settings", { overrides: { other: 1 } })).status, 400);
    assert.equal((await call(server, "PUT", "/api/admin/insights/feedback/settings", { overrides: { feedbackEnabled: false } }, { Origin: "https://elders.example" })).status, 403);
    assert.equal((await call(server, "PUT", "/api/admin/insights/feedback/settings", { overrides: { feedbackEnabled: false } })).status, 200);
    const off = await call(server, "GET", "/api/admin/insights/feedback");
    assert.equal(off.status, 409);
    assert.equal(off.json.error.code, "DISABLED");
  } finally { server.close(); }

  const unconnected = express();
  registerFeedbackInsightsRoutes(unconnected, {
    insights: fi.createFeedbackInsights({ source: createInsightsSource({ env: {} }), settings: createInsightsSettings({ dataDir: tmp(), env: {} }) }),
    settings, configured: false, requireAdmin: (q, s, n) => n(), isAuthenticated: () => true, sendView: () => {},
  });
  const server2 = await listen(unconnected);
  try {
    const res = await call(server2, "GET", "/api/admin/insights/feedback");
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, "NOT_CONFIGURED");
  } finally { server2.close(); }
});
