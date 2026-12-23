"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { connectionSettings, applyMigrations } = require("../db/connection");
const { createTemplateRepository } = require("../lib/beleidskompas/templates/template-repository");
const { createInstrumentRepository } = require("../lib/beleidskompas/instruments/instrument-repository");
const { createTemplateService } = require("../lib/beleidskompas/templates/template-service");
const { createDocumentRepository } = require("../lib/beleidskompas/documents/document-repository");
const { createDocumentIndexer, INDEX_VERSION } = require("../lib/beleidskompas/documents/index-documents");
const documentRoutes = require("../lib/beleidskompas/documents/document-routes");
const { mount } = require("../lib/beleidskompas/templates/template-routes");

const NO_KOFFER = { instruments: [], image_ids: [] }; // A version is always saved with its instrumentenkoffer.
const enabled = process.env.BELEIDSKOMPAS_DB_TEST === "true" && connectionSettings().host;

test("admin template API persists UI actions in PostgreSQL", { skip: !enabled && "requires test PostgreSQL" }, async (t) => {
  const { Pool } = require("pg");
  const express = require("express");
  const schema = `templates_test_${process.pid}_${Date.now()}`;
  const admin = new Pool(connectionSettings());
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ ...connectionSettings(), options: `-c search_path=${schema},public`, max: 5 });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  const client = await pool.connect();
  try { await applyMigrations((sql, params) => client.query(sql, params)); } finally { client.release(); }

  let repository = createTemplateRepository(pool, { retention_days: 365 });
  let failPublication = false;
  let published = null;
  const app = express();
  app.use(express.json());
  const defaultFlow = () => ({ title: "Default", steps: [] });
  const requireAuth = (req, res, next) => req.headers["x-test-admin"] === "yes" ? next() : res.sendStatus(401);
  const documentRepository = createDocumentRepository(pool);
  documentRoutes.mount(app, { requireAuth, getRepository: () => documentRepository });
  mount(app, {
    requireAuth,
    getRepository: () => repository,
    getService: () => createTemplateService({ pool, templates: repository, documents: documentRepository, instruments: createInstrumentRepository(pool) }),
    normalizeFlow: (flow) => structuredClone(flow), defaultFlow,
    publishLive: async (flow) => {
      if (failPublication) throw new Error("publication unavailable");
      published = flow;
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  // Exercise the same ES module used by the browser, against the real HTTP API.
  global.fetch = (url, options = {}) => originalFetch(`${base}${url}`, {
    ...options, headers: { ...options.headers, "x-test-admin": "yes" },
  });
  const source = fs.readFileSync(path.join(__dirname, "../views/beleidskompas-admin/api.js"), "utf8");
  const api = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

  await t.test("admin authentication and database availability are enforced", async () => {
    assert.equal((await originalFetch(`${base}/api/beleidskompas/state`)).status, 401);
    const ready = repository;
    repository = null;
    await assert.rejects(api.getState(), /database is niet beschikbaar/);
    repository = ready;
  });

  let first, second, document, saved;
  await t.test("empty database supports first template creation without deploying it", async () => {
    assert.deepEqual((await api.getState()).state.templates, []);
    first = await api.saveAsNewTemplate("First template", defaultFlow());
    assert.equal(first.versions[0].version, 1);
    assert.equal(first.live_version_id, null);
    assert.equal((await api.getState()).state.live, null);
    assert.equal((await pool.query("SELECT name FROM templates")).rows[0].name, "First template");
    await assert.rejects(api.saveAsNewTemplate(" ", defaultFlow()), /Naam van het template is verplicht/);
    await assert.rejects(api.saveAsNewTemplate("Twice", { steps: [{ id: "stap1", substeps: [{ id: "1.1" }, { id: "1.1" }] }] }), /meer dan één keer gebruikt/);
    await assert.rejects(api.saveAsNewTemplate("No id", { steps: [{ id: "stap1", substeps: [{ title: "x" }] }] }), /heeft een id nodig/);
  });

  await t.test("documents, saved versions and copies persist independently", async () => {
    const content = Buffer.from("# Gebiedsvisie — één provincie", "utf8");
    // uploadDocument reads FileReader in the browser; test that same route with its wire payload.
    const uploaded = await global.fetch("/api/beleidskompas/documents", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "visie.md", mime_type: "text/markdown", content_base64: content.toString("base64") }),
    });
    assert.equal(uploaded.status, 201);
    document = (await uploaded.json()).document;
    assert.equal((await api.listDocuments())[0].preview_text, content.toString());
    const flow = { title: "Edited", steps: [{ id: "one", document_ids: [document.id], tools: ["document_search", "instrument_info"], substeps: [{ id: "all", prompt: "Werk uit" }, { id: "none", prompt: "Werk uit", document_ids: [], tools: ["document_search"] }] }] };
    saved = (await api.saveVersion(first.id, flow, "An edit", NO_KOFFER)).version;
    assert.equal(saved.version, 2);
    second = await api.saveAsNewTemplate("Second template", flow);
    repository = createTemplateRepository(pool, { retention_days: 365 }); // Fresh instance, no browser/in-memory state.
    const state = (await api.getState()).state;
    assert.equal(state.templates.length, 2);
    assert.equal(state.templates.find((tpl) => tpl.id === first.id).versions[0].snapshot.title, "Edited");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM version_documents")).rows[0].n, 2);
    assert.equal(published, null, "saving never publishes");
    await api.updateDocument(document.id, { filename: "renamed.md" });
    const download = await global.fetch(api.downloadUrl(document.id));
    assert.equal(await download.text(), content.toString());
  });

  await t.test("concurrent saves receive distinct sequential version numbers", async () => {
    const results = await Promise.all([api.saveVersion(first.id, defaultFlow(), "A", NO_KOFFER), api.saveVersion(first.id, defaultFlow(), "B", NO_KOFFER)]);
    assert.deepEqual(results.map((r) => r.version.version).sort(), [3, 4]);
    const before = (await pool.query("SELECT count(*)::int AS n FROM templates")).rows[0].n;
    await assert.rejects(api.saveAsNewTemplate("Invalid document", { steps: [{ document_ids: ["999999"] }] }), /bestaat niet meer/);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM templates")).rows[0].n, before, "failed creation rolls back the template too");
  });

  await t.test("saving a version without the instruments and images of the version is refused", async () => {
    const count = async () => (await pool.query("SELECT count(*)::int AS n FROM template_versions WHERE template_id = $1", [first.id])).rows[0].n;
    const before = await count();
    for (const koffer of [undefined, { instruments: [] }, { image_ids: [] }]) {
      await assert.rejects(api.saveVersion(first.id, defaultFlow(), "Zonder koffer", koffer), /vereist de instrumenten en afbeeldingen van de versie/);
    }
    assert.equal(await count(), before);
  });

  await t.test("deploy validates ownership and leaves exactly one global live version", async () => {
    await assert.rejects(api.deployVersion(second, saved.id), /niet gevonden voor dit template/);
    await assert.rejects(api.deployVersion(first, first.versions[0].id), /geen stappen/);
    const bare = (await api.saveVersion(first.id, { steps: [{ id: "one", substeps: [{ id: "s" }] }, { id: "two", substeps: [] }] }, "No substeps", NO_KOFFER)).version; // saving is allowed at this stage, deployment is not
    await assert.rejects(api.deployVersion(first, bare.id), /zonder deelstappen/);
    // A version stored without tools is read with the tools the default template gives its step, here document_search only.
    assert.deepEqual(bare.snapshot.steps.map((step) => step.tools), [["document_search"], ["document_search"]]);
    await assert.rejects(api.saveVersion(first.id, { steps: [{ id: "one", tools: ["nope"], substeps: [{ id: "s" }] }] }, "Onbekende tool", NO_KOFFER), /Onbekende tool "nope"/);
    const noPrompt = (await api.saveVersion(first.id, { steps: [{ id: "one", substeps: [{ id: "s", prompt: "Werk uit" }, { id: "t", prompt: " " }] }] }, "No instructions", NO_KOFFER)).version;
    await assert.rejects(api.deployVersion(first, noPrompt.id), /deelstappen zonder instructies/);
    assert.equal(published, null, "a refused deploy publishes nothing");
    await api.deployVersion(first, saved.id);
    assert.equal(published.title, "Edited");
    assert.equal((await api.getState()).state.templates.find((tpl) => tpl.id === first.id).live_version_id, saved.id);
    await api.deployVersion(second, second.versions[0].id);
    const state = (await api.getState()).state;
    assert.equal(state.templates.filter((tpl) => tpl.live_version_id).length, 1);
    assert.equal(state.templates.find((tpl) => tpl.id === first.id).live_version_id, null);
    assert.deepEqual(await repository.getLiveDocumentIds("one"), [document.id]);
    // A substep uses the documents of its step, or its own choice of them.
    assert.deepEqual(await repository.getLiveDocumentIds("one", "all"), [document.id]);
    assert.deepEqual(await repository.getLiveDocumentIds("one", "none"), []);
    assert.equal(await repository.getLiveDocumentIds("two"), null);
    // A substep has the tools of its step, or its own choice of them.
    assert.equal(await repository.liveToolAllowed("one", "all", "instrument_info"), true);
    assert.equal(await repository.liveToolAllowed("one", undefined, "instrument_info"), true);
    assert.equal(await repository.liveToolAllowed("one", "none", "instrument_info"), false);
    assert.equal(await repository.liveToolAllowed("one", "none", "document_search"), true);
    assert.equal(await repository.liveToolAllowed("one", "all", "instrument_score"), false);
    assert.equal(await repository.liveToolAllowed("two", undefined, "document_search"), false);
    await assert.rejects(api.deleteDocument(document.id), /live versie van Second template \(v1\)/);
    failPublication = true;
    const errorLog = console.error;
    console.error = () => {};
    try { await assert.rejects(api.deployVersion(first, saved.id), /Template request failed/); }
    finally { console.error = errorLog; failPublication = false; }
    assert.equal((await api.getState()).state.templates.find((tpl) => tpl.id === second.id).live_version_id, second.versions[0].id);
  });

  await t.test("export/import creates a persistent copy with documents; settings survive reload", async () => {
    const exported = await (await global.fetch(api.exportUrl(second.id, second.versions[0].id))).json();
    assert.equal(exported.documents.length, 1);
    const older = await (await global.fetch(api.exportUrl(first.id, saved.id))).json(); // v2 of 4, not the newest
    assert.deepEqual([older.flow.title, older.documents.length], ["Edited", 1]);
    assert.equal((await global.fetch(api.exportUrl(second.id, saved.id))).status, 404); // version of another template
    const imported = (await api.importState({ ...exported, name: "Imported" })).template;
    assert.equal(imported.live_version_id, null);
    assert.equal(imported.versions[0].snapshot.steps[0].document_ids[0], document.id);
    assert.equal((await api.importState({ ...exported, name: "Imported" })).template.name, "Imported (2)", "a taken name gets a number");
    assert.equal((await api.saveAsNewTemplate("Imported", defaultFlow())).name, "Imported (3)", "the first free number, also from Opslaan als nieuw template");
    await api.saveSettings({ retention_days: 30 });
    repository = createTemplateRepository(pool, { retention_days: 365 });
    assert.equal((await api.getState()).state.settings.retention_days, 30);
    const current = repository;
    repository = { getState: async () => { throw new Error("private database password"); } };
    const errorLog = console.error;
    console.error = () => {};
    try {
      const response = await global.fetch("/api/beleidskompas/state");
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: "Template request failed" });
    } finally { repository = current; console.error = errorLog; }
  });

  await t.test("deleting a template removes it and its versions, but keeps its documents, cases and feedback", async () => {
    await assert.rejects(api.deleteTemplate(second.id), /live template kan niet worden verwijderd/);
    assert.ok((await api.getState()).state.templates.some((tpl) => tpl.id === second.id), "a refused delete removes nothing");
    await assert.rejects(api.deleteTemplate("999999"), /Template niet gevonden/);
    const own = await (await global.fetch("/api/beleidskompas/documents", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "own.md", mime_type: "text/markdown", content_base64: Buffer.from("# Only first").toString("base64") }),
    })).json();
    await api.saveVersion(first.id, { title: "Own", steps: [{ id: "one", document_ids: [own.document.id] }] }, "Own document", NO_KOFFER);
    await pool.query("INSERT INTO cases (id, user_id) VALUES ('conv-1', 'user-1')");
    await pool.query("INSERT INTO answer_feedback (rating, version_id) VALUES ('up', $1)", [saved.id]);
    const versionIds = (await pool.query("SELECT id FROM template_versions WHERE template_id = $1", [first.id])).rows.map((r) => r.id);
    await api.deleteTemplate(first.id);
    assert.ok(!(await api.getState()).state.templates.some((tpl) => tpl.id === first.id));
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM template_versions WHERE template_id = $1", [first.id])).rows[0].n, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM version_documents WHERE version_id = ANY($1)", [versionIds])).rows[0].n, 0);
    assert.ok((await api.listDocuments()).some((doc) => doc.id === own.document.id), "a document only the deleted template used stays in the library");
    await api.deleteDocument(own.document.id); // No version links it anymore.
    assert.equal((await pool.query("SELECT user_id FROM cases WHERE id = 'conv-1'")).rows[0].user_id, "user-1");
    assert.equal((await pool.query("SELECT rating FROM answer_feedback WHERE version_id = $1", [saved.id])).rows[0].rating, "up");
  });

  await t.test("a document outside the live version can be deleted, and a version that used it cannot go live", async () => {
    const old = await (await global.fetch("/api/beleidskompas/documents", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "old.md", mime_type: "text/markdown", content_base64: Buffer.from("# Not live").toString("base64") }),
    })).json();
    const third = await api.saveAsNewTemplate("Third template", { title: "Third", steps: [{ id: "one", document_ids: [old.document.id], substeps: [{ id: "all", prompt: "Werk uit" }] }] });
    await api.deleteDocument(old.document.id);
    assert.ok(api.ticksDeletedDocument(third.versions[0], await api.listDocuments()), "the version gets the badge");
    assert.equal((await api.listDocuments()).find((doc) => doc.id === old.document.id).available, false, "the name stays, marked unavailable");
    assert.equal((await pool.query("SELECT octet_length(content) AS n FROM documents WHERE id = $1", [old.document.id])).rows[0].n, 0);
    await assert.rejects(api.deployVersion(third, third.versions[0].id), /verwijst naar een verwijderd document/);
    const exported = await (await global.fetch(api.exportUrl(third.id, third.versions[0].id))).json();
    assert.deepEqual([exported.documents, exported.flow.steps[0].document_ids], [[], []], "export leaves the deleted document out");
    const back = await (await global.fetch("/api/beleidskompas/documents", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "old.md", mime_type: "text/markdown", content_base64: Buffer.from("# Not live").toString("base64") }),
    })).json();
    assert.deepEqual([back.document.id, back.document.available], [old.document.id, true], "uploading the same file brings it back");
    assert.equal(back.document.index_status, "pending", "a restored document is indexed again");
    assert.ok(new Date(back.document.uploaded_at) > new Date(old.document.uploaded_at), "a restored document is dated anew");
    assert.equal((await pool.query("SELECT octet_length(content) AS n FROM documents WHERE id = $1", [old.document.id])).rows[0].n, 10, "its file is back");
    await api.deployVersion(third, third.versions[0].id); // Its version can go live again.
  });

  await t.test("an uploaded document is stored in chunks, and keeps them when indexing it again fails", async () => {
    const text = "# Doel\n\nEerste alinea.\n\n# Aanpak\n\nTweede alinea.";
    const uploaded = await global.fetch("/api/beleidskompas/documents", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "kader.md", mime_type: "text/markdown", content_base64: Buffer.from(text).toString("base64") }),
    });
    const kader = (await uploaded.json()).document;
    assert.equal(kader.index_status, "pending");
    const listed = async () => (await api.listDocuments()).find((d) => d.id === kader.id);
    const chunks = async () => (await pool.query(
      "SELECT chunk_number, heading, text, embedding_model, index_version FROM document_chunks WHERE document_id = $1 ORDER BY chunk_number", [kader.id],
    )).rows;
    const silent = { log() {}, error() {} };

    // Stands in for the embedding model.
    const embed = async (list) => list.map((chunk) => ({ ...chunk, embedding: Array(3072).fill(0.5), embeddingModel: "test-model" }));
    await createDocumentIndexer(documentRepository, { embed, log: silent }).indexPending();
    assert.equal((await listed()).index_status, "ready");
    const stored = [
      { chunk_number: 1, heading: "Doel", text: "Eerste alinea.", embedding_model: "test-model", index_version: INDEX_VERSION },
      { chunk_number: 2, heading: "Aanpak", text: "Tweede alinea.", embedding_model: "test-model", index_version: INDEX_VERSION },
    ];
    assert.deepEqual(await chunks(), stored);

    await api.reindexDocument(kader.id);
    assert.equal((await listed()).index_status, "pending");
    const failing = async () => { throw new Error("model unavailable"); };
    await createDocumentIndexer(documentRepository, { embed: failing, log: silent }).indexPending();
    assert.deepEqual(await listed().then((d) => [d.index_status, d.index_error]), ["failed", "model unavailable"]);
    assert.deepEqual(await chunks(), stored);
    await api.saveAsNewTemplate("Fourth template", { title: "Fourth", steps: [{ id: "one", document_ids: [kader.id] }] });
    await api.deleteDocument(kader.id);
    assert.deepEqual(await chunks(), [], "a delete removes the chunks, also when the row stays");
  });
});
