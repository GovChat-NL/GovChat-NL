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
