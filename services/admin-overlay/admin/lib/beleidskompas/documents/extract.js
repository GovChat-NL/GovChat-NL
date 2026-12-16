"use strict";

/**
 * Reads the text of an uploaded document.
 *
 * extractText returns the text as blocks in reading order. A block is a
 * heading or a piece of text: `{ heading, text, location, page }`.
 * `location` says where the block stands, for a person to read: the page
 * of a PDF, the slide of a presentation or the sheet of a spreadsheet.
 * `page` is the number of that page or slide. The other formats do not
 * tell where a block stands, so there `location` is empty and `page` null.
 *
 * Text and markdown files are read here. The office formats and PDF go
 * through officeparser. A scanned PDF holds pictures of pages and no text,
 * so it fails with the code "no_text".
 */

const path = require("path");
const { parseOffice } = require("officeparser");

// The formats this file can read. That a format is here does not mean it
// can be uploaded: only UPLOAD_FORMATS can, in the document library and in
// a chat. They are the formats that are tested with a real file.
const OFFICE_FORMATS = new Set(["pdf", "docx", "pptx", "xlsx", "odt", "odp", "ods", "rtf"]);
const TEXT_FORMATS = new Set(["txt", "md"]);
const UPLOAD_FORMATS = ["pdf", "docx", "xlsx", "txt", "md"];

// Where a block stands when the format does not tell.
const NOWHERE = { location: "", page: null };

class ExtractError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// --- Text and markdown ---

// One to six # at the start of the line, a space, and then the title.
const MARKDOWN_HEADING = /^#{1,6}\s+(.*)$/;

/** Goes through the text line by line. An empty line ends a paragraph, and
 *  in markdown a heading does too. */
function blocksFromText(text, markdown) {
  const blocks = [];
  let paragraph = [];

  const endParagraph = () => {
    if (paragraph.length) blocks.push({ heading: false, text: paragraph.join("\n"), ...NOWHERE });
    paragraph = [];
  };

  for (const line of text.split("\n")) {
    const title = markdown ? MARKDOWN_HEADING.exec(line.trim()) : null;
    if (title) {
      endParagraph();
      blocks.push({ heading: true, text: title[1].trim(), ...NOWHERE });
    } else if (line.trim() === "") {
      endParagraph();
    } else {
      paragraph.push(line.trimEnd());
    }
  }
  endParagraph();

  return blocks;
}

// --- The tree officeparser returns ---

const CONTAINERS = ["page", "slide", "sheet", "table"];
const PICTURES = ["image", "chart", "drawing"];

/** The text of a node: its own, or that of its children. */
function nodeText(node, separator = " ") {
  if (typeof node.text === "string" && node.text.trim()) return node.text.trim();
  return (node.children || []).map((child) => nodeText(child, separator)).filter(Boolean).join(separator);
}

/** Where the content of a page, slide or sheet stands. A table stands
 *  where the page or slide around it does. */
function placeOf(node, current) {
  const meta = node.metadata || {};
  if (node.type === "page" && meta.pageNumber) return { location: `pagina ${meta.pageNumber}`, page: meta.pageNumber };
  if (node.type === "slide" && meta.slideNumber) return { location: `dia ${meta.slideNumber}`, page: meta.slideNumber };
  if (node.type === "sheet" && meta.sheetName) return { location: `werkblad ${meta.sheetName}`, page: null };
  return current;
}

/** A block per node. The row of a table is one block, so a spreadsheet
 *  keeps one block per row. */
function blocksFromNodes(nodes, place = NOWHERE, blocks = []) {
  for (const node of nodes || []) {
    if (CONTAINERS.includes(node.type)) {
      blocksFromNodes(node.children, placeOf(node, place), blocks);
    } else if (!PICTURES.includes(node.type)) {
      const text = nodeText(node, node.type === "row" ? " | " : " ");
      if (text) blocks.push({ heading: node.type === "heading", text, ...place });
    }
  }
  return blocks;
}

// --- PDF ---
//
// A PDF stores where every character stands on the page, not words or
// paragraphs. officeparser puts the lines of a paragraph back into one
// block, joined with a space; the words it leaves to repairWords below.

/** Joins the lines that follow each other on a page into one block, a
 *  heading of several lines too. The line ends stay in the text. */
function joinLines(lines) {
  const blocks = [];
  for (const line of lines) {
    const last = blocks[blocks.length - 1];
    if (last && last.heading === line.heading && last.location === line.location) last.text += "\n" + line.text;
    else blocks.push({ ...line });
  }
  return blocks;
}

// Words that join the parts of a compound, so the hyphen before them is meant: "rol- en instrumentkeuze".
// When in doubt a word goes on the list: one word left apart ("zo- als") beats two glued together ("rolen").
const JOINING_NL = [
  "en", "én", "of", "óf", "ofwel", "oftewel", "tot", "t/m", "als", "alsmede", "alsook", "evenals", "dan",
  "danwel", "noch", "maar", "doch", "benevens", "naast", "in", "respectievelijk", "resp", "c.q", "plus", "versus", "vs",
];
const JOINING_EN = ["and", "or", "to", "nor", "but", "not", "through", "than", "as", "rather", "instead"];
const SPLIT_WORD = new RegExp(`(\\p{Ll})-\\s(?!(?:${[...JOINING_NL, ...JOINING_EN].join("|")})\\b)(\\p{Ll})`, "gu");

/** Puts words back together that the typesetting took apart. */
function repairWords(text) {
  return (
    text
      // "e ff ect": the font draws ff, fi and fl as one character, which comes back as a word of its own.
      .replace(/(\p{L}) (ffi|ffl|ff|fi|fl) (\p{Ll})/gu, "$1$2$3")
      // "gedetail-" at the end of a line, unless a joining word follows.
      .replace(SPLIT_WORD, "$1$2")
  );
}

function blocksFromPdfLines(lines) {
  return joinLines(lines).map((block) => {
    const text = repairWords(block.text);
    return { ...block, text: block.heading ? text.replace(/\n/g, " ") : text };
  });
}

// --- Any document ---

/** `document` is a row of the documents table: `{ filename, content }`,
 *  with the file in `content` as a Buffer. `deps.parseOffice` replaces
 *  officeparser in the tests. */
async function extractText(document, deps = {}) {
  const format = path.extname(String(document.filename || "")).slice(1).toLowerCase();
  let blocks;

  if (TEXT_FORMATS.has(format)) {
    const text = document.content.toString("utf8").replace(/\r\n?/g, "\n");
    blocks = blocksFromText(text, format === "md");
  } else if (OFFICE_FORMATS.has(format)) {
    const parse = deps.parseOffice || parseOffice;
    let parsed;
    try {
      parsed = await parse(document.content, { pdfParserConfig: { mergeHyphenatedWords: false } });
    } catch (err) {
      throw new ExtractError("unreadable", `Het bestand kon niet worden gelezen: ${err.message}`);
    }
    blocks = blocksFromNodes(parsed.content);
    if (format === "pdf") blocks = blocksFromPdfLines(blocks);
  } else {
    throw new ExtractError("unsupported", `Bestanden van het type .${format || "?"} worden niet ondersteund`);
  }

  if (!blocks.length) throw new ExtractError("no_text", "Geen tekst gevonden in dit document");
  return blocks;
}

module.exports = { ExtractError, extractText, UPLOAD_FORMATS };
