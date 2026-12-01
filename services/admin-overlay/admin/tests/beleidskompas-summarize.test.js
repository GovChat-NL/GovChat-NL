"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { summarize } = require("../lib/beleidskompas/documents/summarize");

test("summarize asks the chat model what a document is about", async () => {
  const sent = [];
  const fetch = async (url, options) => {
    sent.push({ url, body: JSON.parse(options.body), key: options.headers.Authorization });
    return { ok: true, json: async () => ({ choices: [{ message: { content: " Een nota over subsidie. " } }] }) };
  };
  const env = { LITELLM_URL: "http://litellm:4000/", LITELLM_API_KEY: "sleutel" };
  const blocks = [{ heading: true, text: "Nota" }, { heading: false, text: "x".repeat(500000) }];

  assert.equal(await summarize(blocks, { fetch, env }), "Een nota over subsidie.");
  assert.equal(sent[0].url, "http://litellm:4000/chat/completions");
  assert.equal(sent[0].key, "Bearer sleutel");
  // Of a document over the limit only the start goes to the model.
  assert.equal(sent[0].body.messages[1].content.length, 400000);
  assert.ok(sent[0].body.messages[1].content.startsWith("Nota\nxxx"));

  await assert.rejects(summarize(blocks, { fetch: async () => ({ ok: false, status: 500 }), env }), /status 500/);
  await assert.rejects(summarize(blocks, { fetch, env: {} }), /LITELLM_API_KEY/);
});
