"use strict";

const { feedback: sql } = require("../../db/queries");

/**
 * Answer feedback: 👍/👎 with an optional comment on one answer, stored without
 * user or e-mail. `kind` says what kind of message the feedback is about, and
 * is empty for an ordinary answer. The list gives each item `about`: the kind
 * as the admin shows it. `getQuery()` is null until the database is ready
 * (then 503). Only the newest `max` items are kept.
 */

// What the feedback is about, by the kind of the message. Feedback on an
// ordinary answer has no kind.
const KINDS = { instrumenten: "Instrumentenkiezer" };

function createAnswerFeedbackHandlers({ getQuery, max = 500 }) {
  const unavailable = { status: 503, body: { error: "Feedback kan nu niet worden opgeslagen" } };

  async function submit({ body }) {
    const rating = String((body && body.rating) || "").trim().toLowerCase();
    if (rating !== "up" && rating !== "down") return { status: 400, body: { error: 'Veld "rating" moet "up" of "down" zijn' } };
    const query = getQuery();
    if (!query) return unavailable;

    const field = (name, length) => String((body && body[name]) || "").trim().slice(0, length);
    await query(sql.insertAnswer, [
      rating,
      field("comment", 2000),
      field("step_id", 64),
      field("substep_id", 32),
      field("version_id", 64),
      field("kind", 32),
    ]);
    await query(sql.trimAnswers, [max]);
    return { status: 201, body: { ok: true } };
  }

  async function list() {
    const query = getQuery();
    if (!query) return unavailable;
    const { rows } = await query(sql.listAnswers, []);
    const items = rows.map((r) => ({ ...r, about: KINDS[r.kind] || r.kind, created_at: new Date(r.created_at).toISOString() }));
    const up = items.filter((i) => i.rating === "up").length;
    return { status: 200, body: { items, totals: { total: items.length, up, down: items.length - up } } };
  }

  return { submit, list };
}

module.exports = { createAnswerFeedbackHandlers };
