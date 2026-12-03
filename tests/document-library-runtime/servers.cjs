"use strict";
// Only synthetic document/model data. Production gateway code, injected auth fixture.
const fs = require("node:fs"), http = require("node:http"), assert = require("node:assert/strict");
const express = require("express");
const { registerDocumentLibraryRoutes } = require("/source/services/admin-overlay/admin/lib/document-library-routes");
const { configuration } = require("/source/services/admin-overlay/admin/lib/document-library");
const builder = require("/source/scripts/orchestrator-document-library-workflow");
const stats = { summaries: 0, embeddings: 0, chats: 0, tools: 0, starts: 0, polls: 0, chains: 0, fullReads: 0, fullRefusals: 0, errors: [], outcomes: [] };
let failSummary = false, scenario = "chain";
function policy(enabled) {
  const file = "/policy/orchestrator-config.json";
  const value = JSON.parse(fs.readFileSync(file)); value.features.document_library = enabled;
  fs.writeFileSync(file + ".new", JSON.stringify(value)); fs.renameSync(file + ".new", file);
}
function result(message) {
  let value = JSON.parse(message.content); if (Array.isArray(value)) value = value[0];
  if (value.response) value = JSON.parse(value.response); return value;
}
function completion(res, message, reason = "stop") {
  res.json({ id: "chatcmpl-synthetic", object: "chat.completion", created: 1, model: "gpt-4o-mini",
    choices: [{ index: 0, message, finish_reason: reason }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
}
const model = express(); model.use(express.json({ limit: "1mb" }));
model.get("/stats", (req, res) => res.json(stats));
model.post("/control", (req, res) => {
  if (typeof req.body.failSummary === "boolean") failSummary = req.body.failSummary;
  if (req.body.scenario) scenario = req.body.scenario;
  if (typeof req.body.enabled === "boolean") policy(req.body.enabled);
  res.json({ ok: true });
});
model.post("/v1/embeddings", (req, res) => {
  try {
    assert.equal(req.get("authorization"), "Bearer synthetic-backend-provider-key");
    assert.equal(req.body.model, "synthetic-embedding"); stats.embeddings++;
    res.json({ object: "list", model: "synthetic-embedding", data: req.body.input.map((text, index) => ({ index, object: "embedding", embedding: [1, text.includes("housing") ? 1 : 0.5, 0.25, 0.125] })) });
  } catch (e) { stats.errors.push(e.message); res.status(500).json({ error: "synthetic_assertion" }); }
});
model.post("/v1/chat/completions", async (req, res) => {
  try {
    if (req.body.model === "synthetic-summary") {
      assert.equal(req.get("authorization"), "Bearer synthetic-backend-provider-key");
      assert.deepEqual(req.body.response_format, { type: "json_object" }); stats.summaries++;
      if (failSummary) return res.status(500).json({ error: "synthetic_failure_body_must_not_escape" });
      // Ensure the real Wait/status loop is exercised, not just an instant publication.
      await new Promise(resolve => setTimeout(resolve, 18000));
      const source = req.body.messages.at(-1).content;
      assert.match(source, /Synthetic housing/);
      const summary = source.includes("VERSION_TWO") ? "Synthetic housing now provides forty accessible homes." : "Synthetic housing provides twenty accessible homes.";
      return completion(res, { role: "assistant", content: JSON.stringify({ sentences: [summary] }) });
    }
    stats.chats++; assert.equal(req.get("authorization"), "Bearer synthetic-agent-key");
    assert.doesNotMatch(JSON.stringify(req.body), /synthetic-(?:utility|backend-provider)-key|aaaa{20}|tttt{20}/);
    const messages = req.body.messages.filter(m => m.role === "tool");
    if (scenario === "disabled") {
      assert.deepEqual(req.body.tools || [], []);
      return completion(res, { role: "assistant", content: "runtime-disabled-success" });
    }
    assert.deepEqual(req.body.tools.map(t => t.function.name), [builder.TOOL_NAME]);
    const step = messages.length;
    if (scenario === "full" || scenario === "full-too-large") {
      const doc = step ? result(messages[0]).documents[0] : null;
      if (step >= 2) {
        const full = result(messages[1]);
        if (scenario === "full-too-large") {
          assert.equal(full.ok, false); assert.equal(full.error.code, "FULL_DOCUMENT_TOO_LARGE");
          assert.ok(full.error.total_chars > full.error.limit_chars); assert.ok(!full.text);
          stats.fullRefusals++;
          return completion(res, { role: "assistant", content: JSON.stringify({ marker: "runtime-full-refusal", fully_loaded: false, size: full.error.total_chars, limit: full.error.limit_chars }) });
        }
        assert.equal(full.id, doc.id); assert.equal(full.version_id, doc.version_id);
        assert.equal(full.completeness, true); assert.ok(full.total_passages >= 3);
        assert.equal(Array.from(full.text).length, full.total_chars); assert.ok(!Object.hasOwn(full, "next_offset"));
        const facts = ["BEGIN_BUDGET", "MIDDLE_REVIEW", "END_TARGET"].map(key => {
          const match = full.text.match(new RegExp(`${key}=(\\d+)`)); assert.ok(match, key);
          const offset = Array.from(full.text.slice(0, match.index)).length;
          const range = full.passage_ranges.find(r => r.start_char <= offset && r.end_char > offset);
          assert.ok(range); return { key, value: Number(match[1]), passage_id: range.passage_id };
        });
        assert.equal(new Set(facts.map(f => f.passage_id)).size, 3);
        assert.doesNotMatch(doc.summary, /BEGIN_BUDGET|MIDDLE_REVIEW|END_TARGET/);
        stats.fullReads++;
        return completion(res, { role: "assistant", content: JSON.stringify({ marker: "runtime-full-summary", id: doc.id, version_id: doc.version_id, summary: `Budget ${facts[0].value}; review ${facts[1].value}; target ${facts[2].value}.`, facts, fully_loaded: true, total_chars: full.total_chars, total_passages: full.total_passages }) });
      }
      const request = step ? { action: "read_full", document_id: doc.id, version_id: doc.version_id } : { action: "catalog", query: "synthetic-housing", limit: 25 };
      return completion(res, { role: "assistant", content: null, tool_calls: [{ id: "call_full_" + step, type: "function", function: { name: builder.TOOL_NAME, arguments: JSON.stringify({ request: JSON.stringify(request) }) } }] }, "tool_calls");
    }
    let doc;
    if (step) {
      doc = result(messages[0]).documents[0]; assert.ok(doc.summary); assert.equal(doc.summary_model, "synthetic-summary");
      assert.equal(doc.summary_truncated, false);
      if (step >= 2) {
        const match = result(messages[1]).matches[0];
        assert.equal(match.id, doc.id); assert.equal(match.version_id, doc.version_id);
        assert.match(match.text, /Synthetic housing/); assert.match(match.text, /accessible homes/);
      }
      if (step >= 3) {
        const read = result(messages[2]); assert.equal(read.id, doc.id); assert.equal(read.version_id, doc.version_id);
        assert.equal(read.passages[0].text, result(messages[1]).matches[0].text);
        assert.equal(read.passages[0].passage_id, result(messages[1]).matches[0].passage_id);
        stats.chains++;
        return completion(res, { role: "assistant", content: JSON.stringify({ marker: "runtime-chain-success", id: doc.id, version_id: doc.version_id, summary: doc.summary, text: read.passages[0].text, passage_id: read.passages[0].passage_id }) });
      }
    }
    const action = ["catalog", "search", "read"][step];
    const request = action === "catalog" ? { action, limit: 25 } : action === "search" ? { action, query: "Synthetic housing accessible homes", limit: 5 }
      : { action, document_id: doc.id, version_id: doc.version_id, passage_id: result(messages[1]).matches[0].passage_id };
    completion(res, { role: "assistant", content: null, tool_calls: [{ id: "call_runtime_" + step, type: "function", function: { name: builder.TOOL_NAME, arguments: JSON.stringify({ request: JSON.stringify(request) }) } }] }, "tool_calls");
  } catch (e) { stats.errors.push(e.message); res.status(500).json({ error: "synthetic_assertion" }); }
});
model.listen(8081, "0.0.0.0");
const app = express();
app.use((req, res, next) => {
  if (req.path === "/api/document-library/tools") stats.tools++;
  if (req.path.endsWith("/ingestion/run")) stats.starts++;
  if (req.path.endsWith("/ingestion/status")) stats.polls++;
  if (req.path.includes("/ingestion/")) {
    const original = res.json.bind(res); res.json = value => { stats.outcomes.push(value); return original(value); };
  }
  next();
});
const session = {};
registerDocumentLibraryRoutes(app, { config: configuration(process.env), token: "synthetic-utility-key",
  isAuthenticated: req => req.get("authorization") === "Bearer synthetic-admin-session", getSession: () => session,
  requireUser: (req, res) => res.status(401).end(), publicBaseUrl: "http://synthetic:8080",
  readFeatures: () => ({ toolAvailability: { document_library: JSON.parse(fs.readFileSync("/policy/orchestrator-config.json")).features.document_library ? "available" : "disabled" } }),
  getPolicy: () => JSON.parse(fs.readFileSync("/policy/orchestrator-config.json")).features.document_library,
  setPolicy: enabled => policy(enabled),
});
app.get("/ready", (req, res) => res.json({ ok: true }));
app.listen(8080, "0.0.0.0");
