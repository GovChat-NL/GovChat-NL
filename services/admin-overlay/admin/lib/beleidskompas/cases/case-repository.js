"use strict";

const { cases: sql } = require("../../../db/queries");
const { logActivity } = require("../shared/activity");

/**
 * The repository for cases: reading and writing the state of a case. The
 * tables are described in db/migrations (at the root of the service).
 *
 * createCaseRepository takes a `query(sql, params)` function that resolves to
 * `{ rows }`, the shape of pg's Pool.query, so server.js passes a real pool
 * and the unit tests pass a stand-in.
 *
 * Every function takes the user id of the caller. A case of another user
 * reads as unknown, so a caller cannot tell a case of someone else from no
 * case at all. The one exception is creating a case: when the id is taken
 * by another user, that is refused (status 403) instead of silently making
 * the case theirs.
 */

const { HttpError } = require("../shared/errors");
const { withOneRetry } = require("../shared/retry");

function requireText(value, name) {
  const text = String(value || "").trim();
  if (!text) throw new HttpError(400, `${name} is required`);
  return text;
}

function createCaseRepository(query) {
  if (typeof query !== "function") throw new Error("createCaseRepository needs a query function");

  /** The case row when it exists and belongs to `userId`, otherwise null. */
  async function ownedCase(caseId, userId) {
    const { rows } = await query(sql.getOwned, [caseId, userId]);
    return rows[0] || null;
  }

  async function writeOwnedCase(statement, caseId, userId, ...values) {
    const result = await query(statement, [
      requireText(caseId, "case id"), requireText(userId, "user id"), ...values,
    ]);
    if (!result.rows.length) throw new HttpError(404, "Unknown case");
  }

  async function touch(caseId) {
    await query(sql.touch, [caseId]);
  }

  /** Creates the case when it does not exist yet, and returns it. A new
   *  case records the template version that is live. */
  async function ensureCase({ id, userId }) {
    const caseId = requireText(id, "case id");
    const owner = requireText(userId, "user id");
    const inserted = await query(sql.ensure, [caseId, owner]);
    if (inserted.rowCount === 1) logActivity("case.created", "user", { actor_id: owner, case_id: caseId });
    const row = await ownedCase(caseId, owner);
    if (!row) throw new HttpError(403, "This case id belongs to another user");
    return row;
  }

  /** Stores the case text as a new version, unless it is the same as the
   *  newest version. Creates the case when needed: the first message of a
   *  case is its text. Returns the version that holds this text. */
  async function setCaseText({ caseId, userId, text }) {
    const content = requireText(text, "case text");
    const { id } = await ensureCase({ id: caseId, userId });
    const { rows } = await query(sql.latestText, [id]);
    if (rows[0] && rows[0].text === content) return { version: rows[0].version, unchanged: true };
    const inserted = await withOneRetry(() =>
      query(sql.insertText, [id, content]),
    );
    await touch(id);
    return { version: inserted.rows[0].version, unchanged: false };
  }

  /** Stores a report of a substep as a new version: the text the page
   *  shows. Creates the case when needed, like setCaseText. */
  async function addReport({ caseId, userId, substepId, text, retrievalTrace }) {
    const substep = requireText(substepId, "substep id");
    const rendered = requireText(text, "report text");
    const { id } = await ensureCase({ id: caseId, userId });
    const { rows } = await withOneRetry(() =>
      query(sql.insertReport, [id, substep, rendered, retrievalTrace ? JSON.stringify(retrievalTrace) : null]),
    );
    await touch(id);
    return { version: rows[0].version };
  }

  /** Appends a turn to the conversation of the case: what the user typed
   *  (role "user") or what a step answered (role "assistant", with the step
   *  in `stepId`). `askedFrom` is the substep the user was in.
   *  `newInformation` are the substeps the user gave new information about
   *  in this turn. `kind` says what kind of turn it is, for a turn the page
   *  draws in a way of its own, and `data` is what such a turn holds besides
   *  its text, as an object. Creates the
   *  case when needed: a conversation in LibreChat's own chat starts with a
   *  question, not with a case text. */
  async function addTurn({ caseId, userId, role, stepId, askedFrom, newInformation, kind, data, text }) {
    const content = requireText(text, "turn text");
    const who = requireText(role, "role");
    if (who !== "user" && who !== "assistant") throw new HttpError(400, 'role must be "user" or "assistant"');
    const { id } = await ensureCase({ id: caseId, userId });
    const { rows } = await withOneRetry(() =>
      query(
        sql.insertTurn,
        [
          id,
          who,
          String(stepId || "").trim() || null,
          String(askedFrom || "").trim() || null,
          content,
          Array.isArray(newInformation) ? newInformation.map(String) : [],
          String(kind || "").trim() || null,
          data && typeof data === "object" ? JSON.stringify(data) : null,
        ],
      ),
    );
    await touch(id);
    return { seq: rows[0].seq };
  }

  async function setTitle({ caseId, userId, title }) {
    await writeOwnedCase(sql.setTitle, caseId, userId, String(title || "").trim() || null);
  }

  /** Stars a case or takes its star away. The time the case was last worked on stays as it is. */
  async function setStarred({ caseId, userId, starred }) {
    await writeOwnedCase(sql.setStarred, caseId, userId, Boolean(starred));
  }

  /** Records that the user looks at the case now and, with `substepId`,
   *  that this substep is the one on the screen. */
  async function markSeen({ caseId, userId, substepId }) {
    await writeOwnedCase(sql.markSeen, caseId, userId, substepId ? String(substepId) : null);
  }

  /** Deletes a case with everything under it: texts, reports, turns, documents and citations go with it by cascade. */
  async function deleteCase({ caseId, userId }) {
    await writeOwnedCase(sql.deleteOwned, caseId, userId);
  }

  /** The state of a case: the case row, the newest case text, the newest
   *  report per substep and the conversation (the last `maxTurns` turns, in
   *  order). Null when there is no such case for this user. */
  async function getState({ caseId, userId, maxTurns }) {
    const row = await ownedCase(requireText(caseId, "case id"), requireText(userId, "user id"));
    if (!row) return null;
    const limit = Math.max(1, Number.parseInt(String(maxTurns || 200), 10) || 200);
    const [texts, reports, turns, documents] = await Promise.all([
      query(sql.latestText, [row.id]),
      query(sql.latestReports, [row.id]),
      query(sql.latestTurns, [row.id, limit]),
      // The documents the user added in this chat (see documents/document-repository.js).
      query(sql.listDocuments, [row.id]),
    ]);
    const byId = {};
    for (const r of reports.rows) {
      byId[r.substep_id] = {
        version: r.version,
        text: r.text,
        retrieval_trace: r.retrieval_trace || null,
        created_at: r.created_at,
        behind: Boolean(r.behind),
        new: Boolean(r.new),
        progress: r.progress,
      };
    }
    return {
      id: row.id,
      user_id: row.user_id,
      title: row.title || null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      case_text: texts.rows[0] ? { version: texts.rows[0].version, text: texts.rows[0].text, created_at: texts.rows[0].created_at } : null,
      reports: byId,
      documents: documents.rows,
      turns: turns.rows.map((t) => ({ seq: t.seq, role: t.role, step_id: t.step_id, asked_from: t.asked_from, text: t.text, kind: t.kind || null, data: t.data || null, created_at: t.created_at })),
    };
  }

  /** The cases of a user: the starred ones first, and then the one that was
   *  worked on last first. `new_substeps` are the substeps with an answer in
   *  the chat that came in after the user last looked at the case ("" for
   *  an answer that belongs to no substep), and the substeps with a report
   *  the user did not have on the screen yet. Each case has the template version
   *  it started on and, for every substep with a report, how far that
   *  report is: `{ progress, behind }`. `progress` is the percentage in the
   *  line "Voortgang: N%" of the newest report, or null without that line;
   *  the page reads the same line in format/advice.js. */
  async function listCases({ userId, limit }) {
    const owner = requireText(userId, "user id");
    const max = Math.max(1, Math.min(200, Number.parseInt(String(limit || 20), 10) || 20));
    const { rows } = await query(sql.listByOwner, [owner, max]);
    return rows.map((r) => ({ id: r.id, title: r.title || null, created_at: r.created_at, updated_at: r.updated_at, starred: Boolean(r.starred), new_substeps: r.new_substeps || [], template_version_id: r.template_version_id ?? null, reports: r.reports || {} }));
  }

  return { ensureCase, setCaseText, addReport, addTurn, setTitle, setStarred, markSeen, deleteCase, getState, listCases };
}

module.exports = { createCaseRepository };
