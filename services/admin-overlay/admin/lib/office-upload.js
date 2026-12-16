"use strict";
// Opening an Office file a user uploaded, so the assistant can change it. Unlike a
// template, such a file is only ever given back to the user who uploaded it, so
// what is already in it (pictures, charts, links) stays as it is. It is refused
// when it carries macros or when it cannot be read with certainty.

const { strFromU8 } = require("fflate");
const { OfficeError, TYPES } = require("./office-store");
const { TemplateError, unpack, assertReadableParts, hasMacros } = require("./office-package");

const MAIN_TYPES = Object.freeze({
  word: Object.freeze({ part: "word/document.xml", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml", noun: "Word-document" }),
  powerpoint: Object.freeze({ part: "ppt/presentation.xml", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml", noun: "PowerPoint-presentatie" }),
  excel: Object.freeze({ part: "xl/workbook.xml", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml", noun: "Excel-werkmap" }),
});
const EDIT_LIMITS = Object.freeze({ operations: 50, text: 20000, markdown: 100000, outline: 120000, line: 400 });

/** Unzips an uploaded file of the given type, or throws an OfficeError that says why it cannot be changed. */
function openUpload(buffer, type) {
  const spec = MAIN_TYPES[type];
  if (!spec) throw new OfficeError("UNKNOWN_TOOL", "Onbekend documenttype", 404);
  const extension = TYPES[type].extension;
  const unreadable = () => new OfficeError("UPLOAD_UNREADABLE", `Het bestand kon niet als ${spec.noun} (.${extension}) worden gelezen. Sla het opnieuw op in Office en upload het nog eens.`);
  let files;
  try { files = unpack(buffer, { code: "UPLOAD_UNREADABLE", message: "x" }); }
  catch (error) {
    if (error instanceof TemplateError && error.code === "TEMPLATE_TOO_LARGE") throw new OfficeError("UPLOAD_TOO_LARGE", "Het bestand is te groot om aan te passen (maximaal 10 MB).", 413);
    throw unreadable();
  }
  assertReadableParts(files, unreadable);
  const contentTypes = files["[Content_Types].xml"] ? strFromU8(files["[Content_Types].xml"]) : "";
  if (hasMacros(files) || /macroEnabled/i.test(contentTypes)) {
    throw new OfficeError("UPLOAD_MACROS", `Het bestand bevat macro's en kan daarom niet worden aangepast. Sla het op als .${extension} zonder macro's.`);
  }
  if (!files[spec.part] || !contentTypes.includes(spec.type)) throw unreadable();
  return files;
}

/** Operations as the assistant sends them: a list of objects that each name an operation. */
function operationList(value) {
  if (!Array.isArray(value) || !value.length) throw new OfficeError("EDIT_INVALID", "operations moet een lijst met minstens één bewerking zijn");
  if (value.length > EDIT_LIMITS.operations) throw new OfficeError("EDIT_INVALID", `Maximaal ${EDIT_LIMITS.operations} bewerkingen per keer`);
  return value.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof entry.op !== "string") throw new OfficeError("EDIT_INVALID", `Bewerking ${index + 1}: geef een object met op`);
    return entry;
  });
}

/** Helpers that read one field of an operation and say which operation is wrong. */
function reader(operation, index) {
  const wrong = (message) => new OfficeError("EDIT_INVALID", `Bewerking ${index + 1} (${String(operation.op).slice(0, 40)}): ${message}`);
  return {
    wrong,
    only(...allowed) { for (const key of Object.keys(operation)) if (key !== "op" && !allowed.includes(key)) throw wrong(`onbekend veld ${key.slice(0, 40)}`); },
    text(key, { required = true, max = EDIT_LIMITS.text, empty = false } = {}) {
      const value = operation[key];
      if (value === undefined || value === null) { if (required) throw wrong(`${key} is verplicht`); return undefined; }
      if (typeof value !== "string" && typeof value !== "number") throw wrong(`${key} moet tekst zijn`);
      const result = String(value);
      if (result.length > max) throw wrong(`${key} is langer dan ${max} tekens`);
      if (!empty && !result) throw wrong(`${key} mag niet leeg zijn`);
      return result;
    },
    number(key, { required = true, min = 1, max = 1000000 } = {}) {
      const value = operation[key];
      if (value === undefined || value === null) { if (required) throw wrong(`${key} is verplicht`); return undefined; }
      const result = typeof value === "string" && /^\d{1,7}$/.test(value) ? Number(value) : value;
      if (!Number.isSafeInteger(result) || result < min || result > max) throw wrong(`${key} moet een geheel getal van ${min} tot ${max} zijn`);
      return result;
    },
    flag(key) {
      const value = operation[key];
      if (value === undefined) return false;
      if (typeof value !== "boolean") throw wrong(`${key} moet true of false zijn`);
      return value;
    },
  };
}

/** One line of an outline; a long text is cut and says how much is left out. */
function outlineLine(text, max = EDIT_LIMITS.line) {
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}… [+${flat.length - max} tekens]` : flat;
}

module.exports = { MAIN_TYPES, EDIT_LIMITS, openUpload, operationList, reader, outlineLine };
