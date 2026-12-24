// Unit tests for config.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { buildConfig } from "../config.js";

// The published configuration: the live template of the admin.
const FLOW_CONFIG = {
  version_id: " v7 ",
  steps: [
    { id: "stap1", nr: 1, title: "Publiek en provinciaal belang", description: " Korte omschrijving ", info: " ## Kop\n- punt ", substeps: [{ id: "sub_a", title: "Probleemdefinitie" }, { id: "sub_b", title: "Overheidsinterventie" }] },
    { id: "step_x7k2", nr: 2, title: "Een stap van de beheerder", substeps: [{ id: "sub_c", title: "Nieuw" }] },
  ],
};

test("the step configuration wins over the app's config", () => {
  const config = buildConfig({ config: { title: " Uit apps.json " } }, { ...FLOW_CONFIG, title: "Uit de stappenconfig", disclaimer: " Let op " }, null);
  assert.equal(config.title, "Uit de stappenconfig");
  assert.equal(config.disclaimer, "Let op");
  assert.equal(buildConfig({ config: { title: " Uit apps.json " } }, FLOW_CONFIG, null).title, "Uit apps.json");
});

test("the steps, with their substeps and texts, come from the published configuration", () => {
  const config = buildConfig(null, FLOW_CONFIG, null);
  assert.equal(config.versionId, "v7");
  assert.deepEqual(config.steps, [
    {
      id: "stap1",
      nr: 1,
      title: "Publiek en provinciaal belang",
      substeps: [{ id: "sub_a", label: "1.1", title: "Probleemdefinitie" }, { id: "sub_b", label: "1.2", title: "Overheidsinterventie" }],
      short: "Korte omschrijving",
      info: "## Kop\n- punt",
    },
    { id: "step_x7k2", nr: 2, title: "Een stap van de beheerder", substeps: [{ id: "sub_c", label: "2.1", title: "Nieuw" }], short: "", info: "" },
  ]);
});

test("the markers of the orchestrator come from orchestrator-markers.json", () => {
  const config = buildConfig(null, FLOW_CONFIG, { failure_marker: "x", warning_marker: "w", failure_no_retry: ["y"] });
  assert.deepEqual([config.failureMarker, config.warningMarker, config.failureNoRetry], ["x", "w", ["y"]]);
});

test("without a live template with steps the page cannot be built", () => {
  assert.throws(() => buildConfig(null, null, null), /geen template met stappen live/);
  assert.throws(() => buildConfig(null, { steps: [{ id: "stap1", substeps: [] }] }, null), /geen template met stappen live/);
});
