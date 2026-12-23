"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { mount } = require("../lib/beleidskompas/instruments/instrument-routes");

const requireAuth = (req, res, next) => (req.cookies.admin === "yes" ? next() : res.status(401).json({ error: "Unauthorized" }));
const resolveUser = (req) => (req.cookies.refreshToken === "good" ? { id: "user-a" } : null);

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

test("the version export is the instrumentenkoffer as a file to download", async () => {
  const file = { instruments: [{ instrument_id: "subsidies", name: "Subsidies", category: "", profile: {}, sections: [] }] };
  const repository = {
    requireVersion: async () => {},
    exportInstrumentenkoffer: async (versionId) => (versionId === "9" ? file : null),
  };
  const path = "/api/beleidskompas/templates/:templateId/versions/:versionId/instruments/export";

  assert.equal((await send("get", path, repository, { params: { templateId: "3", versionId: "9" }, cookies: {} })).status, 401);
  const answer = await send("get", path, repository, { params: { templateId: "3", versionId: "9" }, cookies: { admin: "yes" } });
  assert.deepEqual([answer.status, answer.body], [200, file]);
  assert.deepEqual(answer.headers, { "Content-Disposition": 'attachment; filename="instrumentenkoffer.json"' });
});

test("check validates an instrumentenkoffer without storing", async () => {
  const path = "/api/beleidskompas/instruments/check";
  const answer = await send("post", path, {}, {
    cookies: { admin: "yes" },
    body: {
      instruments: [{
        instrument_id: "subsidies",
        name: "Subsidies",
        category: "",
        profile: {
          intervention_reasons: { marktfalen: 1, publiek_goed_dienst: 1, sociale_rechtvaardigheid: 1, externe_effecten: 1, bescherming_burgers: 1 },
          roles: ["stimuleren"],
          steering: 1,
          legal_basis: "wettelijk",
          stakeholders: ["inwoners"],
        },
        sections: [],
      }],
    },
  });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.instruments[0].instrument_id, "subsidies");
});

test("the card endpoint needs a LibreChat login, and the admin login alone is not enough", async () => {
  const repository = { readInstrument: async (id) => ({ id, name: "Subsidies", category: "", sections: [] }) };
  const path = "/api/beleidskompas/my/instruments/:id";
  const params = { id: "7" };

  assert.equal((await send("get", path, repository, { params, cookies: { admin: "yes" } })).status, 401);
  const answer = await send("get", path, repository, { params, cookies: { refreshToken: "good" } });
  assert.deepEqual([answer.status, answer.body], [200, { instrument: { id: "7", name: "Subsidies", category: "", sections: [] } }]);
});