// Unit tests for format.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { citationsInText, formatRichText, parseAdvice, passageHTML, needsSpecialistTeam, sourcesOf } from "../format.js";

const advice = [
  "⚠️ Demo-antwoord.",
  "## Publiek belang",
  "**Oordeel:** Ja, er is een publiek belang.",
  "Toelichting.",
  "## Provinciaal belang",
  "Oordeel: Nee",
  "## Aannames en ontbrekende informatie",
  "- Eerste aanname",
  "- Tweede aanname",
  "- geen",
  "---",
  "Dit is geen besluit.",
].join("\n");

test("formatRichText turns headings and bold into HTML and escapes everything else", () => {
  const html = formatRichText("## Kop\n**vet** en <b>html</b>");
  assert.ok(html.includes('<span class="gc-bk-rich-h">Kop</span>'));
  assert.ok(html.includes("<strong>vet</strong>"));
  assert.ok(html.includes("&lt;b&gt;html&lt;/b&gt;"));
});

test("formatRichText leaves text without a list as it was", () => {
  assert.equal(formatRichText("Een regel\n\n**vet**"), '<span class="gc-bk-pre">Een regel\n\n<strong>vet</strong></span>');
});

test("formatRichText turns dash and numbered lines into lists, with the text around them", () => {
  const html = formatRichText("**Toets:**\n- Marktfalen — **nee**\n- Externe effecten — ja\n\n**Bevoegdheid:** onbekend");
  assert.equal(
    html,
    '<div class="gc-bk-rich"><span class="gc-bk-pre"><strong>Toets:</strong></span>' +
      '<ul class="gc-bk-list"><li>Marktfalen — <strong>nee</strong></li><li>Externe effecten — ja</li></ul>' +
      '<span class="gc-bk-pre"><strong>Bevoegdheid:</strong> onbekend</span></div>',
  );
  assert.ok(formatRichText("1. een\n\n2. twee").includes('<ol class="gc-bk-list"><li>een</li><li>twee</li></ol>'));
  assert.ok(formatRichText("3. drie\n4. vier").includes('<ol class="gc-bk-list" start="3">'));
  // An indented line under an item belongs to that item.
  assert.ok(formatRichText("- punt\n  vervolg").includes("<li>punt\nvervolg</li>"));
});

test("formatRichText does not take a year, a rule or bold at the start of a line for a list", () => {
  for (const text of ["2024. Een jaar.", "---", "**Vet** aan het begin"]) {
    assert.ok(formatRichText(text).startsWith('<span class="gc-bk-pre">'), text);
  }
});

test("parseAdvice splits the answer into sections, verdicts and disclaimer, and gives null for other text", () => {
  const parsed = parseAdvice(advice);
  assert.equal(parsed.isDemo, true);
  assert.equal(parsed.disclaimer, "Dit is geen besluit.");
  assert.deepEqual(parsed.sections.map((s) => s.heading), ["Publiek belang", "Provinciaal belang", "Aannames en ontbrekende informatie"]);
  assert.equal(parsed.sections[0].verdict, "Ja, er is een publiek belang.");
  assert.equal(parsed.sections[0].text, "Toelichting.");
  assert.equal(parsed.sections[1].verdict, "Nee");
  assert.equal(parsed.sections[2].verdict, "");

  assert.equal(parseAdvice(""), null);
  assert.equal(parseAdvice("Er ging iets mis."), null);
});

test("parseAdvice reads the progress percentage, and gives none for a report without one", () => {
  assert.equal(parseAdvice("### Voortgang\n**Voortgang:** 75%\n\n**Open vragen:**\n- Wat is de urgentie?").progress, "75");
  assert.equal(parseAdvice(advice).progress, "");
});

test("needsSpecialistTeam flags a negative verdict or three open assumptions", () => {
  assert.equal(needsSpecialistTeam(parseAdvice(advice)), true);

  const clear = parseAdvice(["## Publiek belang", "Oordeel: Ja", "## Aannames", "- Een", "- Twee", "- geen"].join("\n"));
  assert.equal(needsSpecialistTeam(clear), false);

  const open = parseAdvice(["## Publiek belang", "Oordeel: Ja", "## Aannames", "- Een", "- Twee", "- Drie"].join("\n"));
  assert.equal(needsSpecialistTeam(open), true);
});

// --- Citations ---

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

  assert.equal(fromNota.filename, "nota.pdf");
  assert.deepEqual(fromNota.pages, []);
});

test("passageHTML marks the piece the assistant used, and escapes the text", () => {
  assert.equal(passageHTML(kader), 'Eerste zin. <mark class="gc-bk-doc-quote">Tweede zin.</mark>');
  assert.equal(passageHTML({ text: "Een <b> teken.", quote_range: null }), "Een &lt;b&gt; teken.");
});
