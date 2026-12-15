"use strict";
// Builds Word documents from the block model of office-markdown.js, either in a
// neutral built-in layout or inside an organisation template (.docx/.dotx).
// Templates are inspected and cleaned on upload: no macros, no embedded objects,
// no references to files or servers outside the document.

const docx = require("docx");
const { unzipSync, zipSync, strFromU8, strToU8 } = require("fflate");
const { parseMarkdown, cleanText, plainText } = require("./office-markdown");

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAIN_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const MAIN_DOTX = "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";
const TEMPLATE_LIMITS = Object.freeze({ bytes: 10 * 1024 * 1024, entries: 2000, unpackedBytes: 80 * 1024 * 1024 });
// Placeholders the generator fills itself. Any other {{name}} in a template is a field the assistant may fill.
const RESERVED = Object.freeze(["titel", "ondertitel", "datum", "inhoud", "ai_vermelding"]);
const FIELD_NAME = /^[\p{L}\p{N}_-]{1,40}$/u;
const AI_NOTE = "Opgesteld met hulp van AI. Controleer de inhoud voordat je dit document gebruikt of deelt.";
const BULLETS = "govchat-bullets";
const NUMBERS = "govchat-numbers";

class TemplateError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const NUMBERING = Object.freeze({
  config: [
    { reference: BULLETS, levels: ["•", "–", "▪"].map((text, level) => ({ level, format: docx.LevelFormat.BULLET, text,
      alignment: docx.AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 + level * 360, hanging: 360 } } } })) },
    { reference: NUMBERS, levels: ["%1.", "%2.", "%3."].map((text, level) => ({ level,
      format: [docx.LevelFormat.DECIMAL, docx.LevelFormat.LOWER_LETTER, docx.LevelFormat.LOWER_ROMAN][level], text,
      alignment: docx.AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 + level * 360, hanging: 360 } } } })) },
  ],
});

function runs(parts, base = {}) {
  return (parts || []).map((part) => {
    const options = { text: part.text, ...base };
    if (part.bold) options.bold = true;
    if (part.italic) options.italics = true;
    if (part.code) options.font = "Consolas";
    if (part.link) {
      return new docx.ExternalHyperlink({ link: part.link, children: [new docx.TextRun({ ...options, style: "Hyperlink" })] });
    }
    return new docx.TextRun(options);
  });
}

// styles: style ids found in a template (see inspectTemplate). Without a template the
// built-in heading levels are used, which the neutral layout defines itself.
function paragraphStyle(styles, kind, level) {
  if (!styles) {
    if (kind === "title") return { heading: docx.HeadingLevel.TITLE };
    if (kind === "heading") return { heading: [docx.HeadingLevel.HEADING_1, docx.HeadingLevel.HEADING_2, docx.HeadingLevel.HEADING_3, docx.HeadingLevel.HEADING_4][level - 1] };
    return {};
  }
  const id = kind === "title" ? styles.title : kind === "subtitle" ? styles.subtitle : kind === "heading" ? styles.headings[level - 1] : undefined;
  return id ? { style: id } : {};
}

function headingRunFallback(styles, kind, level) {
  // A template without the heading style still gets a recognisable heading.
  if (!styles || paragraphStyle(styles, kind, level).style) return {};
  return { bold: true, size: kind === "title" ? 40 : [32, 28, 24, 22][level - 1] };
}

function tableElement(block, styles) {
  const columns = block.rows[0].length;
  return new docx.Table({
    width: { size: 100, type: docx.WidthType.PERCENTAGE },
    ...(styles?.table ? { style: styles.table } : {}),
    rows: block.rows.map((row, index) => new docx.TableRow({
      tableHeader: index === 0,
      children: Array.from({ length: columns }, (_, c) => new docx.TableCell({
        ...(index === 0 && !styles?.table ? { shading: { fill: "E8EEF2", type: docx.ShadingType.CLEAR, color: "auto" } } : {}),
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        children: [new docx.Paragraph({ children: runs(row[c], index === 0 ? { bold: true } : {}) })],
      })),
    })),
  });
}

function blockElements(blocks, styles) {
  const out = [];
  let instance = 0;
  for (const block of blocks) {
    if (block.type === "heading") {
      out.push(new docx.Paragraph({ ...paragraphStyle(styles, "heading", block.level), children: runs(block.inlines, headingRunFallback(styles, "heading", block.level)) }));
    } else if (block.type === "paragraph") {
      out.push(new docx.Paragraph({ children: runs(block.inlines), spacing: { after: 120 } }));
    } else if (block.type === "item") {
      if (block.ordered && block.start) instance++;
      out.push(new docx.Paragraph({ children: runs(block.inlines),
        numbering: { reference: block.ordered ? NUMBERS : BULLETS, level: block.level, ...(block.ordered ? { instance } : {}) } }));
    } else if (block.type === "quote") {
      out.push(new docx.Paragraph({ children: runs(block.inlines, { italics: true }), indent: { left: 567 }, spacing: { after: 120 } }));
    } else if (block.type === "code") {
      for (const line of block.lines) out.push(new docx.Paragraph({ children: [new docx.TextRun({ text: line, font: "Consolas", size: 18 })] }));
      out.push(new docx.Paragraph(""));
    } else if (block.type === "table" && block.rows.length) {
      out.push(tableElement(block, styles));
      out.push(new docx.Paragraph(""));
    }
  }
  return out;
}

function dutchDate(now, timeZone) {
  return new Intl.DateTimeFormat("nl-NL", { dateStyle: "long", timeZone }).format(now);
}

async function renderPlain({ title, subtitle, markdown, now = new Date(), timeZone = "Europe/Amsterdam" }) {
  const children = [new docx.Paragraph({ ...paragraphStyle(null, "title"), children: [new docx.TextRun(cleanText(title))] })];
  if (subtitle) children.push(new docx.Paragraph({ children: [new docx.TextRun({ text: cleanText(subtitle), color: "596878", size: 26 })] }));
  children.push(new docx.Paragraph({ children: [new docx.TextRun({ text: dutchDate(now, timeZone), color: "596878" })], spacing: { after: 240 } }));
  children.push(...blockElements(parseMarkdown(markdown), null));
  const heading = (size, before) => ({ run: { size, bold: true, color: "1A365D", font: "Calibri" }, paragraph: { spacing: { before, after: 120 } } });
  const document = new docx.Document({
    creator: "GovChat-NL",
    title: cleanText(title),
    numbering: NUMBERING,
    styles: { default: { document: { run: { font: "Calibri", size: 22 } },
      title: { run: { size: 44, bold: true, color: "1A365D", font: "Calibri" }, paragraph: { spacing: { after: 120 } } },
      heading1: heading(32, 360), heading2: heading(26, 280), heading3: heading(23, 220), heading4: heading(22, 200) } },
    sections: [{
      footers: { default: new docx.Footer({ children: [new docx.Paragraph({ alignment: docx.AlignmentType.CENTER,
        children: [new docx.TextRun({ text: AI_NOTE, size: 16, color: "7A8794" })] })] }) },
      children,
    }],
  });
  return docx.Packer.toBuffer(document);
}

// ── Templates ────────────────────────────────────────────────────────
function unpack(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw new TemplateError("TEMPLATE_NOT_WORD", "Het bestand is geen Word-document (.docx of .dotx).");
  }
  if (buffer.length > TEMPLATE_LIMITS.bytes) throw new TemplateError("TEMPLATE_TOO_LARGE", "Het sjabloon is groter dan 10 MB.");
  let count = 0;
  let total = 0;
  let files;
  try {
    files = unzipSync(buffer, { filter(file) {
      count++;
      total += file.originalSize;
      if (count > TEMPLATE_LIMITS.entries || total > TEMPLATE_LIMITS.unpackedBytes) throw new TemplateError("TEMPLATE_TOO_LARGE", "Het sjabloon bevat te veel of te grote onderdelen.");
      if (file.name.startsWith("/") || file.name.includes("\\") || file.name.split("/").includes("..")) throw new TemplateError("TEMPLATE_INVALID", "Het sjabloon bevat een ongeldig pad.");
      return true;
    } });
  } catch (error) {
    if (error instanceof TemplateError) throw error;
    throw new TemplateError("TEMPLATE_NOT_WORD", "Het bestand kon niet als Word-document worden gelezen.");
  }
  return files;
}

function styleIds(stylesXml) {
  const byName = new Map();
  const pattern = /<w:style\b([^>]*)>\s*<w:name\b[^>]*w:val="([^"]*)"/g;
  let match;
  while ((match = pattern.exec(stylesXml))) {
    const id = match[1].match(/w:styleId="([^"]+)"/)?.[1];
    const type = match[1].match(/w:type="([^"]+)"/)?.[1];
    if (id) byName.set(`${type}:${match[2].toLowerCase()}`, id);
  }
  const paragraph = (name) => byName.get(`paragraph:${name}`);
  return {
    title: paragraph("title"),
    subtitle: paragraph("subtitle"),
    headings: [1, 2, 3, 4].map((level) => paragraph(`heading ${level}`)),
    table: byName.get("table:table grid"),
  };
}

// Returns a cleaned .docx buffer plus what the generator needs to know about it.
async function inspectTemplate(buffer) {
  const files = unpack(buffer);
  const names = Object.keys(files);
  const contentTypesXml = files["[Content_Types].xml"] && strFromU8(files["[Content_Types].xml"]);
  if (!contentTypesXml || !files["word/document.xml"]) throw new TemplateError("TEMPLATE_NOT_WORD", "Het bestand is geen Word-document (.docx of .dotx).");
  if (/macroEnabled/i.test(contentTypesXml) || names.some((name) => /vbaProject|vbaData/i.test(name))) {
    throw new TemplateError("TEMPLATE_MACROS", "Het sjabloon bevat macro's. Sla het op als .docx of .dotx zonder macro's.");
  }
  if (!contentTypesXml.includes(MAIN_DOCX) && !contentTypesXml.includes(MAIN_DOTX)) {
    throw new TemplateError("TEMPLATE_NOT_WORD", "Het bestand is geen Word-document (.docx of .dotx).");
  }
  if (names.some((name) => /^word\/(embeddings|activeX)\//i.test(name))) {
    throw new TemplateError("TEMPLATE_EMBEDDED_OBJECT", "Het sjabloon bevat een ingesloten object of ActiveX-besturingselement. Verwijder dat eerst.");
  }
  for (const name of names.filter((entry) => entry.endsWith(".rels"))) {
    let rels = strFromU8(files[name]);
    // Word records the template a document was made from as a file path on the author's computer. Drop it.
    rels = rels.replace(/<Relationship\b[^>]*\/attachedTemplate"[^>]*\/>/g, "");
    for (const relation of rels.match(/<Relationship\b[^>]*>/g) || []) {
      if (/TargetMode="External"/i.test(relation) && !/\/hyperlink"/.test(relation)) {
        throw new TemplateError("TEMPLATE_EXTERNAL_REFERENCE", "Het sjabloon verwijst naar een bestand of server buiten het document (bijvoorbeeld een gekoppelde afbeelding). Sluit die in of verwijder de koppeling.");
      }
    }
    files[name] = strToU8(rels);
  }
  if (files["word/settings.xml"]) {
    files["word/settings.xml"] = strToU8(strFromU8(files["word/settings.xml"]).replace(/<w:attachedTemplate\b[^>]*\/>/g, ""));
  }
  // Author names are personal data and do not belong in every generated document.
  if (files["docProps/core.xml"]) {
    files["docProps/core.xml"] = strToU8(strFromU8(files["docProps/core.xml"])
      .replace(/<dc:creator>[\s\S]*?<\/dc:creator>/, "<dc:creator></dc:creator>")
      .replace(/<cp:lastModifiedBy>[\s\S]*?<\/cp:lastModifiedBy>/, "<cp:lastModifiedBy></cp:lastModifiedBy>"));
  }
  // A .dotx becomes a normal document, so the result opens as a document and not as a new template.
  files["[Content_Types].xml"] = strToU8(contentTypesXml.replace(MAIN_DOTX, MAIN_DOCX));
  const cleaned = Buffer.from(zipSync(files, { level: 6 }));
  let detected;
  try { detected = await docx.patchDetector({ data: cleaned }); }
  catch { throw new TemplateError("TEMPLATE_INVALID", "Het sjabloon kon niet worden gelezen."); }
  const placeholders = [...new Set(detected.map((key) => key.trim()))].filter((key) => FIELD_NAME.test(key)).slice(0, 40);
  return {
    buffer: cleaned,
    placeholders,
    fields: placeholders.filter((key) => !RESERVED.includes(key)),
    styles: styleIds(files["word/styles.xml"] ? strFromU8(files["word/styles.xml"]) : ""),
  };
}

// A template without {{inhoud}} gets the content at the end of the body, before the page settings.
function withContentPlaceholder(buffer) {
  const files = unzipSync(buffer);
  const xml = strFromU8(files["word/document.xml"]);
  const paragraph = "<w:p><w:r><w:t>{{inhoud}}</w:t></w:r></w:p>";
  const end = xml.lastIndexOf("</w:body>");
  if (end === -1) throw new TemplateError("TEMPLATE_INVALID", "Het sjabloon heeft geen documenttekst.");
  const section = xml.lastIndexOf("<w:sectPr", end);
  const sectionIsLast = section !== -1 && /^<w:sectPr\b[\s\S]*?(?:\/>|<\/w:sectPr>)\s*$/.test(xml.slice(section, end));
  const at = sectionIsLast ? section : end;
  files["word/document.xml"] = strToU8(xml.slice(0, at) + paragraph + xml.slice(at));
  return Buffer.from(zipSync(files, { level: 6 }));
}

async function renderTemplate({ template, title, subtitle, markdown, fields = {}, now = new Date(), timeZone = "Europe/Amsterdam" }) {
  const { styles, placeholders } = template;
  const has = (key) => placeholders.includes(key);
  const text = (value) => ({ type: docx.PatchType.PARAGRAPH, children: [new docx.TextRun(cleanText(value))] });
  const content = [];
  if (!has("titel")) {
    content.push(new docx.Paragraph({ ...paragraphStyle(styles, "title"), children: [new docx.TextRun({ text: cleanText(title), ...headingRunFallback(styles, "title") })] }));
    if (subtitle && !has("ondertitel")) content.push(new docx.Paragraph({ ...paragraphStyle(styles, "subtitle"), children: [new docx.TextRun(cleanText(subtitle))] }));
  }
  content.push(...blockElements(parseMarkdown(markdown), styles));
  const patches = {
    titel: text(title),
    ondertitel: text(subtitle || ""),
    datum: text(dutchDate(now, timeZone)),
    ai_vermelding: text(AI_NOTE),
    inhoud: { type: docx.PatchType.DOCUMENT, children: content },
  };
  // Template-specific fields: filled by the assistant, emptied when it gave nothing.
  for (const key of template.fields || []) patches[key] = text(Object.hasOwn(fields, key) ? fields[key] : "");
  const data = has("inhoud") ? template.buffer : withContentPlaceholder(template.buffer);
  return docx.patchDocument({ outputType: "nodebuffer", data, patches, numbering: NUMBERING,
    keepOriginalStyles: true, trimPlaceholders: true, properties: { title: cleanText(title), creator: "GovChat-NL" } });
}

function safeFilename(value, fallback = "document") {
  const base = cleanText(value).normalize("NFC").replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().replace(/\s+/g, "-").slice(0, 80);
  return base || fallback;
}

module.exports = { DOCX_MIME, RESERVED, FIELD_NAME, AI_NOTE, TEMPLATE_LIMITS, TemplateError, inspectTemplate, renderPlain, renderTemplate, safeFilename, plainText };
