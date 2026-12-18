"use strict";

// Runs against a real Postgres, like beleidskompas-db.test.js:
// `make test-beleidskompas-db`. Without the settings the test is skipped.

const test = require("node:test");
const assert = require("node:assert/strict");

const { connectionSettings, applyMigrations } = require("../db/connection");
const { createDocumentRepository } = require("../lib/beleidskompas/documents/document-repository");
const { createReadableDocuments } = require("../lib/beleidskompas/documents/readable-documents");
const { INDEX_VERSION } = require("../lib/beleidskompas/documents/index-documents");
const { createCitationRepository } = require("../lib/beleidskompas/citations/citation-repository");
const { createCitationService } = require("../lib/beleidskompas/citations/citation-service");

const enabled = String(process.env.BELEIDSKOMPAS_DB_TEST || "").toLowerCase() === "true" && connectionSettings().host;

// A chunk is stored with an embedding of 3072 numbers. Which numbers does
// not matter here.
const EMBEDDING = [1, ...new Array(3071).fill(0)];

const KADER_TEXT = "De provincie weegt\ndit per geval af. Gemeenten worden betrokken.";

test("storeCitations", { skip: !enabled && "set BELEIDSKOMPAS_DB_TEST=true and the BELEIDSKOMPAS_DB_* settings" }, async (t) => {
  const { Pool } = require("pg");
  const schema = `citations_test_${process.pid}_${Date.now()}`;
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

  const documents = createDocumentRepository(pool);
  const { rows: [template] } = await pool.query("INSERT INTO templates (name) VALUES ('Test') RETURNING id");

  async function ensureCase(caseId) {
    await pool.query(`INSERT INTO ${schema}.cases (id, user_id) VALUES ($1, 'user-1') ON CONFLICT DO NOTHING`, [caseId]);
  }

  /** Stores a document with one chunk. Returns the document and the id of
   *  the chunk as a search gives it, which is the id an agent gets. With
   *  `caseId` the document is one a user added in that case, without it one
   *  of the library of a template. */
  async function documentWithChunk(filename, text, caseId) {
    if (caseId) await ensureCase(caseId);
    const document = await documents.uploadDocument({ filename, content_base64: Buffer.from(filename).toString("base64"), case_id: caseId, template_id: caseId ? null : template.id });
    await documents.saveChunks(document.id, [{ number: 1, section: 1, heading: "Belang", text, location: "pagina 3", page: 3, embedding: EMBEDDING, embeddingModel: "test" }], INDEX_VERSION);
    const [found] = await documents.searchChunks({ question: "belang", embedding: EMBEDDING, documentIds: [document.id], limit: 1, minSimilarity: 0.4 });
    return { document, chunkId: found.id };
  }

  const kader = await documentWithChunk("kader.pdf", KADER_TEXT);
  const inChat = await documentWithChunk("notitie.pdf", "De gebruiker wil een fietspad.", "case-chat");
  const inOtherChat = await documentWithChunk("other.pdf", "Dit is van iemand anders.", "case-of-someone-else");

  const citationRepository = createCitationRepository(pool);
  const readableDocuments = createReadableDocuments({ templates: { getLiveDocumentIds: async () => [kader.document.id] }, documents });
  const service = createCitationService({ readableDocuments, documents, citations: citationRepository });

  /** Runs storeCitations for a case that is made here. Every test has a
   *  case of its own, so its numbers start at 1. */
  async function storeCitationsIn(caseId, text) {
    await ensureCase(caseId);
    return service.storeCitations({ caseId, stepId: "stap1", text });
  }

  await t.test("a reference to a chunk of the step becomes a marker and a citation, and the same quote gets the same number", async () => {
    const reference = `[${kader.chunkId}: "De provincie weegt dit per geval af."]`;
    const { text, citations } = await storeCitationsIn("case-reference", `Het hangt van het geval af ${reference}, zoals gezegd ${reference}.`);

    assert.equal(text, "Het hangt van het geval af [^1], zoals gezegd [^1].");
    assert.equal(citations.length, 1);

    const { quote_range: quoteRange, ...citation } = citations[0];
    assert.deepEqual(citation, { number: 1, source: "library", document_id: kader.document.id, filename: "kader.pdf", heading: "Belang", location: "pagina 3", page: 3, text: KADER_TEXT });
    assert.equal(KADER_TEXT.slice(quoteRange.start, quoteRange.end), "De provincie weegt\ndit per geval af.");
  });

  await t.test("a quote that is not in the chunk gives a citation without the place of the quote", async () => {
    const { text, citations } = await storeCitationsIn("case-quote", `Gemeenten doen mee [${kader.chunkId}: "Gemeenten worden altijd betrokken."].`);

    assert.equal(text, "Gemeenten doen mee [^1].");
    assert.equal(citations[0].text, KADER_TEXT);
    assert.equal(citations[0].quote_range, null);
  });

  await t.test("a reference to a chunk of a document of the chat becomes a citation with the source chat", async () => {
    const { text, citations } = await storeCitationsIn("case-chat", `Er is een wens [${inChat.chunkId}: "De gebruiker wil een fietspad."].`);

    assert.equal(text, "Er is een wens [^1].");
    assert.deepEqual(citations.map(({ source, filename }) => ({ source, filename })), [{ source: "chat", filename: "notitie.pdf" }]);
  });

  await t.test("a reference to a chunk of a document of another chat is removed", async () => {
    const cited = await storeCitationsIn("case-chat", `Dit mag de agent niet lezen [${inOtherChat.chunkId}: "Dit is van iemand anders."].`);

    assert.deepEqual(cited, { text: "Dit mag de agent niet lezen.", citations: [] });
  });

  await t.test("a marker stays in a later text of the case, and is removed in a text of another case", async () => {
    await storeCitationsIn("case-marker", `Het hangt van het geval af [${kader.chunkId}: "De provincie weegt dit per geval af."].`);

    const later = await storeCitationsIn("case-marker", "Zoals het rapport zegt [^1].");
    assert.equal(later.text, "Zoals het rapport zegt [^1].");
    assert.deepEqual(later.citations.map((citation) => citation.number), [1]);
    assert.deepEqual(await citationRepository.listCitations({ caseId: "case-marker", userId: "user-1" }), later.citations);
    assert.deepEqual(await citationRepository.listCitations({ caseId: "case-marker", userId: "user-2" }), []);

    const elsewhere = await storeCitationsIn("case-elsewhere", "Zoals het rapport zegt [^1].");
    assert.deepEqual(elsewhere, { text: "Zoals het rapport zegt.", citations: [] });
  });
});
