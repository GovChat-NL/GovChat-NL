// Unit tests for format/rich-text.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { formatRichText } from "../format/rich-text.js";

/** The HTML of `text` without the element around it and without the line
 *  breaks marked puts between elements. */
function richHTML(text, cited) {
  return formatRichText(text, cited)
    .replace(/^<div class="gc-bk-rich">|<\/div>$/g, "")
    .replace(/\n/g, "");
}

test("formatRichText turns headings, bold and paragraphs into HTML", () => {
  assert.equal(richHTML("## Kop\n**vet** en gewoon\n\nTweede alinea"), "<h2>Kop</h2><p><strong>vet</strong> en gewoon</p><p>Tweede alinea</p>");
  assert.equal(richHTML("regel een\nregel twee"), "<p>regel een<br>regel twee</p>");
  assert.equal(richHTML("boven\n\n---\n\nonder"), "<p>boven</p><hr><p>onder</p>");
  // Dashes right under a sentence are a rule too, not a heading.
  assert.equal(richHTML("boven\n---\nonder"), "<p>boven</p><hr><p>onder</p>");
});

test("formatRichText turns dash, bullet and numbered lines into lists, with the text around them", () => {
  assert.equal(
    richHTML("**Toets:**\n- Marktfalen — **nee**\n- Externe effecten — ja\n\n**Bevoegdheid:** onbekend"),
    "<p><strong>Toets:</strong></p>" +
      "<ul><li>Marktfalen — <strong>nee</strong></li><li>Externe effecten — ja</li></ul>" +
      "<p><strong>Bevoegdheid:</strong> onbekend</p>",
  );
  assert.equal(richHTML("• een\n• twee"), "<ul><li>een</li><li>twee</li></ul>");
  assert.equal(richHTML("3. drie\n4. vier"), '<ol start="3"><li>drie</li><li>vier</li></ol>');
  // An indented line under an item belongs to that item.
  assert.equal(richHTML("- punt\n  vervolg"), "<ul><li>punt<br>vervolg</li></ul>");
});

test("formatRichText keeps a list inside a list", () => {
  assert.equal(richHTML("- a\n  - b\n- c"), "<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>");
});

test("formatRichText does not take a year or bold at the start of a line for a list, or indented text for code", () => {
  assert.equal(richHTML("2024. Een jaar."), "<p>2024. Een jaar.</p>");
  assert.equal(richHTML("**Vet** aan het begin"), "<p><strong>Vet</strong> aan het begin</p>");
  assert.equal(richHTML("    ingesprongen"), "<p>ingesprongen</p>");
});

test("formatRichText draws a table, with a marker in a cell as a button", () => {
  const kader = { number: 3 };
  assert.equal(
    richHTML("| Gevolg | Bron |\n|---|---|\n| Kosten | Kader [^3] |", [kader]),
    '<div class="gc-bk-table-scroll"><table><thead><tr><th>Gevolg</th><th>Bron</th></tr></thead>' +
      '<tbody><tr><td>Kosten</td><td>Kader<button type="button" class="gc-bk-ref" data-citation="3">1</button></td></tr></tbody></table></div>',
  );
});

test("formatRichText shows HTML in the text as text", () => {
  assert.equal(richHTML("een <b>vet</b> woord"), "<p>een &lt;b&gt;vet&lt;/b&gt; woord</p>");
  assert.equal(richHTML("<script>alert(1)</script>"), "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
});

test("formatRichText only makes a link of an http, https or mailto address, and draws no image", () => {
  assert.equal(richHTML("[site](https://example.nl)"), '<p><a href="https://example.nl" target="_blank" rel="noopener noreferrer">site</a></p>');
  assert.equal(richHTML("[klik](javascript:alert(1))"), "<p>klik</p>");
  assert.equal(richHTML("![logo](https://example.nl/logo.png)"), "<p>logo</p>");
});
