"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createReadableDocuments } = require("../lib/beleidskompas/documents/readable-documents");
const { createDocumentSearch } = require("../lib/beleidskompas/documents/search");

test("a search looks in the documents of the step and in those of the chat it is asked for", async () => {
  const searched = [];
  const templates = { getLiveDocumentIds: async (stepId, substepId) => (substepId === "1.2" ? ["2"] : { stap1: ["1", "2"], stap2: [] }[stepId] || null) };
  const documents = {
    caseDocumentIds: async (caseId) => (caseId === "conv-1" ? ["8"] : []),
    searchChunks: async (args) => { searched.push(args); return [{ document_id: args.documentIds[0] }]; },
  };
  const readableDocuments = createReadableDocuments({ templates, documents });
  const settings = async () => ({ search_result_count: 5, search_min_similarity: 0.3 });
  const search = createDocumentSearch({ readableDocuments, documents, settings }, { embed: async () => [0.1] });

  assert.equal((await search.searchStep("stap1", "Welke rol?", "conv-1")).document_count, 3);
  assert.equal((await search.searchStep("stap1", "Welke rol?", "conv-2")).document_count, 2);
  assert.equal((await search.searchStep("stap1", "Welke rol?")).document_count, 2);
  // For a substep, only the documents that substep uses.
  assert.equal((await search.searchStep("stap1", "Welke rol?", undefined, "1.2")).document_count, 1);
  assert.equal((await search.searchStep("stap2", "Welke rol?", "conv-1")).document_count, 1);
  assert.deepEqual(searched.map((args) => args.documentIds), [["1", "2", "8"], ["1", "2"], ["1", "2"], ["2"], ["8"]]);
  // The size of the result and the bar for a document come from the settings.
  assert.ok(searched.every((args) => args.limit === 5 && args.minSimilarity === 0.3));

  // Nothing to search in, an unknown step and an empty question.
  assert.deepEqual(await search.searchStep("stap2", "Welke rol?"), { document_count: 0, chunks: [] });
  await assert.rejects(search.searchStep("stap9", "Welke rol?"), { status: 404 });
  await assert.rejects(search.searchStep("stap1", "  "), { status: 400 });
});

test("the section of a chunk is looked up only in the documents the step may read, up to the length in the settings", async () => {
  const looked = [];
  const templates = { getLiveDocumentIds: async (stepId) => ({ stap1: ["1", "2"] }[stepId] || null) };
  const documents = {
    caseDocumentIds: async (caseId) => (caseId === "conv-1" ? ["8"] : []),
    getSection: async (args) => { looked.push(args); return [{ id: args.chunkId }]; },
  };
  const readableDocuments = createReadableDocuments({ templates, documents });
  const search = createDocumentSearch({ readableDocuments, documents, settings: async () => ({ section_max_length: 4000 }) });

  assert.deepEqual(await search.readSection("stap1", "412", "conv-1"), { chunks: [{ id: "412" }] });
  assert.deepEqual(looked, [{ chunkId: "412", documentIds: ["1", "2", "8"], maxLength: 4000 }]);
  await assert.rejects(search.readSection("stap9", "412"), { status: 404 });
});
