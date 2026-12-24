"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { writeFactsheet } = require("../lib/beleidskompas/factsheets/write-factsheet");

test("writeFactsheet sends the template's texts and the reports of the step to the chat model", async () => {
  const sent = [];
  const fetch = async (url, options) => {
    sent.push({ url, body: JSON.parse(options.body), key: options.headers.Authorization });
    return { ok: true, json: async () => ({ choices: [{ message: { content: " ### Probleem\n- Kort [^1]. " } }] }) };
  };
  const env = { LITELLM_URL: "http://litellm:4000/", LITELLM_API_KEY: "sleutel" };
  const flow = { factsheet_prompt: "Vat samen.", factsheet_guidelines: "Kort.", factsheet_example: "### Voorbeeld" };
  const step = { id: "stap1", nr: 1, title: "Probleem", substeps: [{ id: "1.1", title: "Aanleiding" }, { id: "1.2", title: "Doelen" }] };
  const reports = { "1.1": "Een [^1].", "1.2": "Twee." };

  assert.equal(await writeFactsheet({ flow, step, reports, model: "model-x" }, { fetch, env }), "### Probleem\n- Kort [^1].");
  assert.equal(sent[0].url, "http://litellm:4000/chat/completions");
  assert.equal(sent[0].key, "Bearer sleutel");
  assert.equal(sent[0].body.model, "model-x");
  const [system, user] = sent[0].body.messages.map((m) => m.content);
  for (const part of ["Vat samen.", "## Richtlijnen\nKort.", "### Voorbeeld", "[^3]"]) assert.ok(system.includes(part), part);
  assert.equal(user, "# Stap 1 Probleem\n\n## Deelstap 1.1 Aanleiding\n\nEen [^1].\n\n## Deelstap 1.2 Doelen\n\nTwee.");

  await assert.rejects(writeFactsheet({ flow, step, reports, model: "m" }, { fetch: async () => ({ ok: false, status: 500 }), env }), /status 500/);
  await assert.rejects(writeFactsheet({ flow, step, reports, model: "m" }, { fetch, env: {} }), /LITELLM_API_KEY/);
});
