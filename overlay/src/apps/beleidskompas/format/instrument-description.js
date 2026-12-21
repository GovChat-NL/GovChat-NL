// The description of an instrument from the Instrumentenkoffer as HTML: what
// the panel shows after a click on the name of an instrument on the card
// with the scores. Does not touch the page.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";
import { instrumentImageUrl } from "../beleidskompas-api.js";
import { richTextHTML } from "./rich-text.js";

/** The cells of a row of a table: text, with its line breaks kept by the
 *  stylesheet. */
const cellsHTML = (cells, tag) => cells.map((cell) => `<${tag}>${escapeHTML(cell)}</${tag}>`).join("");

// The HTML of each type of piece.
const PIECES = {
  text: (piece) => richTextHTML(piece.text),
  list: (piece) => {
    const tag = piece.ordered ? "ol" : "ul";
    return `<${tag} class="gc-bk-list">${piece.items.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</${tag}>`;
  },
  table: (piece) => {
    const header = piece.header?.length ? `<thead><tr>${cellsHTML(piece.header, "th")}</tr></thead>` : "";
    const rows = piece.rows.map((row) => `<tr>${cellsHTML(row, "td")}</tr>`).join("");
    return `<table class="gc-bk-instrument-table">${header}<tbody>${rows}</tbody></table>`;
  },
  // An image that was not uploaded in the Instrumentenkoffer has no id.
  image: (piece) => {
    const image = piece.image_id == null
      ? '<p class="gc-bk-instrument-missing">Afbeelding ontbreekt.</p>'
      : `<img src="${escapeAttr(instrumentImageUrl(piece.image_id))}" alt="${escapeAttr(piece.caption || "")}" loading="lazy">`;
    return `<figure class="gc-bk-instrument-figure">${image}${piece.caption ? `<figcaption>${escapeHTML(piece.caption)}</figcaption>` : ""}</figure>`;
  },
  // The source document marks these yellow.
  note: (piece) => `<div class="gc-bk-instrument-note">${richTextHTML(piece.text)}</div>`,
};

/** A section: its heading, its pieces and then its sub-sections. `depth`
 *  is 1 for a section at the top; the heading goes one level down per
 *  depth, from h3 to at most h6. */
function sectionHTML(section, depth) {
  const level = Math.min(depth + 2, 6);
  const heading = `<h${level}>${section.label ? `${escapeHTML(section.label)} ` : ""}${escapeHTML(section.title)}</h${level}>`;
  const pieces = (section.pieces || []).map((piece) => PIECES[piece.type](piece)).join("");
  const sections = (section.sections || []).map((sub) => sectionHTML(sub, depth + 1)).join("");
  return `<section class="gc-bk-instrument-section">${heading}${pieces}${sections}</section>`;
}

/** The description of an instrument, from the `sections` the store gives. */
export function instrumentDescriptionHTML(sections) {
  return sections.map((section) => sectionHTML(section, 1)).join("");
}
