"use strict";

/**
 * All feedback as one Excel file: a sheet with the feedback on answers and
 * a sheet with the general feedback. Every stored item is in it, with every
 * stored field.
 */

const writeExcelFile = require("write-excel-file/node");
const { mapObjectsToDataRows } = writeExcelFile;

const RATINGS = { up: "Positief", down: "Negatief" };
const CATEGORIES = { generic: "Algemeen", process: "Proces", app: "App" };
// What the feedback is about, by the kind of the message. Feedback on an
// ordinary answer has no kind.
const KINDS = { instrumenten: "Instrumentenkiezer" };
const DATE_FORMAT = "dd-mm-yyyy hh:mm";

const column = (header, value, width = 20) => ({ header, value, width });
const date = (item) => new Date(item.created_at);
// One sheet: a row per item, under the headers of the columns.
const sheet = (name, items, columns) => ({ sheet: name, dateFormat: DATE_FORMAT, columns, data: mapObjectsToDataRows(items, columns) });

/** An answer feedback item with the names its ids stand for: the template
 *  and the version it was given on, and the step and substep in that
 *  version. A name is empty when the template or the step is gone. */
function named(item, templates) {
  const template = templates.find((t) => t.versions.some((v) => v.id === String(item.version_id)));
  const version = template && template.versions.find((v) => v.id === String(item.version_id));
  const step = ((version && version.snapshot.steps) || []).find((s) => s.id === item.step_id);
  const substep = ((step && step.substeps) || []).find((s) => s.id === item.substep_id);
  return { ...item, template: template ? template.name : "", version: version ? version.version : null, step: step ? step.title : "", substep: substep ? substep.title : "" };
}

/** The file, as a Buffer. `answers` and `general` are the items of the two
 *  feedback lists, `templates` the templates with their versions. */
function feedbackWorkbook({ answers, general, templates }) {
  return writeExcelFile([
    sheet("Antwoordfeedback", answers.map((item) => named(item, templates)), [
      column("Datum", date),
      column("Oordeel", (i) => RATINGS[i.rating] || i.rating, 12),
      column("Opmerking", (i) => i.comment, 60),
      column("Template", (i) => i.template, 30),
      column("Versie", (i) => i.version, 8),
      column("Stap", (i) => i.step, 30),
      column("Deelstap", (i) => i.substep, 30),
      column("Over", (i) => KINDS[i.kind] || i.kind || "", 20),
      column("Feedback-id", (i) => i.id, 12),
      column("Versie-id", (i) => i.version_id, 12),
      column("Stap-id", (i) => i.step_id),
      column("Deelstap-id", (i) => i.substep_id),
    ]),
    sheet("Algemene feedback", general, [
      column("Datum", date),
      column("E-mail", (i) => i.email, 30),
      column("Categorie", (i) => CATEGORIES[i.category] || i.category, 12),
      column("Tekst", (i) => i.text, 80),
      column("Feedback-id", (i) => i.id, 12),
    ]),
  ]).toBuffer();
}

module.exports = { feedbackWorkbook };
