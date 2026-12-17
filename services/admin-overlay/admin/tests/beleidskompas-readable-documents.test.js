"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createReadableDocuments } = require("../lib/beleidskompas/documents/readable-documents");

test("an agent may read the documents of its step and those of the chat, each with its source", async () => {
  const readableDocuments = createReadableDocuments({
    templates: { getLiveDocumentIds: async (stepId, substepId) => (stepId === "stap1" ? (substepId === "1.2" ? ["2"] : ["1", "2"]) : null) },
    documents: { caseDocumentIds: async (caseId) => (caseId === "conv-1" ? ["8"] : []) },
  });

  assert.deepEqual(await readableDocuments("stap1", "conv-1"), [
    { id: "1", source: "library" },
    { id: "2", source: "library" },
    { id: "8", source: "chat" },
  ]);
  assert.deepEqual(await readableDocuments("stap1"), [
    { id: "1", source: "library" },
    { id: "2", source: "library" },
  ]);
  // For a substep: the documents of the step that substep uses, and those of the chat.
  assert.deepEqual(await readableDocuments("stap1", "conv-1", "1.2"), [
    { id: "2", source: "library" },
    { id: "8", source: "chat" },
  ]);
  assert.equal(await readableDocuments("stap9", "conv-1"), null);
});
