// Helpers for the Beleidskompas screen that do not touch the page: reading
// the structured advice and formatting text, dates and sources.

import { escapeAttr, escapeHTML } from "../../shared/html.js";

/** The sources of a report as the page shows them: the documents the
 *  assistant searched, each with the pages and the passages it got from
 *  that document. */
export function normalizeCitations(input) {
  if (!Array.isArray(input)) return [];
  return input
    .map((citation) => ({
      id: String(citation?.id || "").trim(),
      filename: String(citation?.filename || "").trim() || "Document",
      pages: Array.isArray(citation?.pages) ? citation.pages.filter(Number.isInteger) : [],
      passages: Array.isArray(citation?.passages)
        ? citation.passages.map((passage) => ({
            heading: String(passage?.heading || ""),
            location: String(passage?.location || ""),
            text: String(passage?.text || ""),
          }))
        : [],
    }))
    .filter((citation) => citation.id);
}

// A marker in the text of a report or an answer, with the space before
// it: " [^3]". The 3 is the number of a citation of the case.
const MARKER = /\s*\[\^(\d+)\]/g;

/** The numbers in the markers of `text`, in the order of the markers. */
function markerNumbers(text) {
  return [...String(text || "").matchAll(MARKER)].map((marker) => Number(marker[1]));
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
    const citation = citations.find((candidate) => candidate.number === number);
    if (citation && !cited.includes(citation)) cited.push(citation);
  }
  return cited;
}

/** The citations of a text as the sources under it: per document the pages
 *  and the passages that were cited from it. `cited` is what
 *  citationsInText returned.
 *
 *  `used` tells the preview of a source that its passages are what the
 *  assistant used, not everything it read. */
export function sourcesOf(cited) {
  const documentIds = [...new Set(cited.map((citation) => citation.document_id))];

  return documentIds.map((documentId) => {
    const ofDocument = cited.filter((citation) => citation.document_id === documentId);
    const pages = ofDocument.map((citation) => citation.page).filter(Number.isInteger);

    return {
      id: documentId,
      filename: ofDocument[0].filename,
      pages: [...new Set(pages)].sort((a, b) => a - b),
      passages: ofDocument.map(({ heading, location, text, quote }) => ({ heading, location, text, quote })),
      used: true,
    };
  });
}

/** The text of a passage as HTML. When the passage says which piece the
 *  assistant used (`quote`), that piece is marked. */
export function passageHTML(passage) {
  const { text, quote } = passage;
  if (!quote) return escapeHTML(text);
  const before = escapeHTML(text.slice(0, quote.start));
  const used = escapeHTML(text.slice(quote.start, quote.end));
  const after = escapeHTML(text.slice(quote.end));
  return `${before}<mark class="gc-bk-doc-quote">${used}</mark>${after}`;
}

export function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
}

// A source with more pages than this shows how many pages, not which ones.
const MOST_PAGES_NAMED = 4;

/** The pages of a source, for a person to read: "pagina 8" or
 *  "pagina's 8, 36 en 39". Empty for a document without pages. */
export function citationLabel(citation) {
  const pages = citation.pages;
  if (!pages.length) return "";
  if (pages.length === 1) return `pagina ${pages[0]}`;
  if (pages.length > MOST_PAGES_NAMED) return `${pages.length} pagina's`;
  return `pagina's ${pages.slice(0, -1).join(", ")} en ${pages[pages.length - 1]}`;
}

// A line of a list: "- item", "* item", "• item" or "1. item", "1) item".
// At most two digits, so a sentence that starts with a year stays text.
const LIST_ITEM = /^\s*(?:([-*•])|(\d{1,2})[.)])\s+(.*)$/;

/** Headings and bold within a piece of text, after escaping it. */
function formatInline(text) {
  return escapeHTML(text)
    .replace(/^#{1,6}\s*(.+)$/gm, '<span class="gc-bk-rich-h">$1</span>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

/** Text between lists, with its own line breaks. Blank lines at its edges
 *  are dropped, because the margins of the lists already space them. */
function textBlockHTML(lines) {
  const text = lines.join("\n").replace(/^\s*\n|\n\s*$/g, "");
  return text.trim() ? `<span class="gc-bk-pre">${formatInline(text)}</span>` : "";
}

function listHTML(list) {
  const items = list.items.map((item) => `<li>${formatInline(item)}</li>`).join("");
  if (list.ordered) {
    const start = list.start === 1 ? "" : ` start="${list.start}"`;
    return `<ol class="gc-bk-list"${start}>${items}</ol>`;
  }
  return `<ul class="gc-bk-list">${items}</ul>`;
}

/** Beleidskompas returns plain text with "## heading" lines, **bold** and
 *  lists. That light markup is converted, so the report reads as text
 *  instead of raw markdown. A list becomes a real list, so a long item
 *  wraps under its own text instead of under the dash.
 *
 *  The model's line breaks must be kept, but the whitespace of the
 *  surrounding HTML templates must not, so pre-wrap is set only on this
 *  .gc-bk-pre and not on the containers around it. */
function richTextHTML(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  if (!lines.some((line) => LIST_ITEM.test(line))) {
    return `<span class="gc-bk-pre">${formatInline(lines.join("\n"))}</span>`;
  }

  const blocks = [];
  let textLines = [];
  let list = null;
  const closeList = () => {
    if (list) blocks.push(listHTML(list));
    list = null;
  };
  lines.forEach((line, idx) => {
    const item = LIST_ITEM.exec(line);
    if (item) {
      const ordered = !item[1];
      if (list && list.ordered !== ordered) closeList();
      if (!list) {
        blocks.push(textBlockHTML(textLines));
        textLines = [];
        list = { ordered, start: ordered ? Number(item[2]) : 1, items: [] };
      }
      list.items.push(item[3]);
    } else if (list && !line.trim()) {
      // A blank line between two items of the same list keeps the list
      // going; anywhere else it ends the list.
      const next = lines.slice(idx + 1).find((l) => l.trim());
      const nextItem = next && LIST_ITEM.exec(next);
      if (!nextItem || !nextItem[1] !== list.ordered) closeList();
    } else if (list && /^\s+\S/.test(line)) {
      // An indented line under an item continues that item.
      list.items[list.items.length - 1] += `\n${line.trim()}`;
    } else {
      closeList();
      textLines.push(line);
    }
  });
  closeList();
  blocks.push(textBlockHTML(textLines));
  return `<div class="gc-bk-rich">${blocks.join("")}</div>`;
}

/** `html` with a button in place of every marker. The button shows the
 *  number the user sees for the citation: its place in `cited`, counted
 *  from 1. A marker whose citation is not in `cited` shows nothing. */
function markersAsButtons(html, cited) {
  return html.replace(MARKER, (marker, number) => {
    const citation = cited.find((candidate) => candidate.number === Number(number));
    if (!citation) return "";

    const shownNumber = cited.indexOf(citation) + 1;
    const title = [citation.filename, citation.location].filter(Boolean).join(" · ");
    return `<button type="button" class="gc-bk-ref" data-citation="${citation.number}" title="${escapeAttr(title)}">${shownNumber}</button>`;
  });
}

/** The text of a report or an answer as HTML: its light markup converted
 *  (see richTextHTML), and its markers as buttons. `cited` are the
 *  citations of the whole text, as citationsInText gives them. */
export function formatRichText(text, cited = []) {
  return markersAsButtons(richTextHTML(text), cited);
}

/** A report has a fixed structure (composeAnswerText in
 *  agents/beleidskompas/shared.js): an optional demo warning, then "## "
 *  sections, of which public and provincial interest start with
 *  "Oordeel: ...", and after a "---" line the disclaimer. It is taken apart
 *  here so the step card can show the verdicts as badges instead of one
 *  block of text. Returns null when the text does not have that structure
 *  (an error message, for example). */
export function parseAdvice(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;

  let body = raw;
  let disclaimer = "";
  const sepIdx = body.lastIndexOf("\n---\n");
  if (sepIdx > -1) {
    disclaimer = body.slice(sepIdx + 5).trim();
    body = body.slice(0, sepIdx);
  }

  const intro = [];
  const sections = [];
  let current = null;
  body.split("\n").forEach((line) => {
    const heading = /^#{2,6}\s*(.+)$/.exec(line);
    if (heading) {
      // A heading is shown as plain text, without markers.
      current = { heading: heading[1].replace(MARKER, "").trim(), lines: [] };
      sections.push(current);
      return;
    }
    (current ? current.lines : intro).push(line);
  });
  if (!sections.length) return null;

  const introText = intro.join("\n").trim();
  return {
    isDemo: introText.startsWith("⚠️"),
    disclaimer,
    // "**Voortgang:** 75%" in the report: how far the substep is, shown as a pill next to the title.
    progress: (/^\**Voortgang:?\**\s*(\d{1,3})\s*%/im.exec(body) || [])[1] || "",
    sections: sections.map((s) => {
      let sectionText = s.lines.join("\n").trim();
      const verdictMatch = /^\**Oordeel:?\**\s*(.+)$/im.exec(sectionText);
      if (verdictMatch) sectionText = sectionText.replace(verdictMatch[0], "").trim();
      return {
        heading: s.heading,
        text: sectionText,
        // The verdict is shown as a badge, without bold and markers.
        verdict: verdictMatch ? verdictMatch[1].replaceAll("*", "").replace(MARKER, "").trim() : "",
      };
    }),
  };
}

export function verdictClass(verdict) {
  const v = String(verdict || "").toLowerCase();
  if (v.startsWith("ja")) return "is-yes";
  if (v.startsWith("nee")) return "is-no";
  return "is-unclear";
}

/** Refer to the specialist team when the case cannot be assessed clearly.
 *  This is a signal from the interface, based on the verdicts and the number
 *  of open assumptions, not a statement by the model, and the callout's text
 *  says so. */
export function needsSpecialistTeam(advice) {
  if (!advice) return false;
  const verdicts = advice.sections.map((s) => String(s.verdict || "").toLowerCase()).filter(Boolean);
  if (verdicts.some((v) => !v.startsWith("ja"))) return true;
  const assumptions = advice.sections.find((s) => /aannames/i.test(s.heading));
  const openItems = assumptions
    ? assumptions.text.split("\n").filter((l) => l.trim().startsWith("-") && !/geen\s*$/i.test(l.trim())).length
    : 0;
  return openItems >= 3;
}

export function formatRelativeCaseDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("nl-NL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch (_) {
    return "";
  }
}
