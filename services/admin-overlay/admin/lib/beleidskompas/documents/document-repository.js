"use strict";

/**
 * The documents in the database: those of the document library of a
 * template (`template_id`), and those a user added in a chat, which belong
 * to that case (`case_id`). The functions come in five groups:
 * - the library itself: listing, uploading, renaming, tagging, downloading
 *   and deleting a document;
 * - indexing: which document waits, its file, its chunks and its
 *   index_status;
 * - searching: the chunks of given documents that fit a question best,
 *   and the section around one of them;
 * - citing: the chunks of given documents that have a given id;
 * - the documents of a case: which are ready to search, removing one, and
 *   the file of a document a user opens from the case.
 *
 * createDocumentRepository takes the pg pool of the Beleidskompas database.
 */

const crypto = require("crypto");
const path = require("path");
const { UPLOAD_FORMATS } = require("./extract");
const { HttpError } = require("../shared/errors");
const { isId, requireId } = require("../shared/ids");
const { inTransaction } = require("../shared/transaction");
const { normalizeTags } = require("../shared/tags");

const documentColumns = "id::text, template_id::text, filename, content_type AS mime_type, size AS size_bytes, preview_text, tags, index_status, index_error, available, created_at AS uploaded_at";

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
    return (await pool.query(
      `SELECT ${documentColumns} FROM documents WHERE case_id IS NULL AND ($1::int IS NULL OR template_id = $1) ORDER BY created_at DESC, id DESC`,
      [templateId ? requireId(templateId) : null],
    )).rows;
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
      `INSERT INTO documents (sha256, filename, content_type, size, preview_text, content, case_id, template_id, tags) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (sha256, case_id, template_id) DO UPDATE SET available = true,
         filename = CASE WHEN documents.available THEN documents.filename ELSE EXCLUDED.filename END,
         content_type = CASE WHEN documents.available THEN documents.content_type ELSE EXCLUDED.content_type END,
         content = CASE WHEN documents.available THEN documents.content ELSE EXCLUDED.content END,
         preview_text = CASE WHEN documents.available THEN documents.preview_text ELSE EXCLUDED.preview_text END,
         index_status = CASE WHEN documents.available THEN documents.index_status ELSE 'pending' END,
         created_at = CASE WHEN documents.available THEN documents.created_at ELSE now() END
       RETURNING ${documentColumns}`,
      [crypto.createHash("sha256").update(content).digest("hex"), filename, mime, content.length, preview, content, doc.case_id || null, doc.template_id ? requireId(doc.template_id) : null, normalizeTags(doc.tags)],
    )).rows[0];
  }

  /** Renames a document of the library, or gives it other tags. A field
   *  that is left out stays as it is. */
  async function updateDocument(documentId, { filename, tags }) {
    if (filename !== undefined && !String(filename).trim()) throw new HttpError(400, "Bestandsnaam is verplicht");
    const { rows } = await pool.query(
      `UPDATE documents SET filename = COALESCE($2, filename), tags = COALESCE($3, tags) WHERE id = $1 AND case_id IS NULL AND available RETURNING ${documentColumns}`,
      [requireId(documentId), filename === undefined ? null : String(filename).trim(), tags === undefined ? null : normalizeTags(tags)],
    );
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
    return rows[0];
  }

  /** The documents of the library of a template that are not deleted,
   *  each with its file in `content`. */
  async function listFiles(templateId) {
    return (await pool.query(`SELECT ${documentColumns}, content FROM documents WHERE template_id = $1 AND available ORDER BY id`, [requireId(templateId)])).rows;
  }

  /** A document of the library with its file in `content`. */
  async function getDocument(documentId) {
    const { rows } = await pool.query(`SELECT ${documentColumns}, content FROM documents WHERE id = $1 AND case_id IS NULL AND available`, [requireId(documentId)]);
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
    return rows[0];
  }

  /** Deletes the file and chunks of a document that the live version does
   *  not use. The row stays, with available false, so versions keep its name. */
  async function deleteDocument(documentId) {
    const id = requireId(documentId);
    return inTransaction(pool, async (db) => {
      await db.query("LOCK TABLE live IN SHARE MODE"); // A deploy cannot make it live meanwhile.
      const { rows: [live] } = await db.query(
        `SELECT t.name, v.version FROM live
         JOIN version_documents vd ON vd.version_id = live.version_id AND vd.document_id = $1
         JOIN template_versions v ON v.id = live.version_id
         JOIN templates t ON t.id = live.template_id`,
        [id],
      );
      if (live) throw new HttpError(409, `Document zit in de live versie van ${live.name} (v${live.version}) en kan niet worden verwijderd`);
      const result = await db.query("UPDATE documents SET available = false, content = '', preview_text = '' WHERE id = $1 AND case_id IS NULL AND available RETURNING template_id", [id]);
      if (!result.rows[0]) throw new HttpError(404, "Document niet gevonden");
      await db.query("DELETE FROM document_chunks WHERE document_id = $1", [id]);
      return result.rows[0].template_id;
    });
  }

  /** A document that was being indexed when the service stopped waits again. */
  async function requeueInterrupted() {
    await pool.query("UPDATE documents SET index_status = 'pending' WHERE index_status = 'indexing'");
  }

  /** A document whose chunks were made by an older version of the indexing
   *  than `indexVersion` waits again, so it gets the chunks of this version.
   *  Its old chunks stay searchable until saveChunks replaces them. A
   *  document that failed is left alone. */
  async function requeueOutdated(indexVersion) {
    await pool.query(
      `UPDATE documents d SET index_status = 'pending'
       WHERE index_status = 'ready' AND available
         AND EXISTS (SELECT 1 FROM document_chunks c WHERE c.document_id = d.id AND c.index_version < $1)`,
      [indexVersion],
    );
  }

  /** Marks the next waiting document as indexing and returns its id, or
   *  null when none is waiting. */
  async function takePending() {
    const { rows } = await pool.query(
      `UPDATE documents SET index_status = 'indexing', index_error = ''
       WHERE id = (SELECT id FROM documents WHERE index_status = 'pending' AND available ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id`,
    );
    return rows.length ? rows[0].id : null;
  }

  /** `{ filename, content, case_id }` of a document, or null when it no longer exists. */
  async function getFile(documentId) {
    const { rows } = await pool.query("SELECT filename, content, case_id FROM documents WHERE id = $1 AND available", [documentId]);
    return rows[0] || null;
  }

  /** Puts `chunks` in the place of the chunks the document had and marks
   *  the document as ready, in one transaction. `indexVersion` is the
   *  version of the indexing that made the chunks. */
  async function saveChunks(documentId, chunks, indexVersion) {
    await inTransaction(pool, async (db) => {
      // Locks the row, so a delete runs before or after, and its chunks never come back.
      if (!(await db.query("SELECT 1 FROM documents WHERE id = $1 AND available FOR UPDATE", [documentId])).rows[0]) return;
      await db.query("DELETE FROM document_chunks WHERE document_id = $1", [documentId]);
      for (const chunk of chunks) {
        await db.query(
          `INSERT INTO document_chunks (document_id, chunk_number, section_number, heading, text, location, page, embedding, embedding_model, index_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::halfvec, $9, $10)`,
          [
            documentId,
            chunk.number,
            chunk.section,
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
      await db.query("UPDATE documents SET index_status = 'ready', index_error = '' WHERE id = $1", [documentId]);
    });
  }

  async function saveSummary(documentId, summary) {
    await pool.query("UPDATE documents SET summary = $2 WHERE id = $1", [documentId, withoutNul(summary)]);
  }

  async function markFailed(documentId, reason) {
    await pool.query("UPDATE documents SET index_status = 'failed', index_error = $2 WHERE id = $1", [documentId, reason]);
  }

  /** Lets a document wait again, so it is indexed once more. */
  async function requeue(documentId) {
    const { rows } = await pool.query(
      "UPDATE documents SET index_status = 'pending', index_error = '' WHERE id = $1 AND case_id IS NULL AND available RETURNING id",
      [requireId(documentId)],
    );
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
   *
   * Every document whose closest chunk has a similarity of at least
   * `minSimilarity` gets that chunk in the result first; the places left go
   * to the highest scores. Otherwise a large document, with many chunks
   * that are a bit alike, would fill every place, and the passage of a
   * small document that answers the question would not be found. When more
   * documents have such a chunk than there are places, the highest scores
   * win.
   */
  async function searchChunks({ question, embedding, documentIds, limit, minSimilarity }) {
    if (!documentIds.length) return [];

    return inTransaction(pool, async (db) => {
      // Makes the index on the embeddings go on, nearest chunk first,
      // until it has found enough chunks of documentIds. The index holds
      // no document ids: without this setting it would stop after its 40
      // nearest chunks of the whole table, whatever document they are of.
      await db.query("SET LOCAL hnsw.iterative_scan = strict_order");
      const { rows } = await db.query(
        `WITH by_meaning AS (
           SELECT id, row_number() OVER (ORDER BY embedding <=> $1::halfvec) AS place
           FROM document_chunks
           WHERE document_id = ANY($3::int[])
           ORDER BY embedding <=> $1::halfvec
           LIMIT $4
         ),
         by_words AS (
           SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.search_words, q.words) DESC, c.id) AS place
           FROM document_chunks c,
                -- plainto_tsquery asks for every word; a question is a sentence, so one word is enough.
                (SELECT replace(plainto_tsquery('dutch', $2)::text, '&', '|')::tsquery AS words) q
           WHERE c.document_id = ANY($3::int[]) AND c.search_words @@ q.words
           ORDER BY ts_rank_cd(c.search_words, q.words) DESC, c.id
           LIMIT $4
         ),
         -- The closest chunk of every document. Ordered by document first, so
         -- the index on the embeddings is not used and no document is missed.
         closest_of_document AS (
           SELECT DISTINCT ON (document_id) id
           FROM document_chunks
           WHERE document_id = ANY($3::int[])
           ORDER BY document_id, embedding <=> $1::halfvec
         ),
         candidates AS (
           SELECT c.id, c.document_id, d.filename, c.chunk_number, c.section_number, c.heading, c.text, c.location, c.page,
                  (1 - (c.embedding <=> $1::halfvec))::float8 AS similarity,
                  (COALESCE(1.0 / ($5::int + m.place), 0) + COALESCE(1.0 / ($5::int + w.place), 0))::float8 AS score,
                  b.id IS NOT NULL AND 1 - (c.embedding <=> $1::halfvec) >= $7::float8 AS closest_and_close_enough
           FROM (SELECT id FROM by_meaning UNION SELECT id FROM by_words UNION SELECT id FROM closest_of_document) ids
           LEFT JOIN by_meaning m USING (id)
           LEFT JOIN by_words w USING (id)
           LEFT JOIN closest_of_document b USING (id)
           JOIN document_chunks c USING (id)
           JOIN documents d ON d.id = c.document_id
           ORDER BY closest_and_close_enough DESC, score DESC, similarity DESC, c.id
           LIMIT $6
         )
         SELECT id::text, document_id::text, filename, chunk_number, section_number, heading, text, location, page, similarity, score
         FROM candidates c
         ORDER BY c.score DESC, c.similarity DESC, c.id`,
        [toVector(embedding), question, documentIds.map(requireId), CANDIDATES_PER_SEARCH, RANK_CONSTANT, limit, minSimilarity],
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

    const { rows } = await pool.query(
      `SELECT c.id::text, c.document_id::text, d.filename, c.heading, c.text, c.location, c.page
       FROM document_chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.id = ANY($1::bigint[]) AND c.document_id = ANY($2::int[])`,
      [ids, documentIds.map(requireId)],
    );
    return rows;
  }

  /**
   * The chunks of the section of chunk `chunkId`, in reading order, when
   * its document is in `documentIds`; otherwise none, like getChunks.
   * A section longer than `maxLength` characters gives the chunks nearest
   * to that chunk, the chunk itself always included, up to `maxLength`
   * characters of text. Of two chunks as near, the one before comes first.
   */
  async function getSection({ chunkId, documentIds, maxLength }) {
    if (!isId(chunkId) || !documentIds.length) return [];

    const { rows } = await pool.query(
      `WITH asked AS (
         SELECT document_id, section_number, chunk_number FROM document_chunks
         WHERE id = $1 AND document_id = ANY($2::int[])
       ),
       same_section AS (
         SELECT c.id, c.document_id, c.chunk_number, c.heading, c.text, c.location, c.page,
                sum(length(c.text)) OVER (ORDER BY abs(c.chunk_number - asked.chunk_number), c.chunk_number) AS length_so_far
         FROM document_chunks c
         JOIN asked ON c.document_id = asked.document_id AND c.section_number = asked.section_number
       )
       SELECT s.id::text, s.document_id::text, d.filename, s.chunk_number, s.heading, s.text, s.location, s.page
       FROM same_section s
       JOIN documents d ON d.id = s.document_id
       WHERE s.length_so_far <= $3 OR s.id = $1
       ORDER BY s.chunk_number`,
      [chunkId, documentIds.map(requireId), maxLength],
    );
    return rows;
  }

  /** The ids of the documents of a case that are ready to search. */
  async function caseDocumentIds(caseId) {
    const { rows } = await pool.query("SELECT id::text FROM documents WHERE case_id = $1 AND index_status = 'ready' ORDER BY id", [String(caseId)]);
    return rows.map((row) => row.id);
  }

  /** Removes a document from a case of `userId`, with its chunks. */
  async function deleteCaseDocument({ caseId, userId, documentId }) {
    const { rows } = await pool.query(
      `DELETE FROM documents d USING cases c
       WHERE d.id = $1 AND d.case_id = c.id AND c.id = $2 AND c.user_id = $3 RETURNING d.id`,
      [requireId(documentId), String(caseId), String(userId)],
    );
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
  }

  /** A document with its file in `content`, as a user opens it from case
   *  `caseId`. The case has to be of `userId`, and the document of that
   *  case or a library document of the live version. */
  async function getCaseFile({ caseId, userId, documentId }) {
    const { rows } = await pool.query(
      `SELECT d.filename, d.content_type AS mime_type, d.content FROM documents d
       JOIN cases c ON c.id = $2 AND c.user_id = $3
       WHERE d.id = $1 AND (d.case_id = c.id OR (d.case_id IS NULL AND EXISTS (
         SELECT 1 FROM version_documents vd JOIN live ON live.version_id = vd.version_id WHERE vd.document_id = d.id)))`,
      [requireId(documentId), String(caseId), String(userId)],
    );
    if (!rows[0]) throw new HttpError(404, "Document niet gevonden");
    return rows[0];
  }

  return {
    listDocuments, uploadDocument, updateDocument, listFiles, getDocument, deleteDocument,
    requeueInterrupted, requeueOutdated, takePending, getFile, saveChunks, saveSummary, markFailed, requeue, searchChunks, getSection, getChunks,
    caseDocumentIds, deleteCaseDocument, getCaseFile,
  };
}

module.exports = { createDocumentRepository };
