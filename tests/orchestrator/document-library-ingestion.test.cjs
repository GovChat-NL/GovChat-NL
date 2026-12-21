"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const http = require("node:http"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process"), { once } = require("node:events");
const { coordinateIngestion, ingestionWorkflow } = require("../../scripts/document-library-ingestion-workflow");
const { formatResult } = require("../../scripts/orchestrator-document-library-workflow");
const { registerDocumentLibraryRoutes } = require("../../services/admin-overlay/admin/lib/document-library-routes");
const { configuration } = require("../../services/admin-overlay/admin/lib/document-library");
const adminRequire = require("node:module").createRequire(path.resolve(__dirname, "../../services/admin-overlay/admin/package.json"));
const express = adminRequire("express");
const ID = "11111111-1111-4111-8111-111111111111", VERSION = "22222222-2222-4222-8222-222222222222";
const UTILITY = "synthetic-utility-only", ADMIN = "a".repeat(40), TOOL = "t".repeat(40);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function listen(t, handler) {
  const server = http.createServer(handler); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return `http://127.0.0.1:${server.address().port}`;
}
test("dedicated scheduled export logs safe executions and polls through Wait without global runner timeout changes", () => {
  const workflow = ingestionWorkflow();
  const exported = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../agents/n8n/workflows/govchat-document-library-ingestion.json"), "utf8"))[0];
  assert.deepEqual(exported, workflow);
  assert.equal(workflow.id, "govchat-document-library-ingestion");
  assert.equal(workflow.nodes[0].type, "n8n-nodes-base.scheduleTrigger");
  assert.equal(workflow.settings.saveDataSuccessExecution, "all"); assert.equal(workflow.settings.saveDataErrorExecution, "all");
  assert.equal(workflow.settings.callerPolicy, "workflowsFromSameOwner");
  assert.equal(workflow.connections["Wait Before Status Poll"].main[0][0].node, "Coordinate Durable Ingestion");
  assert.equal(workflow.nodes.find(node => node.id === "wait").parameters.amount, 15);
  assert.doesNotMatch(JSON.stringify(workflow), /DOCUMENT_LIBRARY_(?:ADMIN|TOOL|LITELLM|QDRANT)_TOKEN|\/v1\/chat\/completions|\/v1\/embeddings|\$fromAI|webhookTrigger/);
});
test("ingestion Code source is identical for LF and CRLF checkouts", () => {
  const vm = require("node:vm");
  const source = fs.readFileSync(path.resolve(__dirname, "../../scripts/document-library-ingestion-workflow.js"), "utf8").replace(/\r\n?/g, "\n");
  const evaluate = text => {
    const context = { module: { exports: {} }, require, Buffer };
    vm.runInNewContext(text, context);
    return JSON.parse(JSON.stringify(context.module.exports.ingestionWorkflow()));
  };
  const lf = evaluate(source), crlf = evaluate(source.replace(/\n/g, "\r\n"));
  assert.deepEqual(crlf, lf);
  assert.doesNotMatch(lf.nodes.find(node => node.id === "ingest").parameters.jsCode, /\r/);
  assert.deepEqual(lf, JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../agents/n8n/workflows/govchat-document-library-ingestion.json"), "utf8"))[0]);
});
test("runner exchanges only utility credential and emits fixed allowlisted metadata", async t => {
  let received;
  const url = await listen(t, async (req, res) => {
    received = { url: req.url, authorization: req.headers.authorization }; req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "published", document_id: ID, version_id: VERSION, attempt: 1, attempt_id: ID, duration_ms: 10, secret: ADMIN, text: "unsafe original", error_code: "unsafe secret" }));
  });
  const result = await coordinateIngestion({ API_PROXY_TOKEN: UTILITY, CRAWLER_ADMIN_BASE_URL: url }, require);
  assert.deepEqual(result, { status: "published", document_id: ID, version_id: VERSION, attempt: 1, attempt_id: ID, duration_ms: 10, error_code: null });
  assert.equal(received.authorization, "Bearer " + UTILITY); assert.equal(received.url, "/api/document-library/ingestion/run");
  assert.doesNotMatch(JSON.stringify(result), /unsafe|aaaaa|synthetic-utility/);
});
test("poll requests use exact version and attempt, never identity or source data", async t => {
  let received;
  const url = await listen(t, async (req, res) => {
    const parts = []; for await (const part of req) parts.push(part);
    received = { url: req.url, body: JSON.parse(Buffer.concat(parts)) };
    res.writeHead(200, { "content-type": "application/json" }); res.end('{"status":"idle"}');
  });
  await coordinateIngestion({ API_PROXY_TOKEN: UTILITY, CRAWLER_ADMIN_BASE_URL: url }, require, { status: "processing", version_id: VERSION, attempt: 2, attempt_id: ID, text: "must not pass" });
  assert.deepEqual(received, { url: "/api/document-library/ingestion/status", body: { version_id: VERSION, attempt: 2, attempt_id: ID } });
});
test("unsafe URL or missing utility credential fails before networking", async () => {
  for (const base of ["file:///private", "https://user:secret@private.invalid", "http://private.invalid/path", "http://private.invalid/?secret=x"]) {
    assert.equal((await coordinateIngestion({ API_PROXY_TOKEN: UTILITY, CRAWLER_ADMIN_BASE_URL: base }, require)).status, "configuration_unavailable");
  }
  assert.equal((await coordinateIngestion({}, require)).status, "auth_unavailable");
});
test("redirects, unsafe upstream bodies, invalid outcomes, encoding and size are never logged or followed", async t => {
  let mode, calls = 0;
  const url = await listen(t, (req, res) => {
    calls++; req.resume();
    if (mode === "redirect") { res.writeHead(302, { location: "http://127.0.0.1:1/private" }); return res.end("unsafe upstream credentials"); }
    if (mode === "error") { res.writeHead(500, { "content-type": "application/json" }); return res.end('{"secret":"private"}'); }
    res.writeHead(200, { "content-type": "application/json", ...(mode === "encoding" ? { "content-encoding": "gzip" } : {}) });
    res.end(mode === "large" ? "x".repeat(5000) : '{"status":"unsafe content"}');
  });
  for (mode of ["redirect", "error", "invalid", "encoding", "large"]) assert.deepEqual(await coordinateIngestion({ API_PROXY_TOKEN: UTILITY, CRAWLER_ADMIN_BASE_URL: url }, require), { status: "gateway_unavailable" });
  assert.equal(calls, 5);
});
test("catalog formatter preserves LLM summary beside title and rejects oversized summaries", () => {
  const item = { id: ID, version_id: VERSION, title: "Title", filename: "a.txt", summary: "Model generated summary.", summary_model: "synthetic-model", summary_truncated: false };
  const formatted = JSON.parse(formatResult({ documents: [item], next_cursor: null }, { action: "catalog" }));
  assert.equal(formatted.documents[0].summary, item.summary); assert.equal(formatted.documents[0].title, item.title);
  assert.throws(() => formatResult({ documents: [{ ...item, summary: "x".repeat(1002) }], next_cursor: null }, { action: "catalog" }));
});
test("the existing capability-filtered manual topic explains summaries as source selection, never evidence", () => {
  const m = require("../../services/admin-overlay/admin/lib/manual-model");
  const model = m.resolve({ enabled: true });
  const enabled = m.compile(model, { capabilities: m.CAPABILITIES, rights: m.RIGHTS });
  const topic = enabled.passages.find(p => p.id === "tools-document-library");
  assert.match(topic.text, /LLM-samenvattingen/); assert.match(topic.text, /niet als bewijs/);
  const disabled = m.compile(model, { capabilities: m.CAPABILITIES.filter(c => c !== "document_library"), rights: m.RIGHTS });
  assert.ok(!disabled.passages.some(p => p.id === topic.id));
});

async function endToEnd(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-ingestion-offline-"));
  fs.mkdirSync(path.join(directory, "watch"));
  let failure = false; const modelCalls = [];
  const model = await listen(t, async (req, res) => {
    const parts = []; for await (const part of req) parts.push(part);
    modelCalls.push({ authorization: req.headers.authorization, body: JSON.parse(Buffer.concat(parts)) });
    res.writeHead(failure ? 500 : 200, { "content-type": "application/json" });
    res.end(failure ? JSON.stringify({ secret: "synthetic-backend-model-key", text: "private provider body" }) : JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ sentences: ["This document describes housing priorities."] }) } }] }));
  });
  const env = Object.fromEntries(["PATH", "SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA"].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const child = spawn("python", ["-B", "-X", "utf8", "tests/document_library/ingestion_fixture.py", directory, model + "/v1/chat/completions"], { cwd: path.resolve(__dirname, "../.."), env, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = ""; child.stderr.on("data", data => { stderr += data; });
  t.after(async () => { child.stdin.end(); if (child.exitCode === null) await once(child, "exit"); fs.rmSync(directory, { recursive: true, force: true }); assert.equal(stderr, ""); });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(Error("Synthetic fixture startup timeout")); }, 5000);
    child.once("error", reject); child.stdout.once("data", data => { clearTimeout(timer); try { resolve(JSON.parse(String(data)).port); } catch (error) { reject(error); } });
  });
  const config = configuration({ DOCUMENT_LIBRARY_URL: `http://127.0.0.1:${port}`, DOCUMENT_LIBRARY_ADMIN_TOKEN: ADMIN, DOCUMENT_LIBRARY_TOOL_TOKEN: TOOL });
  const app = express(), session = {}; let enabled = false;
  registerDocumentLibraryRoutes(app, { config, token: UTILITY, isAuthenticated: req => req.cookies?.session === "synthetic", getSession: () => session,
    requireUser: (req, res) => res.sendStatus(401), readFeatures: () => ({ toolAvailability: { document_library: enabled ? "available" : "disabled" } }) });
  const gateway = await listen(t, app), cookie = { cookie: "session=synthetic" };
  const csrf = await (await fetch(gateway + "/api/admin/document-library/csrf", { headers: cookie })).json();
  const headers = { ...cookie, origin: gateway, "x-csrf-token": csrf.csrfToken, "content-type": "application/octet-stream" };
  const upload = async (text, id) => (await fetch(gateway + "/api/admin/document-library/documents?filename=upload.txt" + (id ? "&document_id=" + id : ""), { method: "POST", headers, body: text })).json();
  const catalog = async () => (await fetch(gateway + "/api/document-library/tools", { method: "POST", headers: { authorization: "Bearer " + UTILITY, "content-type": "application/json" }, body: '{"action":"catalog"}' })).json();
  const exported = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../agents/n8n/workflows/govchat-document-library-ingestion.json"), "utf8"))[0];
  const source = exported.nodes.find(node => node.id === "ingest").parameters.jsCode;
  const execute = new (Object.getPrototypeOf(async function () {}).constructor)("$env", "require", "$json", source);
  const logs = [];
  const run = async () => {
    let current = {}; const deadline = Date.now() + 4000;
    do {
      current = (await execute({ API_PROXY_TOKEN: UTILITY, CRAWLER_ADMIN_BASE_URL: gateway }, require, current))[0].json;
      logs.push(current);
      if (current.status === "processing") await pause(10);
      else return current;
    } while (Date.now() < deadline);
    throw Error("Synthetic n8n polling did not finish");
  };
  return { upload, catalog, run, logs, modelCalls, directory, enable: () => { enabled = true; }, failModel: () => { failure = true; } };
}
test("offline full path: UI upload and unattended scanner wait for exported n8n coordination, model summary reaches agent catalog", async t => {
  const f = await endToEnd(t);
  const uploaded = await f.upload("sensitive-original-upload housing source");
  fs.writeFileSync(path.join(f.directory, "watch/watched.txt"), "sensitive-original-watch planning source");
  await pause(200); assert.equal(f.modelCalls.length, 0);
  assert.equal((await f.catalog()).error.code, "TOOL_DISABLED");
  // Het bestand in de bewaakte map komt via de scanner in de wachtrij. Op een drukke machine kan dat langer
  // duren dan de pauze hierboven; wacht daarom tot er werk is in plaats van op een vaste tijd te rekenen.
  const first = await f.run(); let second = await f.run();
  for (const deadline = Date.now() + 10000; second.status === "idle" && Date.now() < deadline;) { await pause(50); second = await f.run(); }
  assert.equal(first.status, "published"); assert.equal(second.status, "published");
  assert.equal(first.version_id, uploaded.version_id);
  assert.equal(f.modelCalls.length, 2);
  for (const call of f.modelCalls) { assert.equal(call.body.model, "synthetic-summary"); assert.equal(call.authorization, "Bearer synthetic-backend-model-key"); }
  f.enable(); const catalog = await f.catalog();
  const agent = JSON.parse(formatResult(catalog, { action: "catalog" }));
  assert.equal(agent.documents.length, 2);
  for (const doc of agent.documents) { assert.equal(doc.summary, "This document describes housing priorities."); assert.ok(doc.title); assert.equal(doc.summary_truncated, false); }
  assert.doesNotMatch(JSON.stringify(f.logs), /sensitive-original|synthetic-backend-model-key|aaaaa|ttttt|private provider|synthetic-utility/);
});
test("offline full path: model outage is logged as fixed retry status, never publishes replacement or loses old summary", async t => {
  const f = await endToEnd(t), old = await f.upload("sensitive-original-upload first source");
  assert.equal((await f.run()).status, "published"); f.enable();
  const previous = (await f.catalog()).documents[0];
  f.failModel(); await f.upload("sensitive-original-upload replacement source", old.id);
  const result = await f.run(); assert.equal(result.status, "retry_scheduled"); assert.equal(result.error_code, "summary_failed");
  const active = (await f.catalog()).documents[0];
  assert.equal(active.version_id, previous.version_id); assert.equal(active.summary, previous.summary);
  assert.doesNotMatch(JSON.stringify(f.logs), /sensitive-original|synthetic-backend-model-key|private provider|aaaaa|ttttt/);
});
