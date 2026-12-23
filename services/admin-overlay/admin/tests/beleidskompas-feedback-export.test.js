"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { feedbackWorkbook } = require("../lib/beleidskompas/feedback-export");
const { extractText } = require("../lib/beleidskompas/documents/extract");

test("the feedback export is an Excel file with every item of both kinds, with names next to the ids", async () => {
  const templates = [
    { id: "1", name: "SiS 4.0", versions: [{ id: "7", version: 3, snapshot: { steps: [{ id: "stap2", title: "Rolbepaling", substeps: [{ id: "sub_a", title: "Rolkeuze" }] }] } }] },
  ];
  const answers = [
    { id: "11", rating: "down", comment: "Te lang", step_id: "stap2", substep_id: "sub_a", version_id: "7", kind: "instrumenten", about: "Instrumentenkiezer", created_at: "2026-12-01T10:00:00.000Z" },
    // The template of this item is gone: its ids stay, its names are empty.
    { id: "12", rating: "up", comment: "", step_id: "stap9", substep_id: "", version_id: "99", created_at: "2026-12-02T10:00:00.000Z" },
  ];
  const general = [{ id: "5", email: "a@example.nl", text: "Graag een zoekfunctie", category: "app", created_at: "2026-12-03T10:00:00.000Z" }];

  const file = await feedbackWorkbook({ answers, general, templates });
  assert.equal(file.subarray(0, 2).toString(), "PK", "an .xlsx file is a zip");

  // Read back with the reader the document library uses.
  const text = (await extractText({ filename: "feedback.xlsx", content: file })).map((block) => block.text).join("\n");
  for (const value of ["Opmerking", "Negatief", "Te lang", "SiS 4.0", "Rolbepaling", "Rolkeuze", "Over", "Instrumentenkiezer", "stap2", "sub_a", "Positief", "stap9", "E-mail", "a@example.nl", "App", "Graag een zoekfunctie"]) {
    assert.ok(text.includes(value), value);
  }
});
