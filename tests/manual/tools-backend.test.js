"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const express = require("express");
const m = require("../../services/admin-overlay/admin/lib/manual-model");
const { CATALOG, configuredToolAvailability } = require("../../services/admin-overlay/admin/lib/manual-tools");
const { configuredFeatures } = require("../../services/admin-overlay/admin/lib/manual-features");
const { createManualContext } = require("../../services/admin-overlay/admin/lib/manual-context");
const { createManualStore } = require("../../services/admin-overlay/admin/lib/manual-store");
const { registerManualRoutes, readManual } = require("../../services/admin-overlay/admin/lib/manual-routes");
const allAvailable = () => Object.fromEntries(CATALOG.map(tool => [tool.key, "available"]));
const compile = (model = m.resolve({ enabled: true }), options = {}) => m.compile(model, { capabilities: m.CAPABILITIES, rights: m.RIGHTS, toolAvailability: allAvailable(), ...options });
const workflow = () => ({ active: true, nodes: [{ id: "AIAgentOrchestrator", name: "Agent" }, ...CATALOG.filter(tool => tool.nodeId).map(tool => ({ id: tool.nodeId, name: tool.nodeId + "-private-name" }))], connections: Object.fromEntries(CATALOG.filter(tool => tool.nodeId).map(tool => [tool.nodeId + "-private-name", { ai_tool: [[{ node: "Agent", type: "ai_tool", index: 0 }]] }])) });
function temporary(t) { const root = fs.mkdtempSync(path.join(os.tmpdir(), "manual-tools-")); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root; }

test("public vocabulary has intentional action/retrieval groups and attached sources; existing frontend accepts every card", async () => {
  const doc = compile();
  assert.deepEqual(doc.tools.filter(tool => tool.category === "action").map(tool => tool.id), ["calculator", "image", "simplifier", "transcript", "translator", "anonymizer", "alt_texts", "compare", "time", "chart", "diagram"]);
  assert.deepEqual(doc.tools.filter(tool => tool.category === "retrieval").map(tool => tool.id), ["nos", "l1", "openbesluitvorming", "topdesk", "document_library", "holidays", "wetten", "pdok", "bekendmakingen", "omgevingsloket", "cbs_statline", "rechtspraak", "kvk", "ruimtelijke_plannen", "knmi", "erfgoed", "ted", "lokale_regelgeving", "overheidsorganisaties", "algoritmeregister", "rdw"]);
  assert.deepEqual(doc.tools.filter(tool => tool.category === "retrieval").map(tool => tool.sourceName), ["NOS", "L1 Nieuws", "OpenBesluitvorming", "TOPdesk", "Centrale documentbibliotheek", "OpenHolidays API", "wetten.overheid.nl", "PDOK Locatieserver", "Officiële bekendmakingen", "Omgevingsloket (DSO)", "CBS StatLine", "Open data van de Rechtspraak", "KVK Handelsregister", "Ruimtelijke Plannen API (DSO)", "KNMI Data Platform", "Rijksdienst voor het Cultureel Erfgoed (PDOK)", "TED (EU)", "lokaleregelgeving.overheid.nl", "Register van Overheidsorganisaties", "Algoritmeregister", "RDW Open Data"]);
  const source = fs.readFileSync(path.resolve(__dirname, "../../overlay/src/shared/manual-tools.js"), "utf8");
  const frontend = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
  const permitted = new Set(doc.sections.flatMap(section => [section.id, ...section.items.map(item => item.id)]));
  assert.ok(frontend.projectManualTools(doc, permitted).every(tool => tool.navigable));
  const unknown = compile(undefined, { toolAvailability: {} });
  assert.ok(frontend.projectManualTools(unknown, permitted).every(tool => !tool.navigable && tool.passageId === "toc"));
  assert.doesNotMatch(JSON.stringify(doc.tools), /ToolImage|ToolOpen|private|statistics/);
});

test("all statuses respect chapter/topic visibility, inherited rights, missing evidence and stable deep links", () => {
  const model = m.resolve({ enabled: true });
  model.visibility.topics["apps-afbeeldingen"] = false;
  model.sections.find(section => section.id === "apps-tools").items.find(item => item.id === "apps-topdesk").rights = ["prompts.share"];
  const doc = compile(model, { rights: ["prompts.use"], deniedRights: ["prompts.share"], toolAvailability: { ...allAvailable(), calculator: "disabled", nos_news: "unknown" } });
  const card = id => doc.tools.find(tool => tool.id === id);
  assert.equal(card("calculator").status, "disabled"); assert.equal(card("nos").status, "unknown");
  assert.equal(card("image").status, "disabled"); assert.equal(card("topdesk").status, "denied");
  for (const id of ["calculator", "nos", "image", "topdesk"]) {
    assert.equal(card(id).passageId, "toc"); assert.equal(card(id).sourceName, undefined);
  }
  assert.ok(!doc.passages.some(p => p.id === "apps-afbeeldingen" || p.id === "apps-topdesk"));
  const noDenial = compile(model, { rights: [], deniedRights: [] });
  assert.equal(noDenial.tools.find(tool => tool.id === "topdesk").status, "unknown", "missing right is not verified denial");
  model.visibility.chapters["apps-tools"] = false;
  const hidden = compile(model);
  assert.ok(hidden.tools.every(tool => tool.status === "disabled" && tool.passageId === "toc"));
  assert.doesNotMatch(JSON.stringify(hidden.tools), /apps-topdesk|apps-afbeeldingen|bron-|sourceName/);
  const allowed = compile();
  for (const tool of allowed.tools) assert.equal(readManual(allowed, { action: "get", id: tool.passageId }).passage.href, m.destination(tool.passageId, allowed.revision));
});

test("moved source details honor both former and new chapter restrictions, topic flags, aliases and no forbidden links", () => {
  const model = m.resolve({ enabled: true });
  const source = model.sections[1].items.find(item => item.id === "bron-openbesluitvorming"); source.aliases = ["old-obv-source"];
  source.content += "<p>Permitted source detail marker</p>";
  assert.equal(readManual(compile(model), { action: "get", id: "old-obv-source" }).passage.id, source.id);
  assert.match(readManual(compile(model), { action: "get", id: "apps-openbesluitvorming" }).passage.text, /Permitted source detail marker/);
  for (const mutate of [x => { x.visibility.chapters["gekoppelde-bronnen"] = false; }, x => { x.visibility.chapters["apps-tools"] = false; }, x => { x.visibility.topics["bron-openbesluitvorming"] = false; }, x => { x.sections.find(s => s.id === "gekoppelde-bronnen").rights = ["prompts.share"]; }]) {
    const hidden = m.clone(model); mutate(hidden);
    const doc = compile(hidden, { rights: [] });
    assert.doesNotMatch(JSON.stringify(doc), /bron-openbesluitvorming|old-obv-source|Permitted source detail marker/);
    assert.throws(() => readManual(doc, { action: "get", id: "old-obv-source" }), error => error.code === "PASSAGE_NOT_FOUND");
  }
});

test("trusted active workflow snapshot shows actual enabled image/OBV and disabled TOPdesk; no private fields projected", t => {
  const root = temporary(t), filename = path.join(root, "synthetic-workflow.json");
  const native = workflow(); native.nodes.find(node => node.id === "ToolTopdeskKnowledgeSearch").disabled = true;
  native.privateCredentials = "synthetic-secret-never-project";
  fs.writeFileSync(filename, JSON.stringify([native]));
  const features = configuredFeatures({ filename, image: true, topdesk: true });
  assert.equal(features.image, true); assert.equal(features.openbesluitvorming, true); assert.equal(features.topdesk, false);
  const availability = configuredToolAvailability({ features, tools: { tools: Object.fromEntries(["calculator", "time", "nos_news", "l1_news", "holidays"].map(key => [key, true])) }, apps: { enabled: true, apps: [{ id: "versimpelaar" }, { id: "transcriptie", enabled: false }] } });
  assert.equal(availability.image, "available"); assert.equal(availability.openbesluitvorming, "available"); assert.equal(availability.topdesk, "disabled");
  assert.equal(availability.simplifier, "available"); assert.equal(availability.transcript, "disabled");
  assert.doesNotMatch(JSON.stringify(features) + JSON.stringify(compile(undefined, { toolAvailability: availability }).tools), /synthetic-secret|private-name|ToolImage|ToolTopdesk|credentials/i);
  assert.equal(configuredFeatures({ filename, image: false }).toolAvailability.image, "disabled");
  assert.equal(configuredFeatures({ filename }).toolAvailability.image, "unknown", "missing native opt-in is not disabled");
});

test("invalid/truncated/oversized/symlink/ambiguous snapshots stay unknown; explicit disabled, missing node and disconnected are distinct", t => {
  const root = temporary(t), filename = path.join(root, "workflow.json");
  for (const input of ["{", "null", "[]", JSON.stringify([workflow(), workflow()]), JSON.stringify({ active: true, nodes: [] }), JSON.stringify({ ...workflow(), active: "true" }), JSON.stringify({ ...workflow(), nodes: [{ id: "x", name: "x", disabled: "false" }] }), " ".repeat(2000001)]) {
    fs.writeFileSync(filename, input);
    assert.equal(configuredFeatures({ filename, image: true }).toolAvailability.image, "unknown");
    assert.equal(configuredFeatures({ filename, image: false }).toolAvailability.image, "disabled");
  }
  for (const mutate of [x => { x.active = false; }, x => { x.isArchived = true; }, x => { x.nodes.find(node => node.id === "ToolImageGeneration").disabled = true; }, x => { x.nodes = x.nodes.filter(node => node.id !== "ToolImageGeneration"); }, x => { x.connections["ToolImageGeneration-private-name"] = {}; }, x => { x.connections["ToolImageGeneration-private-name"].ai_tool[0][0].node = "Unrelated node"; }]) {
    const native = workflow(); mutate(native); fs.writeFileSync(filename, JSON.stringify(native));
    assert.equal(configuredFeatures({ filename, image: true }).toolAvailability.image, "disabled");
  }
  const malformed = workflow(); malformed.connections["ToolImageGeneration-private-name"].ai_tool = [null]; fs.writeFileSync(filename, JSON.stringify(malformed));
  assert.equal(configuredFeatures({ filename, image: true }).toolAvailability.image, "unknown");
  const duplicate = workflow(); duplicate.nodes.push(duplicate.nodes[0]); fs.writeFileSync(filename, JSON.stringify(duplicate));
  assert.equal(configuredFeatures({ filename, image: true }).toolAvailability.image, "unknown");
  const link = path.join(root, "link.json"); fs.symlinkSync(filename, link);
  assert.equal(configuredFeatures({ filename: link, image: true }).toolAvailability.image, "unknown");
});

test("tool/app opt-ins are strict; unknown/missing is never relabeled disabled or inferred from arbitrary config", () => {
  const features = { toolAvailability: allAvailable() };
  for (const raw of [null, {}, { tools: { calculator: "true" } }, { tools: [] }]) assert.equal(configuredToolAvailability({ features, tools: raw }).calculator, "unknown");
  assert.equal(configuredToolAvailability({ features, tools: { tools: { calculator: false } } }).calculator, "disabled");
  assert.equal(configuredToolAvailability({ features: { image: true, openbesluitvorming: true } }).image, "unknown", "legacy bool does not prove connected native tool");
  for (const apps of [null, {}, { enabled: true, apps: [{ id: "versimpelaar", enabled: "true" }] }, { enabled: true, apps: [{ id: "versimpelaar" }, { id: "versimpelaar" }] }]) assert.equal(configuredToolAvailability({ apps }).simplifier, "unknown");
  assert.equal(configuredToolAvailability({ apps: { enabled: true, apps: [] } }).simplifier, "disabled");
});

function nativeContext({ broken = false, identity = { id: "current-user", role: "CUSTOM" }, current = identity, permissions = { USE: true, CREATE: true, SHARE: false, SHARE_PUBLIC: false } } = {}) {
  let identities = 0;
  return createManualContext({ baseUrl: "http://native.invalid", minimal: true,
    readTools: () => ({ tools: { calculator: true } }), readApps: () => ({ enabled: true, apps: [] }),
    readFeatures: () => ({ image: true, openbesluitvorming: true, toolAvailability: { ...allAvailable(), topdesk: "disabled" } }),
    fetchImpl: async (url, options) => {
      assert.equal(options.headers.authorization, "Bearer verified");
      if (!url.endsWith("/api/user") && broken) throw new Error("synthetic-private-error");
      const payload = url.endsWith("/api/user") ? (++identities === 1 ? identity : current) : url.includes("/api/roles/") ? { name: "CUSTOM", permissions: { PROMPTS: permissions } } : url.endsWith("/api/files/config") ? null : { interface: {} };
      return { ok: true, text: async () => JSON.stringify(payload) };
    } });
}
const req = { get: key => key === "authorization" ? "Bearer verified" : key === "user-agent" ? "Mozilla/5.0" : undefined, body: { role: "ADMIN", toolAvailability: allAvailable() } };

test("current native identity/role establishes image and OBV without image launcher; sparse prompts and unavailable share remain unchanged", async () => {
  const trusted = await nativeContext().user(req);
  assert.equal(trusted.toolAvailability.image, "available"); assert.equal(trusted.toolAvailability.openbesluitvorming, "available");
  assert.ok(trusted.capabilities.includes("image")); assert.ok(trusted.capabilities.includes("openbesluitvorming"));
  assert.deepEqual(trusted.rights, ["prompts.use", "prompts.create", "prompts.edit"]);
  assert.deepEqual(trusted.deniedRights, ["prompts.share", "prompts.sharePublic"]);
  const doc = compile(undefined, trusted);
  assert.equal(doc.tools.find(tool => tool.id === "image").status, "available"); assert.equal(doc.tools.find(tool => tool.id === "topdesk").status, "disabled");
  assert.ok(!doc.passages.some(p => p.id === "prompt-delen" || p.id === "prompt-publiek"));
  const failed = await nativeContext({ broken: true }).user(req);
  assert.equal(failed.toolAvailability, undefined); assert.deepEqual(failed.rights, []); assert.equal(failed.deniedRights, undefined);
  assert.ok(compile(undefined, { ...failed, toolAvailability: {} }).tools.every(tool => tool.status === "unknown"));
  assert.deepEqual((await nativeContext({ permissions: {} }).user(req)).deniedRights, []);
  for (const identity of [{ id: "current-user", role: "CUSTOM", disabled: true }, { id: "current-user", role: "CUSTOM", banned: true }, { id: "current-user", role: "CUSTOM", active: false }, { id: "current-user" }]) assert.equal(await nativeContext({ identity }).user(req), null);
  for (const current of [{ id: "different", role: "CUSTOM" }, { id: "current-user", role: "ADMIN" }, { id: "current-user", role: "CUSTOM", tenantId: "changed" }, { id: "current-user", role: "CUSTOM", disabled: true }]) assert.equal(await nativeContext({ current }).user(req), null);
});

test("HTTP catalog exists only in authenticated document, never public metadata/toc/agent/admin; overrides stay pinned until explicit reset/publish", async t => {
  const root = temporary(t), store = createManualStore({ dataDir: path.join(root, "private"), publishDir: path.join(root, "public") }); store.init();
  const overrides = { enabled: true, agentEnabled: true, autoOpen: "never", profile: "generic", subtitle: "Expliciete beheerderstekst" };
  store.publish(store.save(overrides, store.adminState()));
  const trusted = await nativeContext().user(req);
  const app = express(); app.use(express.json());
  registerManualRoutes(app, { store, context: { user: async request => request.get("authorization") === "Bearer verified" ? trusted : null, agent: async () => ({ ...trusted, scope: "user" }), general: () => trusted }, token: "internal-test", isAuthenticated: request => request.get("cookie") === "admin=test", sourceStatus: { read: async () => ({}) } });
  const server = app.listen(0, "127.0.0.1"); await new Promise(resolve => server.once("listening", resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`, headers = { authorization: "Bearer verified" };
  assert.equal((await fetch(base + "/api/manual/document")).status, 401);
  const doc = await (await fetch(base + "/api/manual/document", { headers })).json(); assert.equal(doc.tools.length, CATALOG.length); assert.equal(doc.tools.find(tool => tool.id === "document_library").status, "disabled"); assert.equal(doc.subtitle, overrides.subtitle);
  assert.doesNotMatch(JSON.stringify(doc.tools), /current-user|CUSTOM|synthetic-private|ToolOpen|private-name|token|credentials/i);
  for (const route of ["config", "toc", "search?query=calculator", "get?id=tools-rekenen"]) {
    const data = await (await fetch(base + "/api/manual/" + route, { headers })).json(); assert.equal(data.tools, undefined);
  }
  const agent = await (await fetch(base + "/api/internal/manual", { method: "POST", headers: { authorization: "Bearer internal-test", "content-type": "application/json" }, body: '{"action":"toc"}' })).json(); assert.equal(agent.tools, undefined);
  assert.equal(compile(undefined, { audience: "agent" }).tools, undefined); assert.equal(compile(undefined, { preview: true, audience: "admin" }).tools, undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "public", "manual-config.json"))).tools, undefined);
  const restarted = createManualStore({ dataDir: path.join(root, "private"), publishDir: path.join(root, "public") }); restarted.init();
  assert.deepEqual(restarted.adminState().overrides, overrides);
  assert.equal(restarted.document(trusted).subtitle, overrides.subtitle);
  const pinned = { ...overrides, sections: m.clone(restarted.adminState().model.sections) }; pinned.sections[1].title = "Expliciet hoofdstuk";
  restarted.publish(restarted.save(pinned, restarted.adminState()));
  assert.equal(restarted.document(trusted).sections[1].title, "Expliciet hoofdstuk");
  const reset = restarted.reset("sections", restarted.adminState()); assert.equal(reset.model.sections[1].title, "Beschikbare tools"); assert.equal(reset.model.subtitle, overrides.subtitle);
  assert.equal(restarted.document(trusted).sections[1].title, "Expliciet hoofdstuk", "reset is draft-only until publication");
});
