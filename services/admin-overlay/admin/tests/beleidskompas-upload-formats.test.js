"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createDocumentRepository } = require("../lib/beleidskompas/documents/document-repository");

const upload = (filename) =>
  createDocumentRepository({ query: async () => ({ rows: [{ id: "1", filename }] }) }).uploadDocument({ filename, content_base64: "QQ==" });

test("a file the search can read is stored, in capitals or not", async () => {
  for (const filename of ["a.pdf", "a.docx", "a.xlsx", "a.txt", "a.md", "A.PDF"]) {
    assert.equal((await upload(filename)).filename, filename);
  }
});

test("any other file is refused with a 400, also one that the reader could open", async () => {
  for (const filename of ["a.exe", "a.pptx", "a.rtf", "a", "a.pdf.exe"]) {
    await assert.rejects(upload(filename), { status: 400 });
  }
});
