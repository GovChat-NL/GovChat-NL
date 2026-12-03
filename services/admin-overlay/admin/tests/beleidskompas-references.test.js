"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { readReferences, findQuote } = require("../lib/beleidskompas/citations/references");

test("readReferences gives the id of the chunk, the quote and the place of every reference", () => {
  const text = [
    "Of iets een provinciaal belang is, hangt van het geval af",
    '[412: "De provincie weegt dit per geval af."].',
    "Het kader noemt dat een majeure samenwerking",
    '[7: "Het kader spreekt van "majeure" samenwerking."].',
  ].join(" ");

  const references = readReferences(text);

  assert.deepEqual(references.map(({ chunkId, quote }) => ({ chunkId, quote })), [
    { chunkId: "412", quote: "De provincie weegt dit per geval af." },
    { chunkId: "7", quote: 'Het kader spreekt van "majeure" samenwerking.' },
  ]);
  assert.equal(text.slice(references[0].start, references[0].end), '[412: "De provincie weegt dit per geval af."]');
});

test("a number between brackets is not a reference", () => {
  assert.deepEqual(readReferences("Zie stap [2] en artikel [412]."), []);
});

test("a reference that does not end as it should is not read, and takes no text with it", () => {
  const text = [
    'Eerste bewering [412: "Zin een.", p. 3]. Dan volgt een alinea van het rapport.',
    "",
    "### Kop",
    'Tweede bewering [87: "Zin twee."].',
  ].join("\n");

  const references = readReferences(text);

  assert.deepEqual(references.map(({ chunkId, quote }) => ({ chunkId, quote })), [{ chunkId: "87", quote: "Zin twee." }]);
  assert.equal(text.slice(references[0].start, references[0].end), '[87: "Zin twee."]');
});

test("findQuote finds a quote whatever its line breaks, and gives the place of the chunk's own text", () => {
  const chunk = [
    "Evenredigheidsbeginsel",
    "Dat houdt in dat de maatregelen die ze",
    "neemt in verhouding moeten staan tot het doel.",
    "• Regisseren",
    "• Stimuleren",
  ].join("\n");

  const sentence = findQuote(chunk, "Dat houdt in dat de maatregelen die ze neemt in verhouding moeten staan tot het doel.");
  assert.equal(chunk.slice(sentence.start, sentence.end), "Dat houdt in dat de maatregelen die ze\nneemt in verhouding moeten staan tot het doel.");

  const list = findQuote(chunk, "• Regisseren • Stimuleren");
  assert.equal(chunk.slice(list.start, list.end), "• Regisseren\n• Stimuleren");

  assert.equal(findQuote(chunk, "Dat houdt in dat de maatregelen passend zijn."), null);
});
