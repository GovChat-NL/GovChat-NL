// The citations of a text on the Beleidskompas screen: which citations a
// text points to with its markers, the markers as buttons, and the sources
// under the text. Does not touch the page.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";

// --- Markers ---

// A marker in the text of a report or an answer, with the space before
// it: " [^3]". The 3 is the number of a citation of the case.
const MARKER = /\s*\[\^(\d+)\]/g;

/** The numbers in the markers of `text`, in the order of the markers. */
function markerNumbers(text) {
  return [...String(text || "").matchAll(MARKER)].map((marker) => Number(marker[1]));
}

/** `text` without its markers. */
export function withoutMarkers(text) {
  return text.replace(MARKER, "");
}

/** The citation in `citations` that has `number`, if there is one. */
function citationWithNumber(citations, number) {
  return citations.find((citation) => citation.number === number);
}

/** The citations a text points to with its markers, in the order the
 *  markers stand in the text, each citation once. `citations` are the
 *  citations of the case. A marker without a citation is left out.
 *
 *  The place of a citation in this list, counted from 1, is the number the
 *  user sees for it in this text. */
export function citationsInText(text, citations) {
  const cited = [];
  for (const number of markerNumbers(text)) {
    const citation = citationWithNumber(citations, number);
    if (citation && !cited.includes(citation)) cited.push(citation);
  }
  return cited;
}

// --- Markers as buttons ---

/** `html` with a button in place of every marker. The button shows the
 *  number the user sees for the citation: its place in `cited`, counted
 *  from 1. A marker whose citation is not in `cited` shows nothing. */
export function markersAsButtons(html, cited) {
  return html.replace(MARKER, (marker, number) => {
    const citation = citationWithNumber(cited, Number(number));
    if (!citation) return "";

    return markerButtonHTML(citation, shownNumber(citation, cited));
  });
}

/** The number the user sees for `citation` in a text: the place of the
 *  citation in `cited`, counted from 1. */
function shownNumber(citation, cited) {
  return cited.indexOf(citation) + 1;
}

/** The button of one marker, for example
 *
 *    <button … data-citation="7">1</button>
 *
 *  The user sees `shownNumber`. data-citation keeps the number of the
 *  citation, so the page can find the citation of the button. */
function markerButtonHTML(citation, shownNumber) {
  return `<button type="button" class="gc-bk-ref" data-citation="${citation.number}">${shownNumber}</button>`;
}

// --- The card of a citation ---

// A passage without a quote shows this many characters in the card.
const CARD_PASSAGE_LENGTH = 200;

/** What the card of a citation shows while the pointer is on its number:
 *  the document and the place in it, and the quote. A citation without a
 *  quote shows the start of its passage. */
export function citationCardHTML(citation) {
  const { filename, location, text, quote_range: range } = citation;
  const start = text.length > CARD_PASSAGE_LENGTH ? `${text.slice(0, CARD_PASSAGE_LENGTH).trimEnd()}…` : text;
  const shown = range ? text.slice(range.start, range.end) : start;

  const sourceHTML = `<div class="gc-bk-ref-card-source"><strong>${escapeHTML(filename)}</strong> ${escapeHTML(location)}</div>`;
  return `${sourceHTML}<p class="gc-bk-ref-card-text">${escapeHTML(shown)}</p>`;
}

// --- Sources ---

/** The citations of a text as the sources under it: one source per
 *  document that was cited. `cited` is what citationsInText returned. */
export function sourcesOf(cited) {
  const documentIds = unique(cited.map((citation) => citation.document_id));

  return documentIds.map((documentId) => {
    const citationsOfDocument = cited.filter((citation) => citation.document_id === documentId);
    return sourceOf(citationsOfDocument, cited);
  });
}

/** The source that shows one citation only. `cited` are the citations of
 *  the text the citation is in. */
export function sourceOfCitation(citation, cited) {
  return sourceOf([citation], cited);
}

/** One source: a document with the pages and the passages that were cited
 *  from it. `citations` are the citations of that one document, `cited`
 *  the citations of the whole text. */
function sourceOf(citations, cited) {
  const { document_id, filename } = citations[0];
  const pages = citations.map((citation) => citation.page).filter(Number.isInteger);

  return {
    id: document_id,
    filename,
    pages: unique(pages).sort((a, b) => a - b),
    passages: citations.map((citation) => passageOf(citation, shownNumber(citation, cited))),
  };
}

/** The passage of a citation: the text of the chunk, where the chunk
 *  stands in the document, and which piece of the text was used.
 *  `number` is the number the user sees for the citation. */
function passageOf(citation, number) {
  const { heading, location, text, quote_range } = citation;
  return { number, heading, location, text, quote_range };
}

/** `values` with every value once. */
function unique(values) {
  return [...new Set(values)];
}

/** The button of one source under a report: the file name of the document
 *  and, when the document has pages, the pages that were cited. */
export function sourceButtonHTML(source) {
  const pages = sourceLabel(source);

  const fileHTML = `<span class="gc-bk-citation-file">${escapeHTML(source.filename)}</span>`;
  const pagesHTML = pages ? `<span class="gc-bk-citation-meta">${escapeHTML(pages)}</span>` : "";

  const id = escapeAttr(source.id);
  const title = escapeAttr(source.filename);
  return `<button type="button" class="gc-bk-citation-btn" data-doc-id="${id}" data-tip="${title}">${fileHTML}${pagesHTML}</button>`;
}

// A source with more pages than this shows how many pages, not which ones.
const MOST_PAGES_NAMED = 4;

/** The pages of a source, for a person to read: "pagina 8" or
 *  "pagina's 8, 36 en 39". Empty for a document without pages. */
function sourceLabel(source) {
  const pages = source.pages;
  if (!pages.length) return "";
  if (pages.length === 1) return `pagina ${pages[0]}`;
  if (pages.length > MOST_PAGES_NAMED) return `${pages.length} pagina's`;
  return `pagina's ${pages.slice(0, -1).join(", ")} en ${pages[pages.length - 1]}`;
}

// --- Passages ---

/** The text of a passage as HTML. When the passage says which piece the
 *  assistant used (`quote_range`), that piece is marked. */
export function passageHTML(passage) {
  const { text, quote_range: range } = passage;
  if (!range) return escapeHTML(text);

  // The text in three pieces: before the quote, the quote, after the quote.
  const before = text.slice(0, range.start);
  const quote = text.slice(range.start, range.end);
  const after = text.slice(range.end);

  return escapeHTML(before) + markedHTML(quote) + escapeHTML(after);
}

/** `quote` as marked text. */
function markedHTML(quote) {
  return `<mark class="gc-bk-doc-quote">${escapeHTML(quote)}</mark>`;
}

// --- The document of a citation ---

/** Where `citation` stands in its document, for the document viewer: the
 *  page, and the quote to find and highlight there. */
export function placeInDocument(citation) {
  const { text, quote_range: range, page } = citation;
  return { page: page || 1, quote: range ? text.slice(range.start, range.end) : "" };
}
