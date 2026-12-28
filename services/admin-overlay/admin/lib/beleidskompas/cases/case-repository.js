"use strict";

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

// A report `r` is behind when the user gave new information about its substep after it was written.
const BEHIND = "EXISTS (SELECT 1 FROM conversation_turns t WHERE t.case_id = r.case_id AND r.substep_id = ANY(t.new_information) AND t.created_at > r.created_at)";

// A report `r` is new when it was written after the user last had its substep on the screen.
const NEW = "NOT EXISTS (SELECT 1 FROM substeps_seen s WHERE s.case_id = r.case_id AND s.substep_id = r.substep_id AND s.seen_at >= r.created_at)";

// The percentage in the line "Voortgang: N%" of a report `r`, or null without that line; the page reads the same line in format/advice.js.
const PROGRESS = "substring(r.text from '(?in)^\\**Voortgang:?\\**\\s*(\\d{1,3})\\s*%')";

function createCaseRepository(query) {
  if (typeof query !== "function") throw new Error("createCaseRepository needs a query function");

  /** The case row when it exists and belongs to `userId`, otherwise null. */
  async function ownedCase(caseId, userId) {
    const { rows } = await query("SELECT id, user_id, title, created_at, updated_at, template_version_id FROM cases WHERE id = $1 AND user_id = $2 AND NOT migration_pending", [caseId, userId]);
    return rows[0] || null;
  }

  async function requireOwnedCase(caseId, userId) {
    const row = await ownedCase(caseId, userId);
    if (!row) throw new HttpError(404, "Unknown case");
    return row;
  }

  async function touch(caseId) {
    await query("UPDATE cases SET updated_at = now() WHERE id = $1", [caseId]);
  }

  /** Creates the case when it does not exist yet, and returns it. A new
   *  case records the template version that is live. */
  async function ensureCase({ id, userId }) {
    const caseId = requireText(id, "case id");
    const owner = requireText(userId, "user id");
    const inserted = await query("INSERT INTO cases (id, user_id, template_version_id) VALUES ($1, $2, (SELECT version_id FROM live WHERE key = 'live')) ON CONFLICT (id) DO NOTHING", [caseId, owner]);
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
    const { rows } = await query("SELECT version, text FROM case_texts WHERE case_id = $1 ORDER BY version DESC LIMIT 1", [id]);
    if (rows[0] && rows[0].text === content) return { version: rows[0].version, unchanged: true };
    const inserted = await withOneRetry(() =>
      query(
        `INSERT INTO case_texts (case_id, version, text)
         SELECT $1, COALESCE(MAX(version), 0) + 1, $2 FROM case_texts WHERE case_id = $1
         RETURNING version`,
        [id, content],
      ),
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
      query(
        `INSERT INTO reports (case_id, substep_id, version, text, retrieval_trace)
         SELECT $1, $2, COALESCE(MAX(version), 0) + 1, $3, $4::jsonb FROM reports WHERE case_id = $1 AND substep_id = $2
         RETURNING version`,
        [id, substep, rendered, retrievalTrace ? JSON.stringify(retrievalTrace) : null],
      ),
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
        `INSERT INTO conversation_turns (case_id, seq, role, step_id, asked_from, text, new_information, kind, data)
         SELECT $1, COALESCE(MAX(seq), 0) + 1, $2, $3, $4, $5, $6, $7, $8::jsonb FROM conversation_turns WHERE case_id = $1
         RETURNING seq`,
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
    const { id } = await requireOwnedCase(requireText(caseId, "case id"), requireText(userId, "user id"));
    await query("UPDATE cases SET title = $2 WHERE id = $1", [id, String(title || "").trim() || null]);
  }

  /** Stars a case or takes its star away. The time the case was last worked on stays as it is. */
  async function setStarred({ caseId, userId, starred }) {
    const { id } = await requireOwnedCase(requireText(caseId, "case id"), requireText(userId, "user id"));
    await query("UPDATE cases SET starred = $2 WHERE id = $1", [id, Boolean(starred)]);
  }

  /** Records that the user looks at the case now and, with `substepId`,
   *  that this substep is the one on the screen. */
  async function markSeen({ caseId, userId, substepId }) {
    const { id } = await requireOwnedCase(requireText(caseId, "case id"), requireText(userId, "user id"));
    await query("UPDATE cases SET seen_at = now() WHERE id = $1", [id]);
    if (substepId) await query("INSERT INTO substeps_seen (case_id, substep_id) VALUES ($1, $2) ON CONFLICT (case_id, substep_id) DO UPDATE SET seen_at = now()", [id, String(substepId)]);
  }

  /** Deletes a case with everything under it: texts, reports, factsheets, turns, documents and citations go with it by cascade. */
  async function deleteCase({ caseId, userId }) {
    const result = await query("DELETE FROM cases WHERE id = $1 AND user_id = $2 RETURNING id", [
      requireText(caseId, "case id"), requireText(userId, "user id"),
    ]);
    if (!result.rows.length) throw new HttpError(404, "Unknown case");
  }

  /** Stores the factsheet of a step of the case, in place of the one it
   *  had, and returns it with the time it was made. */
  async function setFactsheet({ caseId, userId, stepId, text }) {
    const { id } = await requireOwnedCase(requireText(caseId, "case id"), requireText(userId, "user id"));
    const { rows } = await query(
      `INSERT INTO factsheets (case_id, step_id, text) VALUES ($1, $2, $3)
       ON CONFLICT (case_id, step_id) DO UPDATE SET text = EXCLUDED.text, created_at = now()
       RETURNING step_id, text, created_at`,
      [id, requireText(stepId, "step id"), requireText(text, "text")],
    );
    return rows[0];
  }

  /** The state of a case: the case row, the newest case text, the newest
   *  report per substep, the factsheet per step and the conversation (the last `maxTurns` turns, in
   *  order, or all turns when maxTurns is explicitly null for a transcript).
   *  Null when there is no such case for this user. */
  async function getState({ caseId, userId, maxTurns }) {
    const row = await ownedCase(requireText(caseId, "case id"), requireText(userId, "user id"));
    if (!row) return null;
    const limit = maxTurns === null ? null : Math.max(1, Number.parseInt(String(maxTurns || 200), 10) || 200);
    const [texts, reports, turns, documents, factsheets, versions] = await Promise.all([
      query("SELECT version, text, created_at FROM case_texts WHERE case_id = $1 ORDER BY version DESC LIMIT 1", [row.id]),
      query(
        `SELECT DISTINCT ON (substep_id) substep_id, version, text, retrieval_trace, created_at, ${BEHIND} AS behind, ${NEW} AS new, ${PROGRESS} AS progress
         FROM reports r WHERE case_id = $1 ORDER BY substep_id, version DESC`,
        [row.id],
      ),
      query(
        `SELECT seq, role, step_id, asked_from, text, new_information, kind, data, created_at FROM (
           SELECT * FROM conversation_turns WHERE case_id = $1 ORDER BY seq DESC LIMIT $2
         ) latest ORDER BY seq ASC`,
        [row.id, limit],
      ),
      // The documents the user added in this chat (see documents/document-repository.js).
      query("SELECT id::text, filename, index_status, index_error, summary FROM documents WHERE case_id = $1 ORDER BY id", [row.id]),
      query("SELECT step_id, text, created_at FROM factsheets WHERE case_id = $1", [row.id]),
      query(
        `SELECT l.version_id AS live_version_id, old.name || ' v' || ov.version AS case_label, current.name || ' v' || cv.version AS live_label
         FROM live l JOIN templates current ON current.id = l.template_id JOIN template_versions cv ON cv.id = l.version_id
         LEFT JOIN template_versions ov ON ov.id = $1 LEFT JOIN templates old ON old.id = ov.template_id
         WHERE l.key = 'live'`, [row.template_version_id ?? null],
      ),
    ]);
    const versionsNow = versions.rows[0] || {};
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
      template_version_id: row.template_version_id ?? null,
      live_version_id: versionsNow.live_version_id ?? null,
      template_version_label: versionsNow.case_label ?? null,
      live_version_label: versionsNow.live_label ?? null,
      title: row.title || null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      case_text: texts.rows[0] ? { version: texts.rows[0].version, text: texts.rows[0].text, created_at: texts.rows[0].created_at } : null,
      reports: byId,
      factsheets: Object.fromEntries(factsheets.rows.map((f) => [f.step_id, { text: f.text, created_at: f.created_at }])),
      documents: documents.rows,
      turns: turns.rows.map((t) => ({ seq: t.seq, role: t.role, step_id: t.step_id, asked_from: t.asked_from, text: t.text, new_information: t.new_information || [], kind: t.kind || null, data: t.data || null, created_at: t.created_at })),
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
    const { rows } = await query(
      `SELECT id, title, created_at, updated_at, starred, template_version_id, (SELECT version_id FROM live WHERE key = 'live') AS live_version_id,
              ARRAY(SELECT DISTINCT coalesce(t.asked_from, '') FROM conversation_turns t WHERE t.case_id = cases.id AND t.role = 'assistant' AND t.created_at > cases.seen_at
                    UNION SELECT r.substep_id FROM reports r WHERE r.case_id = cases.id AND ${NEW}) AS new_substeps,
              (SELECT json_object_agg(substep_id, json_build_object('progress', progress, 'behind', behind)) FROM (
                 SELECT DISTINCT ON (substep_id) substep_id, ${PROGRESS} AS progress, ${BEHIND} AS behind
                 FROM reports r WHERE r.case_id = cases.id ORDER BY substep_id, version DESC
               ) newest) AS reports
       FROM cases WHERE user_id = $1 AND NOT migration_pending ORDER BY starred DESC, updated_at DESC LIMIT $2`,
      [owner, max],
    );
    return rows.map((r) => ({ id: r.id, title: r.title || null, created_at: r.created_at, updated_at: r.updated_at, starred: Boolean(r.starred), new_substeps: r.new_substeps || [], template_version_id: r.template_version_id ?? null, live_version_id: r.live_version_id ?? null, reports: r.reports || {} }));
  }

  return { ensureCase, setCaseText, addReport, addTurn, setTitle, setStarred, markSeen, deleteCase, setFactsheet, getState, listCases };
}

module.exports = { createCaseRepository };
