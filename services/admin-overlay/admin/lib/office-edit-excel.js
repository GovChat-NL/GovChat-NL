"use strict";
// Changes an Excel workbook a user uploaded (or one the assistant made earlier).
// The assistant names a sheet and cells; only those cells are rewritten and every
// other cell, style, chart and formula stays as it was. A value is read the same
// way as in a new workbook: a number, a date, an amount, or a formula from the
// short list of harmless functions. Anything else is stored as text.

const path = require("node:path").posix;
const { zipSync, strFromU8, strToU8 } = require("fflate");
const { OfficeError } = require("./office-store");
const { decodeXml, relationTags } = require("./office-package");
const excel = require("./office-excel");
const { escapeXml, elements, attribute, relationId } = require("./office-xml");
const { EDIT_LIMITS, openUpload, operationList, reader, outlineLine } = require("./office-upload");

const LIMITS = Object.freeze({ cells: 5000, rows: 2000, columns: 200, outlineRows: 200, previewRows: 200, previewColumns: 30, maxRow: 1048576, maxColumn: 16384 });
const REFERENCE = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})$/;
// Built-in number formats that show a date or time.
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function columnIndex(letters) {
  let index = 0;
  for (const char of letters.toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

function parseReference(value) {
  const match = REFERENCE.exec(String(value).trim());
  if (!match) return null;
  const column = columnIndex(match[1]);
  const row = Number(match[2]);
  return column < LIMITS.maxColumn && row <= LIMITS.maxRow ? { column, row } : null;
}

const reference = (column, row) => `${excel.column(column)}${row}`;

// ── Reading the workbook ─────────────────────────────────────────────
function openWorkbook(buffer) {
  const files = openUpload(buffer, "excel");
  const workbook = strFromU8(files["xl/workbook.xml"]);
  const relations = new Map(relationTags(files["xl/_rels/workbook.xml.rels"] ? strFromU8(files["xl/_rels/workbook.xml.rels"]) : "").map((relation) => [relation.id, relation]));
  const sheets = elements(workbook, "sheet").map((entry) => {
    const relation = relations.get(relationId(entry.attributes));
    const target = relation && !relation.external ? (relation.target.startsWith("/") ? relation.target.slice(1) : path.normalize(path.join("xl", relation.target))) : null;
    const worksheet = Boolean(target && files[target] && /\/worksheet$/.test(relation.type));
    return { name: decodeXml(attribute(entry.attributes, "name") || ""), part: worksheet ? target : null };
  });
  const shared = [];
  if (files["xl/sharedStrings.xml"]) {
    const source = strFromU8(files["xl/sharedStrings.xml"]);
    for (const item of elements(source, "si")) {
      const inner = source.slice(item.innerStart, item.innerEnd);
      shared.push(elements(inner, "t", { skip: ["rPh"] }).map((text) => decodeXml(inner.slice(text.innerStart, text.innerEnd))).join(""));
    }
  }
  return { files, sheets, shared, formats: styleFormats(files["xl/styles.xml"] ? strFromU8(files["xl/styles.xml"]) : "") };
}

/** Per cell style: the number format it shows values with. */
function styleFormats(styles) {
  const custom = new Map([...styles.matchAll(/<numFmt\b([^>]*)\/?>/g)].map((match) => [Number(attribute(match[1], "numFmtId")), decodeXml(attribute(match[1], "formatCode") || "")]));
  const section = elements(styles, "cellXfs")[0];
  const formats = section ? elements(styles, "xf", { from: section.innerStart, to: section.innerEnd }).map((xf) => Number(attribute(xf.attributes, "numFmtId") || 0)) : [];
  const isDate = (style) => {
    const id = formats[style] ?? 0;
    if (DATE_FORMATS.has(id)) return true;
    const code = custom.get(id);
    // Letters between quotes or brackets are text or a colour, not a date part.
    return Boolean(code) && /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));
  };
  return { general: (style) => (formats[style] ?? 0) === 0, isDate };
}

/** The rows of a sheet with their cells, as ranges in the sheet XML. */
function readRows(xml) {
  const data = elements(xml, "sheetData")[0];
  if (!data) throw new OfficeError("UPLOAD_UNREADABLE", "Een werkblad kon niet worden gelezen.");
  const rows = [];
  let next = 1;
  for (const row of elements(xml, "row", { from: data.innerStart, to: data.innerEnd })) {
    const number = Number(attribute(row.attributes, "r")) || next;
    next = number + 1;
    rows.push({ ...row, number });
  }
  return { data, rows };
}

function readCells(xml, row) {
  const cells = [];
  let next = 0;
  for (const cell of elements(xml, "c", { from: row.innerStart, to: row.innerEnd })) {
    const parsed = parseReference(attribute(cell.attributes, "r") || "");
    const column = parsed ? parsed.column : next;
    next = column + 1;
    cells.push({ ...cell, column, style: Number(attribute(cell.attributes, "s") || 0), type: attribute(cell.attributes, "t") || "n" });
  }
  return cells;
}

/** What a cell shows: text, a number as stored, a date, or a formula as written. */
function cellValue(xml, cell, book) {
  if (cell.empty) return "";
  const inner = xml.slice(cell.innerStart, cell.innerEnd);
  const formula = elements(inner, "f")[0];
  const stored = elements(inner, "v")[0];
  const raw = stored ? decodeXml(inner.slice(stored.innerStart, stored.innerEnd)) : "";
  if (formula && !formula.empty && formula.innerEnd > formula.innerStart) return `=${decodeXml(inner.slice(formula.innerStart, formula.innerEnd))}`;
  if (cell.type === "s") return book.shared[Number(raw)] ?? "";
  if (cell.type === "inlineStr") return elements(inner, "t", { skip: ["rPh"] }).map((text) => decodeXml(inner.slice(text.innerStart, text.innerEnd))).join("");
  if (cell.type === "b") return raw === "1" ? "WAAR" : "ONWAAR";
  if (cell.type === "n" && raw && book.formats.isDate(cell.style) && Number.isFinite(Number(raw))) {
    const time = Date.UTC(1899, 11, 30) + Math.floor(Number(raw)) * 86400000;
    if (time > Date.UTC(1900, 0, 1) && time < Date.UTC(9999, 0, 1)) return new Date(time).toISOString().slice(0, 10);
  }
  return raw;
}

function sheetGrid(xml, book, maxRows, maxColumns) {
  const { rows } = readRows(xml);
  const filled = [];
  for (const row of rows) {
    const cells = readCells(xml, row).map((cell) => ({ column: cell.column, value: cellValue(xml, cell, book) })).filter((cell) => cell.value !== "");
    if (cells.length) filled.push({ number: row.number, cells });
  }
  return { rows: filled.slice(0, maxRows).map((row) => ({ ...row, cells: row.cells.filter((cell) => cell.column < maxColumns) })), total: filled.length,
    lastRow: filled.length ? filled[filled.length - 1].number : 0, lastColumn: Math.max(-1, ...filled.flatMap((row) => row.cells.map((cell) => cell.column))) };
}

/** The workbook as sheets with their filled cells, for the assistant to choose from. */
function outline(buffer) {
  const book = openWorkbook(buffer);
  const lines = [];
  const sheets = [];
  let size = 0;
  let cut = false;
  for (const [index, sheet] of book.sheets.entries()) {
    if (!sheet.part) { sheets.push({ sheet: index + 1, name: sheet.name, editable: false }); continue; }
    const grid = sheetGrid(strFromU8(book.files[sheet.part]), book, LIMITS.outlineRows, LIMITS.columns);
    sheets.push({ sheet: index + 1, name: sheet.name, rows: grid.lastRow, columns: grid.lastColumn + 1 });
    lines.push(`Werkblad ${index + 1}: ${sheet.name}${grid.total ? "" : " (leeg)"}`);
    for (const row of grid.rows) {
      const line = row.cells.map((cell) => `${reference(cell.column, row.number)}: ${outlineLine(cell.value, 120)}`).join(" | ");
      if (size + line.length > EDIT_LIMITS.outline) { cut = true; break; }
      lines.push(line);
      size += line.length + 1;
    }
    if (grid.total > grid.rows.length) cut = true;
  }
  return { sheets, content: lines.join("\n"), ...(cut ? { truncated: "Niet alle rijen zijn getoond. De nummers van de laatste rij en kolom per werkblad staan in sheets." } : {}) };
}

/** The sheets as rows of text for the read-only view in the chat. */
function previewSheets(buffer) {
  const book = openWorkbook(buffer);
  return book.sheets.filter((sheet) => sheet.part).map((sheet) => {
    const grid = sheetGrid(strFromU8(book.files[sheet.part]), book, LIMITS.previewRows, LIMITS.previewColumns);
    const columns = Math.min(LIMITS.previewColumns, grid.lastColumn + 1);
    const rows = grid.rows.map((row) => ({ number: row.number, cells: Array.from({ length: columns }, (_, c) => row.cells.find((cell) => cell.column === c)?.value ?? "") }));
    return { name: sheet.name, columns, rows, more: grid.total > rows.length || grid.lastColumn + 1 > columns };
  });
}

// ── Writing cells ────────────────────────────────────────────────────
const NUMBER_FORMATS = Object.freeze({ integer: 3, decimal: 4, percent: 9, percent2: 10, date: 14 });

/** Gives cell styles that show a value as a date, an amount or a percentage, each a copy of the style the cell already had. */
function styleBook(files) {
  let source = files["xl/styles.xml"] ? strFromU8(files["xl/styles.xml"]) : null;
  const made = new Map();
  let changed = false;
  return {
    get changed() { return changed; },
    source: () => source,
    /** The style index for `format` based on style `base`, or `base` when the styles cannot be extended. */
    styleFor(base, format) {
      if (!source || format === "general") return base;
      const key = `${base}:${format}`;
      if (made.has(key)) return made.get(key);
      const section = elements(source, "cellXfs")[0];
      if (!section || section.empty) return base;
      const list = elements(source, "xf", { from: section.innerStart, to: section.innerEnd });
      let formatId = NUMBER_FORMATS[format];
      if (formatId === undefined) {
        // An amount in euros has no built-in format.
        const code = format === "euro" ? '"€" #,##0.00' : '"€" #,##0';
        const existing = [...source.matchAll(/<numFmt\b([^>]*)\/?>/g)].map((match) => ({ id: Number(attribute(match[1], "numFmtId")), code: decodeXml(attribute(match[1], "formatCode") || "") }));
        formatId = existing.find((entry) => entry.code === code)?.id;
        if (formatId === undefined) {
          formatId = Math.max(163, ...existing.map((entry) => entry.id)) + 1;
          const entry = `<numFmt numFmtId="${formatId}" formatCode="${escapeXml(code)}"/>`;
          if (/<numFmts\b[^>]*\/>/.test(source)) source = source.replace(/<numFmts\b[^>]*\/>/, `<numFmts count="1">${entry}</numFmts>`);
          else if (/<numFmts\b/.test(source)) source = source.replace(/<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/, (match, inner) => `<numFmts count="${(inner.match(/<numFmt\b/g) || []).length + 1}">${inner}${entry}</numFmts>`);
          else source = source.replace(/(<styleSheet\b[^>]*>)/, `$1<numFmts count="1">${entry}</numFmts>`);
          return this.styleFor(base, format);
        }
      }
      const model = list[base] || list[0];
      const open = model ? source.slice(model.start, model.empty ? model.end : model.innerStart) : '<xf fontId="0" fillId="0" borderId="0" xfId="0"/>';
      const inner = model && !model.empty ? source.slice(model.innerStart, model.innerEnd) : "";
      const attributes = open.replace(/^<xf\b/, "").replace(/\/?>$/, "").replace(/\s(?:numFmtId|applyNumberFormat)="[^"]*"/g, "");
      const xf = `<xf numFmtId="${formatId}"${attributes} applyNumberFormat="1"${inner ? `>${inner}</xf>` : "/>"}`;
      const current = elements(source, "cellXfs")[0];
      const head = source.slice(current.start, current.innerStart).replace(/\scount="\d+"/, "").replace(/>$/, ` count="${list.length + 1}">`);
      source = source.slice(0, current.start) + head + source.slice(current.innerStart, current.innerEnd) + xf + source.slice(current.innerEnd);
      changed = true;
      made.set(key, list.length);
      return list.length;
    },
  };
}

/** One value from the assistant as a cell: empty, text, a number with a format or an allowed formula. */
function parseValue(value) {
  if (value === null || value === undefined || value === "") return { kind: "empty" };
  if (typeof value === "boolean") return { kind: "text", value: value ? "WAAR" : "ONWAAR" };
  const text = typeof value === "number" ? String(value) : String(value);
  const parsed = excel.cell(text, [{ text: text.replace(/^(\*\*|__)(.+)\1$/, "$2") }]);
  return parsed.kind === "text" && parsed.value === "" ? { kind: "empty" } : parsed;
}

function cellXml(ref, style, value) {
  const s = style ? ` s="${style}"` : "";
  if (value.kind === "empty") return `<c r="${ref}"${s}/>`;
  if (value.kind === "number") return `<c r="${ref}"${s}><v>${value.value}</v></c>`;
  if (value.kind === "formula") return `<c r="${ref}"${s}><f>${escapeXml(value.value)}</f></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value.value)}</t></is></c>`;
}

/** Rewrites the sheet with the given cells. `edits` maps a row number to a map of column index to value. */
function rewriteSheet(xml, edits, book, styles) {
  const { data, rows } = readRows(xml);
  const byNumber = new Map(rows.map((row) => [row.number, row]));
  const cellCache = new Map();
  const cellsOf = (row) => { if (!cellCache.has(row.number)) cellCache.set(row.number, readCells(xml, row)); return cellCache.get(row.number); };
  let formulaTouched = false;
  // A new cell follows the look of the cell above it, except when that is the header row.
  const styleAbove = (rowNumber, column) => {
    const above = rowNumber > 2 ? byNumber.get(rowNumber - 1) : null;
    return above ? cellsOf(above).find((cell) => cell.column === column)?.style || 0 : 0;
  };
  const build = (rowNumber, column, value, existing) => {
    let style = existing ? existing.style : styleAbove(rowNumber, column);
    if (value.kind === "number" && value.format !== "general" && book.formats.general(style)) style = styles.styleFor(style, value.format);
    else if (value.kind === "formula" && value.format && value.format !== "general" && book.formats.general(style)) style = styles.styleFor(style, value.format);
    if (value.kind === "formula") formulaTouched = true;
    return cellXml(reference(column, rowNumber), style, value);
  };
  const newRow = (number, columns) => `<row r="${number}">${[...columns.entries()].sort((a, b) => a[0] - b[0]).map(([column, value]) => build(number, column, value, null)).join("")}</row>`;

  const pending = [...edits.keys()].filter((number) => !byNumber.has(number)).sort((a, b) => a - b);
  const out = [];
  let at = data.innerStart;
  for (const row of rows) {
    while (pending.length && pending[0] < row.number) { const number = pending.shift(); out.push(xml.slice(at, row.start), newRow(number, edits.get(number))); at = row.start; }
    const columns = edits.get(row.number);
    if (!columns) continue;
    const cells = cellsOf(row);
    const merged = [];
    const waiting = [...columns.entries()].sort((a, b) => a[0] - b[0]);
    for (const cell of cells) {
      while (waiting.length && waiting[0][0] < cell.column) { const [column, value] = waiting.shift(); merged.push(build(row.number, column, value, null)); }
      if (waiting.length && waiting[0][0] === cell.column) {
        const [, value] = waiting.shift();
        const inner = cell.empty ? "" : xml.slice(cell.innerStart, cell.innerEnd);
        const formula = inner.match(/<f\b([^>]*)>/);
        if (formula) {
          formulaTouched = true;
          // Other cells take their formula from this one; replacing it would break them.
          if ((/\bt="shared"/.test(formula[1]) && /\bref="/.test(formula[1])) || /\bt="(?:array|dataTable)"/.test(formula[1])) {
            throw new OfficeError("EDIT_INVALID", `Cel ${reference(cell.column, row.number)} bevat een formule waar andere cellen van afhangen (een doorgevoerde of matrixformule) en kan niet worden overschreven. Pas die cel in Excel aan.`);
          }
        }
        merged.push(build(row.number, cell.column, value, cell));
      } else merged.push(xml.slice(cell.start, cell.end));
    }
    for (const [column, value] of waiting) merged.push(build(row.number, column, value, null));
    // The span of a row is only a hint for Excel; without it Excel works it out.
    const open = xml.slice(row.start, row.empty ? row.end : row.innerStart).replace(/\sspans="[^"]*"/, "").replace(/\/?>$/, ">");
    const rest = row.empty || !cells.length ? (row.empty ? "" : xml.slice(row.innerStart, row.innerEnd)) : xml.slice(cells[cells.length - 1].end, row.innerEnd);
    out.push(xml.slice(at, row.start), open, merged.join(""), rest, "</row>");
    at = row.end;
  }
  out.push(xml.slice(at, data.innerEnd));
  for (const number of pending) out.push(newRow(number, edits.get(number)));
  const body = out.join("");
  let result = data.empty
    ? `${xml.slice(0, data.start)}<sheetData>${body}</sheetData>${xml.slice(data.end)}`
    : xml.slice(0, data.innerStart) + body + xml.slice(data.innerEnd);

  // Keep the used range in step, so Excel and other readers see the new cells.
  const dimension = result.match(/<dimension\b[^>]*\bref="([^"]*)"[^>]*\/>/);
  if (dimension) {
    const [from, to] = dimension[1].split(":").map(parseReference);
    const points = [from, to || from].filter(Boolean);
    for (const [number, columns] of edits) for (const column of columns.keys()) points.push({ row: number, column });
    if (points.length) {
      const range = `${reference(Math.min(...points.map((point) => point.column)), Math.min(...points.map((point) => point.row)))}:${reference(Math.max(...points.map((point) => point.column)), Math.max(...points.map((point) => point.row)))}`;
      result = result.replace(dimension[0], dimension[0].replace(/\bref="[^"]*"/, `ref="${range}"`));
    }
  }
  return { xml: result, formulaTouched };
}

/** Formulas get no stored result, and stored results of other formulas are stale: Excel calculates when it opens the file. */
function recalculateOnOpen(files, dropChain) {
  let workbook = strFromU8(files["xl/workbook.xml"]);
  const existing = workbook.match(/<calcPr\b[^>]*\/>/);
  if (existing) workbook = workbook.replace(existing[0], existing[0].replace(/\sfullCalcOnLoad="[^"]*"/, "").replace(/\/>$/, ' fullCalcOnLoad="1"/>'));
  else {
    const anchor = ["</definedNames>", "</externalReferences>", "</functionGroups>", "</sheets>"].find((tag) => workbook.includes(tag));
    if (anchor) workbook = workbook.replace(anchor, `${anchor}<calcPr fullCalcOnLoad="1"/>`);
  }
  files["xl/workbook.xml"] = strToU8(workbook);
  // The calculation order lists the formula cells; Excel rebuilds it when it is gone.
  if (dropChain && files["xl/calcChain.xml"]) {
    delete files["xl/calcChain.xml"];
    if (files["xl/_rels/workbook.xml.rels"]) files["xl/_rels/workbook.xml.rels"] = strToU8(strFromU8(files["xl/_rels/workbook.xml.rels"]).replace(/<Relationship\b[^>]*\/calcChain"[^>]*\/>/g, ""));
    files["[Content_Types].xml"] = strToU8(strFromU8(files["[Content_Types].xml"]).replace(/<Override\b[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/g, ""));
  }
}

/** Applies the operations to the workbook. Nothing is written when one operation fails. */
async function applyEdits(buffer, operations) {
  const book = openWorkbook(buffer);
  const { files } = book;
  const edits = new Map();
  const nextRow = new Map();
  const added = [];
  const changes = [];
  const warnings = [];
  let cellCount = 0;

  let current;
  const sheetAt = (read) => {
    const wanted = current.sheet;
    let index = -1;
    if (typeof wanted === "string") index = book.sheets.findIndex((sheet) => sheet.name.toLowerCase() === wanted.trim().toLowerCase());
    if (index === -1 && (typeof wanted === "number" || /^\d{1,3}$/.test(String(wanted ?? "")))) index = Number(wanted) - 1;
    if (wanted === undefined && book.sheets.filter((sheet) => sheet.part).length === 1) index = book.sheets.findIndex((sheet) => sheet.part);
    const sheet = book.sheets[index];
    if (!sheet && wanted === undefined) throw read.wrong(`geef in sheet de naam of het nummer van het werkblad. Kies uit: ${book.sheets.map((entry) => entry.name).join(", ").slice(0, 400)}`);
    if (!sheet) throw read.wrong(`werkblad ${JSON.stringify(String(wanted ?? "").slice(0, 60))} bestaat niet. Kies uit: ${book.sheets.map((entry) => entry.name).join(", ").slice(0, 400)}`);
    if (!sheet.part) throw read.wrong(`werkblad ${sheet.name} is een grafiekblad en kan niet worden aangepast`);
    if (!edits.has(index)) edits.set(index, new Map());
    return { index, sheet, rows: edits.get(index) };
  };
  const put = (read, target, row, column, raw) => {
    if (++cellCount > LIMITS.cells) throw read.wrong(`maximaal ${LIMITS.cells} cellen per keer`);
    if (raw !== null && !["string", "number", "boolean"].includes(typeof raw)) throw read.wrong("een cel krijgt tekst, een getal of null (leeg)");
    if (typeof raw === "string" && raw.length > EDIT_LIMITS.text) throw read.wrong("een cel is te lang");
    const value = parseValue(raw);
    if (value.kind === "text" && value.value.startsWith("=")) warnings.push(`${target.sheet.name}!${reference(column, row)}: deze formule is niet toegestaan en staat als tekst in de cel.`);
    if (!target.rows.has(row)) target.rows.set(row, new Map());
    target.rows.get(row).set(column, value);
  };

  for (const [index, entry] of operationList(operations).entries()) {
    current = entry;
    const read = reader(entry, index);
    if (entry.op === "set_cells") {
      read.only("sheet", "cells");
      const target = sheetAt(read);
      if (!entry.cells || typeof entry.cells !== "object" || Array.isArray(entry.cells) || !Object.keys(entry.cells).length) throw read.wrong('cells moet een object zijn, bijvoorbeeld {"B2":"12,5"}');
      for (const [ref, raw] of Object.entries(entry.cells)) {
        const parsed = parseReference(ref);
        if (!parsed) throw read.wrong(`${ref.slice(0, 20)} is geen cel. Gebruik een verwijzing zoals B2.`);
        put(read, target, parsed.row, parsed.column, raw);
      }
      changes.push(`${Object.keys(entry.cells).length} ${Object.keys(entry.cells).length === 1 ? "cel" : "cellen"} gewijzigd op werkblad ${target.sheet.name}.`);
    } else if (entry.op === "append_rows") {
      read.only("sheet", "rows", "start_column");
      const target = sheetAt(read);
      const start = entry.start_column === undefined ? 0 : /^[A-Za-z]{1,3}$/.test(String(entry.start_column)) ? columnIndex(String(entry.start_column)) : -1;
      if (start < 0 || start >= LIMITS.maxColumn) throw read.wrong("start_column moet een kolomletter zijn, bijvoorbeeld A");
      if (!Array.isArray(entry.rows) || !entry.rows.length || entry.rows.length > LIMITS.rows || entry.rows.some((row) => !Array.isArray(row) || row.length > LIMITS.columns)) {
        throw read.wrong(`rows moet een lijst van rijen zijn, elke rij een lijst met waarden (maximaal ${LIMITS.rows} rijen en ${LIMITS.columns} kolommen)`);
      }
      if (!nextRow.has(target.index)) nextRow.set(target.index, sheetGrid(strFromU8(files[target.sheet.part]), book, 0, 0).lastRow + 1);
      const first = Math.max(nextRow.get(target.index), ...[...target.rows.keys()].map((row) => row + 1));
      if (first + entry.rows.length - 1 > LIMITS.maxRow) throw read.wrong("het werkblad is vol");
      entry.rows.forEach((row, r) => row.forEach((raw, c) => { if (raw !== null && raw !== "") put(read, target, first + r, start + c, raw); }));
      nextRow.set(target.index, first + entry.rows.length);
      changes.push(`${entry.rows.length} ${entry.rows.length === 1 ? "rij" : "rijen"} toegevoegd op werkblad ${target.sheet.name}, vanaf rij ${first}.`);
    } else if (entry.op === "add_sheet") {
      read.only("name", "markdown");
      const name = read.text("name", { required: false, max: 60 });
      const markdown = read.text("markdown", { max: EDIT_LIMITS.markdown });
      added.push({ read, markdown: name ? `## ${name.replace(/\s+/g, " ")}\n\n${markdown}` : markdown });
    } else {
      throw read.wrong("onbekende bewerking. Gebruik set_cells, append_rows of add_sheet.");
    }
  }

  const styles = styleBook(files);
  let dropChain = false;
  for (const [index, rows] of edits) {
    if (!rows.size) continue;
    const sheet = book.sheets[index];
    const result = rewriteSheet(strFromU8(files[sheet.part]), rows, book, styles);
    files[sheet.part] = strToU8(result.xml);
    dropChain ||= result.formulaTouched;
  }
  if (styles.changed) files["xl/styles.xml"] = strToU8(styles.source());

  if (added.length) {
    if (!files["xl/styles.xml"] || !files["xl/_rels/workbook.xml.rels"]) throw new OfficeError("EDIT_INVALID", "Aan deze werkmap kan geen werkblad worden toegevoegd.");
    const styled = excel.addStyles(strFromU8(files["xl/styles.xml"]));
    files["xl/styles.xml"] = strToU8(styled.source);
    for (const { read, markdown } of added) {
      let plan;
      try { plan = excel.planWorkbook(markdown, excel.sheetNames(strFromU8(files["xl/workbook.xml"]))); }
      catch (error) {
        if (error instanceof excel.NoTableError) throw read.wrong("markdown moet een Markdown-tabel bevatten; die wordt het werkblad");
        throw read.wrong("de inhoud is te groot voor een werkblad");
      }
      excel.appendSheets(files, plan.sheets.map((sheet) => ({ name: sheet.name, source: excel.dataSheetXml(sheet, styled.styles, false), filter: `$A$1:$${excel.column(sheet.rows[0].length - 1)}$${sheet.rows.length}` })));
      changes.push(`Werkblad ${plan.sheets.map((sheet) => sheet.name).join(", ")} toegevoegd.`);
    }
  }
  recalculateOnOpen(files, dropChain);
  return { buffer: Buffer.from(zipSync(files, { level: 6 })), changes, ...(warnings.length ? { warnings: warnings.slice(0, 20) } : {}) };
}

const HELP = Object.freeze([
  'Kies een werkblad met "sheet": de naam of het nummer. Cellen noem je zoals in content, bijvoorbeeld B2.',
  '{"op":"set_cells","sheet":"Blad1","cells":{"B2":"12,5","C7":"=SUM(C2:C6)","D3":null}} zet waarden; null maakt een cel leeg. De opmaak van een bestaande cel blijft.',
  '{"op":"append_rows","sheet":1,"rows":[["Onderhoud","€ 250"],["Totaal","=SUM(B2:B4)"]]} zet rijen onder de laatste gevulde rij.',
  '{"op":"add_sheet","name":"Samenvatting","markdown":"| Kolom | Waarde |\\n|---|---|\\n| a | 1 |"} voegt een werkblad toe uit een Markdown-tabel.',
  "Schrijf getallen, bedragen (€ 1.250,50), percentages (12,5%) en datums (2027-03-01) als waarde. Een formule begint met = en mag alleen cellen van hetzelfde werkblad, getallen en SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, MEDIAN, ROUND, ROUNDUP, ROUNDDOWN, ABS en IF bevatten; iets anders wordt tekst.",
  "Bestaande formules, grafieken, draaitabellen en opmaak blijven zoals ze zijn. Rijen verwijderen of verplaatsen kan niet.",
]);

module.exports = { outline, previewSheets, applyEdits, parseReference, HELP, LIMITS };
