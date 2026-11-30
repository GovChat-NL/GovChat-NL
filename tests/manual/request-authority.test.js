"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), crypto = require("node:crypto"), { EventEmitter } = require("node:events");
const { createAuthority, contact, SHAPE } = require("../../scripts/manual-request-authority");
const { createManualContext } = require("../../services/admin-overlay/admin/lib/manual-context");
const random = () => crypto.randomBytes(32).toString("base64url");

test("opaque native request proof binds once, expires, isolates accounts and never returns the access token", async () => {
  let clock = 1000, allowed = true, rights = ["prompts.use", "prompts.create"];
  const context = { user: async req => allowed ? { userId: req.get("authorization").slice(7), capabilities: ["chat", "upload", "files", "prompts"], rights: [...rights] } : null };
  const authority = createAuthority({ context, token: "service-secret", now: () => clock, ttl: 1000, maximum: 2 });
  const response = new EventEmitter(), alice = { user: { id: "alice" }, headers: { authorization: "Bearer alice" }, res: response };
  assert.equal(await authority.issue({ headers: alice.headers }), null);
  await assert.rejects(authority.issue({ ...alice, user: { id: "bob" } }));
  const proof = { ...await authority.issue(alice), binding: random() };
  assert.ok(SHAPE.test(proof.handle)); assert.ok(!JSON.stringify(proof).includes("alice"));
  assert.equal(await authority.operate("resolve", proof, "Bearer service-secret"), null);
  assert.equal(await authority.operate("bind", proof, "wrong"), null);
  assert.equal(await authority.operate("bind", { ...proof, user: "ADMIN" }, "Bearer service-secret"), null);
  assert.deepEqual(await authority.operate("bind", proof, "Bearer service-secret"), { ok: true });
  assert.equal(await authority.operate("bind", proof, "Bearer service-secret"), null);
  assert.equal(await authority.operate("resolve", { ...proof, binding: random() }, "Bearer service-secret"), null);
  assert.equal(await authority.operate("resolve", { ...proof, request: random() }, "Bearer service-secret"), null);
  const first = await authority.operate("resolve", proof, "Bearer service-secret");
  assert.deepEqual(first.context.rights, rights); assert.ok(!JSON.stringify(first).includes("Bearer"));
  rights = ["prompts.use"]; assert.deepEqual((await authority.operate("resolve", proof, "Bearer service-secret")).context.rights, rights);
  allowed = false; assert.equal(await authority.operate("resolve", proof, "Bearer service-secret"), null); allowed = true;
  const bob = { ...await authority.issue({ user: { id: "bob" }, headers: { authorization: "Bearer bob" } }), binding: random() };
  await authority.operate("bind", bob, "Bearer service-secret");
  assert.equal((await authority.operate("resolve", bob, "Bearer service-secret")).context.userId, "bob");
  clock = 2000; assert.equal(await authority.operate("resolve", bob, "Bearer service-secret"), null);
  const last = { ...await authority.issue(alice), binding: random() }; await authority.operate("bind", last, "Bearer service-secret");
  response.emit("close"); assert.equal(await authority.operate("resolve", last, "Bearer service-secret"), null);
});

test("native private HTTP resolver gives backend current user rights; missing/forged proofs fail closed", async t => {
  let current = { userId: "native-user", capabilities: ["chat", "history", "upload", "files", "prompts"], rights: ["prompts.use", "prompts.create"] };
  const authority = createAuthority({ token: "service-secret", context: { user: async req => req.get("authorization") === "Bearer original-native-token" ? current : null } });
  const server = authority.server(); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const proof = { ...await authority.issue({ user: { id: "native-user" }, headers: { authorization: "Bearer original-native-token" } }), binding: random() };
  await contact(base, "bind", proof, "service-secret");
  const context = createManualContext({ baseUrl: "http://unused", authorityUrl: base, authorityToken: "service-secret", readFeatures: () => ({ openbesluitvorming: true, topdesk: true }), readApps: () => ({ enabled: true, apps: [{ id: "transcriptie", enabled: true }] }) });
  const req = { get: name => ({ "x-govchat-manual-handle": proof.handle, "x-govchat-manual-request": proof.request, "x-govchat-manual-binding": proof.binding })[name], body: { rights: ["prompts.sharePublic"] } };
  const resolved = await context.agent(req);
  assert.equal(resolved.scope, "user"); assert.deepEqual(resolved.rights, current.rights);
  for (const name of ["upload", "files", "prompts", "openbesluitvorming", "topdesk", "transcript"]) assert.ok(resolved.capabilities.includes(name));
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "manual-user-parity-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = require("../../services/admin-overlay/admin/lib/manual-store").createManualStore({ dataDir: path.join(directory, "private"), publishDir: path.join(directory, "public") });
  store.init(); store.save({ enabled: true }, store.adminState()); store.publish(store.adminState());
  const browserDocument = store.document(resolved), agentDocument = store.document({ ...resolved, agent: true });
  assert.deepEqual(agentDocument.passages.filter(p => p.kind !== "articles").map(p => p.id), browserDocument.passages.map(p => p.id));
  assert.ok(agentDocument.passages.some(p => p.kind === "articles"));
  assert.ok(!browserDocument.passages.some(p => p.kind === "articles"));
  for (const id of ["document-upload", "prompt-vinden", "bron-openbesluitvorming", "bron-topdesk"]) assert.ok(agentDocument.passages.some(p => p.id === id));
  assert.ok(!agentDocument.passages.some(p => p.id === "prompt-delen"));
  store.save({ enabled: true, visibility: { chapters: { "gekoppelde-bronnen": false }, topics: { "prompt-vinden": false } } }, store.adminState()); store.publish(store.adminState());
  const hidden = store.document({ ...resolved, agent: true });
  assert.ok(!hidden.passages.some(p => p.id === "bron-openbesluitvorming" || p.id === "prompt-vinden"));
  current = { ...current, rights: ["prompts.use"] }; assert.deepEqual((await context.agent(req)).rights, ["prompts.use"]);
  await assert.rejects(context.agent({ get: () => undefined }));
  await assert.rejects(context.agent({ get: name => name === "x-govchat-manual-handle" ? random() : req.get(name) }));
  current = null; await assert.rejects(context.agent(req));
  const unauthorized = await fetch(base + "/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(proof) }); assert.equal(unauthorized.status, 401);
});

test("both workflow routes use webhook-only hidden proof and sources accept user scope without token output", () => {
  const builder = require("../../scripts/orchestrator-manual-workflow");
  const workflow = { nodes: [{ id: "AIAgentOrchestrator", name: "Agent", parameters: { options: { systemMessage: "Policy" } } }, { id: "AIAgentAuthorizedMcp", name: "Authorized", parameters: { options: { systemMessage: "Policy" } } }], connections: {} };
  builder.applyManualTool(workflow);
  const tool = workflow.nodes.find(n => n.id === "ToolManual");
  assert.equal(workflow.connections.govchat_manual_tool.ai_tool[0].length, 2);
  for (const name of ["manualHandle", "manualRequest", "manualBinding"]) { assert.ok(tool.parameters.workflowInputs.value[name].includes("Webhook Orchestrator")); assert.ok(!tool.parameters.workflowInputs.value[name].includes("fromAI")); }
  const prepare = new Function("$json", "$env", builder.manualWorkflow().nodes[1].parameters.jsCode);
  assert.throws(() => prepare({ request: '{"action":"toc"}' }, { CRAWLER_INTERNAL_TOKEN: "service", GOVCHAT_MANUAL_USER_CONTEXT: "true" }));
  const values = { request: '{"action":"get","id":"prompt-vinden"}', manualHandle: random(), manualRequest: random(), manualBinding: random() };
  const output = prepare(values, { CRAWLER_INTERNAL_TOKEN: "service", GOVCHAT_MANUAL_USER_CONTEXT: "true" })[0].json;
  assert.deepEqual(output.request, { action: "get", id: "prompt-vinden" }); assert.ok(!JSON.stringify(output.request).includes(values.manualHandle));
  const result = new Function("$json", builder.manualWorkflow().nodes[3].parameters.jsCode)({ ok: true, contextScope: "user", revision: "r", passage: { text: "allowed" } });
  assert.ok(!JSON.stringify(result).includes("service"));
});

test("configured linked-source registry respects disabled workflows, disconnected tools and TOPdesk policy", t => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const { configuredFeatures } = require("../../services/admin-overlay/admin/lib/manual-features");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "manual-features-")), filename = path.join(directory, "workflow.json");
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const model = { active: true, nodes: [{ id: "ToolOpenBesluitvormingSearch", name: "search" }, { id: "ToolTopdeskKnowledgeSearch", name: "knowledge" }, { id: "AIAgentOrchestrator", name: "Agent" }, { id: "AIAgentAuthorizedMcp", name: "Authorized" }], connections: { search: { ai_tool: [[{ type: "ai_tool", node: "Agent" }]] }, knowledge: { ai_tool: [[{ type: "ai_tool", node: "Authorized" }]] } } };
  fs.writeFileSync(filename, JSON.stringify([model]));
  const first = configuredFeatures({ filename, topdesk: false });
  assert.equal(first.image, false); assert.equal(first.openbesluitvorming, true); assert.equal(first.topdesk, false);
  assert.equal(first.toolAvailability.openbesluitvorming, "available"); assert.equal(first.toolAvailability.topdesk, "disabled");
  assert.equal(configuredFeatures({ filename, topdesk: true }).topdesk, true);
  model.nodes[0].disabled = true; fs.writeFileSync(filename, JSON.stringify([model])); assert.equal(configuredFeatures({ filename, topdesk: true }).openbesluitvorming, false);
  model.active = false; fs.writeFileSync(filename, JSON.stringify([model])); assert.equal(configuredFeatures({ filename, topdesk: true }).toolAvailability.openbesluitvorming, "disabled");
  fs.writeFileSync(filename, "invalid"); assert.equal(configuredFeatures({ filename }).toolAvailability.openbesluitvorming, "unknown");
});
