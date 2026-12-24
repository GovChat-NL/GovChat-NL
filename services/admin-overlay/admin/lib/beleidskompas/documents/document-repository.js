"use strict";

/**
 * The documents in the database: those of the document library of a
 * template (`template_id`), and those a user added in a chat, which belong
 * to that case (`case_id`). The functions come in five groups:
 * - the library itself: listing, uploading, renaming, tagging, downloading
 *   and deleting a document;
 * - indexing: which document waits, its file, its chunks and its
 *   index_status;
 * - searching: the chunks of given documents that fit a question best;
 * - citing: the chunks of given documents that have a given id;
 * - the documents of a case: which are ready to search, removing one, and
 *   the file of a document a user opens from the case.
 *
 * createDocumentRepository takes the pg pool of the Beleidskompas database.
 */

const { documents: sql } = require("../../../db/queries");
const crypto = require("crypto");
const path = require("path");
const { UPLOAD_FORMATS } = require("./extract");
const { HttpError } = require("../shared/errors");
const { isId, requireId } = require("../shared/ids");
const { inTransaction } = require("../shared/transaction");
const { normalizeTags } = require("../shared/tags");

// How many chunks each of the two searches of searchChunks hands to the
// ranking. A chunk outside both lists cannot be found.
const CANDIDATES_PER_SEARCH = 20;

// Decides how much a high place in a list counts when the two lists of
// searchChunks are merged. With a low number the first places count far
// more than the rest, with a high number all places count about the same.
// 60 is the usual value.
const RANK_CONSTANT = 60;

/** An embedding as pgvector reads it: "[0.1,0.2]". */
function toVector(embedding) {
  return `[${embedding.join(",")}]`;
}

/** Postgres refuses text with a NUL character, which a PDF can hold. */
function withoutNul(text) {
  return text.replaceAll("\u0000", "");
}

function createDocumentRepository(pool) {
  /** The documents of the library of a template, or of every library without `templateId`. */
  async function listDocuments(templateId) {
    return (await pool.query(sql.listLibrary, [templateId ? requireId(templateId) : null])).rows;
  }

  /** Stores a file, or returns the document that already holds the same
   *  file. With `doc.case_id` the document belongs to that case, with
   *  `doc.template_id` to the library of that template. A deleted document
   *  with that file comes back.
   *  Pass `db`, a client inside a transaction, only when the document
   *  has to be part of that transaction. */
  async function uploadDocument(doc, db = pool) {
    const filename = String(doc.filename || "").trim();
    if (!filename) throw new HttpError(400, "Bestandsnaam is verplicht");
    if (!UPLOAD_FORMATS.includes(path.extname(filename).slice(1).toLowerCase())) {
      throw new HttpError(400, `Alleen bestanden van het type ${UPLOAD_FORMATS.map((format) => `.${format}`).join(", ")} kunnen worden geüpload`);
    }
    const content = Buffer.from(String(doc.content_base64 || ""), "base64");
    const mime = String(doc.mime_type || "application/octet-stream");
    // A file name that ends in .md or .txt, in capitals or not.
    const isText = mime.startsWith("text/") || /\.(md|txt)$/i.test(filename);
    const preview = isText ? content.toString("utf8").slice(0, 4000) : "";
    return (await db.query(
      sql.upload,
      [crypto.createHash("sha256").update(content).digest("hex"), filename, mime, content.length, preview, content, doc.case_id || null, doc.template_id ? requireId(doc.template_id) : null, normalizeTags(doc.tags)],
    )).rows[0];
  }

  /** Renames a document of the library, or gives it other tags. A field
   *  that is left out stays as it is. */
  async function updateDocument(documentId, { filename, tags }) {
    if (filename !== undefined && !String(filename).trim()) throw new HttpError(400, "Bestandsnaam is verplicht");
    const { rows } = await pool.query(
      sql.updateMetadata,
      [requireId(documentId), filename === undefined ? null : String(filename).trim(), tags === undefined ? null : normalizeTags(tags)],
    );
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
    return rows[0];
  }

  /** The documents of the library of a template that are not deleted,
   *  each with its file in `content`. */
  async function listFiles(templateId) {
    return (await pool.query(sql.listFiles, [requireId(templateId)])).rows;
  }

  /** A document of the library with its file in `content`. */
  async function getDocument(documentId) {
    const { rows } = await pool.query(sql.getDocument, [requireId(documentId)]);
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
    return rows[0];
  }

  /** Deletes the file and chunks of a document that the live version does
   *  not use. The row stays, with available false, so versions keep its name. */
  async function deleteDocument(documentId) {
    const id = requireId(documentId);
    return inTransaction(pool, async (db) => {
      await db.query(sql.lockLive); // A deploy cannot make it live meanwhile.
      const { rows: [live] } = await db.query(sql.getLiveVersion, [id]);
      if (live) throw new HttpError(409, `Document zit in de live versie van ${live.name} (v${live.version}) en kan niet worden verwijderd`);
      const result = await db.query(sql.markUnavailable, [id]);
      if (!result.rows[0]) throw new HttpError(404, "Document niet gevonden");
      await db.query(sql.deleteChunks, [id]);
      return result.rows[0].template_id;
    });
  }

  /** A document that was being indexed when the service stopped waits again. */
  async function requeueInterrupted() {
    await pool.query(sql.requeueInterrupted);
  }

  /** Marks the next waiting document as indexing and returns its id, or
   *  null when none is waiting. */
  async function takePending() {
    const { rows } = await pool.query(sql.takePending);
    return rows.length ? rows[0].id : null;
  }

  /** `{ filename, content, case_id }` of a document, or null when it no longer exists. */
  async function getFile(documentId) {
    const { rows } = await pool.query(sql.getFile, [documentId]);
    return rows[0] || null;
  }

  /** Puts `chunks` in the place of the chunks the document had and marks
   *  the document as ready, in one transaction. `indexVersion` is the
   *  version of the indexing that made the chunks. */
  async function saveChunks(documentId, chunks, indexVersion) {
    await inTransaction(pool, async (db) => {
      // Locks the row, so a delete runs before or after, and its chunks never come back.
      if (!(await db.query(sql.lockAvailable, [documentId])).rows[0]) return;
      await db.query(sql.deleteChunks, [documentId]);
      for (const chunk of chunks) {
        await db.query(
          sql.insertChunk,
          [
            documentId,
            chunk.number,
            withoutNul(chunk.heading),
            withoutNul(chunk.text),
            chunk.location,
            chunk.page,
            toVector(chunk.embedding),
            chunk.embeddingModel,
            indexVersion,
          ],
        );
      }
      await db.query(sql.setIndexStatus, [documentId, "ready", ""]);
    });
  }

  async function saveSummary(documentId, summary) {
    await pool.query(sql.saveSummary, [documentId, withoutNul(summary)]);
  }

  async function markFailed(documentId, reason) {
    await pool.query(sql.setIndexStatus, [documentId, "failed", reason]);
  }

  /** Lets a document wait again, so it is indexed once more. */
  async function requeue(documentId) {
    const { rows } = await pool.query(sql.requeue, [requireId(documentId)]);
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
  }

  /**
   * The `limit` chunks of `documentIds` that fit `question` best, the best
   * one first. `embedding` is the embedding of the question.
   *
   * It searches twice: by meaning, on the distance between the embedding
   * of the question and that of a chunk, and by words, on the Dutch words
   * of the question that a chunk holds. A chunk scores 1 / (60 + its place)
   * in each list it is in, and the sum is its `score` (reciprocal rank
   * fusion), so a chunk that both searches find comes before a chunk that
   * one of them finds.
   *
   * `similarity` says how close the chunk is to the question in meaning,
   * from 1 (the same) down to -1.
   */
  async function searchChunks({ question, embedding, documentIds, limit }) {
    if (!documentIds.length) return [];

    return inTransaction(pool, async (db) => {
      // Makes the index on the embeddings go on, nearest chunk first,
      // until it has found enough chunks of documentIds. The index holds
      // no document ids: without this setting it would stop after its 40
      // nearest chunks of the whole table, whatever document they are of.
      await db.query(sql.setIterativeScan);
      const { rows } = await db.query(
        sql.searchChunks,
        [toVector(embedding), question, documentIds.map(requireId), CANDIDATES_PER_SEARCH, RANK_CONSTANT, limit],
      );
      return rows;
    });
  }

  /**
   * Looks up chunks by id. Returns the chunks whose id is in `chunkIds` and
   * whose document is in `documentIds`, each with the file name of its
   * document.
   *
   * - A chunk of another document is never returned, also when its id is in
   *   `chunkIds`. The ids come from an agent, and an agent can write the id
   *   of a chunk it was not allowed to read.
   * - An id that is not a whole number above zero is skipped.
   */
  async function getChunks({ chunkIds, documentIds }) {
    const ids = chunkIds.filter(isId);
    if (!ids.length || !documentIds.length) return [];

    const { rows } = await pool.query(sql.getChunks, [ids, documentIds.map(requireId)]);
    return rows;
  }

  /** The ids of the documents of a case that are ready to search. */
  async function caseDocumentIds(caseId) {
    const { rows } = await pool.query(sql.readyCaseDocumentIds, [String(caseId)]);
    return rows.map((row) => row.id);
  }

  /** Removes a document from a case of `userId`, with its chunks. */
  async function deleteCaseDocument({ caseId, userId, documentId }) {
    const { rows } = await pool.query(sql.deleteCaseDocument, [requireId(documentId), String(caseId), String(userId)]);
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
  }

  /** A document with its file in `content`, as a user opens it from case
   *  `caseId`. The case has to be of `userId`, and the document of that
   *  case or a library document of the live version. */
  async function getCaseFile({ caseId, userId, documentId }) {
    const { rows } = await pool.query(sql.getCaseFile, [requireId(documentId), String(caseId), String(userId)]);
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
    return rows[0];
  }

  return {
    listDocuments, uploadDocument, updateDocument, listFiles, getDocument, deleteDocument,
    requeueInterrupted, takePending, getFile, saveChunks, saveSummary, markFailed, requeue, searchChunks, getChunks,
    caseDocumentIds, deleteCaseDocument, getCaseFile,
  };
}

module.exports = { createDocumentRepository };
