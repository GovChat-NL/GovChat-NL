// Unit tests for format/progress.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { progressIconHTML, progressLevel } from "../format/progress.js";

test("the percentage of a report shows as one of three levels, each with its own icon and explanation", () => {
  assert.deepEqual(["25", "50", "75", "90", "100"].map((p) => progressLevel(p).label), ["Matig", "Matig", "Goed", "Uitstekend", "Uitstekend"]);
  assert.equal(progressLevel(""), null);
  const levels = ["25", "75", "100"].map(progressLevel);
  assert.equal(new Set(levels.map(progressIconHTML)).size, 3);
  assert.ok(levels.every((level) => level.hint.length > 20 && progressIconHTML(level).startsWith("<svg")));
});
