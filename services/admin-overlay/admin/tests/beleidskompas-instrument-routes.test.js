"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { mount } = require("../lib/beleidskompas/instruments/instrument-routes");

// The admin login and the LibreChat login, as the service checks them.
const requireAuth = (req, res, next) => (req.cookies.admin === "yes" ? next() : res.status(401).json({ error: "Unauthorized" }));
const resolveUser = (req) => (req.cookies.refreshToken === "good" ? { id: "user-a" } : null);

/** Sends a request to the endpoint at `path` as express would, and returns
 *  `{ status, body, headers }` of the answer. */
async function send(method, path, repository, { cookies, params, body }) {
  const routes = {};
  const app = Object.fromEntries(["get", "post", "put", "delete"].map((name) => [name, (routePath, ...handlers) => { routes[`${name} ${routePath}`] = handlers; }]));
  mount(app, { requireAuth, resolveUser, getRepository: () => repository });

  const answer = { status: 200, body: null, headers: {} };
  const res = {
    status(code) { answer.status = code; return res; },
    json(value) { answer.body = value; },
    send(value) { answer.body = value; },
    setHeader(name, value) { answer.headers[name] = value; },
  };
  const req = { cookies, params, body };
  const [check, run] = routes[`${method} ${path}`];
  let allowed = false;
  check(req, res, () => { allowed = true; });
  if (allowed) await run(req, res);
  return answer;
}

test("an admin endpoint needs the admin login and passes the instrument on to the repository", async () => {
  const asked = [];
  const repository = { addInstrument: async (...args) => { asked.push(args); return { id: "1" }; } };
  const request = { params: { templateId: "3" }, body: { instrument_id: "subsidies" } };
  const path = "/api/beleidskompas/templates/:templateId/instruments";

  assert.equal((await send("post", path, repository, { ...request, cookies: {} })).status, 401);
  assert.deepEqual(asked, []);

  const answer = await send("post", path, repository, { ...request, cookies: { admin: "yes" } });
  assert.deepEqual([answer.status, answer.body], [201, { ok: true, instrument: { id: "1" } }]);
  assert.deepEqual(asked, [["3", { instrument_id: "subsidies" }]]);
});

test("the card endpoint needs a LibreChat login, and the admin login alone is not enough", async () => {
  const repository = { readInstrument: async (id) => ({ id, name: "Subsidies", category: "", sections: [] }) };
  const path = "/api/beleidskompas/my/instruments/:id";
  const params = { id: "7" };

  assert.equal((await send("get", path, repository, { params, cookies: { admin: "yes" } })).status, 401);
  const answer = await send("get", path, repository, { params, cookies: { refreshToken: "good" } });
  assert.deepEqual([answer.status, answer.body], [200, { instrument: { id: "7", name: "Subsidies", category: "", sections: [] } }]);
  assert.equal((await send("get", path, null, { params, cookies: { refreshToken: "good" } })).status, 503);
});

test("an image is sent with its own type, to be shown on the page", async () => {
  const content = Buffer.from("png");
  const repository = { getImage: async () => ({ filename: "proces schema.png", mime_type: "image/png", content }) };
  const answer = await send("get", "/api/beleidskompas/my/instrument-images/:id/file", repository, { params: { id: "2" }, cookies: { refreshToken: "good" } });
  assert.equal(answer.body, content);
  assert.deepEqual(answer.headers, { "Content-Type": "image/png", "Content-Disposition": 'inline; filename="proces%20schema.png"' });
});
