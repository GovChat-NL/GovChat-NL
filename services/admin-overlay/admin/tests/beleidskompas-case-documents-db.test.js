"use strict";

// Runs against a real Postgres, like beleidskompas-db.test.js:
// `make test-beleidskompas-db`. Without the settings the test is skipped.

const test = require("node:test");
const assert = require("node:assert/strict");

const { connectionSettings, applyMigrations } = require("../db/connection");
const { createCaseRepository } = require("../lib/beleidskompas/cases/case-repository");
const { createDocumentRepository } = require("../lib/beleidskompas/documents/document-repository");
const { createDocumentIndexer } = require("../lib/beleidskompas/documents/index-documents");
const { createTemplateRepository } = require("../lib/beleidskompas/templates/template-repository");
const { createTemplateService } = require("../lib/beleidskompas/templates/template-service");

const enabled = String(process.env.BELEIDSKOMPAS_DB_TEST || "").toLowerCase() === "true" && connectionSettings().host;

test("a document a user adds in a chat belongs to that chat only", { skip: !enabled && "set BELEIDSKOMPAS_DB_TEST=true and the BELEIDSKOMPAS_DB_* settings" }, async (t) => {
  const { Pool } = require("pg");
  const schema = `case_documents_test_${process.pid}_${Date.now()}`;
  const admin = new Pool(connectionSettings());
  await admin.query(`CREATE SCHEMA ${schema}`);
  // public stays on the path for the pgvector types.
  const pool = new Pool({ ...connectionSettings(), options: `-c search_path=${schema},public` });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  await applyMigrations((sql, params) => pool.query(sql, params));

  const cases = createCaseRepository((sql, params) => pool.query(sql, params));
  const documents = createDocumentRepository(pool);
  const templates = createTemplateRepository(pool, { retention_days: 365 });
  const template = await createTemplateService({ pool, templates, documents }).importTemplate({ name: "Beleid", flow: { steps: [] } });
  await cases.ensureCase({ id: "conv-1", userId: "user-a" });
  await cases.ensureCase({ id: "conv-2", userId: "user-b" });

  const file = { filename: "nota.txt", mime_type: "text/plain", content_base64: Buffer.from("# Nota\nDe provincie verleent subsidie.").toString("base64") };
  const inChat1 = await documents.uploadDocument({ ...file, case_id: "conv-1" });
  const inChat2 = await documents.uploadDocument({ ...file, case_id: "conv-2" });
  const inLibrary = await documents.uploadDocument({ ...file, template_id: template.id });

  // The same file is a document of its own in every chat and in the library of a template.
  assert.equal(new Set([inChat1.id, inChat2.id, inLibrary.id]).size, 3);
  assert.equal((await documents.uploadDocument({ ...file, case_id: "conv-1" })).id, inChat1.id);
  assert.deepEqual((await documents.listDocuments()).map((d) => d.id), [inLibrary.id]);

  // The library routes work on library documents only: a chat document is not found there.
  await assert.rejects(documents.updateDocument(inChat1.id, { filename: "other.txt" }), { status: 404 });
  await assert.rejects(documents.getDocument(inChat1.id), { status: 404 });
  await assert.rejects(documents.requeue(inChat1.id), { status: 404 });
  await assert.rejects(documents.deleteDocument(inChat1.id), { status: 404 });
  assert.equal((await documents.updateDocument(inLibrary.id, { filename: "bibliotheek.txt" })).filename, "bibliotheek.txt");
  assert.equal((await documents.getDocument(inLibrary.id)).filename, "bibliotheek.txt");

  // Until it is indexed a document cannot be searched.
  assert.deepEqual(await documents.caseDocumentIds("conv-1"), []);
  const embed = async (chunks) => chunks.map((chunk) => ({ ...chunk, embedding: new Array(3072).fill(0.1), embeddingModel: "test" }));
  const described = [];
  const describe = async (blocks) => { described.push(blocks.length); return "Een nota over subsidie."; };
  await createDocumentIndexer(documents, { embed, describe, log: { log() {}, error() {} } }).indexPending();

  // Only the documents of a chat get a summary; the one of the library has none.
  assert.equal(described.length, 2);
  assert.deepEqual(await documents.caseDocumentIds("conv-1"), [inChat1.id]);
  assert.deepEqual((await cases.getState({ caseId: "conv-1", userId: "user-a" })).documents, [
    { id: inChat1.id, filename: "nota.txt", index_status: "ready", index_error: "", summary: "Een nota over subsidie." },
  ]);

  // A user opens the file of a library document of the live version from any
  // chat of their own, and the file of a chat document only from the chat it
  // belongs to.
  const version = await templates.saveVersion(template.id, { steps: [{ id: "stap-1", prompt: "Rol", document_ids: [inLibrary.id], substeps: [{ id: "sub-1", prompt: "Werk uit" }] }] });
  await assert.rejects(documents.getCaseFile({ caseId: "conv-1", userId: "user-a", documentId: inLibrary.id }), { status: 404 });
  await templates.deployVersion(template.id, version.id, async () => {});
  assert.equal((await documents.getCaseFile({ caseId: "conv-1", userId: "user-a", documentId: inLibrary.id })).filename, "bibliotheek.txt");
  assert.equal((await documents.getCaseFile({ caseId: "conv-1", userId: "user-a", documentId: inChat1.id })).content.toString(), "# Nota\nDe provincie verleent subsidie.");
  await assert.rejects(documents.getCaseFile({ caseId: "conv-1", userId: "user-a", documentId: inChat2.id }), { status: 404 });
  await assert.rejects(documents.getCaseFile({ caseId: "conv-1", userId: "user-b", documentId: inChat1.id }), { status: 404 });
  await assert.rejects(documents.getCaseFile({ caseId: "conv-2", userId: "user-b", documentId: inChat1.id }), { status: 404 });

  // Another user cannot remove it; the owner can, and its chunks go with it.
  await assert.rejects(documents.deleteCaseDocument({ caseId: "conv-1", userId: "user-b", documentId: inChat1.id }), { status: 404 });
  await assert.rejects(documents.deleteCaseDocument({ caseId: "conv-2", userId: "user-b", documentId: inChat1.id }), { status: 404 });
  await documents.deleteCaseDocument({ caseId: "conv-1", userId: "user-a", documentId: inChat1.id });
  assert.deepEqual(await documents.caseDocumentIds("conv-1"), []);
  assert.deepEqual((await cases.getState({ caseId: "conv-1", userId: "user-a" })).documents, []);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM document_chunks WHERE document_id = $1", [inChat1.id])).rows[0].n, 0);
  assert.deepEqual(await documents.caseDocumentIds("conv-2"), [inChat2.id]);
});
