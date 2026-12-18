"use strict";

/**
 * Makes the uploaded documents searchable, in the background.
 *
 * A document waits with the status "pending". The indexer looks for waiting
 * documents every few seconds, so nothing has to tell it that a document
 * came in. It takes them one by one: it reads the text, cuts it into
 * chunks, asks for their embeddings and stores them. While it works the
 * status is "indexing", after that "ready", or "failed" with the reason in
 * index_error.
 *
 * The chunks of a document are replaced only when all of this went well, so
 * a document that fails keeps the chunks it had. At the start the indexer
 * also lets every document wait whose chunks an older version of the
 * indexing made.
 */

const { extractText } = require("./extract");
const { chunkBlocks } = require("./chunk");
const { embedChunks } = require("./embed");
const { summarize } = require("./summarize");

const LOOK_EVERY_MS = 5000;

// Raise this number when the same document would get other chunks than
// before: when the text is read, cut or embedded in another way. Every
// chunk keeps the number it was made with, so the chunks show which
// documents have to be indexed again. Version 2 cuts a document into
// paragraphs within sections.
const INDEX_VERSION = 2;

/** `repository` is the document repository. `deps` replaces the embedding model, the
 *  chat model and the log in the tests. */
function createDocumentIndexer(repository, deps = {}) {
  const { embed = embedChunks, describe = summarize, log = console } = deps;

  async function indexDocument(documentId) {
    try {
      const file = await repository.getFile(documentId);
      // Deleted since it was taken.
      if (!file) return;

      const blocks = await extractText(file);
      const chunks = await embed(chunkBlocks(blocks));
      // A document of headings only has text, but nothing to search in.
      if (!chunks.length) throw new Error("Geen tekst gevonden in dit document");

      // A document a user added in a chat gets a summary, which the agents
      // read to know what is in it. The documents of the library have none.
      if (file.case_id) await repository.saveSummary(documentId, await describe(blocks));
      await repository.saveChunks(documentId, chunks, INDEX_VERSION);
      log.log(`[govchat-admin] Beleidskompas document ${documentId} indexed (${chunks.length} chunks)`);
    } catch (err) {
      await repository.markFailed(documentId, err.message);
      log.error(`[govchat-admin] Beleidskompas document ${documentId} could not be indexed: ${err.message}`);
    }
  }

  let running = false;

  /** Indexes the waiting documents, one at a time. */
  async function indexPending() {
    if (running) return;
    running = true;
    try {
      let documentId = await repository.takePending();
      while (documentId !== null) {
        await indexDocument(documentId);
        documentId = await repository.takePending();
      }
    } catch (err) {
      log.error(`[govchat-admin] Beleidskompas documents could not be indexed: ${err.message}`);
    } finally {
      running = false;
    }
  }

  /** Starts looking for waiting documents, now and every few seconds. */
  async function start() {
    try {
      await repository.requeueInterrupted();
      await repository.requeueOutdated(INDEX_VERSION);
    } catch (err) {
      log.error(`[govchat-admin] Beleidskompas documents could not be indexed: ${err.message}`);
    }
    await indexPending();
    // unref, so the timer does not keep the process from stopping.
    setInterval(indexPending, LOOK_EVERY_MS).unref();
  }

  return { indexPending, start };
}

module.exports = { createDocumentIndexer, INDEX_VERSION };
