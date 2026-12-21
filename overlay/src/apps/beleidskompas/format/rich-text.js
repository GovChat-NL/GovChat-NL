// The text of a report or an answer as HTML. Does not touch the page.

import { escapeHTML } from "../../../shared/html.js";
import { markersAsButtons } from "./citations.js";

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
export function richTextHTML(text) {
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

/** The text of a report or an answer as HTML: its light markup converted
 *  (see richTextHTML), and its markers as buttons. `cited` are the
 *  citations of the whole text, as citationsInText gives them. */
export function formatRichText(text, cited = []) {
  return markersAsButtons(richTextHTML(text), cited);
}
