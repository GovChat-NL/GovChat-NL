"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createDocumentIndexer, INDEX_VERSION } = require("../lib/beleidskompas/documents/index-documents");

test("at the start the documents of an older index version wait again, and the chunks are stored with their section", async () => {
  const done = [];
  const saved = [];
  const waiting = ["7"];
  const repository = {
    requeueInterrupted: async () => { done.push("interrupted"); },
    requeueOutdated: async (indexVersion) => { done.push(`outdated before ${indexVersion}`); },
    takePending: async () => waiting.shift() ?? null,
    getFile: async () => ({ filename: "kader.md", content: Buffer.from("# Doel\n\nEerste alinea.\n\n# Aanpak\n\nTweede alinea."), case_id: null }),
    saveChunks: async (documentId, chunks, indexVersion) => { saved.push({ documentId, chunks, indexVersion }); },
    markFailed: async (documentId, reason) => { throw new Error(reason); },
  };
  // Stands in for the embedding model.
  const embed = async (chunks) => chunks.map((chunk) => ({ ...chunk, embedding: [0.5], embeddingModel: "test-model" }));

  await createDocumentIndexer(repository, { embed, log: { log() {}, error() {} } }).start();

  assert.equal(INDEX_VERSION, 2);
  assert.deepEqual(done, ["interrupted", "outdated before 2"]);
  assert.deepEqual(saved.map(({ documentId, indexVersion }) => [documentId, indexVersion]), [["7", 2]]);
  assert.deepEqual(saved[0].chunks.map(({ number, section, heading }) => ({ number, section, heading })), [
    { number: 1, section: 1, heading: "Doel" },
    { number: 2, section: 2, heading: "Aanpak" },
  ]);
});
