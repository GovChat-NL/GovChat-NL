"use strict";

/**
 * The citations of a case in the database. The table is described in
 * db/migrations.
 *
 * A citation is a chunk an agent took something from, with where in the
 * chunk the piece stands that the agent took. A citation has a number
 * within its case, and a marker [^number] in a report or an answer of the
 * case points to the citation.
 *
 * createCitationRepository takes the pg pool of the Beleidskompas database.
 */

const { withOneRetry } = require("../shared/retry");

const citationColumns = "number, source, document_id::text, filename, heading, location, page, text, quote_start, quote_end";

/** A row as the callers get it: with the place of the quote in the chunk
 *  as `quote_range`, which is `{ start, end }`, or null when the quote was
 *  not found in the chunk. */
function toCitation({ quote_start, quote_end, ...citation }) {
  return { ...citation, quote_range: quote_start === null ? null : { start: quote_start, end: quote_end } };
}

function createCitationRepository(pool) {
  /**
   * The number of `citation` in case `caseId`. The citation is stored when
   * the case does not have it yet: the same quote from the same chunk of
   * the same document is one citation, however often an agent refers to it.
   *
   * `citation` is `{ source, document_id, filename, heading, location,
   * page, text, quote_range }`, with `quote_range` as toCitation gives it.
   */
  async function addCitation(caseId, citation) {
    const quoteStart = citation.quote_range ? citation.quote_range.start : null;
    const quoteEnd = citation.quote_range ? citation.quote_range.end : null;

    const existing = await pool.query(
      `SELECT number FROM citations
       WHERE case_id = $1 AND document_id = $2::int AND text = $3
         AND quote_start IS NOT DISTINCT FROM $4::int AND quote_end IS NOT DISTINCT FROM $5::int`,
      [caseId, citation.document_id, citation.text, quoteStart, quoteEnd],
    );
    if (existing.rows[0]) return existing.rows[0].number;

    const inserted = await withOneRetry(() =>
      pool.query(
        `INSERT INTO citations (case_id, number, source, document_id, filename, heading, location, page, text, quote_start, quote_end)
         SELECT $1, COALESCE(MAX(number), 0) + 1, $2, $3::int, $4, $5, $6, $7::int, $8, $9::int, $10::int FROM citations WHERE case_id = $1
         RETURNING number`,
        [caseId, citation.source, citation.document_id, citation.filename, citation.heading, citation.location, citation.page, citation.text, quoteStart, quoteEnd],
      ),
    );
    return inserted.rows[0].number;
  }

  /** The citations of case `caseId` with one of `numbers`, the lowest
   *  number first. A number the case does not have is left out. */
  async function getCitations(caseId, numbers) {
    if (!numbers.length) return [];

    const { rows } = await pool.query(
      `SELECT ${citationColumns} FROM citations WHERE case_id = $1 AND number = ANY($2::int[]) ORDER BY number`,
      [caseId, numbers],
    );
    return rows.map(toCitation);
  }

  /** Every citation of case `caseId`, the lowest number first. The case
   *  has to be of user `userId`: a case of another user has no citations
   *  here, like a case that does not exist. */
  async function listCitations({ caseId, userId }) {
    const { rows } = await pool.query(
      `SELECT ${citationColumns} FROM citations
       JOIN cases ON cases.id = citations.case_id
       WHERE citations.case_id = $1 AND cases.user_id = $2
       ORDER BY number`,
      [caseId, userId],
    );
    return rows.map(toCitation);
  }

  return { addCitation, getCitations, listCitations };
}

module.exports = { createCitationRepository };
