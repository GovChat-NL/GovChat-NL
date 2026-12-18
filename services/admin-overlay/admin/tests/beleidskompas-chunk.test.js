"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { MAX_CHUNK_LENGTH, chunkBlocks } = require("../lib/beleidskompas/documents/chunk");

const heading = (text) => ({ heading: true, text, location: "", page: null });
const text = (text, page = null) => ({ heading: false, text, location: page ? `pagina ${page}` : "", page });

// A paragraph of `length` characters.
const paragraph = (letter, length) => letter.repeat(length);

test("every paragraph is a chunk of its own, within the section of its heading, and a very short one is joined", () => {
  const chunks = chunkBlocks([
    text("Voorwoord."),
    heading("1. Inleiding"),
    text(paragraph("a", 500), 3),
    text(paragraph("b", 250), 3),
    text(paragraph("c", 500), 4),
    text("Kort.", 4),
    heading("Zonder tekst"),
    heading("2. Doel"),
    text("Ja.", 4),
    text(paragraph("d", 200), 5),
  ]);
  assert.deepEqual(chunks, [
    // Short, but alone in its section.
    { number: 1, section: 1, heading: "", text: "Voorwoord.", location: "", page: null },
    { number: 2, section: 2, heading: "1. Inleiding", text: paragraph("a", 500), location: "pagina 3", page: 3 },
    // A short paragraph between long ones is found on its own.
    { number: 3, section: 2, heading: "1. Inleiding", text: paragraph("b", 250), location: "pagina 3", page: 3 },
    // A very short piece at the end of a section joins the chunk before it.
    { number: 4, section: 2, heading: "1. Inleiding", text: `${paragraph("c", 500)}\nKort.`, location: "pagina 4", page: 4 },
    // A heading without text has no section. A very short piece joins the
    // next one, and the chunk stands where it starts.
    { number: 5, section: 3, heading: "2. Doel", text: `Ja.\n${paragraph("d", 200)}`, location: "pagina 4", page: 4 },
  ]);
});

test("text that does not fit in one chunk is cut at the end of a sentence, or of a line when there is no sentence", () => {
  const sentences = "Eerste zin. Tweede zin loopt\ndoor op de volgende regel. Derde zin.";
  assert.deepEqual(chunkBlocks([text(sentences)], 45, 0).map((chunk) => chunk.text), [
    "Eerste zin.",
    "Tweede zin loopt\ndoor op de volgende regel.",
    "Derde zin.",
  ]);

  const list = "• punt een\n• punt twee\n• punt drie";
  assert.deepEqual(chunkBlocks([text(list)], 25, 0).map((chunk) => chunk.text), ["• punt een\n• punt twee", "• punt drie"]);
});

test("a long block is cut into chunks of at most the maximum length, in the section of the block", () => {
  const sentence = "Dit is een zin van precies vijftig tekens lang.   ";
  const chunks = chunkBlocks([heading("Lang"), text(sentence.repeat(30).trim(), 7)]);
  assert.equal(chunks.length, 3);
  assert.ok(chunks.every((chunk) => chunk.text.length <= MAX_CHUNK_LENGTH && chunk.section === 1 && chunk.page === 7));
  assert.equal(chunks.map((chunk) => chunk.text).join(" ").replace(/\s+/g, " "), sentence.repeat(30).trim().replace(/\s+/g, " "));
});
