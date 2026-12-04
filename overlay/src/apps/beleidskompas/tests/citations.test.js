// Unit tests for format/citations.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { citationCardHTML, citationsInText, passageHTML, placeInDocument, sourcesOf } from "../format/citations.js";
import { formatRichText } from "../format/rich-text.js";

// A citation of a case, as the store gives it. `number` is the number
// within the case, which is not the number the user sees.
const kader = {
  number: 4,
  document_id: "7",
  filename: "kader.pdf",
  heading: "Belang",
  location: "pagina 3",
  page: 3,
  text: "Eerste zin. Tweede zin.",
  // The piece "Tweede zin."
  quote_range: { start: 12, end: 23 },
};

const nota = { number: 2, document_id: "9", filename: "nota.pdf", heading: "", location: "", page: null, text: "Losse tekst.", quote_range: null };

/** The buttons of citations in `html`: of each the number of its citation
 *  and the number the user sees. */
function citationButtons(html) {
  // A button: data-citation="4" ...>1<
  const button = /data-citation="(\d+)"[^>]*>(\d+)</g;
  return [...html.matchAll(button)].map(([, citation, shown]) => ({ citation: Number(citation), shown: Number(shown) }));
}

test("citationsInText gives the citations in the order of their markers, each once", () => {
  const cited = citationsInText("Eerst [^4]. Dan [^2] en weer [^4].", [nota, kader]);

  assert.deepEqual(cited, [kader, nota]);
});

test("citationsInText leaves out a marker without a citation", () => {
  assert.deepEqual(citationsInText("Onbekend [^9].", [kader]), []);
});

test("formatRichText shows a marker as the place of its citation in the text", () => {
  const html = formatRichText("Eerst [^4].\n- Dan [^2]", [kader, nota]);

  assert.deepEqual(citationButtons(html), [
    { citation: 4, shown: 1 },
    { citation: 2, shown: 2 },
  ]);
});

test("formatRichText shows nothing for a marker without a citation", () => {
  assert.equal(formatRichText("Onbekend [^9].", [kader]), '<span class="gc-bk-pre">Onbekend.</span>');
});

test("sourcesOf puts the citations of a text together per document", () => {
  const sameDocument = { ...kader, number: 5, page: 1, text: "Andere passage.", quote_range: null };

  const [fromKader, fromNota] = sourcesOf([kader, nota, sameDocument]);

  assert.equal(fromKader.filename, "kader.pdf");
  assert.deepEqual(fromKader.pages, [1, 3]);
  assert.deepEqual(fromKader.passages.map((passage) => passage.text), ["Eerste zin. Tweede zin.", "Andere passage."]);
  assert.deepEqual(fromKader.passages[0].quote_range, kader.quote_range);
  // The number the user sees: the place of the citation in the text.
  assert.deepEqual(fromKader.passages.map((passage) => passage.number), [1, 3]);

  assert.equal(fromNota.filename, "nota.pdf");
  assert.deepEqual(fromNota.pages, []);
});

test("passageHTML marks the piece the assistant used, and escapes the text", () => {
  assert.equal(passageHTML(kader), 'Eerste zin. <mark class="gc-bk-doc-quote">Tweede zin.</mark>');
  assert.equal(passageHTML({ text: "Een <b> teken.", quote_range: null }), "Een &lt;b&gt; teken.");
});

test("placeInDocument gives the page of a citation and the quote to find there", () => {
  assert.deepEqual(placeInDocument(kader), { page: 3, quote: "Tweede zin." });
  // Without a page and a quote the document opens at the start.
  assert.deepEqual(placeInDocument(nota), { page: 1, quote: "" });
});

test("citationCardHTML shows where a citation is from and the quote, or the start of the passage without a quote", () => {
  assert.equal(
    citationCardHTML(kader),
    '<div class="gc-bk-ref-card-source"><strong>kader.pdf</strong> pagina 3</div><p class="gc-bk-ref-card-text">Tweede zin.</p>',
  );
  assert.ok(citationCardHTML(nota).endsWith('<p class="gc-bk-ref-card-text">Losse tekst.</p>'));

  // A long passage is cut off, and its text is escaped.
  const long = citationCardHTML({ ...nota, text: `<b>${"woord ".repeat(60)}` });
  assert.match(long, /<p class="gc-bk-ref-card-text">&lt;b&gt;woord .*woord…<\/p>$/);
  assert.ok(long.length < 400);
});
