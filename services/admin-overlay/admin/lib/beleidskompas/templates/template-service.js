"use strict";

/**
 * What a template does together with its documents and instrumentenkoffer:
 * exporting a template with the documents of its library and the instruments
 * of its version, importing such an export, and saving a template as a new
 * one with a copy of its library.
 *
 * `templates`, `documents` and `instruments` are the repositories, `pool` is
 * the pg pool of the Beleidskompas database.
 */

const { HttpError } = require("../shared/errors");
const { inTransaction } = require("../shared/transaction");

function createTemplateService({ pool, templates, documents, instruments }) {
  /** The documents of the library of a template, each with its file. */
  async function libraryFiles(templateId) {
    return (await documents.listFiles(templateId)).map(({ content, ...document }) => ({ ...document, content_base64: content.toString("base64") }));
  }

  /** A version of a template, with the files of the documents of its library
   *  and its instruments and images. */
  async function exportTemplate(templateId, versionId) {
    const template = await templates.getTemplate(templateId);
    const version = template.versions.find((v) => v.id === String(versionId));
    if (!version) throw new HttpError(404, "Exporteren mislukt: versie niet gevonden. Kies een versie in het templatemenu en probeer het opnieuw.");
    const flow = version.snapshot;
    const files = await libraryFiles(template.id);
    // A deleted document is left out, and so are its ids in the steps.
    const kept = new Set(files.map((file) => file.id));
    const steps = (flow.steps || []).map((s) => (s.document_ids ? { ...s, document_ids: s.document_ids.filter((id) => kept.has(String(id))) } : s));
    return {
      name: template.name,
      flow: { ...flow, steps },
      documents: files,
      instruments: (await instruments.exportInstrumentenkoffer(versionId)).instruments,
      instrument_images: await instruments.exportImages(versionId),
    };
  }

  /** Stores a new template with its own copy of the documents of an export,
   *  its instrumentenkoffer, and its first version, whose steps and substeps
   *  tick those copies; in one transaction. An id of a document that is not
   *  in the export is left out. `image_ids` are stored images that join the
   *  uploaded `instrument_images`. */
  async function importTemplate({ name, flow, documents: files = [], instruments: instrumentList = [], instrument_images: imageFiles = [], image_ids: storedImageIds = [] }) {
    if (!Array.isArray(files)) throw new HttpError(400, "Documents must be an array");
    if (!Array.isArray(instrumentList)) throw new HttpError(400, "instruments must be an array");
    if (!Array.isArray(imageFiles)) throw new HttpError(400, "instrument_images must be an array");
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
      const imageIds = [...storedImageIds];
      for (const file of imageFiles) imageIds.push((await instruments.uploadImage(id, file, db)).id);
      await templates.insertVersion(db, id, snapshot, "Eerste versie", { instruments: instrumentList, image_ids: imageIds });
      return id;
    });
    return templates.getTemplate(templateId);
  }

  /** "Opslaan als nieuw template": a new template with `flow`, a copy of the
   *  library of template `sourceId`, and the `koffer` (instruments and image
   *  ids) of the version. Without `sourceId` the new library is empty. */
  async function copyTemplate(name, flow, sourceId, koffer = {}) {
    return importTemplate({
      name, flow, documents: sourceId ? await libraryFiles(sourceId) : [],
      instruments: koffer.instruments || [], image_ids: koffer.image_ids || [],
    });
  }

  return { exportTemplate, importTemplate, copyTemplate };
}

module.exports = { createTemplateService };