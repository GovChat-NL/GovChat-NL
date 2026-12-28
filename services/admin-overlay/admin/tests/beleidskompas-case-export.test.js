"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");

const { exportCase, blocks } = require("../lib/beleidskompas/exports/case-export");

const flow = { steps: [
  { id: "stap1", nr: 1, title: "Belang", substeps: [{ id: "a", title: "Probleem" }, { id: "b", title: "Doelen" }] },
  { id: "stap2", nr: 2, title: "Rol", substeps: [{ id: "c", title: "Rolbepaling" }] },
] };
const state = {
  id: "conv-1", title: "Laadpalen",
  reports: { a: { text: "### Conclusie\n**CO₂** daalt [^3].\n\n- één\n- twee [^4]" } },
  factsheets: { stap2: { text: "### 2.1 Rol\nStimuleren → faciliteren [^4]." } },
};
const asked = [];
const getCitations = async (numbers) => (asked.push(numbers), numbers.map((n) => ({ number: n, filename: `bron${n}.pdf`, page: n, heading: "Kop" })));

test("blocks reads headings, paragraphs, list items with an underlined lead-in, and tables from markdown", () => {
  assert.deepEqual(blocks("## Kop\nTekst **vet**.\n\n1. een\n   - **Lead:** sub\n\n| A | B |\n|---|---|\n| 1 | 2 |"), [
    { type: "heading", level: 2, runs: [{ text: "Kop" }] },
    { type: "paragraph", runs: [{ text: "Tekst " }, { text: "vet", bold: true }, { text: "." }] },
    { type: "item", level: 0, label: "1.", runs: [{ text: "een" }] },
    { type: "item", level: 1, label: "•", runs: [{ text: "Lead:", bold: false, underline: true }, { text: " sub" }] },
    { type: "table", rows: [[[{ text: "A" }], [{ text: "B" }]], [[{ text: "1" }], [{ text: "2" }]]] },
  ]);
});

test("the Rapport has every substep, the Factsheet every step, with the sources of their markers", async () => {
  const pdf = await exportCase({ state, flow, kind: "rapport", format: "pdf", getCitations });
  assert.equal(pdf.mime, "application/pdf");
  assert.equal(pdf.filename, "Laadpalen - Rapport.pdf");
  assert.equal(pdf.content.subarray(0, 5).toString(), "%PDF-");
  assert.deepEqual(asked.at(-1), [3, 4]);

  const word = await exportCase({ state, flow, kind: "rapport", format: "docx", getCitations });
  const xml = unzip(word.content);
  for (const part of ["RAPPORT", "Laadpalen", "Inhoud", "1. Belang", "1.1 Probleem", "CO₂", "[3]", "1.2 Doelen", "Deze deelstap is nog niet uitgewerkt.", "2.1 Rolbepaling", "Bronnen", "[4] bron4.pdf, p. 4, Kop"]) assert.ok(xml.includes(part), part);
  assert.ok(!xml.includes("[^3]"));

  const factsheet = unzip((await exportCase({ state, flow, kind: "factsheet", format: "docx", getCitations })).content);
  for (const part of ["FACTSHEET", "Laadpalen", "Van deze stap is nog geen factsheet gemaakt.", "2.1 Rol", "Stimuleren → faciliteren [4]", "[4] bron4.pdf"]) assert.ok(factsheet.includes(part), part);
  assert.ok(!factsheet.includes("1.1 Probleem"));
});

test("the conversation export preserves the saved exchange in order, including older turns and chat card results", async () => {
  const turns = Array.from({ length: 205 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `Bericht [${i}]` }));
  turns.push({ role: "assistant", kind: "instrumenten", text: "Instrumentenkiezer", data: { instruments: [{ instrument: "Voucher", score: 85 }] } });
  const args = { state: { ...state, turns }, flow, kind: "gesprek" };
  const word = await exportCase({ ...args, format: "docx" });
  assert.equal(word.filename, "Laadpalen - Gesprek.docx");
  const text = unzip(word.content);
  assert.match(text, /GebruikerBericht \[0\]BeleidskompasBericht \[1\]/);
  assert.match(text, /Bericht \[204\].*Instrumentenkiezer.*Voucher — 85\/100/);
  assert.ok(!text.includes("Rolbepaling"));
  const pdf = await exportCase({ ...args, format: "pdf" });
  assert.equal(pdf.filename, "Laadpalen - Gesprek.pdf");
  assert.equal(pdf.content.subarray(0, 5).toString(), "%PDF-");
});

/** The text of the main part of a Word file. */
function unzip(buffer) {
  const file = require("node:path").join(require("node:os").tmpdir(), `export-${process.pid}.docx`);
  require("node:fs").writeFileSync(file, buffer);
  return execFileSync("unzip", ["-p", file, "word/document.xml"]).toString().replace(/<[^>]+>/g, "");
}
