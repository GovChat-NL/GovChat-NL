"use strict";

const { HttpError } = require("../shared/errors");
const { requireId } = require("../shared/ids");
const { inTransaction } = require("../shared/transaction");
const { linkVersion } = require("../instruments/instrument-repository");
const { withTools } = require("./flow-tools");

// The prompts of a version are rows in prompts (migration 0013); its snapshot keeps `<field>_id`.
const promptFields = (flow) => [
  ...["rules", "report_prompt", "conversation_prompt", "orchestrator_prompt"].map((field) => [flow, field]),
  ...(flow.steps || []).flatMap((step) => [[step, "prompt"], ...(step.substeps || []).flatMap((sub) => [[sub, "prompt"], [sub, "answer_format"]])]),
];

/** The snapshot with its prompt texts back in place; `texts` maps prompt id to text. */
function withPrompts(snapshot, texts) {
  const flow = structuredClone(snapshot);
  for (const [node, field] of promptFields(flow)) {
    if (!(`${field}_id` in node)) continue;
    node[field] = texts[node[`${field}_id`]] ?? "";
    delete node[`${field}_id`];
  }
  return flow;
}

const versionView = (v, texts) => ({
  id: String(v.id), version: v.version, note: v.note, snapshot: withTools(withPrompts(v.snapshot, texts)),
  published_at: new Date(v.created_at).toISOString(), published_by: v.created_by,
});

function createTemplateRepository(pool, defaultSettings = {}) {
  async function requireTemplate(db, templateId, lock = false) {
    const { rows } = await db.query(`SELECT * FROM templates WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [requireId(templateId)]);
    if (!rows[0]) throw new HttpError(404, "Template niet gevonden");
    return rows[0];
  }

  async function insertVersion(db, templateId, flow, note = "", koffer = {}) {
    const docIds = [...new Set((flow.steps || []).flatMap((s) => s.document_ids || []).map(requireId))];
    const { rows } = await db.query(
      `INSERT INTO template_versions (template_id, version, note, snapshot)
       SELECT $1, COALESCE(MAX(version), 0) + 1, $2, $3::jsonb FROM template_versions WHERE template_id = $1 RETURNING *`,
      [templateId, String(note).trim(), JSON.stringify(flow)],
    );
    const linked = await db.query(
      "INSERT INTO version_documents (version_id, document_id) SELECT $1, id FROM documents WHERE id = ANY($2::int[]) AND template_id = $3",
      [rows[0].id, docIds, templateId],
    );
    if (linked.rowCount !== docIds.length) throw new HttpError(400, "Een gekozen document staat niet in de documentenbibliotheek van dit template");
    const snapshot = structuredClone(flow);
    const fields = promptFields(snapshot).filter(([node, field]) => typeof node[field] === "string");
    const texts = [...new Set(fields.map(([node, field]) => node[field]))];
    const { rows: prompts } = await db.query("INSERT INTO prompts (version_id, text) SELECT $1, unnest($2::text[]) RETURNING id, text", [rows[0].id, texts]);
    const idOf = new Map(prompts.map((p) => [p.text, p.id]));
    fields.forEach(([node, field]) => { node[`${field}_id`] = idOf.get(node[field]); delete node[field]; });
    await db.query("UPDATE template_versions SET snapshot = $2::jsonb WHERE id = $1", [rows[0].id, JSON.stringify(snapshot)]);
    await linkVersion(db, {
      templateId,
      versionId: rows[0].id,
      instruments: koffer.instruments || [],
      imageIds: koffer.image_ids || [],
    });
    return versionView({ ...rows[0], snapshot: flow }, {});
  }

  /** Stores the row of a new template and returns its id. `db` is a client
   *  inside a transaction. */
  async function insertTemplate(db, name) {
    const base = String(name || "").trim();
    if (!base) throw new HttpError(400, "Naam van het template is verplicht");
    // A name that is taken gets the first free number, so the picker can tell the templates apart.
    const taken = new Set((await db.query("SELECT name FROM templates")).rows.map((r) => r.name));
    let title = base;
    for (let n = 2; taken.has(title); n++) title = `${base} (${n})`;
    const { rows } = await db.query("INSERT INTO templates (name) VALUES ($1) RETURNING id", [title]);
    return String(rows[0].id);
  }

  async function getState() {
    // One statement gives the picker, versions and global live pointer a consistent snapshot.
    // deleted_documents are the deleted documents a version ticks; such a version cannot go live.
    const { rows: [row] } = await pool.query(`SELECT
      COALESCE((SELECT jsonb_agg(t ORDER BY t.id) FROM templates t), '[]') AS templates,
      COALESCE((SELECT jsonb_agg(v ORDER BY v.template_id, v.version DESC) FROM template_versions v), '[]') AS versions,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('version_id', vd.version_id, 'id', d.id::text, 'filename', d.filename))
                FROM version_documents vd JOIN documents d ON d.id = vd.document_id WHERE NOT d.available), '[]') AS deleted_documents,
      (SELECT row_to_json(l) FROM live l WHERE key = 'live') AS live,
      (SELECT data FROM settings WHERE key = 'settings') AS settings,
      COALESCE((SELECT jsonb_object_agg(id, text) FROM prompts), '{}') AS prompts`);
    const templates = row.templates.map((t) => ({
      id: String(t.id), name: t.name,
      live_version_id: row.live?.template_id === t.id ? String(row.live.version_id) : null,
      versions: row.versions.filter((v) => v.template_id === t.id).map((v) => ({ ...versionView(v, row.prompts), is_live: row.live?.version_id === v.id, deleted_documents: row.deleted_documents.filter((d) => d.version_id === v.id) })),
    }));
    const liveTemplate = templates.find((t) => t.live_version_id);
    return {
      templates, settings: { ...defaultSettings, ...row.settings },
      live: liveTemplate?.versions.find((v) => v.id === liveTemplate.live_version_id)?.snapshot || null,
    };
  }

  /** The ids of the documents of a step in the live version, or null when
   *  no version is live or the live version has no such step. With
   *  `substepId`, only the documents that substep uses, when it has a
   *  choice of its own. */
  async function getLiveDocumentIds(stepId, substepId) {
    const { rows } = await pool.query(
      `SELECT COALESCE(step->'document_ids', '[]'::jsonb) AS document_ids,
              (SELECT substep->'document_ids' FROM jsonb_array_elements(step->'substeps') substep WHERE substep->>'id' = $2) AS substep_document_ids
       FROM live
       JOIN template_versions version ON version.id = live.version_id
       CROSS JOIN jsonb_array_elements(version.snapshot->'steps') step
       WHERE step->>'id' = $1`,
      [String(stepId), String(substepId || "")],
    );
    if (!rows[0]) return null;
    const ids = rows[0].document_ids.map(String);
    const chosen = rows[0].substep_document_ids;
    return Array.isArray(chosen) ? ids.filter((id) => chosen.map(String).includes(id)) : ids;
  }

  /** Whether the live version lets the agent of step `stepId` use tool
   *  `toolName` (a key of tools.json): the step has the tool and, when
   *  `substepId` names a substep with a choice of its own, so does that
   *  substep. False when no version is live or it has no such step. */
  async function liveToolAllowed(stepId, substepId, toolName) {
    const { rows } = await pool.query("SELECT version.snapshot FROM live JOIN template_versions version ON version.id = live.version_id");
    const step = rows[0] && withTools(rows[0].snapshot).steps.find((s) => s.id === String(stepId));
    if (!step || !step.tools.includes(toolName)) return false;
    const substep = (step.substeps || []).find((s) => s.id === String(substepId || ""));
    return !Array.isArray(substep?.tools) || substep.tools.includes(toolName);
  }

  async function getTemplate(templateId) {
    const id = requireId(templateId);
    const template = (await getState()).templates.find((t) => t.id === id);
    if (!template) throw new HttpError(404, "Template niet gevonden");
    return template;
  }

  async function createTemplate(name, flow, koffer = {}) {
    const templateId = await inTransaction(pool, async (db) => {
      const id = await insertTemplate(db, name);
      await insertVersion(db, id, flow, "Eerste versie", koffer);
      return id;
    });
    return getTemplate(templateId);
  }

  async function saveVersion(templateId, flow, note, koffer = {}) {
    return inTransaction(pool, async (db) => {
      await requireTemplate(db, templateId, true); // Serialize numbering for concurrent saves.
      return insertVersion(db, templateId, flow, note, koffer);
    });
  }

  async function deployVersion(templateId, versionId, publish) {
    return inTransaction(pool, async (db) => {
      // Serialize deployments, including the first deployment when live has no row yet.
      await db.query("LOCK TABLE live IN EXCLUSIVE MODE");
      const { rows } = await db.query(
        `SELECT snapshot, (SELECT COALESCE(jsonb_object_agg(id, text), '{}') FROM prompts WHERE version_id = v.id) AS prompts
         FROM template_versions v WHERE id = $1 AND template_id = $2`,
        [requireId(versionId), requireId(templateId)],
      );
      if (!rows[0]) throw new HttpError(404, "Versie niet gevonden voor dit template");
      const snapshot = withTools(withPrompts(rows[0].snapshot, rows[0].prompts));
      if (!snapshot.steps?.length) throw new HttpError(409, "Deze versie heeft geen stappen en kan niet live gaan");
      if (snapshot.steps.some((step) => !step.substeps?.length)) throw new HttpError(409, "Deze versie heeft een stap zonder deelstappen en kan niet live gaan");
      // The step agent works from a substep's instructions; save already fills an empty title.
      if (snapshot.steps.some((step) => step.substeps.some((sub) => !String(sub.prompt || "").trim()))) throw new HttpError(409, "Er zijn deelstappen zonder instructies; deze versie kan niet live gaan");
      const deleted = await db.query("SELECT 1 FROM version_documents vd JOIN documents d ON d.id = vd.document_id WHERE vd.version_id = $1 AND NOT d.available LIMIT 1", [versionId]);
      if (deleted.rows[0]) throw new HttpError(409, "Deze versie verwijst naar een verwijderd document en kan niet live gaan");
      await db.query("INSERT INTO live (template_id, version_id) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET template_id = EXCLUDED.template_id, version_id = EXCLUDED.version_id", [templateId, versionId]);
      await publish(snapshot, String(versionId));
      return snapshot;
    });
  }

  /** Deletes a template that is not live, with its versions and the
   *  documents of its library (the foreign key deletes those). */
  async function deleteTemplate(templateId) {
    await inTransaction(pool, async (db) => {
      await db.query("LOCK TABLE live IN EXCLUSIVE MODE"); // A deploy cannot make it live meanwhile.
      const { id } = await requireTemplate(db, templateId, true); // Waits for a concurrent saveVersion.
      const { rows } = await db.query("SELECT 1 FROM live WHERE template_id = $1", [id]);
      if (rows[0]) throw new HttpError(409, "Een live template kan niet worden verwijderd; zet eerst een ander template live");
      await db.query("DELETE FROM version_documents WHERE version_id IN (SELECT id FROM template_versions WHERE template_id = $1)", [id]);
      await db.query("DELETE FROM prompts WHERE version_id IN (SELECT id FROM template_versions WHERE template_id = $1)", [id]);
      await db.query("DELETE FROM template_versions WHERE template_id = $1", [id]);
      await db.query("DELETE FROM templates WHERE id = $1", [id]);
    });
  }

  /** The settings, without the rest of the state, for the search, which
   *  reads them on every request. */
  async function getSettings() {
    const { rows } = await pool.query("SELECT data FROM settings WHERE key = 'settings'");
    return { ...defaultSettings, ...rows[0]?.data };
  }

  async function saveSettings(settings) {
    const { rows } = await pool.query("INSERT INTO settings (data) VALUES ($1::jsonb) ON CONFLICT (key) DO UPDATE SET data = settings.data || EXCLUDED.data RETURNING data", [JSON.stringify(settings)]);
    return { ...defaultSettings, ...rows[0].data };
  }

  return { getState, getLiveDocumentIds, liveToolAllowed, getTemplate, createTemplate, insertTemplate, insertVersion, saveVersion, deployVersion, deleteTemplate, getSettings, saveSettings };
}

module.exports = { createTemplateRepository };
