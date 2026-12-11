// Unit tests for format/progress.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { progressIconHTML, progressLevel, substepStatus } from "../format/progress.js";

test("the percentage of a report shows as one of three levels, each with its own icon and explanation", () => {
  assert.deepEqual(["25", "50", "75", "90", "100"].map((p) => progressLevel(p).label), ["Matig", "Matig", "Goed", "Uitstekend", "Uitstekend"]);
  assert.equal(progressLevel(""), null);
  const levels = ["25", "75", "100"].map(progressLevel);
  assert.equal(new Set(levels.map(progressIconHTML)).size, 3);
  assert.ok(levels.every((level) => level.hint.length > 20 && progressIconHTML(level).startsWith("<svg")));
});

test("a substep in the list of cases is green, yellow or grey, with its state in words", () => {
  assert.deepEqual(substepStatus(undefined), { look: "", text: "Niet gestart" });
  assert.deepEqual(substepStatus({ progress: "100", behind: false }), { look: "is-yes", text: "Uitstekend" });
  assert.deepEqual(substepStatus({ progress: "75", behind: false }), { look: "is-unclear", text: "Goed" });
  assert.deepEqual(substepStatus({ progress: "25", behind: false }), { look: "is-unclear", text: "Matig" });
  // A report that is behind on new information is yellow, whatever its level.
  assert.deepEqual(substepStatus({ progress: "100", behind: true }), { look: "is-unclear", text: "Nieuwe informatie nog niet verwerkt" });
  // A report without a percentage counts as worked out.
  assert.deepEqual(substepStatus({ progress: null, behind: false }), { look: "is-yes", text: "Uitgewerkt" });
});
