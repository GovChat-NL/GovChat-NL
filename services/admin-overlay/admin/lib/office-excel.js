"use strict";
// Builds Excel workbooks from the tables in the block model of office-markdown.js.
// Every table becomes a worksheet with a header row; text that is not a table
// goes to a sheet with notes. A workbook is always made inside a package that
// brings the styles and theme: the built-in neutral one, or an organisation
// template (.xlsx/.xltx) that was inspected on upload. Cells are written as plain
// values. A formula is only written when it consists of cell references,
// numbers and a short list of harmless functions.

const path = require("node:path").posix;
const { unzipSync, zipSync, strFromU8, strToU8 } = require("fflate");
const { parseMarkdown, cleanText, plainText } = require("./office-markdown");
const { RESERVED, FIELD_NAME, AI_NOTE, TemplateError, unpack, assertPassivePackage, decodeXml, stripAuthors, dutchDate, safeFilename, themeXml } = require("./office-package");

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAIN_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const MAIN_XLTX = "application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml";
const SHEET_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NOT_EXCEL = Object.freeze({ code: "TEMPLATE_NOT_EXCEL", message: "Het bestand is geen Excel-werkmap (.xlsx of .xltx).",
  unreadable: "Het bestand kon niet als Excel-werkmap worden gelezen." });
const LIMITS = Object.freeze({ sheets: 50, rows: 20000, columns: 30, formula: 200 });
const NOTES_SHEET = "Toelichting";
const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
// Functions a formula may use. They only calculate with cells of the workbook itself.
const FUNCTIONS = Object.freeze(["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "MEDIAN", "ROUND", "ROUNDUP", "ROUNDDOWN", "ABS", "IF"]);
// Dutch Excel shows these names; the file format wants the English ones.
const DUTCH_FUNCTIONS = Object.freeze({ SOM: "SUM", GEMIDDELDE: "AVERAGE", AANTAL: "COUNT", AANTALARG: "COUNTA", MEDIAAN: "MEDIAN", AFRONDEN: "ROUND",
  "AFRONDEN.NAAR.BOVEN": "ROUNDUP", "AFRONDEN.NAAR.BENEDEN": "ROUNDDOWN", ALS: "IF" });
// Number formats of a data cell, in the order of the cell styles added to a workbook.
const FORMATS = Object.freeze(["general", "integer", "decimal", "percent", "percent2", "euro", "euro0", "date"]);

const xml = (value) => cleanText(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);

class NoTableError extends Error {
  constructor() { super("Er staat geen tabel in de inhoud"); this.code = "NO_TABLE"; }
}

// ── From Markdown to cells ───────────────────────────────────────────
function number(text) {
  // Dutch and English notation; a value with a leading zero (a phone number, a code) stays text.
  let digits = text;
  // 0,125 and 0.125 are decimals: a group of thousands never starts with a lone zero.
  if (/^-?0[.,]\d+$/.test(digits)) digits = digits.replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(digits)) digits = digits.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(digits)) digits = digits.replace(/,/g, "");
  else if (/^-?\d+,\d+$/.test(digits)) digits = digits.replace(",", ".");
  else if (!/^-?\d+(\.\d+)?$/.test(digits)) return null;
  if (/^-?0\d/.test(digits) || digits.replace(/\D/g, "").length > 15) return null;
  const value = Number(digits);
  return Number.isFinite(value) ? { value, grouped: digits !== text.replace(",", "."), decimals: digits.includes(".") } : null;
}

// A date as 2027-03-01 or 1-3-2027 becomes a real date (Excel counts days from 30 December 1899).
function date(text) {
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/) || text.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (!match) return null;
  const [year, month, dayOfMonth] = match[1].length === 4 ? [match[1], match[2], match[3]].map(Number) : [match[3], match[2], match[1]].map(Number);
  const time = Date.UTC(year, month - 1, dayOfMonth);
  const check = new Date(time);
  if (year < 1900 || year > 9999 || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== dayOfMonth) return null;
  return Math.round((time - Date.UTC(1899, 11, 30)) / 86400000);
}

function formula(text) {
  const source = text.slice(1).replace(/\s+/g, "").replace(/;/g, ",").toUpperCase().replace(/[A-Z.]+(?=\()/g, (name) => DUTCH_FUNCTIONS[name] || name);
  if (!source || source.length > LIMITS.formula) return null;
  const rest = source
    .replace(/[A-Z]+(?=\()/g, (name) => (FUNCTIONS.includes(name) ? "" : "!"))
    .replace(/\$?[A-Z]{1,3}\$?[1-9]\d{0,6}/g, "")
    .replace(/\d+(\.\d+)?/g, "")
    .replace(/[-+*/^(),:<>=%]/g, "");
  return rest ? null : source;
}

/** One cell: a number with a format, an allowed formula, or text exactly as written. */
function cell(raw, inlines) {
  const source = cleanText(raw).trim();
  const bold = /^(\*\*|__).+\1$/.test(source);
  const text = bold || !source.startsWith("=") ? plainText(inlines).trim() : source;
  if (text.startsWith("=")) {
    const allowed = formula(text);
    return allowed ? { kind: "formula", value: allowed, format: "general", bold } : { kind: "text", value: text, bold };
  }
  const day = date(text);
  if (day !== null) return { kind: "number", value: day, format: "date", bold };
  const euro = text.match(/^(?:€|EUR)\s*(-?[\d.,]+)$/i) || text.match(/^(-?[\d.,]+)\s*(?:€|EUR)$/i);
  const percent = text.match(/^(-?[\d.,]+)\s*%$/);
  const parsed = number(euro ? euro[1] : percent ? percent[1] : text);
  if (!parsed) return { kind: "text", value: text, bold };
  if (euro) return { kind: "number", value: parsed.value, format: parsed.decimals ? "euro" : "euro0", bold };
  if (percent) return { kind: "number", value: parsed.value / 100, format: parsed.decimals ? "percent2" : "percent", bold };
  return { kind: "number", value: parsed.value, format: parsed.grouped ? (parsed.decimals ? "decimal" : "integer") : "general", bold };
}

function sheetName(wanted, taken) {
  const base = cleanText(wanted).replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31).trim() || "Blad";
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()) || name.toLowerCase() === "history"; n++) {
    const suffix = ` (${n})`;
    name = base.slice(0, 31 - suffix.length).trim() + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** Tables become sheets (named after the heading above them); everything else becomes a line of notes. */
function planWorkbook(markdown, existing = [], tables = []) {
  const taken = new Set(existing.map((name) => name.toLowerCase()));
  taken.add(NOTES_SHEET.toLowerCase());
  const sheets = [];
  const notes = [];
  let heading = "";
  let pending = "";
  let counter = 0;
  let total = 0;
  // Tables read from a stored dataset come first. Their values are used as stored:
  // a number stays that number and text is never read as a formula or a date.
  for (const table of tables) {
    if (sheets.length >= LIMITS.sheets) throw new RangeError("Too many sheets");
    if (!table.header.length || table.header.length > LIMITS.columns) throw new RangeError("Too many columns");
    total += table.rows.length + 1;
    if (total > LIMITS.rows) throw new RangeError("Too many rows");
    sheets.push({ name: sheetName(table.name || `Blad${sheets.length + 1}`, taken), rows: [
      table.header.map((value) => ({ kind: "text", value: cleanText(String(value)).trim(), header: true })),
      ...table.rows.map((row) => table.header.map((_, c) => (typeof row[c] === "number" && Number.isFinite(row[c])
        ? { kind: "number", value: row[c], format: "general" }
        : { kind: "text", value: row[c] === null || row[c] === undefined ? "" : cleanText(String(row[c])) }))),
    ] });
  }
  for (const block of parseMarkdown(markdown)) {
    if (block.type === "table") {
      if (!block.rows.length) continue;
      if (sheets.length >= LIMITS.sheets) throw new RangeError("Too many sheets");
      total += block.rows.length;
      if (total > LIMITS.rows) throw new RangeError("Too many rows");
      const rows = block.rows.map((row, r) => row.map((inlines, c) => (r === 0
        ? { kind: "text", value: plainText(inlines).trim(), header: true }
        : cell(block.raw?.[r]?.[c] ?? plainText(inlines), inlines))));
      // A formula shows its result like the numbers above it in the column.
      for (let c = 0; c < rows[0].length; c++) {
        let format = "general";
        for (const row of rows.slice(1)) {
          if (row[c].kind === "number") format = row[c].format;
          else if (row[c].kind === "formula" && format !== "date") row[c].format = format;
        }
      }
      sheets.push({ name: sheetName(heading || `Blad${sheets.length + 1}`, taken), rows });
    } else if (block.type === "heading") {
      heading = plainText(block.inlines);
      pending = heading;
      counter = 0;
    } else {
      // A heading only becomes a note when text follows it; otherwise it just names the sheet.
      if (pending) notes.push({ text: pending, bold: true });
      pending = "";
      if (block.type === "item") {
        if (block.ordered && block.start) counter = 0;
        notes.push({ text: `${"   ".repeat(block.level)}${block.ordered && block.level === 0 ? `${++counter}.` : "•"} ${plainText(block.inlines)}` });
      } else if (block.type === "code") {
        for (const line of block.lines) notes.push({ text: line });
      } else {
        notes.push({ text: plainText(block.inlines) });
      }
    }
  }
  if (!sheets.length) throw new NoTableError();
  return { sheets, notes };
}

// ── Styles ───────────────────────────────────────────────────────────
// The cell styles the generator needs are added behind those of the workbook, so
// existing sheets keep their look. Colours refer to the theme and follow the house style.
function addStyles(source) {
  const section = (tag, child, addition) => {
    const match = source.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`));
    if (!match) throw new TemplateError("TEMPLATE_INVALID", "De opmaak van het sjabloon kon niet worden gelezen.");
    const count = (match[1].match(new RegExp(`<${child}[ >/]`, "g")) || []).length;
    const added = addition(count);
    source = source.replace(match[0], `<${tag} count="${count + added.length}">${match[1]}${added.join("")}</${tag}>`);
    return count;
  };
  const used = [...source.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"/g)].map((match) => Number(match[1]));
  const euroId = Math.max(189, ...used) + 1;
  const formats = `<numFmt numFmtId="${euroId}" formatCode="&quot;€&quot; #,##0.00"/><numFmt numFmtId="${euroId + 1}" formatCode="&quot;€&quot; #,##0"/>`;
  if (/<numFmts\b[^>]*\/>/.test(source)) source = source.replace(/<numFmts\b[^>]*\/>/, `<numFmts count="2">${formats}</numFmts>`);
  else if (/<numFmts\b/.test(source)) {
    source = source.replace(/<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/, (match, inner) => `<numFmts count="${(inner.match(/<numFmt /g) || []).length + 2}">${inner}${formats}</numFmts>`);
  } else source = source.replace(/(<styleSheet\b[^>]*>)/, `$1<numFmts count="2">${formats}</numFmts>`);
  const size = source.match(/<fonts\b[^>]*>\s*<font>[\s\S]*?<sz val="([\d.]+)"/)?.[1] || "11";
  const name = source.match(/<fonts\b[^>]*>\s*<font>[\s\S]*?<name val="([^"]+)"/)?.[1] || "Calibri";
  const font = (bold, color = "", points = size) => `<font>${bold ? "<b/>" : ""}<sz val="${points}"/>${color}<name val="${name}"/><family val="2"/></font>`;
  const fontBase = section("fonts", "font", () => [font(true, '<color theme="0"/>'), font(true), font(true, '<color theme="4"/>', "14"), font(false, '<color rgb="FF596878"/>')]);
  const fillBase = section("fills", "fill", () => ['<fill><patternFill patternType="solid"><fgColor theme="4"/><bgColor indexed="64"/></patternFill></fill>']);
  const side = (tag) => `<${tag} style="thin"><color rgb="FFB4BCC6"/></${tag}>`;
  const borderBase = section("borders", "border", () => [`<border>${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/></border>`]);
  const numFmt = { general: 0, integer: 3, decimal: 4, percent: 9, percent2: 10, euro: euroId, euro0: euroId + 1, date: 14 };
  const xf = (format, fontId, fillId, borderId, alignment) => `<xf numFmtId="${format}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"`
    + `${format ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}${fillId ? ' applyFill="1"' : ""}${borderId ? ' applyBorder="1"' : ""} applyAlignment="1">${alignment}</xf>`;
  const top = '<alignment vertical="top" wrapText="1"/>';
  const base = section("cellXfs", "xf", () => [
    xf(0, fontBase, fillBase, borderBase, '<alignment vertical="center" wrapText="1"/>'),
    ...FORMATS.flatMap((format) => [xf(numFmt[format], 0, 0, borderBase, top), xf(numFmt[format], fontBase + 1, 0, borderBase, top)]),
    xf(0, fontBase + 2, 0, 0, '<alignment vertical="top"/>'), xf(0, fontBase + 3, 0, 0, top), xf(0, 0, 0, 0, top), xf(0, fontBase + 1, 0, 0, top),
  ]);
  const data = 1 + FORMATS.length * 2;
  return { source, styles: { header: base, cell: (format, bold) => base + 1 + FORMATS.indexOf(format) * 2 + (bold ? 1 : 0),
    title: base + data, muted: base + data + 1, text: base + data + 2, strong: base + data + 3 } };
}

// ── Sheet XML ────────────────────────────────────────────────────────
function column(index) {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

const textCell = (ref, style, value) => (value === "" ? `<c r="${ref}" s="${style}"/>`
  : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`);

function shown(entry) {
  if (entry.kind === "text") return entry.value;
  if (entry.kind === "formula") return `=${entry.value}`;
  if (entry.format === "date") return new Date(Date.UTC(1899, 11, 30) + entry.value * 86400000).toLocaleDateString("nl-NL", { timeZone: "UTC" });
  const digits = { decimal: 2, euro: 2, percent2: 2 }[entry.format];
  const value = entry.format.startsWith("percent") ? entry.value * 100 : entry.value;
  const text = entry.format === "general" ? String(value).replace(".", ",") : new Intl.NumberFormat("nl-NL", { minimumFractionDigits: digits || 0, maximumFractionDigits: digits || 0 }).format(value);
  return entry.format.startsWith("euro") ? `€ ${text}` : entry.format.startsWith("percent") ? `${text}%` : text;
}

function dataSheetXml(sheet, styles, selected) {
  const columns = sheet.rows[0].length;
  const widths = Array.from({ length: columns }, (_, c) => Math.min(60, Math.max(10, ...sheet.rows.map((row) => shown(row[c]).length + 3))));
  const rows = sheet.rows.map((row, r) => `<row r="${r + 1}">${row.map((entry, c) => {
    const ref = `${column(c)}${r + 1}`;
    if (entry.header) return textCell(ref, styles.header, entry.value);
    if (entry.kind === "number") return `<c r="${ref}" s="${styles.cell(entry.format, entry.bold)}"><v>${entry.value}</v></c>`;
    if (entry.kind === "formula") return `<c r="${ref}" s="${styles.cell(entry.format, entry.bold)}"><f>${xml(entry.value)}</f></c>`;
    return textCell(ref, styles.cell("general", entry.bold), entry.value);
  }).join("")}</row>`).join("");
  const range = `A1:${column(columns - 1)}${sheet.rows.length}`;
  return `${HEADER}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><dimension ref="${range}"/>`
    + `<sheetViews><sheetView${selected ? ' tabSelected="1"' : ""} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((width, c) => `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>`
    + `<sheetData>${rows}</sheetData><autoFilter ref="${range}"/></worksheet>`;
}

function notesSheetXml(lines, styles) {
  const rows = lines.map((line, r) => `<row r="${r + 1}">${textCell(`A${r + 1}`, styles[line.style || (line.bold ? "strong" : "text")], line.text)}</row>`).join("");
  return `${HEADER}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><dimension ref="A1:A${Math.max(1, lines.length)}"/>`
    + '<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>'
    + `<cols><col min="1" max="1" width="100" customWidth="1"/></cols><sheetData>${rows}</sheetData></worksheet>`;
}

// ── Reading and cleaning a template ──────────────────────────────────
// One pass, so "&amp;lt;" becomes "&lt;" and not "<".
const ENTITIES = Object.freeze({ "&amp;": "&", "&quot;": '"', "&lt;": "<", "&gt;": ">", "&apos;": "'" });
const unescapeXml = (value) => value.replace(/&(?:amp|quot|lt|gt|apos);/g, (entity) => ENTITIES[entity]);
const attribute = (tag, name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
const textParts = (files) => Object.keys(files).filter((name) => name === "xl/sharedStrings.xml" || /^xl\/worksheets\/[^/]+\.xml$/.test(name));
const sheetNames = (workbook) => [...workbook.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((match) => unescapeXml(match[1]));

// Excel may split a typed {{name}} over several runs of one cell. Put such a cell's text in its first run.
function joinPlaceholders(source) {
  return source.replace(/<si>[\s\S]*?<\/si>/g, (item) => {
    const texts = [...item.matchAll(/<t(?: [^>]*)?>([^<]*)<\/t>/g)].map((match) => match[1]);
    const joined = texts.join("");
    const names = joined.match(/\{\{[^{}<]{1,60}\}\}/g);
    if (!names || names.every((name) => texts.some((text) => text.includes(name)))) return item;
    let index = 0;
    return item.replace(/<t(?: [^>]*)?>[^<]*<\/t>/g, () => (index++ === 0 ? `<t xml:space="preserve">${joined}</t>` : "<t></t>"));
  });
}

const TEXT_ELEMENT = /(<t(?:\s[^>]*)?>)([^<]*)(<\/t>)/g;
const PLACEHOLDER = /\{\{\s*([^{}<\s]{1,40})\s*\}\}/g;
// Functions that fetch from the network or call code outside Excel, whatever the prefix Excel stores them with.
const ACTIVE_FUNCTION = /(?<![A-Z0-9_.])(WEBSERVICE|IMAGE|RTD|CALL|REGISTER|REGISTER\.ID|EXEC|SQL\.REQUEST)\(/;

/** A formula of the organisation may calculate freely inside the workbook, but not reach outside it. */
function assertPassiveFormulas(files) {
  const refuse = () => new TemplateError("TEMPLATE_EXTERNAL_REFERENCE", "Het sjabloon bevat een formule die gegevens van buiten de werkmap ophaalt of een programma aanroept (bijvoorbeeld WEBSERVICE, een DDE-koppeling of een verwijzing naar een andere werkmap). Vervang die formule door een vaste waarde.");
  for (const name of Object.keys(files).filter((entry) => /^xl\/.*\.xml$/i.test(entry))) {
    const source = strFromU8(files[name]);
    if (/<(?:externalReferences|oleObjects|controls|webPublishItems|ddeLink|oleLink)\b/.test(source)) throw refuse();
    for (const match of source.matchAll(/<(f|formula|formula1|formula2|definedName)\b[^>]*>([^<]*)<\/\1>/g)) {
      // Text between quotes is data; what remains is what Excel evaluates.
      const formula = decodeXml(match[2]).replace(/"(?:[^"]|"")*"/g, '""').toUpperCase().replace(/_XL[A-Z]*\./g, "");
      if (ACTIVE_FUNCTION.test(formula) || formula.includes("|") || /'[^']*\[[^\]]+\][^']*'!|(?:^|[^A-Z0-9_\]])\[\d+\]|\\\\|:\/\//.test(formula)) throw refuse();
    }
  }
}

/** Returns a cleaned .xlsx buffer plus what the generator needs to know about it. */
async function inspectTemplate(buffer) {
  const files = unpack(buffer, NOT_EXCEL);
  const names = Object.keys(files);
  const contentTypes = files["[Content_Types].xml"] && strFromU8(files["[Content_Types].xml"]);
  if (!contentTypes || !files["xl/workbook.xml"] || !files["xl/styles.xml"]) throw new TemplateError(NOT_EXCEL.code, NOT_EXCEL.message);
  if (/macroEnabled/i.test(contentTypes) || names.some((name) => /vbaProject|vbaData|macrosheets/i.test(name))) {
    throw new TemplateError("TEMPLATE_MACROS", "Het sjabloon bevat macro's. Sla het op als .xlsx of .xltx zonder macro's.");
  }
  if (!contentTypes.includes(MAIN_XLSX) && !contentTypes.includes(MAIN_XLTX)) throw new TemplateError(NOT_EXCEL.code, NOT_EXCEL.message);
  if (names.some((name) => /^xl\/(externalLinks|queryTables|model|webextensions)\/|^xl\/connections\.xml$/i.test(name))) {
    throw new TemplateError("TEMPLATE_EXTERNAL_REFERENCE", "Het sjabloon haalt gegevens van buiten de werkmap (een gegevensverbinding, een koppeling naar een andere werkmap of een invoegtoepassing). Verwijder die eerst.");
  }
  if (names.some((name) => /^xl\/(embeddings|activeX)\//i.test(name))) {
    throw new TemplateError("TEMPLATE_EMBEDDED_OBJECT", "Het sjabloon bevat een ingesloten object of ActiveX-besturingselement. Verwijder dat eerst.");
  }
  for (const name of names.filter((entry) => entry.endsWith(".rels"))) {
    for (const relation of strFromU8(files[name]).match(/<Relationship\b[^>]*>/g) || []) {
      if (/TargetMode="External"/i.test(relation) && !/\/hyperlink"/.test(relation)) {
        throw new TemplateError("TEMPLATE_EXTERNAL_REFERENCE", "Het sjabloon verwijst naar een bestand of server buiten de werkmap (bijvoorbeeld een gekoppelde afbeelding). Sluit die in of verwijder de koppeling.");
      }
    }
  }
  assertPassivePackage(files, "de werkmap");
  assertPassiveFormulas(files);
  stripAuthors(files);
  // Names of people who left comments are personal data.
  for (const name of names.filter((entry) => /^xl\/comments\d*\.xml$/.test(entry))) {
    files[name] = strToU8(strFromU8(files[name]).replace(/<author>[^<]*<\/author>/g, "<author></author>"));
  }
  for (const name of names.filter((entry) => /^xl\/persons\//.test(entry))) {
    files[name] = strToU8(strFromU8(files[name]).replace(/\b(displayName|userId)="[^"]*"/g, '$1=""'));
  }
  if (files["docProps/app.xml"]) {
    files["docProps/app.xml"] = strToU8(`${HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>GovChat-NL</Application></Properties>`);
  }
  // An .xltx becomes a normal workbook, so the result opens as a workbook and not as a new template.
  files["[Content_Types].xml"] = strToU8(contentTypes.replace(MAIN_XLTX, MAIN_XLSX));
  const found = new Set();
  for (const name of textParts(files)) {
    const source = joinPlaceholders(strFromU8(files[name]));
    files[name] = strToU8(source);
    for (const text of source.matchAll(TEXT_ELEMENT)) for (const match of text[2].matchAll(PLACEHOLDER)) if (FIELD_NAME.test(match[1])) found.add(match[1]);
  }
  addStyles(strFromU8(files["xl/styles.xml"]));
  const placeholders = [...found].slice(0, 40);
  return { buffer: Buffer.from(zipSync(files, { level: 6 })), placeholders, fields: placeholders.filter((key) => !RESERVED.includes(key)), styles: {} };
}

// ── Writing the workbook ─────────────────────────────────────────────
/** Adds worksheets behind the existing ones: the sheet list, the relationships, the content types and the filter names. */
function appendSheets(files, parts) {
  let workbook = strFromU8(files["xl/workbook.xml"]);
  const existing = sheetNames(workbook);
  const usedIds = new Set([...strFromU8(files["xl/_rels/workbook.xml.rels"] || new Uint8Array()).matchAll(/\bId="([^"]*)"/g)].map((match) => match[1]));
  let idNumber = 1;
  // A workbook from another program may not name the relationships namespace "r" on its root.
  const declared = (workbook.match(/<workbook\b[^>]*>/)?.[0] || "").includes(`xmlns:r="${REL}"`);
  const relationId = () => { while (usedIds.has(`rIdGc${idNumber}`)) idNumber++; usedIds.add(`rIdGc${idNumber}`); return `rIdGc${idNumber}`; };
  let nextId = Math.max(0, ...[...workbook.matchAll(/<sheet\b[^>]*\bsheetId="(\d+)"/g)].map((match) => Number(match[1]))) + 1;
  let fileNumber = 1;
  const entries = [];
  const relations = [];
  const overrides = [];
  const filters = [];
  parts.forEach((part, index) => {
    while (files[`xl/worksheets/sheet${fileNumber}.xml`]) fileNumber++;
    const file = `xl/worksheets/sheet${fileNumber}.xml`;
    files[file] = strToU8(part.source);
    const id = relationId();
    entries.push(`<sheet${declared ? "" : ` xmlns:r="${REL}"`} name="${xml(part.name)}" sheetId="${nextId++}" r:id="${id}"/>`);
    relations.push(`<Relationship Id="${id}" Type="${REL}/worksheet" Target="${path.relative("xl", file)}"/>`);
    overrides.push(`<Override PartName="/${file}" ContentType="${SHEET_TYPE}"/>`);
    if (part.filter) filters.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${existing.length + index}" hidden="1">'${xml(part.name.replace(/'/g, "''"))}'!${part.filter}</definedName>`);
  });
  const invalid = () => new TemplateError("TEMPLATE_INVALID", "Het sjabloon kon niet worden gelezen.");
  if (/<sheets\s*\/>/.test(workbook)) workbook = workbook.replace(/<sheets\s*\/>/, `<sheets>${entries.join("")}</sheets>`);
  else if (workbook.includes("</sheets>")) workbook = workbook.replace("</sheets>", `${entries.join("")}</sheets>`);
  else throw invalid();
  if (workbook.includes("</definedNames>")) workbook = workbook.replace("</definedNames>", `${filters.join("")}</definedNames>`);
  else {
    // Defined names come behind the references to other workbooks, when a workbook has those.
    const anchor = ["</externalReferences>", "</functionGroups>", "</sheets>"].find((tag) => workbook.includes(tag));
    workbook = workbook.replace(anchor, `${anchor}<definedNames>${filters.join("")}</definedNames>`);
  }
  // Formulas are written without a result; Excel calculates them when the file is opened.
  if (/<calcPr\b[^>]*\/>/.test(workbook)) workbook = workbook.replace(/<calcPr\b[^>]*\/>/, '<calcPr fullCalcOnLoad="1"/>');
  else workbook = workbook.replace(/(<\/definedNames>)/, '$1<calcPr fullCalcOnLoad="1"/>');
  files["xl/workbook.xml"] = strToU8(workbook);
  const insert = (name, before, text) => {
    const source = files[name] && strFromU8(files[name]);
    if (!source || !source.includes(before)) throw invalid();
    files[name] = strToU8(source.replace(before, text + before));
  };
  insert("xl/_rels/workbook.xml.rels", "</Relationships>", relations.join(""));
  insert("[Content_Types].xml", "</Types>", overrides.join(""));
}
function build(files, { title, subtitle, markdown, tables = [], fields = {}, known = [], neutral = false, now = new Date(), timeZone = "Europe/Amsterdam" }) {
  const date = dutchDate(now, timeZone);
  const values = { titel: title, ondertitel: subtitle || "", datum: date, ai_vermelding: AI_NOTE, inhoud: "" };
  for (const key of known) if (!RESERVED.includes(key)) values[key] = Object.hasOwn(fields, key) ? fields[key] : "";
  for (const name of textParts(files)) {
    const source = strFromU8(files[name]);
    if (!source.includes("{{")) continue;
    // Only the text of a cell is filled. A placeholder inside a formula stays as it is, so a value can never become a formula.
    files[name] = strToU8(source.replace(TEXT_ELEMENT, (element, open, text, close) => open
      + text.replace(PLACEHOLDER, (match, key) => (Object.hasOwn(values, key) ? xml(values[key]) : match)) + close));
  }
  const existing = sheetNames(strFromU8(files["xl/workbook.xml"]));
  const plan = planWorkbook(markdown, existing, tables);
  const styled = addStyles(strFromU8(files["xl/styles.xml"]));
  files["xl/styles.xml"] = strToU8(styled.source);

  const parts = plan.sheets.map((sheet, index) => ({ name: sheet.name, source: dataSheetXml(sheet, styled.styles, neutral && index === 0), filter: `$A$1:$${column(sheet.rows[0].length - 1)}$${sheet.rows.length}` }));
  // Without a template the workbook says what it is and that AI wrote it; a template decides that itself.
  const lines = neutral ? [{ text: title, style: "title" }, ...(subtitle ? [{ text: subtitle, style: "muted" }] : []), { text: date, style: "muted" }, { text: AI_NOTE, style: "muted" },
    ...(plan.notes.length ? [{ text: "" }] : []), ...plan.notes] : plan.notes;
  if (lines.length) parts.push({ name: NOTES_SHEET, source: notesSheetXml(lines, styled.styles) });

  appendSheets(files, parts);
  if (files["docProps/core.xml"]) {
    const stamp = now.toISOString().replace(/\.\d{3}Z$/, "Z");
    files["docProps/core.xml"] = strToU8(`${HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
      + `<dc:title>${xml(title)}</dc:title><dc:creator>GovChat-NL</dc:creator><cp:lastModifiedBy>GovChat-NL</cp:lastModifiedBy>`
      + `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`);
  }
  return Buffer.from(zipSync(files, { level: 6 }));
}

function neutralPackage() {
  const type = (name) => `application/vnd.openxmlformats-officedocument.${name}+xml`;
  const rels = (entries) => `${HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.map(([id, kind, target]) => `<Relationship Id="${id}" Type="${kind}" Target="${target}"/>`).join("")}</Relationships>`;
  const files = {
    "[Content_Types].xml": `${HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/xl/workbook.xml" ContentType="${MAIN_XLSX}"/><Override PartName="/xl/styles.xml" ContentType="${type("spreadsheetml.styles")}"/><Override PartName="/xl/theme/theme1.xml" ContentType="${type("theme")}"/>`
      + `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="${type("extended-properties")}"/></Types>`,
    "_rels/.rels": rels([["rId1", `${REL}/officeDocument`, "xl/workbook.xml"],
      ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"], ["rId3", `${REL}/extended-properties`, "docProps/app.xml"]]),
    "docProps/core.xml": `${HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>`,
    "docProps/app.xml": `${HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>GovChat-NL</Application></Properties>`,
    "xl/workbook.xml": `${HEADER}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets/></workbook>`,
    "xl/_rels/workbook.xml.rels": rels([["rId1", `${REL}/styles`, "styles.xml"], ["rId2", `${REL}/theme`, "theme/theme1.xml"]]),
    "xl/theme/theme1.xml": themeXml(),
    "xl/styles.xml": `${HEADER}<styleSheet xmlns="${MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>`
      + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
      + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Standaard" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  };
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]));
}

async function renderTemplate({ template, ...context }) {
  return build(unzipSync(template.buffer), { ...context, known: template.placeholders });
}

async function renderPlain(context) {
  return build(neutralPackage(), { ...context, neutral: true });
}

module.exports = { XLSX_MIME, LIMITS, FUNCTIONS, NOTES_SHEET, NoTableError, inspectTemplate, renderPlain, renderTemplate, planWorkbook, cell, shown, column, sheetNames, addStyles, dataSheetXml, appendSheets, neutralPackage, safeFilename };
