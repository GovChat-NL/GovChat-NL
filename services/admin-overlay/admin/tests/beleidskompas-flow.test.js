"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// server.js writes its defaults where DATA_DIR and PUBLISH_DIR point, so give it a throwaway place.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bk-admin-"));
for (const name of ["DATA_DIR", "PUBLISH_DIR"]) {
  process.env[name] = path.join(dir, name.toLowerCase());
  fs.mkdirSync(process.env[name]);
}
process.env.ADMIN_PASSWORD = "test-password";
process.env.BELEIDSKOMPAS_STORE_TOKEN = "secret-token";
const { normalizeBeleidskompasFlow, publicBeleidskompasConfig } = require("../server.js");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a new substep gets a random code, not a number that says where it is", async () => {
  const { newSubstepId } = await import("../views/beleidskompas-admin/pages/flow.js");
  const first = newSubstepId();
  assert.match(first, /^sub_[a-z0-9]{8}$/);
  assert.notEqual(newSubstepId(), first);
});

test("moved substeps are saved and published in their new order, with their own ids and prompts", () => {
  const seed = normalizeBeleidskompasFlow({});
  const [a, b, c, ...rest] = seed.steps[0].substeps;
  const flow = normalizeBeleidskompasFlow({ ...seed, steps: [{ ...seed.steps[0], substeps: [c, b, a, ...rest] }, ...seed.steps.slice(1)] });
  assert.deepEqual(flow.steps[0].substeps.map((s) => [s.id, s.prompt]), [c, b, a, ...rest].map((s) => [s.id, s.prompt]));
  assert.deepEqual(publicBeleidskompasConfig(flow, "v1").steps[0].substeps.map((s) => s.id), [c, b, a, ...rest].map((s) => s.id));
});

test("the public config holds only what the Beleidskompas page reads", () => {
  const flow = normalizeBeleidskompasFlow({
    rules: "r",
    steps: [{ id: "stap1", title: "T", description: "D", info: "## I", prompt: "P", document_ids: ["d1"], substeps: [{ id: "1.1", title: "S", prompt: "p", answer_format: "a" }] }],
  });
  const pub = publicBeleidskompasConfig(flow, "v7");
  assert.deepEqual(Object.keys(pub), ["version_id", "title", "disclaimer", "steps"]);
  assert.equal(pub.version_id, "v7");
  assert.deepEqual(pub.steps[0], { id: "stap1", nr: 1, title: "T", description: "D", info: "## I", substeps: [{ id: "1.1", title: "S" }] });
  assert.equal(pub.steps.length, 1);
  // What nginx serves for the default flow.
  const published = JSON.stringify(publicBeleidskompasConfig(normalizeBeleidskompasFlow({}), "1"));
  for (const leak of ["secret-token", "Antwoord in markdown", "Deelstap", "prompt"]) assert.ok(!published.includes(leak), leak);
});

test("empty contact text of the kennisteam means the default one, so the assistant always has someone to refer to", () => {
  const seed = normalizeBeleidskompasFlow({});
  assert.match(seed.specialist_contact, /^\S+@\S+$/);
  assert.equal(normalizeBeleidskompasFlow({ specialist_contact: "  " }).specialist_contact, seed.specialist_contact);
  // The text is kept as the admin wrote it, with its lines.
  assert.equal(normalizeBeleidskompasFlow({ specialist_contact: " team@provincie.nl\n043 123 45 67 " }).specialist_contact, "team@provincie.nl\n043 123 45 67");
});

test("the seed has no prompts, so an empty prompt stays empty; the steps are the saved ones, in their order", () => {
  const seed = normalizeBeleidskompasFlow({});
  assert.deepEqual([seed.rules, seed.report_prompt, seed.steps[0].prompt, seed.steps[0].substeps[0].answer_format], ["", "", "", ""]);
  const firstId = seed.steps[0].substeps[0].id;
  const flow = normalizeBeleidskompasFlow({
    rules: " ",
    webhook_token: "oud",
    steps: [
      { id: "step_new", title: "" },
      { title: "Zonder id" },
      { id: "stap1", prompt: "", workflow_id: "oud", substeps: [{ id: firstId, prompt: "eigen", answer_format: "" }, { id: "1.9", title: "Nieuw" }] },
    ],
  });
  assert.equal(flow.rules, seed.rules);
  assert.deepEqual(flow.steps.map((s) => [s.id, s.nr]), [["step_new", 1], ["stap1", 2]]);
  assert.deepEqual(flow.steps[0], { id: "step_new", nr: 1, title: "Stap 1", description: "", info: "", prompt: "", factsheet_prompt: "", doc_tags: [], document_ids: undefined, tools: undefined, substeps: [] });
  assert.equal(flow.steps[1].prompt, seed.steps[0].prompt);
  assert.equal(flow.steps[1].substeps[0].prompt, "eigen");
  assert.equal(flow.steps[1].substeps[0].answer_format, seed.steps[0].substeps[0].answer_format);
  assert.deepEqual(flow.steps[1].substeps[1], { id: "1.9", title: "Nieuw", description: "", prompt: "", answer_format: "", document_ids: undefined, tools: undefined, search_level: undefined });
  // A substep keeps its own choice of documents, as far as the step still has them.
  const chosen = normalizeBeleidskompasFlow({ steps: [{ id: "stap1", document_ids: [1, 2], substeps: [{ id: "a", document_ids: ["2", "9"] }, { id: "b" }] }] }).steps[0].substeps;
  assert.deepEqual(chosen.map((s) => s.document_ids), [["2"], undefined]);
  const levels = normalizeBeleidskompasFlow({ steps: [{ id: "stap1", substeps: [{ id: "a", search_level: 4 }, { id: "b", search_level: 9 }] }] }).steps[0].substeps;
  assert.deepEqual(levels.map((s) => s.search_level), [4, undefined]);
  assert.ok(!("webhook_token" in flow) && !("workflow_id" in flow.steps[1]));
});

test("the tools of a step are saved as they are, and a substep keeps only tools of its step; without a choice it has none of its own", () => {
  const flow = normalizeBeleidskompasFlow({
    steps: [{
      id: "stap1", tools: ["document_search", "document_search", "instrument_info"],
      substeps: [{ id: "a" }, { id: "b", tools: ["instrument_info", "instrument_score"] }, { id: "c", tools: [] }],
    }],
  });
  assert.deepEqual(flow.steps[0].tools, ["document_search", "instrument_info"]);
  assert.deepEqual(flow.steps[0].substeps.map((sub) => sub.tools), [undefined, ["instrument_info"], []]);
  assert.equal(normalizeBeleidskompasFlow({ steps: [{ id: "stap1", substeps: [] }] }).steps[0].tools, undefined);
});
