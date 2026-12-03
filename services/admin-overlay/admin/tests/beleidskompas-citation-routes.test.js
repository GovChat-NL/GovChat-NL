"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { mount } = require("../lib/beleidskompas/citations/citation-routes");

// The user of a request, as the check of the LibreChat login gives it.
const resolveUser = (req) => (req.cookies.refreshToken === "good" ? { id: "user-a" } : null);

/** Sends a GET request to the endpoint at `path` as express would, and
 *  returns `{ status, body, headers }` of the answer. `citations` and
 *  `documents` are the two repositories. */
async function get(path, { citations, documents }, { cookies, params }) {
  const routes = {};
  mount({ get: (routePath, ...handlers) => { routes[routePath] = handlers; } }, { resolveUser, getRepository: () => citations, getDocuments: () => documents });

  const answer = { status: 200, body: null, headers: {} };
  const res = {
    status(code) { answer.status = code; return res; },
    json(value) { answer.body = value; },
    send(value) { answer.body = value; },
    setHeader(name, value) { answer.headers[name] = value; },
  };
  const req = { cookies, params };
  const [requireUser, run] = routes[path];
  let allowed = false;
  requireUser(req, res, () => { allowed = true; });
  if (allowed) await run(req, res);
  return answer;
}

const CITATIONS = "/api/beleidskompas/my/cases/:id/citations";
const FILE = "/api/beleidskompas/my/cases/:id/documents/:docId/file";
const loggedIn = { refreshToken: "good" };

test("the citations endpoint needs a LibreChat login and asks for the citations of the case of that user", async () => {
  const asked = [];
  const citations = { listCitations: async (args) => { asked.push(args); return [{ number: 1 }]; } };
  const params = { id: "conv-1" };

  assert.equal((await get(CITATIONS, { citations }, { cookies: {}, params })).status, 401);
  assert.deepEqual(asked, []);

  const answer = await get(CITATIONS, { citations }, { cookies: loggedIn, params });
  assert.deepEqual([answer.status, answer.body], [200, { citations: [{ number: 1 }] }]);
  assert.deepEqual(asked, [{ caseId: "conv-1", userId: "user-a" }]);

  assert.equal((await get(CITATIONS, { citations: null }, { cookies: loggedIn, params })).status, 503);
});

test("the file endpoint needs a LibreChat login and sends the file of a document as that user may open it from the case", async () => {
  const asked = [];
  const content = Buffer.from("%PDF-1.7");
  const documents = { getCaseFile: async (args) => { asked.push(args); return { filename: "kader.pdf", mime_type: "application/pdf", content }; } };
  const params = { id: "conv-1", docId: "7" };

  assert.equal((await get(FILE, { documents }, { cookies: {}, params })).status, 401);
  assert.deepEqual(asked, []);

  const answer = await get(FILE, { documents }, { cookies: loggedIn, params });
  assert.deepEqual([answer.status, answer.body, answer.headers["Content-Type"]], [200, content, "application/pdf"]);
  assert.deepEqual(asked, [{ caseId: "conv-1", userId: "user-a", documentId: "7" }]);
});
