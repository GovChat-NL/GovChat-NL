"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { TOOLS, withTools, checkTools } = require("../lib/beleidskompas/templates/flow-tools");
const { createTemplateRepository } = require("../lib/beleidskompas/templates/template-repository");
const { requireTool } = require("../lib/beleidskompas/shared/tool-access");

test("the tools an administrator can offer are the tools of the agents, with the name the model sees", () => {
  assert.deepEqual(TOOLS, [
    { key: "document_search", name: "Zoeken in documenten" },
    { key: "document_section", name: "Tekst rond een passage lezen" },
    { key: "instrument_score", name: "Instrumentenkiezer" },
    { key: "instrument_info", name: "Instrumentinfo" },
  ]);
});

test("a step stored without tools gets the tools of the default template, or document_search and document_section", () => {
  const flow = withTools({ title: "T", steps: [{ id: "stap3", substeps: [] }, { id: "stap1", substeps: [] }, { id: "own", substeps: [] }, { id: "stap2", tools: [], substeps: [] }] });

  assert.deepEqual(flow.steps.map((step) => step.tools), [
    ["document_search", "document_section", "instrument_score", "instrument_info"],
    ["document_search", "document_section"],
    ["document_search", "document_section"],
    [], // A choice that was made stays, even when it is empty.
  ]);
  assert.equal(flow.title, "T");
  assert.deepEqual(withTools({}), {});
});

test("a flow that names a tool that does not exist is refused", () => {
  checkTools({ steps: [{ tools: ["document_search"], substeps: [{ tools: ["instrument_info"] }, {}] }] });
  assert.throws(() => checkTools({ steps: [{ tools: ["nope"], substeps: [] }] }), { status: 400, message: /Onbekende tool "nope"/ });
  assert.throws(() => checkTools({ steps: [{ tools: [], substeps: [{ tools: ["nope"] }] }] }), { status: 400, message: /Onbekende tool "nope"/ });
});

/** The repository with a stand-in database that has `snapshot` as its live version, or none. */
const repositoryWith = (snapshot) => createTemplateRepository({ query: async () => ({ rows: snapshot ? [{ snapshot }] : [] }) });

test("the live version allows a tool for a step, and for a substep that has no choice of its own or ticks it", async () => {
  const repository = repositoryWith({
    steps: [
      { id: "one", tools: ["document_search", "instrument_info"], substeps: [{ id: "all" }, { id: "some", tools: ["document_search"] }, { id: "nothing", tools: [] }] },
      { id: "stap3", substeps: [{ id: "x" }] }, // stored before steps had tools
    ],
  });
  const allowed = (...args) => repository.liveToolAllowed(...args);

  assert.equal(await allowed("one", "", "instrument_info"), true);
  assert.equal(await allowed("one", "all", "instrument_info"), true);
  assert.equal(await allowed("one", "some", "document_search"), true);
  assert.equal(await allowed("one", "some", "instrument_info"), false);
  assert.equal(await allowed("one", "nothing", "document_search"), false);
  assert.equal(await allowed("one", "", "instrument_score"), false);
  assert.equal(await allowed("unknown", "", "document_search"), false);
  // A step stored without tools keeps the tools it had before.
  assert.equal(await allowed("stap3", "x", "instrument_score"), true);
  assert.equal(await repositoryWith(null).liveToolAllowed("one", "", "document_search"), false);
});

test("a call to a tool that is not ticked is answered with 403", async () => {
  const templates = { liveToolAllowed: async (stepId, substepId, toolName) => toolName === "document_search" };

  await requireTool(templates, { step_id: "one" }, "document_search");
  await assert.rejects(requireTool(templates, { step_id: "one" }, "instrument_info"), { status: 403, message: "This tool is not available in this step or sub-step" });
  await assert.rejects(requireTool(templates, undefined, "instrument_info"), { status: 403 });
});
