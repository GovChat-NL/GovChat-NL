"use strict";

/**
 * Turns the references an agent wrote in a text into citations.
 *
 * The agent of a step writes behind what it takes from a chunk the id of
 * the chunk and the piece it took (see references.js). storeCitations stores a
 * citation for every reference and puts a marker with the number of the
 * citation in its place, like [^3].
 *
 * A citation belongs to a case, not to one text. An agent reads the earlier
 * reports of the case, and when it copies a sentence with its marker, the
 * marker still points to the same citation.
 *
 * createCitationService takes:
 * - `readableDocuments`, which tells which documents the agent of a step
 *   may read in a chat (see ../documents/readable-documents.js);
 * - `documents`, the repository that gives the chunks of those documents;
 * - `citations`, the repository that stores the citations of a case.
 */

const { readReferences, findQuote } = require("./references");

// A marker with the space before it: " [^3]". The space goes when the
// marker goes.
const MARKER = /\s*\[\^(\d+)\]/g;

/** The numbers of the markers in `text`, each number once. */
function markerNumbers(text) {
  return [...new Set([...text.matchAll(MARKER)].map((match) => Number(match[1])))];
}

function createCitationService({ readableDocuments, documents, citations }) {
  /** `text` without the markers that do not point to a citation of the
   *  case. An agent can make up a marker. */
  async function withoutUnknownMarkers(caseId, text) {
    const known = await citations.getCitations(caseId, markerNumbers(text));
    const knownNumbers = new Set(known.map((citation) => citation.number));
    return text.replace(MARKER, (marker, number) => (knownNumbers.has(Number(number)) ? marker : ""));
  }

  /**
   * Stores a citation for every reference in `text` and returns
   * `{ text, citations }`: the text with a marker in place of every
   * reference, which is the text to store and to show, and the citations
   * its markers point to.
   *
   * - A reference the agent wrote stays only when its chunk comes from a
   *   document the agent of step `stepId` may read in the case. Every other
   *   reference is removed.
   * - The citations the case already has are not touched.
   * - The same quote from the same chunk gets the same number, also when
   *   an earlier text of the case already cited it.
   * - When the quote is not found in the chunk, the citation has
   *   `quote_range: null` and still holds the chunk.
   * - A marker that was in `text` already stays when the case has a
   *   citation with that number.
   *
   * The case `caseId` has to exist.
   */
  async function storeCitations({ caseId, stepId, substepId, text }) {
    const written = await withoutUnknownMarkers(caseId, String(text || ""));
    const references = readReferences(written);

    let chunks = [];
    const sourceByDocumentId = new Map();
    if (references.length) {
      const readable = (await readableDocuments(stepId, caseId, substepId)) || [];
      for (const document of readable) sourceByDocumentId.set(document.id, document.source);
      chunks = await documents.getChunks({ chunkIds: references.map((reference) => reference.chunkId), documentIds: [...sourceByDocumentId.keys()] });
    }

    // Builds the text again from front to back. For every reference: first
    // the text before the reference as the agent wrote it, then the marker
    // of its citation.
    //
    // `readUntil` is how far the text of the agent has been handled, which
    // is where the previous reference ended. So every piece of the text is
    // taken over once.
    let cited = "";
    let readUntil = 0;

    for (const reference of references) {
      cited += written.slice(readUntil, reference.start);
      readUntil = reference.end;

      const chunk = chunks.find((candidate) => candidate.id === reference.chunkId);
      if (!chunk) {
        // The space before the reference goes with it.
        cited = cited.trimEnd();
        continue;
      }

      const number = await citations.addCitation(caseId, {
        source: sourceByDocumentId.get(chunk.document_id),
        document_id: chunk.document_id,
        filename: chunk.filename,
        heading: chunk.heading,
        location: chunk.location,
        page: chunk.page,
        text: chunk.text,
        quote_range: findQuote(chunk.text, reference.quote),
      });
      cited += `[^${number}]`;
    }
    cited += written.slice(readUntil);

    return { text: cited, citations: await citations.getCitations(caseId, markerNumbers(cited)) };
  }

  return { storeCitations };
}

module.exports = { createCitationService };
