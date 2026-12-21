"use strict";

/**
 * What a template does together with its documents and instrumentenkoffer:
 * exporting a template with the documents of its steps and the instruments
 * of its version, and importing such an export.
 */

const { HttpError } = require("../shared/errors");
const { inTransaction } = require("../shared/transaction");

function documentIdsOf(flow) {
  return [...new Set((flow.steps || []).flatMap((step) => step.document_ids || []))];
}

function createTemplateService({ pool, templates, documents, instruments }) {
  /** A version of a template, with the files of its documents and instruments. */
  async function exportTemplate(templateId, versionId) {
    const template = await templates.getTemplate(templateId);
    const version = template.versions.find((v) => v.id === String(versionId));
    if (!version) throw new HttpError(404, "Exporteren mislukt: versie niet gevonden. Kies een versie in het templatemenu en probeer het opnieuw.");
    const flow = version.snapshot;
    const files = await Promise.all(documentIdsOf(flow).map(async (documentId) => {
      const found = await documents.getDocument(documentId).catch((err) => (err.status === 404 ? null : Promise.reject(err)));
      if (!found) return null;
      const { content, ...document } = found;
      return { ...document, content_base64: content.toString("base64") };
    }));
    const kept = new Set(files.filter(Boolean).map((file) => file.id));
    const steps = (flow.steps || []).map((s) => (s.document_ids ? { ...s, document_ids: s.document_ids.filter((id) => kept.has(String(id))) } : s));
    return {
      name: template.name,
      flow: { ...flow, steps },
      documents: files.filter(Boolean),
      instruments: (await instruments.exportInstrumentenkoffer(versionId)).instruments,
      instrument_images: await instruments.exportImages(versionId),
    };
  }

  /** Stores the documents and instrumentenkoffer of an export and a new
   *  template that points to them, in one transaction. */
  async function importTemplate({ name, flow, documents: docFiles = [], instruments: instrumentList = [], instrument_images: imageFiles = [] }) {
    if (!Array.isArray(docFiles)) throw new HttpError(400, "Documents must be an array");
    if (!Array.isArray(instrumentList)) throw new HttpError(400, "instruments must be an array");
    if (!Array.isArray(imageFiles)) throw new HttpError(400, "instrument_images must be an array");
    const templateId = await inTransaction(pool, async (db) => {
      const storedDocIds = new Map();
      for (const file of docFiles) storedDocIds.set(String(file.id), (await documents.uploadDocument(file, db)).id);
      const snapshot = structuredClone(flow);
      const stored = (ids) => ids.map((documentId) => storedDocIds.get(String(documentId)) || String(documentId));
      for (const step of snapshot.steps || []) {
        step.document_ids = stored(step.document_ids || []);
        for (const substep of step.substeps || []) if (substep.document_ids) substep.document_ids = stored(substep.document_ids);
      }
      const tid = await templates.insertTemplateRow(db, name);
      const imageIds = [];
      for (const file of imageFiles) imageIds.push((await instruments.uploadImage(tid, file, db)).id);
      await templates.insertVersion(db, tid, snapshot, "Eerste versie", { instruments: instrumentList, image_ids: imageIds });
      return tid;
    });
    return templates.getTemplate(templateId);
  }

  return { exportTemplate, importTemplate };
}

module.exports = { createTemplateService };