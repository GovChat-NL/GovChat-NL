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
    searchChunks: async (args) => { searched.push(args.documentIds); return [{ document_id: args.documentIds[0] }]; },
  };
  const readableDocuments = createReadableDocuments({ templates, documents });
  const search = createDocumentSearch({ readableDocuments, documents }, { embed: async () => [0.1] });

  assert.equal((await search.searchStep("stap1", "Welke rol?", "conv-1")).document_count, 3);
  assert.equal((await search.searchStep("stap1", "Welke rol?", "conv-2")).document_count, 2);
  assert.equal((await search.searchStep("stap1", "Welke rol?")).document_count, 2);
  // For a substep, only the documents that substep uses.
  assert.equal((await search.searchStep("stap1", "Welke rol?", undefined, "1.2")).document_count, 1);
  assert.equal((await search.searchStep("stap2", "Welke rol?", "conv-1")).document_count, 1);
  assert.deepEqual(searched, [["1", "2", "8"], ["1", "2"], ["1", "2"], ["2"], ["8"]]);

  // Nothing to search in, an unknown step and an empty question.
  assert.deepEqual(await search.searchStep("stap2", "Welke rol?"), { document_count: 0, chunks: [] });
  await assert.rejects(search.searchStep("stap9", "Welke rol?"), { status: 404 });
  await assert.rejects(search.searchStep("stap1", "  "), { status: 400 });
});
