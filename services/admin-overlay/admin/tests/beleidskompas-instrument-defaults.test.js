"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const defaultInstruments = require("../lib/beleidskompas/instruments/default-instruments.json");
const { checkLibrary } = require("../lib/beleidskompas/instruments/instrument-format");

test("the default instruments are 55 instruments without a description, as a valid library", () => {
  const { instruments } = checkLibrary(defaultInstruments);
  assert.equal(instruments.length, 55);
  assert.ok(instruments.every((instrument) => instrument.sections.length === 0));
});
