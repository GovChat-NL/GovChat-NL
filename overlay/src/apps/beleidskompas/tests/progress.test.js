// Unit tests for format/progress.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { progressLevel, substepStatus } from "../format/progress.js";

test("the percentage of a report shows as one of three levels, each with its own number of blocks", () => {
  assert.deepEqual(["25", "50", "75", "90", "100"].map((p) => progressLevel(p).label), ["Matig", "Matig", "Goed", "Uitstekend", "Uitstekend"]);
  assert.equal(progressLevel(""), null);
  assert.deepEqual(["25", "75", "100"].map((p) => progressLevel(p).filled), [1, 2, 3]);
});

test("a substep in the list of cases is green, yellow or grey, with its state in words", () => {
  assert.deepEqual(substepStatus(undefined), { is: "", look: "", text: "Niet gestart" });
  assert.deepEqual(substepStatus({ progress: "100", behind: false }), { is: "done", look: "is-yes", text: "Uitstekend" });
  assert.deepEqual(substepStatus({ progress: "75", behind: false }), { is: "ongoing", look: "is-unclear", text: "Goed" });
  assert.deepEqual(substepStatus({ progress: "25", behind: false }), { is: "ongoing", look: "is-unclear", text: "Matig" });
  // A report that is behind on new information is yellow, whatever its level.
  assert.deepEqual(substepStatus({ progress: "100", behind: true }), { is: "behind", look: "is-unclear", text: "Nieuwe informatie nog niet verwerkt" });
  // A report without a percentage counts as worked out.
  assert.deepEqual(substepStatus({ progress: null, behind: false }), { is: "done", look: "is-yes", text: "Uitgewerkt" });
  // A report the user did not open yet is new, whatever else holds.
  assert.equal(substepStatus({ progress: "100", behind: true, isNew: true }).is, "new");
});
