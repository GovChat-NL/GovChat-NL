"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { mount } = require("../lib/beleidskompas/documents/search-routes");

const TOKEN = "store-secret";

/** Sends a request to the endpoint at `path` as express would, and
 *  returns `{ status, body }` of the answer. */
async function post(search, { path = "/api/beleidskompas/search", token, body, allowed: toolAllowed = true, checked = [] }) {
  const templates = { liveToolAllowed: async (...args) => { checked.push(args); return toolAllowed; } };
  const routes = {};
  mount({ post: (at, ...added) => { routes[at] = added; } }, { internalToken: TOKEN, getSearch: () => search, getTemplates: () => templates });
  const handlers = routes[path];

  const answer = { status: 200, body: null };
  const res = {
    status(code) { answer.status = code; return res; },
    json(value) { answer.body = value; },
  };
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {}, body };
  const [requireToken, run] = handlers;
  let allowed = false;
  requireToken(req, res, () => { allowed = true; });
  if (allowed) await run(req, res);
  return answer;
}

test("the search endpoint needs the store token and passes the step, the question, the case and the substep on", async () => {
  const asked = [];
  const search = { searchStep: async (stepId, question, caseId, substepId) => { asked.push([stepId, question, caseId, substepId]); return { document_count: 1, chunks: [] }; } };
  const body = { step_id: "stap1", substep_id: "1.2", question: "Welke rol past?", case_id: "conv-1" };

  assert.equal((await post(search, { body })).status, 401);
  assert.deepEqual(asked, []);

  assert.deepEqual(await post(search, { token: TOKEN, body }), { status: 200, body: { document_count: 1, chunks: [] } });
  assert.deepEqual(asked, [["stap1", "Welke rol past?", "conv-1", "1.2"]]);

  assert.equal((await post(null, { token: TOKEN, body })).status, 503);
});

test("the search endpoint refuses a step or substep that does not have the tool, without searching", async () => {
  const asked = [];
  const search = { searchStep: async (...args) => { asked.push(args); return { document_count: 0, chunks: [] }; } };
  const checked = [];
  const answer = await post(search, { token: TOKEN, body: { step_id: "stap1", substep_id: "1.2", question: "x" }, allowed: false, checked });

  assert.deepEqual(answer, { status: 403, body: { error: "This tool is not available in this step or sub-step" } });
  assert.deepEqual(asked, []);
  assert.deepEqual(checked, [["stap1", "1.2", "document_search"]]);
});

test("the section endpoint needs the store token and passes the step, the chunk, the case and the substep on", async () => {
  const asked = [];
  const search = { readSection: async (stepId, chunkId, caseId, substepId) => { asked.push([stepId, chunkId, caseId, substepId]); return { chunks: [] }; } };
  const path = "/api/beleidskompas/section";
  const checked = [];
  const body = { step_id: "stap1", substep_id: "1.2", chunk_id: "412", case_id: "conv-1" };

  assert.equal((await post(search, { path, body })).status, 401);
  assert.deepEqual(await post(search, { path, token: TOKEN, body, checked }), { status: 200, body: { chunks: [] } });
  assert.deepEqual(asked, [["stap1", "412", "conv-1", "1.2"]]);
  assert.deepEqual(checked, [["stap1", "1.2", "document_section"]]);
});
