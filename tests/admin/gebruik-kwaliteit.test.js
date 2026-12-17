"use strict";

// Inzicht → Gebruik, uitbreiding: apps buiten de chat, responstijd per model,
// uploads, adoptie, kosten per gebruiker en budget, en de signalen daarvan.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const LIB = path.resolve(__dirname, "../../services/admin-overlay/admin/lib");
const { createAppUsage, percentile: appPercentile, bucketOf } = require(path.join(LIB, "app-usage"));
const { responsePipeline, uploadPipeline, summarizeResponses, summarizeUploads, reach, createUsageQuality, LIMITS } = require(path.join(LIB, "usage-quality"));
const { weekList } = require(path.join(LIB, "feedback-insights"));
const { computeSignals } = require(path.join(LIB, "security-signals"));
const { createAlertRules } = require(path.join(LIB, "alert-rules"));

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-gebruik-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const NOW = Date.parse("2026-06-17T10:00:00Z"); // woensdag

test("app usage: counts per day, distinct users without storing ids, duration percentiles, small groups hidden", (t) => {
  const dir = tmp(t);
  let now = NOW;
  const usage = createAppUsage({ dataDir: dir, now: () => now, saveDelayMs: 1e9 });
  for (let i = 0; i < 6; i++) usage.record({ app: "vertaler", ok: i !== 0, durationMs: 4000 + i * 1000, user: `fixture-user-${i}` });
  usage.record({ app: "vertaler", ok: true, durationMs: 3000, user: "fixture-user-1" }); // zelfde gebruiker, zelfde dag
  usage.record({ app: "office", ok: true, durationMs: 800, user: "fixture-user-1" });
  usage.record({ app: "onbekend", ok: true, user: "x" });
  usage.flush();
  const stored = fs.readFileSync(usage.file, "utf8");
  assert.ok(!stored.includes("fixture-user"), "geen gebruikers-id op schijf");
  assert.equal(fs.statSync(usage.file).mode & 0o777, 0o600);
  const summary = usage.summary({ days: 30, minGroup: 5 });
  const vertaler = summary.apps.find((a) => a.key === "vertaler");
  assert.equal(vertaler.tasks, 7);
  assert.equal(vertaler.failed, 1);
  assert.equal(vertaler.failureRate, 14.3);
  assert.equal(vertaler.maxDailyUsers, 6);
  assert.equal(vertaler.medianSeconds, 10); // 3, 4, 5 s ≤ 5; 6–9 s ≤ 10
  assert.equal(vertaler.p95Seconds, 10);
  assert.equal(vertaler.series.at(-1), 7);
  assert.equal(summary.apps.find((a) => a.key === "office").hidden, true);
  assert.equal(summary.apps.find((a) => a.key === "anonimiseren").used, false);
  // Na een herstart blijven de tellingen; prune haalt oude dagen weg.
  now += 500 * 86_400_000;
  const later = createAppUsage({ dataDir: dir, now: () => now, saveDelayMs: 1e9 });
  later.prune(400);
  later.flush();
  assert.equal(later.summary({ days: 30 }).apps.find((a) => a.key === "vertaler").used, false);
  assert.equal(bucketOf(999_999_999), 11);
  assert.equal(appPercentile([0, 0, 0], 0.5), null);
});

test("pipelines only read times, model, size, type and user", () => {
  const since = new Date(NOW - 60 * 86_400_000);
  const text = JSON.stringify([responsePipeline({ since }), uploadPipeline({ since })]);
  for (const field of ["$text", "\"text\"", "filename", "filepath", "email", "name\""]) assert.ok(!text.includes(field), field);
  assert.match(JSON.stringify(responsePipeline({ since })), /"\$lookup"/);
});

test("response times: median per week, hidden small groups and a slowdown warning", () => {
  const weeks = weekList(NOW, 9);
  const bucket = (seconds) => LIMITS.findIndex((limit) => seconds <= limit);
  const rows = [];
  for (const week of weeks.slice(0, -1)) rows.push({ week, model: "snel-model", users: 8, buckets: [{ bucket: bucket(5), count: 40 }] }, { week, model: "klein-model", users: 2, buckets: [{ bucket: bucket(5), count: 30 }] });
  rows.push({ week: weeks.at(-1), model: "snel-model", users: 8, buckets: [{ bucket: bucket(15), count: 30 }, { bucket: bucket(5), count: 5 }] });
  rows.push({ week: weeks.at(-1), model: "klein-model", users: 2, buckets: [{ bucket: bucket(30), count: 30 }] });
  const out = summarizeResponses(rows, { weeks, minGroup: 5, slowFactor: 1.5 });
  const fast = out.find((m) => m.model === "snel-model");
  assert.equal(fast.current.median, 15);
  assert.equal(fast.before.median, 5);
  assert.equal(fast.slower, true);
  const small = out.find((m) => m.model === "klein-model");
  assert.equal(small.current.hidden, true);
  assert.equal(small.slower, false, "geen waarschuwing over een te kleine groep");
  assert.equal(small.weeks[weeks[0]].hidden, true);
});

test("uploads per week and kind, small groups hidden", () => {
  const weeks = weekList(NOW, 3);
  const out = summarizeUploads([{ weeks: [{ week: weeks[1], count: 12, bytes: 5e6, users: 6 }, { week: weeks[2], count: 2, bytes: 1e5, users: 1 }], kinds: [{ kind: "pdf", count: 10, bytes: 4e6, users: 6 }, { kind: "audio", count: 1, bytes: 1e6, users: 1 }] }], { weeks, minGroup: 5 });
  assert.deepEqual(out.weeks.map((w) => w.hidden ? "verborgen" : w.count), [0, 12, "verborgen"]);
  assert.deepEqual(out.kinds.map((k) => k.label), ["PDF"]);
  assert.equal(out.hiddenKinds, 1);
});

test("reach: adoption, cost per user, projection and budget state", () => {
  const usage = { costs: "ok", months: [{ month: "2026-05", users: 100 }, { month: "2026-06", users: 120 }], models: [{ model: "m", months: { "2026-05": { cost: 200 }, "2026-06": { cost: 160 } } }] };
  const out = reach({ usage, targetUsers: 400, budget: 250, now: NOW });
  assert.equal(out.adoption, 30);
  assert.equal(out.costPerUser, 1.33);
  assert.equal(out.previousCostPerUser, 2);
  assert.equal(out.projected, 282.35); // 160 / 17 dagen × 30
  assert.equal(out.budgetUsed, 64);
  assert.equal(out.budgetState, "waarschuwing");
  assert.equal(reach({ usage, budget: 100, now: NOW }).budgetState, "ernstig");
  assert.equal(reach({ usage: { ...usage, months: [{ month: "2026-06", hidden: true }] }, targetUsers: 400, now: NOW }).adoption, undefined);
});

test("quality overview keeps working when one source fails", async () => {
  const calls = [];
  const source = { aggregate: async (name) => { calls.push(name); if (name === "files") throw Object.assign(new Error("nee"), { code: "QUERY_FAILED" }); return []; } };
  const settings = { values: () => ({ usageEnabled: true, minGroup: 5, slowFactor: 150, targetUsers: 0, monthlyBudget: 0 }) };
  const quality = createUsageQuality({ source, settings, usage: { overview: async () => ({ costs: "not_configured", months: [], models: [] }) }, now: () => NOW });
  const errors = [];
  const original = console.error; console.error = (line) => errors.push(line);
  try {
    const out = await quality.overview();
    assert.deepEqual(calls.sort(), ["files", "messages"]);
    assert.deepEqual(out.responses, []);
    assert.equal(out.uploads, null);
    assert.equal(out.weeks.length, 9);
  } finally { console.error = original; }
  assert.ok(errors.some((line) => /QUERY_FAILED/.test(line)));
  const off = createUsageQuality({ source, settings: { values: () => ({ usageEnabled: false }) } });
  await assert.rejects(off.overview(), (error) => error.code === "DISABLED");
});

test("signals and alerts for budget, slow models and failing apps", async () => {
  const settings = { failedLoginsPerHour: 0, errorsPerHour: 0, filterBlocksPerDay: 0, costFactor: 0 };
  const quality = { reach: { month: "2026-06", budget: 250, budgetUsed: 64, projected: 282.35, budgetProjected: 112.9, budgetState: "waarschuwing" }, responses: [{ model: "snel-model", slower: true, current: { median: 15 }, before: { median: 5 } }] };
  const apps = { apps: [{ key: "vertaler", label: "Vertaler", tasks: 40, failureRate: 25 }, { key: "office", label: "Office-documenten", tasks: 3, failureRate: 100 }] };
  const signals = computeSignals({ settings, quality, apps, now: NOW });
  const byId = Object.fromEntries(signals.map((s) => [s.id, s]));
  assert.equal(byId.budget.state, "waarschuwing");
  assert.match(byId.budget.detail, /64% van/);
  assert.equal(byId.traag.state, "waarschuwing");
  assert.match(byId.traag.detail, /snel-model: mediaan 15 s, was 5 s/);
  assert.equal(byId.apps.state, "waarschuwing");
  assert.ok(!byId.apps.detail.includes("Office"), "te weinig taken");
  const raised = [];
  const rules = createAlertRules({ alerts: { raise: async (input) => { raised.push(input); } }, settings: { values: () => ({}) }, audit: { all: () => [] }, now: () => NOW });
  rules.onSignals(signals);
  assert.deepEqual(raised.map((r) => r.rule).sort(), ["apps", "budget", "traag"]);
  assert.ok(raised.every((r) => r.once));
  assert.equal(computeSignals({ settings, now: NOW }).some((s) => ["budget", "traag", "apps"].includes(s.id)), false);
});
