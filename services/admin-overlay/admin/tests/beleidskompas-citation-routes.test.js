"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { mount } = require("../lib/beleidskompas/citations/citation-routes");

// The user of a request, as the check of the LibreChat login gives it.
const resolveUser = (req) => (req.cookies.refreshToken === "good" ? { id: "user-a" } : null);

/** Sends a request to the citations endpoint as express would, and returns
 *  `{ status, body }` of the answer. */
async function get(repository, { cookies, caseId }) {
  let handlers;
  mount({ get: (path, ...added) => { handlers = added; } }, { resolveUser, getRepository: () => repository });

  const answer = { status: 200, body: null };
  const res = {
    status(code) { answer.status = code; return res; },
    json(value) { answer.body = value; },
  };
  const req = { cookies, params: { id: caseId } };
  const [requireUser, run] = handlers;
  let allowed = false;
  requireUser(req, res, () => { allowed = true; });
  if (allowed) await run(req, res);
  return answer;
}

test("the citations endpoint needs a LibreChat login and asks for the citations of the case of that user", async () => {
  const asked = [];
  const repository = { listCitations: async (args) => { asked.push(args); return [{ number: 1 }]; } };

  assert.equal((await get(repository, { cookies: {}, caseId: "conv-1" })).status, 401);
  assert.deepEqual(asked, []);

  assert.deepEqual(await get(repository, { cookies: { refreshToken: "good" }, caseId: "conv-1" }), { status: 200, body: { citations: [{ number: 1 }] } });
  assert.deepEqual(asked, [{ caseId: "conv-1", userId: "user-a" }]);

  assert.equal((await get(null, { cookies: { refreshToken: "good" }, caseId: "conv-1" })).status, 503);
});
