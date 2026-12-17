"use strict";
// Overzicht van gebruik en kosten (#337): totalen per maand zonder gespreksinhoud,
// kleine groepen verborgen, kosten uit LiteLLM met een leessleutel, CSV-export,
// instellingen env → beheerpaneel. De MongoDB-query is lokaal tegen mongo:8.0.20
// gecontroleerd; hier controleren we de pipeline op inhoud en de verwerking.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const ui = require("../../services/admin-overlay/admin/lib/usage-insights");
const { createLitellmSpend } = require("../../services/admin-overlay/admin/lib/litellm-spend");
const { createInsightsSettings, fromEnvironment } = require("../../services/admin-overlay/admin/lib/insights-settings");
const { registerUsageInsightsRoutes } = require("../../services/admin-overlay/admin/lib/usage-insights-routes");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "govchat-gebruik-"));
const NOW = Date.parse("2026-12-16T12:00:00Z");

test("months follow Dutch time", () => {
  assert.equal(ui.monthOf(Date.parse("2026-11-30T23:30:00Z")), "2026-12", "23:30 UTC on 30 November is already December in Amsterdam");
  assert.deepEqual(ui.monthList(NOW, 3), ["2026-10", "2026-11", "2026-12"]);
  assert.deepEqual(ui.monthList(Date.parse("2027-01-05T12:00:00Z"), 2), ["2026-12", "2027-01"]);
});

test("the query never asks for text and reduces users to a count in the database", () => {
  const pipeline = ui.pipeline({ since: new Date(0) });
  const text = JSON.stringify(pipeline);
  assert.deepEqual(Object.keys(pipeline[1].$project).sort(), ["_id", "app", "conversation", "month", "question", "tools", "user"].sort());
  assert.doesNotMatch(text, /"\$text"|"\$content\.text"|email|"\$title"|"\$feedback/);
  for (const facet of Object.values(pipeline[2].$facet)) {
    const last = facet[facet.length - 1].$project;
    assert.equal(last.users.$size, "$users", "the list of user ids becomes a number before it leaves the database");
    if (last.conversations) assert.equal(last.conversations.$size, "$conversations");
  }
});

test("small months and groups are hidden; months without use are zero", () => {
  const result = [{
    months: [{ month: "2026-11", users: 12, conversations: 40, count: 150 }, { month: "2026-12", users: 3, conversations: 5, count: 9 }],
    app: [{ month: "2026-11", key: "chat", users: 12, conversations: 38, count: 140 }, { month: "2026-11", key: "govchat-beleidskompas", users: 2, conversations: 2, count: 10 }, { month: "2025-01", key: "chat", users: 9, conversations: 9, count: 9 }],
    tool: [{ month: "2026-11", key: "kennisbank", users: 7, count: 30 }, { month: "2026-11", key: "feestdagen", users: 1, count: 4 }],
  }];
  const out = ui.summarizeConversations(result, { months: ["2026-10", "2026-11", "2026-12"], minGroup: 5 });
  assert.deepEqual(out.months, [
    { month: "2026-10", users: 0, conversations: 0, questions: 0 },
    { month: "2026-11", users: 12, conversations: 40, questions: 150 },
    { month: "2026-12", hidden: true },
  ]);
  assert.deepEqual(out.groups.app.map(g => [g.label, g.months]), [
    ["Chat", { "2026-11": { users: 12, conversations: 38, questions: 140 } }],
    ["Beleidskompas", { "2026-11": { hidden: true } }],
  ], "months outside the period are left out");
  assert.deepEqual(out.groups.tool.map(g => [g.label, g.months["2026-11"]]), [["kennisbank", { users: 7, calls: 30 }], ["feestdagen", { hidden: true }]]);
});

const DAYS = [
  { date: "2026-11-03", breakdown: { model_groups: { "govchat-terra": { metrics: { spend: 1.2345, prompt_tokens: 1000, completion_tokens: 200, api_requests: 10 } } }, models: { "azure/x": { metrics: { spend: 99 } } } } },
  { date: "2026-11-04", breakdown: { model_groups: { "govchat-terra": { metrics: { spend: 0.5, prompt_tokens: 500, completion_tokens: 50, api_requests: 4 } }, "govchat-sol": { metrics: { spend: 3, prompt_tokens: 10, completion_tokens: 10, api_requests: 1 } } } } },
  { date: "2026-12-01", breakdown: { models: { "gpt-4o-mini": { metrics: { spend: 0.01, prompt_tokens: 5, completion_tokens: 5, api_requests: 1 } } } } },
  { date: "2024-01-01", breakdown: { model_groups: { old: { metrics: { spend: 50 } } } } },
];

test("LiteLLM days add up per month and model group, most expensive first", () => {
  const models = ui.summarizeSpend(DAYS, ["2026-11", "2026-12"]);
  assert.deepEqual(models, [
    { model: "govchat-sol", months: { "2026-11": { requests: 1, promptTokens: 10, completionTokens: 10, cost: 3 } } },
    { model: "govchat-terra", months: { "2026-11": { requests: 14, promptTokens: 1500, completionTokens: 250, cost: 1.73 } } },
    { model: "gpt-4o-mini", months: { "2026-12": { requests: 1, promptTokens: 5, completionTokens: 5, cost: 0.01 } } },
  ]);
});

test("CSV opens in Dutch Excel and cannot carry formulas", () => {
  const overview = {
    months: [{ month: "2026-11", users: 12, conversations: 40, questions: 150 }, { month: "2026-12", hidden: true }],
    groups: { app: [{ label: "Chat", months: { "2026-11": { users: 12, conversations: 38, questions: 140 } } }], tool: [{ label: "=HYPERLINK(1)", months: { "2026-11": { users: 6, calls: 3 } } }] },
    models: ui.summarizeSpend(DAYS, ["2026-11", "2026-12"]),
  };
  const csv = ui.toCsv(overview);
  assert.ok(csv.startsWith("﻿onderdeel;soort;maand;"));
  assert.match(csv, /\r\nTotaal;totaal;2026-11;12;40;150;;;;;\r\n/);
  assert.match(csv, /Totaal;totaal;2026-12;te klein;te klein;te klein/);
  assert.match(csv, /\r\n'=HYPERLINK\(1\);hulpmiddel;2026-11;6;;;3;/);
  assert.match(csv, /govchat-terra;model;2026-11;;;;;14;1500;250;1,73\r\n/);
  const december = ui.toCsv(overview, "2026-12");
  assert.doesNotMatch(december, /2026-11/);
  assert.match(december, /gpt-4o-mini;model;2026-12/);
  assert.equal(ui.csvField('a;"b"'), '"a;""b"""');
});

test("LiteLLM is read with the separate viewer key, page by page", async () => {
  assert.equal(createLitellmSpend({ env: {} }).configured, false);
  await assert.rejects(createLitellmSpend({ env: {} }).daily({ from: "2026-11-01", to: "2026-12-16" }), error => error.code === "NOT_CONFIGURED");
  const seen = [];
  const fetcher = async (url, options) => {
    seen.push({ url: String(url), auth: options.headers.authorization });
    const page = Number(url.searchParams.get("page"));
    return { ok: true, json: async () => ({ results: [{ date: `2026-11-0${page}` }], metadata: { total_pages: 2 } }) };
  };
  const spend = createLitellmSpend({ env: { GOVCHAT_USAGE_LITELLM_KEY: "sk-viewer", LITELLM_API_KEY: "sk-chat", LITELLM_URL: "http://litellm:4000/" }, fetcher });
  assert.deepEqual((await spend.daily({ from: "2026-11-01", to: "2026-12-16" })).map(d => d.date), ["2026-11-01", "2026-11-02"]);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].auth, "Bearer sk-viewer", "never the chat key");
  assert.equal(seen[0].url, "http://litellm:4000/user/daily/activity?start_date=2026-11-01&end_date=2026-12-16&page=1&page_size=1000");
  const refused = createLitellmSpend({ env: { GOVCHAT_USAGE_LITELLM_KEY: "sk-viewer" }, fetcher: async () => ({ ok: false, status: 403, json: async () => ({ error: "secret detail" }) }) });
  await assert.rejects(refused.daily({ from: "a", to: "b" }), error => error.code === "REFUSED" && error.status === 403 && !/secret/.test(error.message));
  const down = createLitellmSpend({ env: { GOVCHAT_USAGE_LITELLM_KEY: "sk-viewer" }, fetcher: async () => { throw new Error("ECONNREFUSED"); } });
  await assert.rejects(down.daily({ from: "a", to: "b" }), error => error.code === "UNAVAILABLE");
});

test("usage settings come from the environment and can be overridden in the panel", () => {
  assert.deepEqual(fromEnvironment({}).values.usageEnabled, true);
  assert.equal(fromEnvironment({ GOVCHAT_USAGE_INSIGHTS_MONTHS: "6" }).values.usageMonths, 6);
  assert.throws(() => fromEnvironment({ GOVCHAT_USAGE_INSIGHTS_MONTHS: "48" }), /GOVCHAT_USAGE_INSIGHTS_MONTHS/);
  const settings = createInsightsSettings({ dataDir: tmp(), env: { GOVCHAT_USAGE_INSIGHTS_MONTHS: "6" } });
  settings.save({ usageMonths: 3 });
  assert.equal(settings.values().usageMonths, 3);
  assert.equal(settings.describe(["usageMonths"])[0].source, "admin");
  settings.reset(["usageMonths"]);
  assert.equal(settings.values().usageMonths, 6);
});

function listen(app) { return new Promise(resolve => { const server = http.createServer(app).listen(0, "127.0.0.1", () => resolve(server)); }); }
async function call(server, method, route, body, headers = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await response.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: response.status, json, text, headers: response.headers };
}

test("routes: admin session, CSV download, costs optional, switch off", async () => {
  const settings = createInsightsSettings({ dataDir: tmp(), env: { GOVCHAT_USAGE_INSIGHTS_MONTHS: "2" } });
  let admin = false;
  const source = { aggregate: async () => [{ months: [{ month: "2026-12", users: 8, conversations: 20, count: 60 }], app: [], tool: [] }] };
  let spendFails = false;
  const spend = { configured: true, daily: async () => { if (spendFails) { const e = new Error("x"); e.code = "UNAVAILABLE"; throw e; } return DAYS; } };
  const app = express(); app.use(express.json());
  const mount = (target, insights) => registerUsageInsightsRoutes(target, {
    insights, settings, configured: true, costsConfigured: true,
    requireAdmin: (req, res, next) => (admin ? next() : res.status(302).end()), isAuthenticated: () => admin, sendView: (res, name) => res.send(name),
  });
  mount(app, ui.createUsageInsights({ source, spend, settings, now: () => NOW, cacheMs: 0 }));
  const server = await listen(app);
  try {
    assert.equal((await call(server, "GET", "/api/admin/insights/usage")).status, 401);
    assert.equal((await call(server, "GET", "/api/admin/insights/usage/export.csv")).status, 401);
    admin = true;
    const ok = await call(server, "GET", "/api/admin/insights/usage");
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.months.map(m => m.month), ["2026-11", "2026-12"]);
    assert.equal(ok.json.costs, "ok");
    assert.equal(ok.json.models[0].model, "govchat-sol");
    const csv = await call(server, "GET", "/api/admin/insights/usage/export.csv?month=2026-12");
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type"), /^text\/csv/);
    assert.match(csv.headers.get("content-disposition"), /govchat-gebruik-2026-12\.csv/);
    assert.equal(csv.headers.get("cache-control"), "no-store");
    assert.match(csv.text, /Totaal;totaal;2026-12;8;20;60/);
    assert.equal((await call(server, "GET", "/api/admin/insights/usage/export.csv?month=2026-13")).status, 400);
    spendFails = true;
    const without = await call(server, "GET", "/api/admin/insights/usage");
    assert.equal(without.status, 200, "the overview still works when LiteLLM does not answer");
    assert.equal(without.json.costs, "unavailable");
    assert.deepEqual(without.json.models, []);
    assert.equal((await call(server, "PUT", "/api/admin/insights/usage/settings", { overrides: { feedbackEnabled: false } })).status, 400, "only the settings of this page");
    assert.equal((await call(server, "PUT", "/api/admin/insights/usage/settings", { overrides: { usageEnabled: false } }, { Origin: "https://elders.example" })).status, 403);
    const saved = await call(server, "PUT", "/api/admin/insights/usage/settings", { overrides: { usageEnabled: false } });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.costsConfigured, true);
    const off = await call(server, "GET", "/api/admin/insights/usage");
    assert.equal(off.status, 409);
    assert.equal(off.json.error.code, "DISABLED");
    assert.equal((await call(server, "DELETE", "/api/admin/insights/usage/settings")).status, 200);
    assert.equal((await call(server, "GET", "/api/admin/insights/usage")).status, 200);
  } finally { server.close(); }

  const noCosts = ui.createUsageInsights({ source, spend: { configured: false }, settings, now: () => NOW });
  assert.equal((await noCosts.overview()).costs, "not_configured");
});
