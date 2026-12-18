"use strict";

/**
 * What a template does together with its documents: exporting a template
 * with the documents of its library, importing such an export, and saving
 * a template as a new one with a copy of its library.
 *
 * `templates` and `documents` are the two repositories, `pool` is the pg
 * pool of the Beleidskompas database.
 */

const { HttpError } = require("../shared/errors");
const { inTransaction } = require("../shared/transaction");

function createTemplateService({ pool, templates, documents }) {
  /** The documents of the library of a template, each with its file. */
  async function libraryFiles(templateId) {
    return (await documents.listFiles(templateId)).map(({ content, ...document }) => ({ ...document, content_base64: content.toString("base64") }));
  }

  /** A version of a template, with the files of the documents of its library. */
  async function exportTemplate(templateId, versionId) {
    const template = await templates.getTemplate(templateId);
    const version = template.versions.find((v) => v.id === String(versionId));
    if (!version) throw new HttpError(404, "Exporteren mislukt: versie niet gevonden. Kies een versie in het templatemenu en probeer het opnieuw.");
    const flow = version.snapshot;
    const files = await libraryFiles(template.id);
    // A deleted document is left out, and so are its ids in the steps.
    const kept = new Set(files.map((file) => file.id));
    const steps = (flow.steps || []).map((s) => (s.document_ids ? { ...s, document_ids: s.document_ids.filter((id) => kept.has(String(id))) } : s));
    return { name: template.name, flow: { ...flow, steps }, documents: files };
  }

  /** Stores a new template with its own copy of the documents of an export,
   *  and its first version, whose steps and substeps tick those copies; in
   *  one transaction. An id of a document that is not in the export is
   *  left out. */
  async function importTemplate({ name, flow, documents: files = [] }) {
    if (!Array.isArray(files)) throw new HttpError(400, "Documents must be an array");
    const templateId = await inTransaction(pool, async (db) => {
      const id = await templates.insertTemplate(db, name);
      const storedIds = new Map();
      for (const file of files) storedIds.set(String(file.id), (await documents.uploadDocument({ ...file, template_id: id }, db)).id);
      const snapshot = structuredClone(flow);
      const stored = (ids) => ids.flatMap((documentId) => storedIds.get(String(documentId)) || []);
      for (const step of snapshot.steps || []) {
        step.document_ids = stored(step.document_ids || []);
        for (const substep of step.substeps || []) if (substep.document_ids) substep.document_ids = stored(substep.document_ids);
      }
      await templates.insertVersion(db, id, snapshot, "Eerste versie");
      return id;
    });
    return templates.getTemplate(templateId);
  }

  /** "Opslaan als nieuw template": a new template with `flow`, and a copy of
   *  the library of template `sourceId`. Without `sourceId` the new library
   *  is empty. */
  async function copyTemplate(name, flow, sourceId) {
    return importTemplate({ name, flow, documents: sourceId ? await libraryFiles(sourceId) : [] });
  }

  return { exportTemplate, importTemplate, copyTemplate };
}

module.exports = { createTemplateService };
