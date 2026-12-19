"use strict";
// Feedbacksuggesties (#442): standaard uit, het beheerpaneel wint van .env, en het
// gepubliceerde bestand bevat alleen aan/uit en het aantal per gesprek.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { createInsightsSettings } = require("../../services/admin-overlay/admin/lib/insights-settings");
const { createFeedbackSuggestionPublisher, publicFeedbackSuggestions, PUBLISHED } = require("../../services/admin-overlay/admin/lib/feedback-suggestions");
const { registerFeedbackInsightsRoutes } = require("../../services/admin-overlay/admin/lib/feedback-insights-routes");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "govchat-feedbacksuggesties-"));
const read = dir => JSON.parse(fs.readFileSync(path.join(dir, PUBLISHED), "utf8"));

test("off by default; the environment turns it on; the admin panel wins", () => {
  const publishDir = tmp();
  const off = createInsightsSettings({ dataDir: tmp(), env: {} });
  createFeedbackSuggestionPublisher({ settings: off, publishDir }).publish();
  assert.deepEqual(read(publishDir), { version: 1, enabled: false });

  const settings = createInsightsSettings({ dataDir: tmp(), env: { GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED: "true", GOVCHAT_FEEDBACK_SUGGESTIONS_MAX: "2" } });
  const publisher = createFeedbackSuggestionPublisher({ settings, publishDir });
  assert.deepEqual(publisher.publish(), { version: 1, enabled: true, maxPerConversation: 2 });
  assert.equal(fs.statSync(path.join(publishDir, PUBLISHED)).mode & 0o777, 0o644);
  settings.save({ suggestionsEnabled: false });
  publisher.publish();
  assert.deepEqual(read(publishDir), { version: 1, enabled: false });
  assert.throws(() => settings.save({ suggestionsPerConversation: 6 }), /1 tot en met 5/);
  assert.throws(() => createInsightsSettings({ dataDir: tmp(), env: { GOVCHAT_FEEDBACK_SUGGESTIONS_MAX: "0" } }), /GOVCHAT_FEEDBACK_SUGGESTIONS_MAX/);
});

test("the published file holds nothing but the two public values", () => {
  assert.deepEqual(Object.keys(publicFeedbackSuggestions({ suggestionsEnabled: true, suggestionsPerConversation: 1, minGroup: 5, monthlyBudget: 900 })).sort(), ["enabled", "maxPerConversation", "version"]);
  assert.deepEqual(publicFeedbackSuggestions(null), { version: 1, enabled: false });
});

test("unreadable stored settings publish 'off' instead of a stale value", () => {
  const dataDir = tmp(), publishDir = tmp();
  const settings = createInsightsSettings({ dataDir, env: { GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED: "true" } });
  const publisher = createFeedbackSuggestionPublisher({ settings, publishDir });
  publisher.publish();
  fs.mkdirSync(path.dirname(settings.filename), { recursive: true });
  fs.writeFileSync(settings.filename, "{kapot");
  assert.throws(() => publisher.publish());
  assert.deepEqual(read(publishDir), { version: 1, enabled: false });
});

test("saving or resetting on the Waardering page publishes again", async () => {
  const settings = createInsightsSettings({ dataDir: tmp(), env: {} });
  const publishDir = tmp();
  const publisher = createFeedbackSuggestionPublisher({ settings, publishDir });
  const app = express(); app.use(express.json());
  registerFeedbackInsightsRoutes(app, {
    insights: { overview: async () => ({}) }, settings, configured: false,
    requireAdmin: (q, s, n) => n(), isAuthenticated: () => true, sendView: () => {}, onSettingsChange: () => publisher.publish(),
  });
  const server = await new Promise(resolve => { const s = http.createServer(app).listen(0, "127.0.0.1", () => resolve(s)); });
  const call = (method, body) => fetch(`http://127.0.0.1:${server.address().port}/api/admin/insights/feedback/settings`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  try {
    const described = await (await call("GET")).json();
    assert.ok(described.settings.some(row => row.key === "suggestionsEnabled" && row.value === false && row.source === "default"));
    assert.equal((await call("PUT", { overrides: { suggestionsEnabled: true, suggestionsPerConversation: 3 } })).status, 200);
    assert.deepEqual(read(publishDir), { version: 1, enabled: true, maxPerConversation: 3 });
    assert.equal((await call("DELETE")).status, 200);
    assert.deepEqual(read(publishDir), { version: 1, enabled: false });
  } finally { server.close(); }
});
