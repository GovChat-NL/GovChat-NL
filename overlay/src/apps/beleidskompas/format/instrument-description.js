// The description of an instrument from the Instrumentenkoffer as HTML: what
// the panel shows after a click on the name of an instrument on the card
// with the scores. Does not touch the page.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";
import { instrumentImageUrl } from "../beleidskompas-api.js";
import { formatRichText } from "./rich-text.js";

/** The cells of a row of a table: text, with its line breaks kept by the
 *  stylesheet. */
const cellsHTML = (cells, tag) => cells.map((cell) => `<${tag}>${escapeHTML(cell)}</${tag}>`).join("");

function piecesOf(imageHref) {
  return {
    text: (piece) => formatRichText(piece.text),
    list: (piece) => {
      const tag = piece.ordered ? "ol" : "ul";
      return `<div class="gc-bk-rich"><${tag}>${piece.items.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</${tag}></div>`;
    },
    table: (piece) => {
      const header = piece.header?.length ? `<thead><tr>${cellsHTML(piece.header, "th")}</tr></thead>` : "";
      const rows = piece.rows.map((row) => `<tr>${cellsHTML(row, "td")}</tr>`).join("");
      return `<table class="gc-bk-instrument-table">${header}<tbody>${rows}</tbody></table>`;
    },
    image: (piece) => {
      const image = piece.image_id == null
        ? '<p class="gc-bk-instrument-missing">Afbeelding ontbreekt.</p>'
        : `<img src="${escapeAttr(imageHref(piece.image_id))}" alt="${escapeAttr(piece.caption || "")}" loading="lazy">`;
      return `<figure class="gc-bk-instrument-figure">${image}${piece.caption ? `<figcaption>${escapeHTML(piece.caption)}</figcaption>` : ""}</figure>`;
    },
    note: (piece) => `<div class="gc-bk-instrument-note">${formatRichText(piece.text)}</div>`,
  };
}

function sectionHTML(section, depth, PIECES) {
  const level = Math.min(depth + 2, 6);
  const heading = `<h${level}>${section.label ? `${escapeHTML(section.label)} ` : ""}${escapeHTML(section.title)}</h${level}>`;
  const pieces = (section.pieces || []).map((piece) => PIECES[piece.type](piece)).join("");
  const sections = (section.sections || []).map((sub) => sectionHTML(sub, depth + 1, PIECES)).join("");
  return `<section class="gc-bk-instrument-section">${heading}${pieces}${sections}</section>`;
}

/** The description of an instrument, from the `sections` the store gives. */
export function instrumentDescriptionHTML(sections, { imageHref = instrumentImageUrl } = {}) {
  const PIECES = piecesOf(imageHref);
  return sections.map((section) => sectionHTML(section, 1, PIECES)).join("");
}
