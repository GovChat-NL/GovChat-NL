"use strict";

/**
 * What a template does together with its documents: exporting a template
 * with the documents of its steps, and importing such an export.
 *
 * `templates` and `documents` are the two repositories, `pool` is the pg
 * pool of the Beleidskompas database.
 */

const { HttpError } = require("../shared/errors");
const { inTransaction } = require("../shared/transaction");

function documentIdsOf(flow) {
  return [...new Set((flow.steps || []).flatMap((step) => step.document_ids || []))];
}

function createTemplateService({ pool, templates, documents }) {
  /** A version of a template, with the files of its documents. */
  async function exportTemplate(templateId, versionId) {
    const template = await templates.getTemplate(templateId);
    const version = template.versions.find((v) => v.id === String(versionId));
    if (!version) throw new HttpError(404, "Exporteren mislukt: versie niet gevonden. Kies een versie in het templatemenu en probeer het opnieuw.");
    const flow = version.snapshot;
    const files = await Promise.all(documentIdsOf(flow).map(async (documentId) => {
      // A deleted document is left out, and so are its ids in the steps.
      const found = await documents.getDocument(documentId).catch((err) => (err.status === 404 ? null : Promise.reject(err)));
      if (!found) return null;
      const { content, ...document } = found;
      return { ...document, content_base64: content.toString("base64") };
    }));
    const kept = new Set(files.filter(Boolean).map((file) => file.id));
    const steps = (flow.steps || []).map((s) => (s.document_ids ? { ...s, document_ids: s.document_ids.filter((id) => kept.has(String(id))) } : s));
    return { name: template.name, flow: { ...flow, steps }, documents: files.filter(Boolean) };
  }

  /** Stores the documents of an export and a new template that points to
   *  them, in one transaction. */
  async function importTemplate({ name, flow, documents: files = [] }) {
    if (!Array.isArray(files)) throw new HttpError(400, "Documents must be an array");
    const templateId = await inTransaction(pool, async (db) => {
      const storedIds = new Map();
      for (const file of files) storedIds.set(String(file.id), (await documents.uploadDocument(file, db)).id);
      const snapshot = structuredClone(flow);
      const stored = (ids) => ids.map((documentId) => storedIds.get(String(documentId)) || String(documentId));
      for (const step of snapshot.steps || []) {
        step.document_ids = stored(step.document_ids || []);
        for (const substep of step.substeps || []) if (substep.document_ids) substep.document_ids = stored(substep.document_ids);
      }
      // A name that is taken gets a number, so the picker can tell the two apart.
      const base = String(name || "").trim(), taken = new Set((await db.query("SELECT name FROM templates")).rows.map((r) => r.name));
      let title = base;
      for (let n = 2; taken.has(title); n++) title = `${base} (${n})`;
      return templates.insertTemplate(db, title, snapshot);
    });
    return templates.getTemplate(templateId);
  }

  return { exportTemplate, importTemplate };
}

module.exports = { createTemplateService };
