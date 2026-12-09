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

test("a new step gets a random id too, never one that says where it is", async () => {
  const { newStepId } = await import("../views/beleidskompas-admin/pages/flow.js");
  const first = newStepId();
  assert.match(first, /^stap_[a-z0-9]{8}$/);
  assert.notEqual(newStepId(), first);
});

test("moved substeps are saved and published in their new order, with their own ids and prompts", () => {
  const seed = normalizeBeleidskompasFlow({});
  const [a, b, c, ...rest] = seed.steps[0].substeps;
  const flow = normalizeBeleidskompasFlow({ ...seed, steps: [{ ...seed.steps[0], substeps: [c, b, a, ...rest] }, ...seed.steps.slice(1)] });
  assert.deepEqual(flow.steps[0].substeps.map((s) => [s.id, s.prompt]), [c, b, a, ...rest].map((s) => [s.id, s.prompt]));
  assert.deepEqual(publicBeleidskompasConfig(flow, "v1").steps[0].substeps.map((s) => s.id), [c, b, a, ...rest].map((s) => s.id));
});

test("moved steps keep their ids and are numbered by their new place", () => {
  const seed = normalizeBeleidskompasFlow({});
  const [a, b, ...rest] = seed.steps;
  const flow = normalizeBeleidskompasFlow({ ...seed, steps: [b, a, ...rest] });
  assert.deepEqual(flow.steps.slice(0, 2).map((s) => [s.id, s.nr]), [[b.id, 1], [a.id, 2]]);
});

test("the public config holds only what the Beleidskompas page reads", () => {
  const flow = normalizeBeleidskompasFlow({
    rules: "r",
    steps: [{ id: "stap1", title: "T", description: "D", prompt: "P", document_ids: ["d1"], substeps: [{ id: "1.1", title: "S", prompt: "p", answer_format: "a" }] }],
  });
  const pub = publicBeleidskompasConfig(flow, "v7");
  assert.deepEqual(Object.keys(pub), ["version_id", "title", "disclaimer", "steps"]);
  assert.equal(pub.version_id, "v7");
  assert.deepEqual(pub.steps[0], { id: "stap1", nr: 1, title: "T", description: "D", substeps: [{ id: "1.1", title: "S" }] });
  assert.equal(pub.steps.length, 1);
  // What nginx serves for the default flow.
  const published = JSON.stringify(publicBeleidskompasConfig(normalizeBeleidskompasFlow({}), "1"));
  for (const leak of ["secret-token", "Antwoord in markdown", "Deelstap", "prompt"]) assert.ok(!published.includes(leak), leak);
});

test("an empty kennisteam address means the default one, so the assistant always has someone to refer to", () => {
  const seed = normalizeBeleidskompasFlow({});
  assert.match(seed.specialist_email, /^\S+@\S+$/);
  assert.equal(normalizeBeleidskompasFlow({ specialist_email: "  " }).specialist_email, seed.specialist_email);
  assert.equal(normalizeBeleidskompasFlow({ specialist_email: " team@provincie.nl " }).specialist_email, "team@provincie.nl");
});

test("an empty prompt-like field means the seed text; the saved steps are kept in their order", () => {
  const seed = normalizeBeleidskompasFlow({});
  assert.ok(seed.rules.includes("\n") && seed.report_prompt.includes("{{substeps}}"));
  assert.ok(seed.steps[0].substeps[0].answer_format.startsWith("###"));
  const firstId = seed.steps[0].substeps[0].id;
  const flow = normalizeBeleidskompasFlow({
    rules: " ",
    webhook_token: "oud",
    steps: [
      { id: "stap1", prompt: "", workflow_id: "oud", substeps: [{ id: firstId, prompt: "eigen", answer_format: "" }, { id: "1.9", title: "Nieuw" }] },
      { id: "ov1", title: "Eigen stap" },
    ],
  });
  assert.equal(flow.rules, seed.rules);
  assert.deepEqual(seed.steps.map((s) => s.id), ["stap1", "stap2", "stap3", "stap4"]);
  assert.deepEqual(flow.steps.map((s) => [s.id, s.nr]), [["stap1", 1], ["ov1", 2]]);
  assert.equal(flow.steps[0].prompt, seed.steps[0].prompt);
  assert.equal(flow.steps[0].substeps[0].prompt, "eigen");
  assert.equal(flow.steps[0].substeps[0].answer_format, seed.steps[0].substeps[0].answer_format);
  assert.deepEqual(flow.steps[0].substeps[1], { id: "1.9", title: "Nieuw", description: "", prompt: "", answer_format: "" });
  assert.ok(!("webhook_token" in flow) && !("workflow_id" in flow.steps[0]));
  // A step the default template does not know keeps its own texts and has no substeps to fall back on.
  assert.deepEqual([flow.steps[1].title, flow.steps[1].prompt, flow.steps[1].substeps], ["Eigen stap", "", []]);
  assert.equal(normalizeBeleidskompasFlow({ steps: [{ id: "ov1" }] }).steps[0].title, "Stap 1");
});

test("saving a flow is refused without steps, with an invalid step id or with a step id used twice", async () => {
  const express = require("express");
  const { mount } = require("../lib/beleidskompas/templates/template-routes");
  const saved = [];
  const app = express();
  app.use(express.json());
  mount(app, {
    requireAuth: (req, res, next) => next(),
    getRepository: () => ({ saveVersion: async (id, flow) => (saved.push(flow), { id: "v1" }) }),
    getService: () => null,
    normalizeFlow: normalizeBeleidskompasFlow,
    defaultFlow: () => normalizeBeleidskompasFlow({}),
  });
  const server = app.listen(0, "127.0.0.1");
  await require("node:events").once(server, "listening");
  const save = async (steps) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/beleidskompas/templates/1/versions`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ flow: { steps } }),
    });
    return [res.status, (await res.json()).error];
  };
  try {
    assert.deepEqual(await save([]), [400, "Een template heeft minstens één stap nodig"]);
    for (const id of ["Stap1", "1stap", "stap 1", "ov-1", "a".repeat(33), ""]) assert.equal((await save([{ id }]))[0], 400, JSON.stringify(id));
    assert.deepEqual(await save([{ id: "ov1" }, { id: "ov1" }]), [400, "Stap-id ov1 wordt meer dan één keer gebruikt"]);
    assert.equal(saved.length, 0);
    assert.equal((await save([{ id: "ov_1" }, { id: "a".repeat(32) }]))[0], 201);
    assert.deepEqual(saved[0].steps.map((s) => s.nr), [1, 2]);
  } finally {
    server.close();
  }
});
