"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { connectionSettings, applyMigrations, listMigrations } = require("../db/connection");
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
  // Migration 0013 puts a seed template live, its prompts in their own table; the tests below start from an empty database.
  const { rows: [seeded] } = await pool.query("SELECT v.snapshot->'steps'->0->'substeps'->0 AS substep, (SELECT count(*) FROM prompts WHERE version_id = v.id)::int AS prompts FROM live JOIN template_versions v ON v.id = live.version_id");
  assert.ok(seeded.prompts > 0 && Number.isInteger(seeded.substep.prompt_id) && !("prompt" in seeded.substep));
  // Migration 0018 gives every step of the seed its factsheet prompt, in the order of the steps.
  const { rows: factsheets } = await pool.query("SELECT step->>'id' AS id, p.text FROM live JOIN template_versions v ON v.id = live.version_id CROSS JOIN jsonb_array_elements(v.snapshot->'steps') WITH ORDINALITY e(step, nr) JOIN prompts p ON p.id = (step->>'factsheet_prompt_id')::int ORDER BY nr");
  assert.deepEqual(factsheets.map((f) => [f.id, f.text.match(/^### \d\.1 .*$/m)?.[0]]), [["stap1", "### 1.1 Wat is het probleem?"], ["stap2", "### 2.1 Bepalen rol van de Provincie"], ["stap3", "### 3.1 Voorlopige richting sturingswijze en mogelijke instrumenten"], ["stap4", "### 4.1 Wijze van sturing"]]);
  await pool.query("DELETE FROM live; DELETE FROM prompts; DELETE FROM template_versions; DELETE FROM templates");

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

  let first, second, document, copy, saved;
  const upload = async (templateId, filename, text) => (await (await global.fetch(`/api/beleidskompas/templates/${templateId}/documents`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, mime_type: "text/markdown", content_base64: Buffer.from(text).toString("base64") }),
  })).json()).document;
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
    const uploaded = await global.fetch(`/api/beleidskompas/templates/${first.id}/documents`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: "visie.md", mime_type: "text/markdown", content_base64: content.toString("base64") }),
    });
    assert.equal(uploaded.status, 201);
    document = (await uploaded.json()).document;
    assert.deepEqual([(await api.listDocuments(first.id))[0].preview_text, document.template_id], [content.toString(), first.id]);
    assert.deepEqual((await api.updateDocument(document.id, { tags: [" visie ", "visie", "", "provincie"] })).document.tags, ["visie", "provincie"]);
    const flow = { title: "Edited", steps: [{ id: "one", prompt: "Rol", document_ids: [document.id], tools: ["document_search", "instrument_info"], substeps: [{ id: "all", prompt: "Werk uit" }, { id: "none", prompt: "Werk uit", document_ids: [], tools: ["document_search"] }] }] };
    saved = (await api.saveVersion(first.id, flow, "An edit", NO_KOFFER)).version;
    assert.equal(saved.version, 2);
    second = await api.saveAsNewTemplate("Second template", flow, first.id);
    [copy] = await api.listDocuments(second.id);
    assert.deepEqual([copy.filename, copy.tags, copy.index_status], ["visie.md", ["visie", "provincie"], "pending"], "the new template gets its own copy, which is indexed again");
    assert.deepEqual(second.versions[0].snapshot.steps[0].document_ids, [copy.id], "and ticks the copy");
    assert.deepEqual(second.versions[0].snapshot.steps[0].substeps.map((sub) => sub.document_ids), [undefined, []], "a substep keeps its choice");
    repository = createTemplateRepository(pool, { retention_days: 365 }); // Fresh instance, no browser/in-memory state.
    const state = (await api.getState()).state;
    assert.equal(state.templates.length, 2);
    assert.equal(state.templates.find((tpl) => tpl.id === first.id).versions[0].snapshot.title, "Edited");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM version_documents")).rows[0].n, 2);
    assert.equal(published, null, "saving never publishes");
    assert.deepEqual((await api.updateDocument(document.id, { filename: "renamed.md" })).document.tags, ["visie", "provincie"], "a rename keeps the tags");
    const download = await global.fetch(api.downloadUrl(document.id));
    assert.equal(await download.text(), content.toString());
  });

  await t.test("concurrent saves receive distinct sequential version numbers", async () => {
    const results = await Promise.all([api.saveVersion(first.id, defaultFlow(), "A", NO_KOFFER), api.saveVersion(first.id, defaultFlow(), "B", NO_KOFFER)]);
    assert.deepEqual(results.map((r) => r.version.version).sort(), [3, 4]);
    const before = (await pool.query("SELECT count(*)::int AS n FROM templates")).rows[0].n;
    await assert.rejects(api.importState({ name: "Invalid document", flow: { steps: [] }, documents: [{ id: "1", filename: "a.exe", content_base64: "" }] }), /Alleen bestanden/);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM templates")).rows[0].n, before, "failed creation rolls back the template too");
    await assert.rejects(api.saveVersion(first.id, { steps: [{ id: "one", document_ids: ["999999"] }] }, undefined, NO_KOFFER), /niet in de documentenbibliotheek van dit template/);
    await assert.rejects(api.saveVersion(first.id, { steps: [{ id: "one", document_ids: [copy.id] }] }, undefined, NO_KOFFER), /niet in de documentenbibliotheek van dit template/, "a version ticks only documents of its own template");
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
    const noRole = (await api.saveVersion(first.id, { steps: [{ id: "one", prompt: " ", substeps: [{ id: "s", prompt: "Werk uit" }] }] }, "No role", NO_KOFFER)).version;
    await assert.rejects(api.deployVersion(first, noRole.id), /Er zijn stappen zonder instructies/);
    assert.equal(published, null, "a refused deploy publishes nothing");
    await api.deployVersion(first, saved.id);
    assert.equal(published.title, "Edited");
    assert.equal((await api.getState()).state.templates.find((tpl) => tpl.id === first.id).live_version_id, saved.id);
    await api.deployVersion(second, second.versions[0].id);
    const state = (await api.getState()).state;
    assert.equal(state.templates.filter((tpl) => tpl.live_version_id).length, 1);
    assert.equal(state.templates.find((tpl) => tpl.id === first.id).live_version_id, null);
    assert.deepEqual(await repository.getLiveDocumentIds("one"), [copy.id]);
    // A substep uses the documents of its step, or its own choice of them.
    assert.deepEqual(await repository.getLiveDocumentIds("one", "all"), [copy.id]);
    assert.deepEqual(await repository.getLiveDocumentIds("one", "none"), []);
    assert.equal(await repository.getLiveDocumentIds("two"), null);
    // A substep has the tools of its step, or its own choice of them.
    assert.equal(await repository.liveToolAllowed("one", "all", "instrument_info"), true);
    assert.equal(await repository.liveToolAllowed("one", undefined, "instrument_info"), true);
    assert.equal(await repository.liveToolAllowed("one", "none", "instrument_info"), false);
    assert.equal(await repository.liveToolAllowed("one", "none", "document_search"), true);
    assert.equal(await repository.liveToolAllowed("one", "all", "instrument_score"), false);
    assert.equal(await repository.liveToolAllowed("two", undefined, "document_search"), false);
    await assert.rejects(api.deleteDocument(copy.id), /live versie van Second template \(v1\)/);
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
    assert.deepEqual(exported.documents.map((doc) => doc.tags), [["visie", "provincie"]], "the export holds the tags");
    const [importedDoc] = await api.listDocuments(imported.id);
    assert.deepEqual([imported.versions[0].snapshot.steps[0].document_ids, importedDoc.tags], [[importedDoc.id], ["visie", "provincie"]], "an import gets its own copy");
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

  await t.test("deleting a template removes it, its versions and the documents of its library with their chunks, but keeps other documents, cases and feedback", async () => {
    await assert.rejects(api.deleteTemplate(second.id), /live template kan niet worden verwijderd/);
    assert.ok((await api.getState()).state.templates.some((tpl) => tpl.id === second.id), "a refused delete removes nothing");
    await assert.rejects(api.deleteTemplate("999999"), /Template niet gevonden/);
    const own = await upload(first.id, "own.md", "# Only first");
    await documentRepository.saveChunks(own.id, [{ number: 1, heading: "", text: "Only first", location: "", page: null, embedding: Array(3072).fill(0.5), embeddingModel: "test-model" }], INDEX_VERSION);
    await api.saveVersion(first.id, { title: "Own", steps: [{ id: "one", document_ids: [own.id] }] }, "Own document", NO_KOFFER);
    await pool.query("INSERT INTO cases (id, user_id) VALUES ('conv-1', 'user-1')");
    await pool.query("INSERT INTO answer_feedback (rating, version_id) VALUES ('up', $1)", [saved.id]);
    const versionIds = (await pool.query("SELECT id FROM template_versions WHERE template_id = $1", [first.id])).rows.map((r) => r.id);
    await api.deleteTemplate(first.id);
    assert.ok(!(await api.getState()).state.templates.some((tpl) => tpl.id === first.id));
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM template_versions WHERE template_id = $1", [first.id])).rows[0].n, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM version_documents WHERE version_id = ANY($1)", [versionIds])).rows[0].n, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM documents WHERE id = ANY($1)", [[own.id, document.id]])).rows[0].n, 0, "its documents are gone");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM document_chunks WHERE document_id = $1", [own.id])).rows[0].n, 0, "and their chunks");
    assert.ok((await api.listDocuments(second.id)).some((doc) => doc.id === copy.id), "the documents of another template stay");
    assert.equal((await pool.query("SELECT user_id FROM cases WHERE id = 'conv-1'")).rows[0].user_id, "user-1");
    assert.equal((await pool.query("SELECT rating FROM answer_feedback WHERE version_id = $1", [saved.id])).rows[0].rating, "up");
  });

  await t.test("a document outside the live version can be deleted, and a version that used it cannot go live", async () => {
    const third = await api.saveAsNewTemplate("Third template", { title: "Third", steps: [] });
    const old = await upload(third.id, "old.md", "# Not live");
    const version = (await api.saveVersion(third.id, { title: "Third", steps: [{ id: "one", prompt: "Rol", document_ids: [old.id], substeps: [{ id: "all", prompt: "Werk uit" }] }] }, undefined, NO_KOFFER)).version;
    await api.deleteDocument(old.id);
    const { templates } = (await api.getState()).state;
    assert.deepEqual(templates.find((t) => t.id === third.id).versions.find((v) => v.id === version.id).deleted_documents.map((d) => d.filename), ["old.md"], "the version gets the badge");
    assert.equal((await api.listDocuments(third.id)).find((doc) => doc.id === old.id).available, false, "the name stays, marked unavailable");
    assert.equal((await pool.query("SELECT octet_length(content) AS n FROM documents WHERE id = $1", [old.id])).rows[0].n, 0);
    await assert.rejects(api.deployVersion(third, version.id), /verwijst naar een verwijderd document/);
    const exported = await (await global.fetch(api.exportUrl(third.id, version.id))).json();
    assert.deepEqual([exported.documents, exported.flow.steps[0].document_ids], [[], []], "export leaves the deleted document out");
    const back = await upload(third.id, "old.md", "# Not live");
    assert.deepEqual([back.id, back.available], [old.id, true], "uploading the same file brings it back");
    assert.equal(back.index_status, "pending", "a restored document is indexed again");
    assert.ok(new Date(back.uploaded_at) > new Date(old.uploaded_at), "a restored document is dated anew");
    assert.equal((await pool.query("SELECT octet_length(content) AS n FROM documents WHERE id = $1", [old.id])).rows[0].n, 10, "its file is back");
    await api.deployVersion(third, version.id); // Its version can go live again.
  });

  await t.test("an uploaded document is stored in chunks, and keeps them when indexing it again fails", async () => {
    const text = "# Doel\n\nEerste alinea.\n\n# Aanpak\n\nTweede alinea.";
    const kader = await upload(second.id, "kader.md", text);
    assert.equal(kader.index_status, "pending");
    const listed = async () => (await api.listDocuments(second.id)).find((d) => d.id === kader.id);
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
    await api.saveVersion(second.id, { title: "Fourth", steps: [{ id: "one", document_ids: [kader.id] }] }, undefined, NO_KOFFER); // Second is no longer live.
    await api.deleteDocument(kader.id);
    assert.deepEqual(await chunks(), [], "a delete removes the chunks, also when the row stays");
  });

  await t.test("a version keeps its prompts in their own table and gives them back inline", async () => {
    const flow = { rules: "Regel.", steps: [{ id: "one", document_ids: [], prompt: "Rol", factsheet_prompt: "Kort.", substeps: [{ id: "s", prompt: "Werk uit", answer_format: "### Kop" }] }] };
    const saved = await api.saveAsNewTemplate("Prompts", flow);
    const versionId = saved.versions[0].id;
    const { rows: [row] } = await pool.query("SELECT snapshot FROM template_versions WHERE id = $1", [versionId]);
    assert.deepEqual([row.snapshot.rules, row.snapshot.steps[0].prompt, row.snapshot.steps[0].substeps[0].answer_format], [undefined, undefined, undefined]);
    const { rows } = await pool.query("SELECT text FROM prompts WHERE version_id = $1", [versionId]);
    assert.deepEqual(rows.map((r) => r.text).sort(), ["### Kop", "Kort.", "Regel.", "Rol", "Werk uit"]);
    // The steps come back with the tools of a step without a choice (flow-tools.js).
    const withTools = { ...flow, steps: flow.steps.map((step) => ({ ...step, tools: ["document_search"] })) };
    assert.deepEqual((await api.getState()).state.templates.find((tpl) => tpl.id === saved.id).versions[0].snapshot, withTools);
  });
});

test("the migration to one library per template gives every template the documents its versions tick", { skip: !enabled && "requires test PostgreSQL" }, async (t) => {
  const { Pool } = require("pg");
  const schema = `template_documents_test_${process.pid}_${Date.now()}`;
  const admin = new Pool(connectionSettings());
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ ...connectionSettings(), options: `-c search_path=${schema},public`, max: 1 });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  const query = (sql, params) => pool.query(sql, params); // max 1: every statement on the same connection.
  const migrations = listMigrations();
  await applyMigrations(query, migrations.filter((m) => m.name < "0013"));

  // Both templates tick shared.md, only B ticks the deleted one, and no version ticks loose.md.
  const { rows: [a, b] } = await pool.query("INSERT INTO templates (name) VALUES ('A'), ('B') RETURNING id");
  const { rows: [shared, deleted] } = await pool.query(`INSERT INTO documents (sha256, filename, content_type, size, content, available, index_status)
    VALUES ('1', 'shared.md', 'text/markdown', 1, 'x', true, 'ready'), ('2', 'deleted.md', 'text/markdown', 0, '', false, 'ready'), ('3', 'loose.md', 'text/markdown', 1, 'x', true, 'ready') RETURNING id::text`);
  const version = async (templateId, ids) => {
    const snapshot = { steps: [{ id: "one", document_ids: ids, substeps: [{ id: "all" }, { id: "own", document_ids: [ids[0]] }] }] };
    const { rows: [v] } = await pool.query("INSERT INTO template_versions (template_id, version, snapshot) VALUES ($1, 1, $2) RETURNING id", [templateId, snapshot]);
    for (const id of ids) await pool.query("INSERT INTO version_documents (version_id, document_id) VALUES ($1, $2)", [v.id, id]);
    return v.id;
  };
  await version(a.id, [shared.id]);
  const versionOfB = await version(b.id, [shared.id, deleted.id]);
  await applyMigrations(query, migrations);

  const documents = (await pool.query("SELECT id::text, template_id, filename, index_status FROM documents ORDER BY id")).rows;
  assert.deepEqual(documents.map((d) => [d.filename, d.template_id]), [["shared.md", a.id], ["deleted.md", b.id], ["shared.md", b.id]], "loose.md is gone");
  const copy = documents[2];
  assert.equal(copy.index_status, "pending", "the copy is indexed again");
  const { rows: [{ snapshot }] } = await pool.query("SELECT snapshot FROM template_versions WHERE id = $1", [versionOfB]);
  assert.deepEqual(snapshot.steps[0].document_ids, [copy.id, deleted.id]);
  assert.deepEqual(snapshot.steps[0].substeps.map((sub) => sub.document_ids), [undefined, [copy.id]]);
  assert.deepEqual((await pool.query("SELECT document_id::text FROM version_documents WHERE version_id = $1 ORDER BY document_id", [versionOfB])).rows.map((r) => r.document_id), [deleted.id, copy.id]);
  await assert.rejects(pool.query("INSERT INTO documents (sha256, filename, content_type, size, content) VALUES ('4', 'x.md', 'text/markdown', 1, 'x')"), /documents_template_or_case/, "a library document needs a template");
});
