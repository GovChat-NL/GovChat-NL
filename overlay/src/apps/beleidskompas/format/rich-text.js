// The text of a report or an answer as HTML. Does not touch the page.

import { Marked, Renderer } from "../../../vendor/marked/marked.esm.js";
import { escapeAttr, escapeHTML } from "../../../shared/html.js";
import { markersAsButtons } from "./citations.js";

// The start of a link the page may open, for example "https://" or "mailto:".
const OPENABLE_LINK = /^(https?|mailto):/i;

// A line that starts with a number of three or more digits and a "." or ")",
// for example "2024. Een jaar."
const LINE_STARTING_WITH_YEAR = /^ {0,3}\d{3,}[.)]/;

// The "•" that starts a line, with the indent before the "•", for example
// "  • item".
const BULLET_AT_LINE_START = /^(\s*)•(?=\s)/gm;

/** `href` as the value of an href attribute, or null when the page may not
 *  open the link. Encoding the link also keeps a marker like "[^3]" in a
 *  link from becoming a button inside the attribute. */
function openableHref(href) {
  if (!OPENABLE_LINK.test(href)) return null;
  try {
    // encodeURI also encodes the "%" of a link that is already encoded, for
    // example "%20" becomes "%2520". The replace puts that "%" back.
    return escapeAttr(encodeURI(href).replace(/%25/g, "%"));
  } catch {
    return null;
  }
}

// Reads the markdown of a text. Beleidskompas writes its reports and answers
// as markdown, with tables and nested lists.
//
// A tokenizer below returns undefined to say the text is not that kind of
// block, and false to leave the decision to marked.
const markdown = new Marked({
  gfm: true,
  // A line break in the text is a line break on the page.
  breaks: true,
  tokenizer: {
    // Indented text stays text. Markdown would make it a code block.
    code() {
      return undefined;
    },
    // A line of dashes under a sentence is a rule. Markdown would make the
    // sentence a heading.
    lheading() {
      return undefined;
    },
    // A sentence that starts with a year stays text. Markdown would make it
    // a numbered list that starts at that year.
    list(src) {
      return LINE_STARTING_WITH_YEAR.test(src) ? undefined : false;
    },
  },
  renderer: {
    // HTML in the text is shown as text, so the page never runs it.
    html({ text, block }) {
      const shown = escapeHTML(text.trim());
      return block ? `<p>${shown}</p>` : shown;
    },
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      const openable = openableHref(href);
      if (!openable) return text;

      return `<a href="${openable}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
    // An image is not drawn. Only its description is shown.
    image({ text }) {
      return escapeHTML(text);
    },
    // A table as marked draws it, in a box that scrolls sideways when the
    // table does not fit.
    table(token) {
      return `<div class="gc-bk-table-scroll">${Renderer.prototype.table.call(this, token)}</div>`;
    },
  },
});

/** `text` with "-" in place of every "•" that starts a line, so markdown
 *  reads those lines as a list. */
function withDashBullets(text) {
  return text.replace(BULLET_AT_LINE_START, "$1-");
}

/** The text of a report or an answer as HTML: its markdown converted, and
 *  its markers as buttons. `cited` are the citations of the whole text, as
 *  citationsInText gives them. */
export function formatRichText(text, cited = []) {
  const html = markdown.parse(withDashBullets(String(text || "")));
  return markersAsButtons(`<div class="gc-bk-rich">${html}</div>`, cited);
}
