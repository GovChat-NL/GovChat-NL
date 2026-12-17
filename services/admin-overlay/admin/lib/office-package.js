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

// ── Refusing what a template must not carry ──────────────────────────
// A template ends up in every document made with it, so anything that runs code or
// fetches from outside the file is refused on upload. The checks read the package
// structure (relationships, content types) and not the names of folders, and refuse
// what they cannot read with certainty.
const XML_ENTITIES = Object.freeze({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" });

/** Decodes the predefined and numeric character references of XML, in one pass. */
function decodeXml(value) {
  return String(value).replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/g, (match, hex, decimal, name) => {
    if (name) return XML_ENTITIES[name];
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

/** The attributes of one start tag, whatever the quoting or spacing. */
function tagAttributes(tag) {
  const attributes = {};
  for (const match of tag.matchAll(/([^\s=<>/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes[match[1]] = decodeXml(match[2] ?? match[3]);
  return attributes;
}

const isXmlPart = (name) => /\.(xml|rels|vml)$/i.test(name);
const SAFE_HYPERLINK = /^(?:https?:\/\/|mailto:)/i;
const MACRO_RELATION = /\/(vbaProject|wordVbaData|attachedToolbars|xlMacrosheet|xlIntlMacrosheet|keyMapCustomizations)$/i;
const EMBEDDED_RELATION = /\/(oleObject|package|control|activeXControlBinary|aFChunk|subDocument|frame)$/i;
const EXTERNAL_RELATION = /\/(externalLink|externalLinkPath|connections|queryTable|webextension|webextensiontaskpanes|xlExternalLinkPath\/xlPathMissing|mailMergeSource|mailMergeHeaderSource)$/i;
const MACRO_TYPE = /macroEnabled|vbaProject|vbaData|macrosheet|ms-office\.vba|attachedToolbars/i;
const EMBEDDED_TYPE = /oleObject|activeX|ms-office\.activeX|\.control\b/i;
const EXTERNAL_TYPE = /externalLink|\.connections\+xml|queryTable|webextension/i;

function relationTags(source) {
  return (source.match(/<(?:[A-Za-z_][\w.-]*:)?Relationship\b[^>]*>/g) || []).map((tag) => {
    const attributes = tagAttributes(tag);
    return { tag, id: attributes.Id, type: attributes.Type || "", target: attributes.Target || "", external: /^external$/i.test((attributes.TargetMode || "").trim()) };
  });
}

/** Throws what `unreadable` makes when a part cannot be read with certainty: a name that differs only in case, another encoding, a document type or own entities. */
function assertReadableParts(files, unreadable) {
  const seen = new Set();
  for (const name of Object.keys(files)) {
    // Office treats part names without regard to case; two names that differ only in case hide one from the checks.
    const lower = name.toLowerCase();
    if (seen.has(lower)) throw unreadable();
    seen.add(lower);
    if (!isXmlPart(name) && name !== "[Content_Types].xml") continue;
    const data = files[name];
    // Only UTF-8 is read here. Another encoding, a document type or own entities could hide text from the checks.
    if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff) || data.includes(0)) throw unreadable();
    const head = strFromU8(data.subarray(0, 400));
    const encoding = head.match(/<\?xml\b[^>]*\bencoding\s*=\s*["']([^"']+)["']/i)?.[1];
    if (encoding && !/^utf-?8$/i.test(encoding)) throw unreadable();
    if (/<!DOCTYPE|<!ENTITY/i.test(strFromU8(data))) throw unreadable();
  }
}

/** What Office will take each part for, from [Content_Types].xml. */
function partTypes(files) {
  const contentTypes = files["[Content_Types].xml"] ? strFromU8(files["[Content_Types].xml"]) : "";
  const overrides = new Map();
  const defaults = new Map();
  for (const tag of contentTypes.match(/<(?:[A-Za-z_][\w.-]*:)?(?:Override|Default)\b[^>]*>/g) || []) {
    const attributes = tagAttributes(tag);
    if (attributes.PartName) overrides.set(attributes.PartName.replace(/^\//, "").toLowerCase(), attributes.ContentType || "");
    else if (attributes.Extension) defaults.set(attributes.Extension.toLowerCase(), attributes.ContentType || "");
  }
  return (name) => overrides.get(name.toLowerCase()) ?? defaults.get(name.split(".").pop().toLowerCase()) ?? "";
}

/** True when the package carries macros, by part name, content type or relationship. */
function hasMacros(files) {
  const names = Object.keys(files);
  if (names.some((name) => /vbaProject|vbaData|macrosheets/i.test(name))) return true;
  const typeOf = partTypes(files);
  if (names.some((name) => MACRO_TYPE.test(typeOf(name)))) return true;
  return names.filter((name) => /\.rels$/i.test(name)).some((name) => relationTags(strFromU8(files[name])).some((relation) => MACRO_RELATION.test(relation.type)));
}

/**
 * Throws a TemplateError when the package holds macros, embedded objects or anything
 * that points outside the file. `noun` names the kind of file in the message.
 */
function assertPassivePackage(files, noun) {
  const refuse = {
    macros: () => new TemplateError("TEMPLATE_MACROS", "Het sjabloon bevat macro's. Sla het op zonder macro's."),
    embedded: () => new TemplateError("TEMPLATE_EMBEDDED_OBJECT", "Het sjabloon bevat een ingesloten object of ActiveX-besturingselement. Verwijder dat eerst."),
    external: () => new TemplateError("TEMPLATE_EXTERNAL_REFERENCE", `Het sjabloon verwijst naar een bestand of server buiten ${noun} (bijvoorbeeld een gekoppelde afbeelding of een gegevensverbinding). Sluit die in of verwijder de koppeling.`),
    unreadable: () => new TemplateError("TEMPLATE_INVALID", "Het sjabloon bevat een onderdeel dat niet veilig kan worden gecontroleerd. Sla het opnieuw op in Office en probeer het nog eens."),
  };
  const names = Object.keys(files);
  assertReadableParts(files, refuse.unreadable);
  if (names.some((name) => /vbaProject|vbaData|macrosheets/i.test(name))) throw refuse.macros();
  if (names.some((name) => /(^|\/)(embeddings|activeX)\//i.test(name))) throw refuse.embedded();
  if (names.some((name) => /(^|\/)(externalLinks|queryTables|webextensions)\/|(^|\/)connections\.xml$/i.test(name))) throw refuse.external();

  const typeOf = partTypes(files);
  for (const name of names) {
    const type = typeOf(name);
    if (MACRO_TYPE.test(type)) throw refuse.macros();
    if (EMBEDDED_TYPE.test(type)) throw refuse.embedded();
    if (EXTERNAL_TYPE.test(type)) throw refuse.external();
  }

  for (const name of names.filter((entry) => /\.rels$/i.test(entry))) {
    const source = strFromU8(files[name]);
    const relations = relationTags(source);
    // Every mention of a target mode must belong to a relationship that was read.
    if ((source.match(/TargetMode/gi) || []).length !== relations.filter((relation) => /\bTargetMode\s*=/.test(relation.tag)).length) throw refuse.unreadable();
    for (const relation of relations) {
      if (MACRO_RELATION.test(relation.type)) throw refuse.macros();
      if (EMBEDDED_RELATION.test(relation.type)) throw refuse.embedded();
      if (EXTERNAL_RELATION.test(relation.type)) throw refuse.external();
      const target = relation.target.trim();
      const hyperlink = /\/hyperlink$/i.test(relation.type);
      // A link a reader may click is fine; anything Office fetches by itself is not.
      if (relation.external && !(hyperlink && SAFE_HYPERLINK.test(target))) throw refuse.external();
      if (!relation.external && /^(?:[a-z][a-z0-9+.-]*:|\\\\|\/\/)/i.test(target)) throw refuse.external();
    }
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

module.exports = { themeXml, TEMPLATE_LIMITS, RESERVED, FIELD_NAME, AI_NOTE, TemplateError, unpack, assertPassivePackage, assertReadableParts, hasMacros, decodeXml, tagAttributes, relationTags, stripAuthors, dutchDate, safeFilename };
