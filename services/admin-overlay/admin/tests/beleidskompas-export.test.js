"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

const { completeDocument, exportDocument } = require("../lib/beleidskompas/export/complete-document");
const { createBeleidskompasHandlers } = require("../lib/beleidskompas/cases/case-routes");

const flow = {
  title: "Beleidskompas",
  report_disclaimer: "Dit is een concept.",
  steps: [
    { id: "stap1", title: "Publiek belang", substeps: [{ id: "a", title: "Probleem" }, { id: "b", title: "Interventie" }] },
    { id: "stap2", title: "Rol", substeps: [{ id: "c", title: "Rolbepaling" }] },
  ],
};
const report = (body) => `**Stap 1 · Publiek belang · 1.1 Probleem**\n\n${body}\n\n---\nDit is een concept.`;
const state = {
  id: "conv-1",
  title: "Laadpalen",
  reports: {
    // Out of order.
    b: { text: report("### Noodzaak\nNodig [^2].") },
    a: { text: report("### Samenvatting casus\nKort.\n\n### Wat is het probleem?\nHet probleem [^1].\n\n### Aannames en ontbrekende informatie\n- budget") },
  },
  factsheets: { a: { text: report("### Probleem\nKort [^1].") } },
};
const citations = [
  { number: 1, filename: "kader.pdf", location: "", page: 3, text: "Er is  een\nprovinciaal belang. En meer.", quote_range: { start: 0, end: 30 } },
  { number: 2, filename: "nota.md", location: "§ 2", page: null, text: "Tekst.", quote_range: null },
  { number: 9, filename: "ongebruikt.pdf", location: "", page: 1, text: "x", quote_range: null },
];

test("the complete Rapport has a chapter per step and a section per substep, in the order of the template, with every section of the report", () => {
  const markdown = completeDocument({ flow, state, citations, kind: "rapport" });
  assert.equal(
    markdown,
    [
      "# Stap 1 · Publiek belang",
      "## 1.1 Probleem",
      "### Samenvatting casus\nKort.\n\n### Wat is het probleem?\nHet probleem [^1].\n\n### Aannames en ontbrekende informatie\n- budget",
      "## 1.2 Interventie",
      "### Noodzaak\nNodig [^2].",
      "Dit is een concept.",
      // A footnote per citation the document points to: where it is from, and the quote when there is one.
      "[^1]: kader.pdf, pagina 3: “Er is een provinciaal belang.”",
      "[^2]: nota.md, § 2",
    ].join("\n\n"),
  );
});

test("the complete Factsheet holds the factsheets, and a step without a text is left out", () => {
  const markdown = completeDocument({ flow, state, citations, kind: "factsheet" });
  assert.ok(markdown.startsWith("# Stap 1 · Publiek belang\n\n## 1.1 Probleem\n\n### Probleem\nKort [^1]."));
  assert.ok(!markdown.includes("Stap 2") && !markdown.includes("1.2 Interventie") && !markdown.includes("[^2]:"));
});

test("a document is asked for by its file name, and is made of the markdown with the case as its title", async () => {
  const asked = [];
  const convert = async (markdown, options) => (asked.push([markdown.slice(0, 8), options]), Buffer.from("file"));
  const file = await exportDocument({ flow, state, citations, name: "factsheet.pdf" }, { convert });
  assert.deepEqual([file.filename, file.contentType, file.content.toString()], ["factsheet.pdf", "application/pdf", "file"]);
  assert.deepEqual(asked, [["# Stap 1", { format: "pdf", title: "Factsheet · Laadpalen" }]]);

  await assert.rejects(exportDocument({ flow, state, citations, name: "rapport.md" }, { convert }), { status: 404 });
  await assert.rejects(exportDocument({ flow, state: { reports: {}, factsheets: {} }, citations, name: "rapport.docx" }, { convert }), { status: 404 });
});

test("the export endpoint needs a LibreChat login and gives the file of a case of that user", async () => {
  const asked = [];
  const repository = { getState: async (args) => (asked.push(args), args.userId === "user-a" ? state : null) };
  const handlers = createBeleidskompasHandlers({
    repository,
    resolveUser: (req) => (req.cookies.refreshToken ? { id: req.cookies.refreshToken } : null),
    getLive: async () => ({ flow }),
    getCitations: () => ({ listCitations: async (args) => (asked.push(args), citations) }),
    convert: async () => Buffer.from("docx"),
  });
  const request = (refreshToken) => ({ headers: {}, params: { id: "conv-1", name: "rapport.docx" }, cookies: { refreshToken } });

  assert.equal((await handlers.myExport(request(""))).status, 401);
  assert.equal((await handlers.myExport(request("user-b"))).status, 404);
  const answer = await handlers.myExport(request("user-a"));
  assert.deepEqual([answer.status, answer.body.filename, answer.body.content.toString()], [200, "rapport.docx", "docx"]);
  assert.deepEqual(asked.at(-1), { caseId: "conv-1", userId: "user-a" });
});

// pandoc and typst are in the admin container; `make test-beleidskompas-db` runs this there.
const hasConverter = ["pandoc", "typst"].every((tool) => spawnSync(tool, ["--version"]).status === 0);

test("pandoc makes a Word and a PDF file, and reads no file the text points to", { skip: !hasConverter && "needs pandoc and typst" }, async () => {
  const linked = { ...state, reports: { a: { text: report("### Probleem\nTekst ![x](/etc/hostname) einde.") } } };
  for (const [name, start] of [["rapport.docx", "PK"], ["rapport.pdf", "%PDF-"]]) {
    const file = await exportDocument({ flow, state: linked, citations, name });
    assert.equal(file.content.subarray(0, start.length).toString(), start, name);
    assert.ok(!file.content.includes("word/media/"), name);
  }
});
