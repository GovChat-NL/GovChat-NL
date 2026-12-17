"use strict";
// Changes a Word document a user uploaded (or one the assistant made earlier).
// The assistant is shown the paragraphs with a number and names the paragraph it
// wants to change; only that paragraph's XML is touched. New content is written
// as Markdown and becomes real Word elements, the same way as in a new document.

const crypto = require("node:crypto");
const docx = require("docx");
const { zipSync, strFromU8, strToU8 } = require("fflate");
const { OfficeError } = require("./office-store");
const { parseMarkdown } = require("./office-markdown");
const { decodeXml } = require("./office-package");
const { blockElements, styleIds, NUMBERING } = require("./office-word");
const { escapeXml, tags, elements, attribute, Tracked, replaceInSegments } = require("./office-xml");
const { EDIT_LIMITS, openUpload, operationList, reader, outlineLine } = require("./office-upload");

const DOCUMENT = "word/document.xml";
// Text in these belongs to a drawing, a text box or a deleted tracked change, not to the paragraph itself.
const NOT_PARAGRAPH_TEXT = Object.freeze(["w:pPr", "w:drawing", "w:pict", "w:object", "mc:AlternateContent", "w:del", "w:moveFrom"]);

/** The paragraphs and tables of the body, in document order. A paragraph inside a text box is not listed. */
function scanBody(xml) {
  const paragraphs = [];
  const tables = [];
  const body = elements(xml, "w:body")[0];
  if (!body) throw new OfficeError("UPLOAD_UNREADABLE", "Het document heeft geen tekst die kan worden aangepast.");
  let paragraphDepth = 0;
  let tableDepth = 0;
  let paragraph = null;
  let table = null;
  let row = null;
  let cell = null;
  for (const tag of tags(xml, body.innerStart, body.innerEnd)) {
    if (tag.name === "w:p") {
      if (tag.kind === "empty") { if (!paragraphDepth) paragraphs.push({ start: tag.start, end: tag.end, ...place() }); }
      else if (tag.kind === "open") { if (!paragraphDepth++) paragraph = { start: tag.start, end: -1, ...place() }; }
      else if (paragraphDepth && !--paragraphDepth) { paragraph.end = tag.end; paragraphs.push(paragraph); paragraph = null; }
    } else if (paragraphDepth) continue;
    else if (tag.name === "w:tbl" && tag.kind !== "empty") {
      if (tag.kind === "open") { if (!tableDepth++) { table = { start: tag.start, end: -1, rows: [] }; tables.push(table); } }
      else if (tableDepth && !--tableDepth) { table.end = tag.end; table = null; }
    } else if (tableDepth === 1 && tag.name === "w:tr" && tag.kind !== "empty") {
      if (tag.kind === "open") { row = { start: tag.start, end: -1, cells: 0 }; table.rows.push(row); }
      else if (row) { row.end = tag.end; row = null; }
    } else if (tableDepth === 1 && tag.name === "w:tc" && tag.kind !== "empty" && row) {
      if (tag.kind === "open") cell = ++row.cells; else cell = null;
    }
  }
  function place() {
    return table && row && cell ? { table: tables.length, row: table.rows.length, column: cell } : {};
  }
  return { paragraphs, tables: tables.filter((entry) => entry.end !== -1) };
}

/** What one paragraph holds: its style, whether it is a list item and its text elements with their decoded text. */
function readParagraph(source) {
  const properties = elements(source, "w:pPr")[0];
  const head = properties ? source.slice(properties.start, properties.end) : "";
  const segments = elements(source, "w:t", { skip: NOT_PARAGRAPH_TEXT }).filter((entry) => !entry.empty)
    .map((entry) => ({ start: entry.start, end: entry.end, text: decodeXml(source.slice(entry.innerStart, entry.innerEnd)) }));
  // Tabs and line breaks separate words for a reader; show them as a space.
  let shown = "";
  let at = 0;
  for (const tag of tags(source)) {
    if (tag.kind === "close" || !["w:tab", "w:br", "w:cr"].includes(tag.name)) continue;
    if (properties && tag.start >= properties.start && tag.end <= properties.end) continue;
    while (at < segments.length && segments[at].end <= tag.start) shown += segments[at++].text;
    shown += " ";
  }
  while (at < segments.length) shown += segments[at++].text;
  return {
    style: head.match(/<w:pStyle\b[^>]*w:val="([^"]*)"/)?.[1] || "",
    listItem: /<w:numPr\b/.test(head),
    section: /<w:sectPr\b/.test(head),
    markFormat: head.match(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/)?.[0] || "",
    segments,
    text: shown,
  };
}

const textElement = (value) => `<w:t xml:space="preserve">${escapeXml(value)}</w:t>`;

/** Heading level per paragraph style id, from the names in styles.xml ("heading 1", "Kop 2", "Title"). */
function headingLevels(stylesXml) {
  const levels = new Map();
  for (const match of stylesXml.matchAll(/<w:style\b([^>]*)>\s*<w:name\b[^>]*w:val="([^"]*)"/g)) {
    const id = match[1].match(/w:styleId="([^"]+)"/)?.[1];
    const name = decodeXml(match[2]).toLowerCase();
    const level = name.match(/^(?:heading|kop)\s*([1-9])$/)?.[1];
    if (id && level) levels.set(id, Math.min(4, Number(level)));
    else if (id && (name === "title" || name === "titel")) levels.set(id, 0);
  }
  return levels;
}

function openDocument(buffer) {
  const files = openUpload(buffer, "word");
  const xml = strFromU8(files[DOCUMENT]);
  const levels = headingLevels(files["word/styles.xml"] ? strFromU8(files["word/styles.xml"]) : "");
  return { files, xml, levels };
}

function describe(paragraph, info, levels) {
  const marks = [];
  if (levels.has(info.style)) marks.push(levels.get(info.style) === 0 ? "titel" : `kop ${levels.get(info.style)}`);
  else if (info.listItem) marks.push("lijst");
  if (paragraph.table) marks.push(`tabel ${paragraph.table}, rij ${paragraph.row}, kolom ${paragraph.column}`);
  return marks.length ? `(${marks.join("; ")}) ` : "";
}

/** The document as numbered paragraphs, for the assistant to choose from. */
function outline(buffer) {
  const { xml, levels } = openDocument(buffer);
  const { paragraphs, tables } = scanBody(xml);
  const lines = [];
  let size = 0;
  let shownCount = 0;
  for (const [index, paragraph] of paragraphs.entries()) {
    const info = readParagraph(xml.slice(paragraph.start, paragraph.end));
    const line = `[${index + 1}] ${describe(paragraph, info, levels)}${outlineLine(info.text)}`.trimEnd();
    if (size + line.length > EDIT_LIMITS.outline) break;
    lines.push(line);
    size += line.length + 1;
    shownCount++;
  }
  return {
    paragraphs: paragraphs.length,
    tables: tables.map((table, index) => ({ table: index + 1, rows: table.rows.length })),
    content: lines.join("\n"),
    ...(shownCount < paragraphs.length ? { truncated: `Alleen alinea 1 tot en met ${shownCount} van ${paragraphs.length} zijn getoond.` } : {}),
  };
}

/** The text of the document as blocks for the read-only view in the chat. */
function previewBlocks(buffer) {
  const { xml, levels } = openDocument(buffer);
  const { paragraphs } = scanBody(xml);
  const blocks = [];
  const tables = new Map();
  for (const paragraph of paragraphs) {
    const info = readParagraph(xml.slice(paragraph.start, paragraph.end));
    const text = info.text.replace(/\s+/g, " ").trim();
    if (paragraph.table) {
      let table = tables.get(paragraph.table);
      if (!table) { table = { type: "table", cells: [] }; tables.set(paragraph.table, table); blocks.push(table); }
      const row = table.cells[paragraph.row - 1] ||= [];
      row[paragraph.column - 1] = [row[paragraph.column - 1], text].filter(Boolean).join(" ");
      continue;
    }
    if (!text) continue;
    const inlines = [{ text }];
    if (levels.has(info.style)) blocks.push({ type: "heading", level: Math.max(1, levels.get(info.style)), inlines });
    else if (info.listItem) blocks.push({ type: "item", ordered: false, level: 0, inlines });
    else blocks.push({ type: "paragraph", inlines });
  }
  for (const table of tables.values()) {
    const columns = Math.max(1, ...table.cells.map((row) => (row || []).length));
    table.rows = Array.from(table.cells, (row) => Array.from({ length: columns }, (_, c) => [{ text: row?.[c] || "" }]));
    delete table.cells;
  }
  return blocks;
}

// ── Changing paragraphs ──────────────────────────────────────────────
function setText(tracked, paragraph, value) {
  const source = tracked.slice(paragraph);
  const info = readParagraph(source);
  if (info.segments.length) {
    // The text takes the formatting of the first piece; the other pieces are emptied.
    for (const [index, segment] of [...info.segments.entries()].reverse()) {
      tracked.splice(paragraph.start + segment.start, paragraph.start + segment.end, textElement(index === 0 ? value : ""));
    }
    return;
  }
  if (!value) return;
  const run = `<w:r>${info.markFormat}${textElement(value)}</w:r>`;
  if (/^<w:p\b[^>]*\/>$/.test(source)) tracked.splice(paragraph.start, paragraph.end, `${source.slice(0, -2)}>${run}</w:p>`);
  else tracked.splice(paragraph.end - "</w:p>".length, paragraph.end - "</w:p>".length, run);
}

function replaceText(tracked, paragraph, find, replacement, all) {
  const info = readParagraph(tracked.slice(paragraph));
  const result = replaceInSegments(info.segments, find, replacement, { all });
  for (const change of result.changes) tracked.splice(paragraph.start + change.segment.start, paragraph.start + change.segment.end, textElement(change.value));
  return result.count;
}

function countText(tracked, paragraph, find) {
  const joined = readParagraph(tracked.slice(paragraph)).segments.map((segment) => segment.text).join("");
  let count = 0;
  for (let at = joined.indexOf(find); at !== -1; at = joined.indexOf(find, at + find.length)) count++;
  return count;
}

/** A copy of a table row with new text in its cells, without what must be unique or belongs to the header. */
function newRow(source, cells) {
  let row = source.replace(/<w:tblHeader\b[^>]*\/>/g, "").replace(/<w:vMerge\b[^>]*\/>/g, "").replace(/\sw14:(?:paraId|textId)="[^"]*"/g, "");
  const found = elements(row, "w:tc").filter((cell) => cell.depth === 0);
  for (const [index, cell] of [...found.entries()].reverse()) {
    const inner = new Tracked(row.slice(cell.start, cell.end));
    const paragraphs = elements(inner.text, "w:p").filter((paragraph) => paragraph.depth === 0).map((paragraph) => inner.track({ start: paragraph.start, end: paragraph.end }));
    for (const extra of paragraphs.slice(1).reverse()) inner.splice(extra.start, extra.end, "");
    if (paragraphs[0]) setText(inner, paragraphs[0], cells[index] ?? "");
    row = row.slice(0, cell.start) + inner.text + row.slice(cell.end);
  }
  return { row, cells: found.length };
}

/**
 * Applies the operations to the document. Paragraph, table and row numbers are those of the outline,
 * whatever earlier operations in the same list added or removed. Nothing is written when one operation fails.
 */
async function applyEdits(buffer, operations) {
  const { files, xml } = openDocument(buffer);
  const tracked = new Tracked(xml);
  const scanned = scanBody(xml);
  const paragraphs = scanned.paragraphs.map((paragraph) => tracked.track(paragraph));
  const tables = scanned.tables.map((table) => { tracked.track(table); table.rows.forEach((row) => tracked.track(row)); return table; });
  const inserts = [];
  const changes = [];
  const marker = crypto.randomBytes(6).toString("hex");

  const paragraphAt = (read, key, options) => {
    const number = read.number(key, { max: paragraphs.length || 1, ...options });
    if (number === undefined) return undefined;
    const paragraph = paragraphs[number - 1];
    if (!paragraph || paragraph.gone) throw read.wrong(`alinea ${number} bestaat niet (meer)`);
    return { number, paragraph };
  };
  const tableAt = (read) => {
    const number = read.number("table", { max: tables.length || 1 });
    const table = tables[number - 1];
    if (!table || table.gone) throw read.wrong(`tabel ${number} bestaat niet`);
    return { number, table, rows: table.rows.filter((row) => !row.gone) };
  };
  const placeholder = (read, at) => {
    const markdown = read.text("markdown", { max: EDIT_LIMITS.markdown });
    if (!parseMarkdown(markdown).length) throw read.wrong("markdown bevat geen inhoud");
    const key = `govchat_${marker}_${inserts.length + 1}`;
    inserts.push({ key, markdown });
    tracked.splice(at, at, `<w:p><w:r><w:t>{{${key}}}</w:t></w:r></w:p>`);
  };

  for (const [index, operation] of operationList(operations).entries()) {
    const read = reader(operation, index);
    if (operation.op === "replace_text") {
      read.only("find", "replace", "paragraph", "all");
      const find = read.text("find");
      const replacement = read.text("replace", { empty: true });
      const all = read.flag("all");
      const target = paragraphAt(read, "paragraph", { required: false });
      const where = target ? [target.paragraph] : paragraphs.filter((paragraph) => !paragraph.gone);
      const total = where.reduce((sum, paragraph) => sum + countText(tracked, paragraph, find), 0);
      if (!total) throw read.wrong(`de tekst ${JSON.stringify(find.slice(0, 80))} komt niet voor${target ? ` in alinea ${target.number}` : ""}. Neem de tekst letterlijk over uit de inhoud van inspect.`);
      if (total > 1 && !all) throw read.wrong(`de tekst komt ${total} keer voor. Geef paragraph om één plek te kiezen, of all:true om ze allemaal te vervangen.`);
      for (const paragraph of where) replaceText(tracked, paragraph, find, replacement, true);
      changes.push(`Tekst vervangen op ${total} ${total === 1 ? "plek" : "plekken"}.`);
    } else if (operation.op === "set_paragraph") {
      read.only("paragraph", "text");
      const target = paragraphAt(read, "paragraph");
      setText(tracked, target.paragraph, read.text("text", { empty: true }).replace(/\s*\n\s*/g, " "));
      changes.push(`Alinea ${target.number} herschreven.`);
    } else if (operation.op === "insert") {
      read.only("after", "before", "markdown");
      const after = paragraphAt(read, "after", { required: false });
      const before = paragraphAt(read, "before", { required: false });
      if (!after === !before) throw read.wrong("geef after of before met een alineanummer");
      placeholder(read, after ? after.paragraph.end : before.paragraph.start);
      changes.push(`Inhoud ingevoegd ${after ? `na alinea ${after.number}` : `voor alinea ${before.number}`}.`);
    } else if (operation.op === "append") {
      read.only("markdown");
      // The end of the body, in front of the page settings of the last section.
      const end = tracked.text.lastIndexOf("</w:body>");
      const section = tracked.text.lastIndexOf("<w:sectPr", end);
      const last = section !== -1 && /^<w:sectPr\b[\s\S]*?(?:\/>|<\/w:sectPr>)\s*$/.test(tracked.text.slice(section, end));
      placeholder(read, last ? section : end);
      changes.push("Inhoud toegevoegd aan het einde van het document.");
    } else if (operation.op === "delete_paragraphs") {
      read.only("from", "to");
      const from = paragraphAt(read, "from");
      const to = paragraphAt(read, "to", { required: false }) || from;
      if (to.number < from.number) throw read.wrong("to moet gelijk aan of groter dan from zijn");
      let removed = 0;
      let emptied = 0;
      for (let number = from.number; number <= to.number; number++) {
        const paragraph = paragraphs[number - 1];
        if (paragraph.gone) continue;
        const info = readParagraph(tracked.slice(paragraph));
        // A table cell and a section need their paragraph, and a document needs at least one.
        const keep = paragraph.table || info.section || paragraphs.filter((entry) => !entry.gone).length === 1;
        if (keep) { setText(tracked, paragraph, ""); emptied++; }
        else { tracked.splice(paragraph.start, paragraph.end, ""); removed++; }
      }
      changes.push(`${removed} ${removed === 1 ? "alinea" : "alinea's"} verwijderd${emptied ? ` en ${emptied} leeggemaakt (in een tabel of aan het einde van een sectie)` : ""}.`);
    } else if (operation.op === "add_table_row") {
      read.only("table", "after_row", "cells");
      const target = tableAt(read);
      if (!target.rows.length) throw read.wrong("de tabel heeft geen rijen");
      const position = read.number("after_row", { required: false, max: target.table.rows.length }) ?? target.table.rows.findLastIndex((row) => !row.gone) + 1;
      const model = target.table.rows[position - 1];
      if (!model || model.gone) throw read.wrong(`rij ${position} bestaat niet (meer)`);
      if (!Array.isArray(operation.cells) || !operation.cells.length || operation.cells.length > 63) throw read.wrong("cells moet een lijst met de tekst per kolom zijn");
      const cells = operation.cells.map((value) => {
        if (value !== null && !["string", "number"].includes(typeof value)) throw read.wrong("cells mag alleen tekst bevatten");
        const text = String(value ?? "");
        if (text.length > EDIT_LIMITS.text) throw read.wrong("een cel is te lang");
        return text.replace(/\s*\n\s*/g, " ");
      });
      const made = newRow(tracked.slice(model), cells);
      if (cells.length > made.cells) throw read.wrong(`de tabel heeft ${made.cells} kolommen, maar cells heeft er ${cells.length}`);
      tracked.splice(model.end, model.end, made.row);
      changes.push(`Rij toegevoegd aan tabel ${target.number}, na rij ${position}.`);
    } else if (operation.op === "delete_table_row") {
      read.only("table", "row");
      const target = tableAt(read);
      const number = read.number("row", { max: target.table.rows.length || 1 });
      const row = target.table.rows[number - 1];
      if (!row || row.gone) throw read.wrong(`rij ${number} bestaat niet (meer)`);
      if (target.rows.length === 1) throw read.wrong("een tabel houdt minstens één rij");
      tracked.splice(row.start, row.end, "");
      changes.push(`Rij ${number} verwijderd uit tabel ${target.number}.`);
    } else {
      throw read.wrong("onbekende bewerking. Gebruik replace_text, set_paragraph, insert, append, delete_paragraphs, add_table_row of delete_table_row.");
    }
  }

  files[DOCUMENT] = strToU8(tracked.text);
  let result = Buffer.from(zipSync(files, { level: 6 }));
  if (inserts.length) {
    const styles = styleIds(files["word/styles.xml"] ? strFromU8(files["word/styles.xml"]) : "");
    const patches = Object.fromEntries(inserts.map(({ key, markdown }) => [key, { type: docx.PatchType.DOCUMENT, children: blockElements(parseMarkdown(markdown), styles) }]));
    result = await docx.patchDocument({ outputType: "nodebuffer", data: result, patches, numbering: NUMBERING, keepOriginalStyles: true });
  }
  return { buffer: result, changes };
}

const HELP = Object.freeze([
  'Alineanummers zijn de nummers tussen [ ] in content en blijven gelden voor alle bewerkingen in één aanroep.',
  '{"op":"replace_text","find":"letterlijke tekst","replace":"nieuwe tekst"} vervangt tekst met behoud van opmaak; voeg "paragraph":n toe voor één alinea of "all":true voor alle plekken.',
  '{"op":"set_paragraph","paragraph":n,"text":"nieuwe tekst"} herschrijft één alinea (ook een kop of een tabelcel) en houdt de stijl.',
  '{"op":"insert","after":n,"markdown":"..."} of "before":n voegt nieuwe alinea\'s, koppen (##), lijsten en tabellen in.',
  '{"op":"append","markdown":"..."} zet nieuwe inhoud aan het einde.',
  '{"op":"delete_paragraphs","from":n,"to":m} verwijdert alinea\'s.',
  '{"op":"add_table_row","table":t,"after_row":r,"cells":["a","b"]} en {"op":"delete_table_row","table":t,"row":r} wijzigen de rijen van een tabel.',
  "Kop- en voetteksten, afbeeldingen, tekstvakken en voetnoten blijven zoals ze zijn.",
]);

module.exports = { outline, previewBlocks, applyEdits, scanBody, readParagraph, HELP };
