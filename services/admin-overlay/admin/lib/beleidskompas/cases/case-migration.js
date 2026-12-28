"use strict";

const { createHash } = require("node:crypto");
const { HttpError } = require("../shared/errors");
const { inTransaction } = require("../shared/transaction");

function migrationFile(state) {
  return {
    format: "beleidskompas-casus-v1",
    source_id: state.id,
    template_version_id: state.template_version_id,
    title: state.title,
    case_text: state.case_text,
    turns: state.turns,
  };
}

function digest(file) {
  return createHash("sha256").update(JSON.stringify(file)).digest("hex");
}

// LibreChat creates the conversation and remaps its message and parent IDs.
// Its authenticated duplicate endpoint checks access to the original conversation.
async function duplicateChat({ sourceId, title, authorization }) {
  const base = process.env.LIBRECHAT_INTERNAL_URL || "http://librechat:3080";
  const response = await fetch(new URL("/api/convos/duplicate", base), {
    method: "POST",
    headers: { authorization, "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId: sourceId, title }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new HttpError(response.status, "LibreChat kon het gesprek niet overnemen. Probeer het opnieuw.");
  const { conversation } = await response.json();
  if (!conversation?.conversationId || conversation.conversationId === sourceId) throw new Error("Missing new conversation ID");
  return conversation.conversationId;
}

function createMigrationRepository(pool, repositoryFor, copyChat = duplicateChat) {
  async function liveVersion(db) {
    const { rows } = await db.query("SELECT version_id FROM live WHERE key = 'live' FOR SHARE");
    if (!rows.length) throw new HttpError(409, "Er is nog geen live template.");
    return rows[0].version_id;
  }

  async function startMigration({ sourceId, userId, authorization, fileDigest }) {
    return inTransaction(pool, async (db) => {
      const owned = await db.query("SELECT id FROM cases WHERE id = $1 AND user_id = $2 AND NOT migration_pending FOR UPDATE", [sourceId, userId]);
      if (!owned.rowCount) throw new HttpError(404, "Onbekende casus.");
      const version = await liveVersion(db);
      const state = await repositoryFor(db).getState({ caseId: sourceId, userId, maxTurns: null });
      if (state.template_version_id === version) throw new HttpError(409, "Deze casus gebruikt al het live template.");
      const fingerprint = digest(migrationFile(state));
      if (fingerprint !== fileDigest) throw new HttpError(409, "De casus is gewijzigd. Exporteer de casus opnieuw.");
      const existing = await db.query(
        `SELECT id FROM cases WHERE migration_source_id = $1 AND template_version_id = $2
         AND migration_digest = $3 AND user_id = $4`,
        [sourceId, version, fingerprint, userId],
      );
      if (existing.rowCount) return existing.rows[0];
      const id = await copyChat({ sourceId, title: state.title, authorization });
      await db.query(
        `INSERT INTO cases (id, user_id, title, template_version_id, migration_source_id, migration_digest, migration_pending)
         VALUES ($1, $2, $3, $4, $5, $6, true)`,
        [id, userId, state.title, version, sourceId, fingerprint],
      );
      return { id };
    });
  }

  async function importMigration({ sourceId, destinationId, userId, file }) {
    return inTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `SELECT template_version_id, migration_digest, migration_pending FROM cases
         WHERE id = $1 AND user_id = $2 AND migration_source_id = $3 FOR UPDATE`,
        [destinationId, userId, sourceId],
      );
      const target = rows[0];
      if (!target) throw new HttpError(404, "Onbekende doelcasus.");
      // Only accept the exact saved snapshot. This also keeps arbitrary tool-card data out.
      if (file?.source_id !== sourceId || digest(file) !== target.migration_digest) throw new HttpError(400, "Kies het migratiebestand dat je voor deze casus hebt gedownload.");
      if (!target.migration_pending) return { id: destinationId };
      if (target.template_version_id !== await liveVersion(db)) throw new HttpError(409, "Er is een andere templateversie live. Start opnieuw een nieuwe casus.");
      if (file.case_text) {
        await db.query("INSERT INTO case_texts (case_id, version, text, created_at) VALUES ($1,1,$2,$3)", [destinationId, file.case_text.text, file.case_text.created_at]);
      }
      await db.query(
        `INSERT INTO conversation_turns (case_id, seq, role, step_id, asked_from, text, new_information, kind, data, created_at)
         SELECT $1, seq, role, step_id, asked_from, text, new_information, kind, data, created_at
         FROM jsonb_to_recordset($2::jsonb) AS t(seq int, role text, step_id text, asked_from text, text text, new_information text[], kind text, data jsonb, created_at timestamptz)`,
        [destinationId, JSON.stringify(file.turns)],
      );
      await db.query("UPDATE cases SET migration_pending = false, updated_at = now() WHERE id = $1", [destinationId]);
      return { id: destinationId };
    });
  }

  return { startMigration, importMigration };
}

module.exports = { createMigrationRepository, migrationFile, digest };
