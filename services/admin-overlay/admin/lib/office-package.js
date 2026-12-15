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

// The neutral colours and fonts, shared by the built-in presentation and workbook designs.
function themeXml() {
  const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const INK = "1F2933";
  const BRAND = "1A365D";
  const color = (name, value) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
  const font = (name) => `<a:${name}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (width) => `<a:ln w="${width}" cap="flat" cmpd="sng" algn="ctr">${fill}<a:prstDash val="solid"/></a:ln>`;
  const effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  return `${HEADER}<a:theme xmlns:a="${A}" name="GovChat-NL neutraal"><a:themeElements>`
    + `<a:clrScheme name="GovChat-NL">${color("dk1", INK)}${color("lt1", "FFFFFF")}${color("dk2", BRAND)}${color("lt2", "E8EEF2")}`
    + `${color("accent1", BRAND)}${color("accent2", "2B6CB0")}${color("accent3", "2F855A")}${color("accent4", "B7791F")}${color("accent5", "9B2C2C")}${color("accent6", "596878")}`
    + `${color("hlink", "1D4ED8")}${color("folHlink", "6B46C1")}</a:clrScheme>`
    + `<a:fontScheme name="GovChat-NL">${font("majorFont")}${font("minorFont")}</a:fontScheme>`
    + `<a:fmtScheme name="GovChat-NL"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>`
    + `<a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>`
    + "</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>";
}

module.exports = { themeXml, TEMPLATE_LIMITS, RESERVED, FIELD_NAME, AI_NOTE, TemplateError, unpack, stripAuthors, dutchDate, safeFilename };
