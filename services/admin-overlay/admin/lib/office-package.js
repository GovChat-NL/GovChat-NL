"use strict";
// What every Office renderer shares: the names of the placeholders, the limits
// for uploaded templates and the safe unpacking of an Office file (a ZIP).

const { unzipSync, strFromU8, strToU8 } = require("fflate");
const { cleanText } = require("./office-markdown");

const TEMPLATE_LIMITS = Object.freeze({ bytes: 10 * 1024 * 1024, entries: 2000, unpackedBytes: 80 * 1024 * 1024 });
// Placeholders the generator fills itself. Any other {{name}} in a template is a field the assistant may fill.
const RESERVED = Object.freeze(["titel", "ondertitel", "datum", "inhoud", "ai_vermelding"]);
const FIELD_NAME = /^[\p{L}\p{N}_-]{1,40}$/u;
const AI_NOTE = "Opgesteld met hulp van AI. Controleer de inhoud voordat je dit document gebruikt of deelt.";

class TemplateError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Unzips an uploaded file with limits on size, entry count and paths. `wrong` describes the expected file kind. */
function unpack(buffer, wrong) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) throw new TemplateError(wrong.code, wrong.message);
  if (buffer.length > TEMPLATE_LIMITS.bytes) throw new TemplateError("TEMPLATE_TOO_LARGE", "Het sjabloon is groter dan 10 MB.");
  let count = 0;
  let total = 0;
  try {
    return unzipSync(buffer, { filter(file) {
      count++;
      total += file.originalSize;
      if (count > TEMPLATE_LIMITS.entries || total > TEMPLATE_LIMITS.unpackedBytes) throw new TemplateError("TEMPLATE_TOO_LARGE", "Het sjabloon bevat te veel of te grote onderdelen.");
      if (file.name.startsWith("/") || file.name.includes("\\") || file.name.split("/").includes("..")) throw new TemplateError("TEMPLATE_INVALID", "Het sjabloon bevat een ongeldig pad.");
      return true;
    } });
  } catch (error) {
    if (error instanceof TemplateError) throw error;
    throw new TemplateError(wrong.code, wrong.unreadable || wrong.message);
  }
}

// Author names are personal data and do not belong in every generated document.
function stripAuthors(files) {
  if (!files["docProps/core.xml"]) return;
  files["docProps/core.xml"] = strToU8(strFromU8(files["docProps/core.xml"])
    .replace(/<dc:creator>[\s\S]*?<\/dc:creator>/, "<dc:creator></dc:creator>")
    .replace(/<cp:lastModifiedBy>[\s\S]*?<\/cp:lastModifiedBy>/, "<cp:lastModifiedBy></cp:lastModifiedBy>"));
}

function dutchDate(now, timeZone) {
  return new Intl.DateTimeFormat("nl-NL", { dateStyle: "long", timeZone }).format(now);
}

function safeFilename(value, fallback = "document") {
  const base = cleanText(value).normalize("NFC").replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().replace(/\s+/g, "-").slice(0, 80);
  return base || fallback;
}

module.exports = { TEMPLATE_LIMITS, RESERVED, FIELD_NAME, AI_NOTE, TemplateError, unpack, stripAuthors, dutchDate, safeFilename };
