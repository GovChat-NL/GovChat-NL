"use strict";

/**
 * Tells which documents the agent of a step may read in a chat.
 *
 * The search and the citations both ask here. So an agent can only cite a
 * document the search was allowed to look in.
 *
 * createReadableDocuments takes two repositories:
 * - `templates` tells which documents a step has in the live template;
 * - `documents` tells which documents a chat has.
 */

function createReadableDocuments({ templates, documents }) {
  /**
   * The documents the agent of step `stepId` may read in case `caseId`,
   * each as `{ id, source }`.
   *
   * - `source` is "library" for a document of the step, and "chat" for a
   *   document the user added in the case.
   * - Without `caseId` only the documents of the step are returned.
   * - With `substepId` only the documents of the step that substep uses.
   * - Returns null when the live template has no step `stepId`.
   */
  return async function readableDocuments(stepId, caseId, substepId) {
    const stepDocumentIds = await templates.getLiveDocumentIds(stepId, substepId);
    if (!stepDocumentIds) return null;
    const caseDocumentIds = caseId ? await documents.caseDocumentIds(caseId) : [];

    return [
      ...stepDocumentIds.map((id) => ({ id, source: "library" })),
      ...caseDocumentIds.map((id) => ({ id, source: "chat" })),
    ];
  };
}

module.exports = { createReadableDocuments };
