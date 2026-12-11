// Unit tests for format/progress.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { progressLevel } from "../format/progress.js";

test("the percentage of a report shows as one of three levels, each with its own number of blocks", () => {
  assert.deepEqual(["25", "50", "75", "90", "100"].map((p) => progressLevel(p).label), ["Matig", "Matig", "Goed", "Uitstekend", "Uitstekend"]);
  assert.equal(progressLevel(""), null);
  assert.deepEqual(["25", "75", "100"].map((p) => progressLevel(p).filled), [1, 2, 3]);
});
