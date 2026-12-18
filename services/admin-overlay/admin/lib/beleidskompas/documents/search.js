"use strict";

/**
 * Searches the documents of a step, and those of a chat, for the chunks
 * that fit a question, and gives the section around a chunk that was found.
 *
 * createDocumentSearch takes:
 * - `readableDocuments`, which tells which documents the agent of a step
 *   may read in a chat (see readable-documents.js);
 * - `documents`, the repository that searches the chunks of those
 *   documents;
 * - `settings`, which returns the settings of the admin as they are now:
 *   how many chunks a search returns, how close in meaning the best chunk
 *   of a document has to be to get a place, and how long a section may be.
 *
 * `deps` replaces the embedding model in the tests.
 */

const { HttpError } = require("../shared/errors");
const { embedQuestion } = require("./embed");

function createDocumentSearch({ readableDocuments, documents, settings }, deps = {}) {
  const { embed = embedQuestion } = deps;

  /** The chunks that fit `question` best, the best one first, from the
   *  documents of a step and, with `caseId`, from the documents the user
   *  added in that chat. `document_count` is the number of documents
   *  searched. Without documents there are no chunks. With `substepId`,
   *  only the documents of the step that substep uses are searched. */
  async function searchStep(stepId, question, caseId, substepId) {
    const text = String(question || "").trim();
    if (!text) throw new HttpError(400, "Question is required");

    const readable = await readableDocuments(stepId, caseId, substepId);
    if (!readable) throw new HttpError(404, "Step not found in the live template");
    const documentIds = readable.map((document) => document.id);
    if (!documentIds.length) return { document_count: 0, chunks: [] };

    const embedding = await embed(text);
    const { search_result_count: limit, search_min_similarity: minSimilarity } = await settings();
    const chunks = await documents.searchChunks({ question: text, embedding, documentIds, limit, minSimilarity });
    return { document_count: documentIds.length, chunks };
  }

  /** The chunks of the section of chunk `chunkId`, in reading order, when
   *  the agent of the step may read its document; otherwise none. Step,
   *  case and substep work as in searchStep. */
  async function readSection(stepId, chunkId, caseId, substepId) {
    const readable = await readableDocuments(stepId, caseId, substepId);
    if (!readable) throw new HttpError(404, "Step not found in the live template");
    const documentIds = readable.map((document) => document.id);

    const { section_max_length: maxLength } = await settings();
    return { chunks: await documents.getSection({ chunkId, documentIds, maxLength }) };
  }

  return { searchStep, readSection };
}

module.exports = { createDocumentSearch };
