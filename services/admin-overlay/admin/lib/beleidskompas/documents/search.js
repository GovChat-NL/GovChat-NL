"use strict";

/**
 * Searches the documents of a step, and those of a chat, for the chunks
 * that fit a question.
 *
 * createDocumentSearch takes two repositories:
 * - `templates` tells which documents a step has in the live template;
 * - `documents` tells which documents a chat has, and searches the chunks
 *   of the documents of the step and of the chat.
 *
 * `deps` replaces the embedding model in the tests.
 */

const { HttpError } = require("../shared/errors");
const { embedQuestion } = require("./embed");

// How many chunks a search returns, the best ones first. This number is
// known as top k.
const TOP_K = 8;

function createDocumentSearch({ templates, documents }, deps = {}) {
  const { embed = embedQuestion } = deps;

  /** The chunks that fit `question` best, the best one first, from the
   *  documents of a step and, with `caseId`, from the documents the user
   *  added in that chat. `document_count` is the number of documents
   *  searched. Without documents there are no chunks. */
  async function searchStep(stepId, question, caseId) {
    const text = String(question || "").trim();
    if (!text) throw new HttpError(400, "Question is required");

    const stepDocumentIds = await templates.getLiveDocumentIds(stepId);
    if (!stepDocumentIds) throw new HttpError(404, "Step not found in the live template");
    const documentIds = [...stepDocumentIds, ...(caseId ? await documents.caseDocumentIds(caseId) : [])];
    if (!documentIds.length) return { document_count: 0, chunks: [] };

    const embedding = await embed(text);
    const chunks = await documents.searchChunks({ question: text, embedding, documentIds, limit: TOP_K });
    return { document_count: documentIds.length, chunks };
  }

  return { searchStep };
}

module.exports = { createDocumentSearch };
