"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../views/beleidskompas-admin/koffer.js");
const ins = (instrument_id, name, id) => ({ ...(id ? { id } : {}), instrument_id, name, category: "c", profile: {}, sections: [] });

test("an imported key already in the working copy is replaced in place and keeps its id", async () => {
  const { mergeImport } = await load();
  const current = [ins("a", "A", 1), ins("b", "B", 2), ins("c", "C", 3)];
  const r = mergeImport(current, [ins("b", "B nieuw")]);
  assert.deepEqual(r.instruments.map((i) => [i.instrument_id, i.name, i.id]), [["a", "A", 1], ["b", "B nieuw", 2], ["c", "C", 3]]);
  assert.equal(r.replaced, 1);
  assert.equal(r.added, 0);
});

test("a new key is appended at the end in file order, others are untouched", async () => {
  const { mergeImport } = await load();
  const current = [ins("a", "A", 1), ins("b", "B", 2)];
  const r = mergeImport(current, [ins("y", "Y"), ins("x", "X")]);
  assert.deepEqual(r.instruments.map((i) => i.instrument_id), ["a", "b", "y", "x"]);
  assert.deepEqual(r.instruments.slice(0, 2), current);
  assert.equal(r.added, 2);
  assert.equal(r.replaced, 0);
});

test("an empty file changes nothing", async () => {
  const { mergeImport } = await load();
  const current = [ins("a", "A", 1)];
  const r = mergeImport(current, []);
  assert.deepEqual(r.instruments, current);
  assert.equal(r.added + r.replaced, 0);
});

test("instrumentFile makes a one-instrument koffer file without working-copy marks and names it after the key", async () => {
  const { instrumentFile } = await load();
  const f = instrumentFile({ id: 5, _unsaved: "new", ...ins("subsidies", "Subsidies") });
  assert.equal(f.filename, "subsidies.json");
  const parsed = JSON.parse(f.text);
  assert.deepEqual(Object.keys(parsed), ["instruments"]);
  assert.deepEqual(Object.keys(parsed.instruments[0]), ["instrument_id", "name", "category", "profile", "sections"]);
});

test("instrumentFile makes the key from the name when the instrument has none", async () => {
  const { instrumentFile } = await load();
  const f = instrumentFile({ name: "Één Subsidie!", category: "c", profile: {}, sections: [] });
  assert.equal(f.filename, "een_subsidie.json");
  assert.equal("instrument_id" in JSON.parse(f.text).instruments[0], false);
});

test("an imported instrument without a key is added, it does not replace a working-copy entry without a key", async () => {
  const { mergeImport } = await load();
  const current = [ins(undefined, "A", 1)];
  const r = mergeImport(current, [ins(undefined, "B")]);
  assert.deepEqual(r.instruments.map((i) => i.name), ["A", "B"]);
  assert.equal(r.added, 1);
  assert.equal(r.replaced, 0);
});

test("names are compared without case, accents and extra spaces", async () => {
  const { plainName, nameTaken, doubleName } = await load();
  assert.equal(plainName("  Financiële   PRIKKEL "), plainName("financiele prikkel"));
  const list = [ins("a", "Coöperatie"), ins("b", "Leningen")];
  assert.equal(nameTaken(list, " cooperatie "), true);
  assert.equal(nameTaken(list, "Subsidies"), false);
  // The instrument that is edited does not count against itself.
  assert.equal(nameTaken(list, "Leningen", 1), false);
  assert.equal(nameTaken(list, "Leningen", 0), true);
  assert.equal(doubleName(list), undefined);
  assert.equal(doubleName([...list, ins("c", "LENINGEN ")]), "LENINGEN ");
});
