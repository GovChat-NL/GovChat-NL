"use strict";

// Who may call which Beleidskompas endpoint. The endpoints are taken from the
// express app of server.js, with the store endpoints mounted on it the way
// server.js does at start (lib/beleidskompas/index.js), and called through the
// handlers express would run for them.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// server.js writes its defaults where DATA_DIR and PUBLISH_DIR point, so give it a throwaway place.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bk-auth-"));
for (const name of ["DATA_DIR", "PUBLISH_DIR"]) {
  process.env[name] = path.join(dir, name.toLowerCase());
  fs.mkdirSync(process.env[name]);
}
const TOKEN = "store-secret";
const SECRET = "librechat-refresh-secret";
process.env.BELEIDSKOMPAS_STORE_TOKEN = TOKEN;
process.env.JWT_REFRESH_SECRET = SECRET;
const { app, resolveUserFromVerifiedRefreshToken } = require("../server.js");
const beleidskompas = require("../lib/beleidskompas");
const caseRoutes = require("../lib/beleidskompas/cases/case-routes");
const citationRoutes = require("../lib/beleidskompas/citations/citation-routes");
const { createCaseRepository } = require("../lib/beleidskompas/cases/case-repository");
const { createCitationRepository } = require("../lib/beleidskompas/citations/citation-repository");
const { createDocumentRepository } = require("../lib/beleidskompas/documents/document-repository");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// The general feedback asks LibreChat whose bearer token it is. This LibreChat
// knows one access token, so no request leaves the test.
globalThis.fetch = async (url, { headers }) =>
  headers.authorization === "Bearer access-a" ? { ok: true, status: 200, json: async () => ({ email: "a@example.nl" }) } : { ok: false, status: 401 };

/** A LibreChat refresh token as LibreChat signs it. */
function refreshToken(payload, secret = SECRET) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "HS256", typ: "JWT" })}.${part(payload)}`;
  return `${unsigned}.${crypto.createHmac("sha256", secret).update(unsigned).digest("base64url")}`;
}
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

// What the logged-in page sends: the refresh-token cookie, and the access token as bearer (librechatFetch).
const asUser = (id) => ({ cookies: { refreshToken: refreshToken({ id, exp: inAnHour() }) }, headers: { authorization: "Bearer access-a" } });
const CREDENTIALS = {
  none: {},
  user: asUser("user-a"),
  forgedUser: { cookies: { refreshToken: refreshToken({ id: "user-a", exp: inAnHour() }, "another-secret") } },
  expiredUser: { cookies: { refreshToken: refreshToken({ id: "user-a", exp: Math.floor(Date.now() / 1000) - 60 }) } },
  token: { headers: { authorization: `Bearer ${TOKEN}` } },
  tokenHeader: { headers: { "x-govchat-token": TOKEN } },
};

// Every Beleidskompas endpoint and its kind: "user" for the page (the LibreChat
// login), "n8n" for the agents in the stack (the store token), "admin" for the
// admin UI (the password session, requireAuth in server.js).
const { createMigrationRepository } = require("../lib/beleidskompas/cases/case-migration");
const KINDS = {
  "POST /api/beleidskompas/my/cases/:id/migration": "user",
  "POST /api/beleidskompas/my/cases/:id/migration/:destination/import": "user",
  "POST /api/beleidskompas/my/cases/opened": "user",
  "GET /api/beleidskompas/my/cases": "user",
  "GET /api/beleidskompas/my/cases/:id": "user",
  "PUT /api/beleidskompas/my/cases/:id/title": "user",
  "PUT /api/beleidskompas/my/cases/:id/star": "user",
  "PUT /api/beleidskompas/my/cases/:id/seen": "user",
  "DELETE /api/beleidskompas/my/cases/:id": "user",
  "POST /api/beleidskompas/my/cases/:id/documents": "user",
  "DELETE /api/beleidskompas/my/cases/:id/documents/:docId": "user",
  "POST /api/beleidskompas/my/cases/:id/factsheets/:stepId": "user",
  "GET /api/beleidskompas/my/cases/:id/export/:kind/:format": "user",
  "GET /api/beleidskompas/my/cases/:id/citations": "user",
  "GET /api/beleidskompas/my/cases/:id/documents/:docId/file": "user",
  "POST /api/beleidskompas-feedback": "user",
  "POST /api/beleidskompas-general-feedback": "user",
  "GET /api/beleidskompas/my/instruments/:id": "user",
  "GET /api/beleidskompas/my/instrument-images/:id/file": "user",

  "GET /api/beleidskompas/live": "n8n",
  "GET /api/beleidskompas/cases": "n8n",
  "GET /api/beleidskompas/cases/:id": "n8n",
  "PUT /api/beleidskompas/cases/:id/text": "n8n",
  "PUT /api/beleidskompas/cases/:id/title": "n8n",
  "POST /api/beleidskompas/cases/:id/reports": "n8n",
  "POST /api/beleidskompas/cases/:id/turns": "n8n",
  "POST /api/beleidskompas/search": "n8n",
  "POST /api/beleidskompas/instruments/score": "n8n",
  "POST /api/beleidskompas/instruments/info": "n8n",

  "GET /api/beleidskompas/state": "admin",
  "POST /api/beleidskompas/templates": "admin",
  "POST /api/beleidskompas/templates/:templateId/versions": "admin",
  "POST /api/beleidskompas/templates/:templateId/versions/:versionId/deploy": "admin",
  "DELETE /api/beleidskompas/templates/:templateId": "admin",
  "POST /api/beleidskompas/settings": "admin",
  "GET /api/beleidskompas/templates/:templateId/export": "admin",
  "POST /api/beleidskompas/import": "admin",
  "GET /api/beleidskompas/templates/:templateId/documents": "admin",
  "POST /api/beleidskompas/templates/:templateId/documents": "admin",
  "PATCH /api/beleidskompas/documents/:docId": "admin",
  "GET /api/beleidskompas/documents/:docId/download": "admin",
  "DELETE /api/beleidskompas/documents/:docId": "admin",
  "POST /api/beleidskompas/documents/:docId/reindex": "admin",
  "GET /api/beleidskompas/templates/:templateId/versions/:versionId/instruments": "admin",
  "GET /api/beleidskompas/templates/:templateId/versions/:versionId/instrument-images": "admin",
  "GET /api/beleidskompas/templates/:templateId/versions/:versionId/instruments/export": "admin",
  "POST /api/beleidskompas/instruments/check": "admin",
  "POST /api/beleidskompas/templates/:templateId/instrument-images": "admin",
  "GET /api/beleidskompas/instrument-images/:id/file": "admin",
  "GET /api/beleidskompas-feedback": "admin",
  "GET /api/beleidskompas-general-feedback": "admin",
  "GET /api/beleidskompas-feedback-export": "admin",
};

/** Every route of `app` under /api/beleidskompas, as "METHOD path" with its handlers. */
function beleidskompasRoutes(target) {
  const routes = {};
  for (const layer of target._router.stack) {
    if (!layer.route || !/^\/api\/beleidskompas/i.test(layer.route.path)) continue;
    for (const method of Object.keys(layer.route.methods)) routes[`${method.toUpperCase()} ${layer.route.path}`] = layer.route.stack.map((l) => l.handle);
  }
  return routes;
}

/** Runs the handlers of a route one after the other, as express would, and
 *  returns `{ status, body }` of the answer. */
async function call(handlers, { cookies = {}, headers = {}, params = {}, query = {}, body = {} } = {}) {
  const answer = { status: 200, body: undefined };
  const res = {
    status(code) { answer.status = code; return res; },
    json(value) { answer.body = value; return res; },
    send(value) { answer.body = value; return res; },
    setHeader() {},
    redirect(location) { answer.status = 302; answer.body = location; },
  };
  const req = { cookies, headers, params: { id: "conv-a", docId: "7", templateId: "1", versionId: "1", kind: "rapport", format: "pdf", ...params }, query, body };
  for (const handle of handlers) {
    let next = false;
    await handle(req, res, () => { next = true; });
    if (!next) break;
  }
  return answer;
}

/** A database in which nobody has a case; it remembers what it was asked. */
function emptyPool() {
  const asked = [];
  const query = async (sql, params) => {
    if (params) asked.push({ sql, params });
    return { rows: [], rowCount: 0 };
  };
  return { asked, query, connect: async () => ({ query, release() {} }) };
}

const silent = { log: () => {}, error: () => {} };
const mounted = (async () => {
  await beleidskompas.start(
    app,
    { resolveUser: resolveUserFromVerifiedRefreshToken, getDocuments: () => createDocumentRepository(emptyPool()) },
    { BELEIDSKOMPAS_STORE_TOKEN: TOKEN },
    { openPool: () => emptyPool(), migrate: async () => [], log: silent },
  );
  return beleidskompasRoutes(app);
})();

test("every Beleidskompas endpoint the service mounts has a kind, and every listed endpoint is mounted", async () => {
  assert.deepEqual(Object.keys(await mounted).sort(), Object.keys(KINDS).sort());
});

test("a user endpoint refuses a call without a valid LibreChat login, and the store token is no login", async () => {
  const routes = await mounted;
  for (const [route, kind] of Object.entries(KINDS)) {
    if (kind !== "user") continue;
    for (const refused of ["none", "forgedUser", "expiredUser", "token", "tokenHeader"]) {
      assert.equal((await call(routes[route], CREDENTIALS[refused])).status, 401, `${route} as ${refused}`);
    }
    assert.notEqual((await call(routes[route], CREDENTIALS.user)).status, 401, `${route} as user`);
  }
});

test("an n8n endpoint refuses a call without the store token, and a LibreChat login is no token", async () => {
  const routes = await mounted;
  for (const [route, kind] of Object.entries(KINDS)) {
    if (kind !== "n8n") continue;
    for (const refused of ["none", "user"]) {
      assert.equal((await call(routes[route], CREDENTIALS[refused])).status, 401, `${route} as ${refused}`);
    }
    for (const allowed of ["token", "tokenHeader"]) {
      assert.notEqual((await call(routes[route], { ...CREDENTIALS[allowed], query: { user_id: "user-a" } })).status, 401, `${route} as ${allowed}`);
    }
  }
});

test("an admin endpoint goes through the password session first, and a LibreChat login or the store token does not open it", async () => {
  const routes = await mounted;
  for (const [route, kind] of Object.entries(KINDS)) {
    if (kind !== "admin") continue;
    assert.equal(routes[route][0].name, "requireAuth", route);
    for (const refused of ["none", "user", "token"]) {
      assert.deepEqual(await call(routes[route], CREDENTIALS[refused]), { status: 302, body: "/login" }, `${route} as ${refused}`);
    }
  }
});

test("user B cannot reach a case of user A, also not by naming user A in the request", async () => {
  const pool = emptyPool();
  const ownApp = require("express")();
  caseRoutes.mount(ownApp, {
    repository: { ...createCaseRepository(pool.query), ...createMigrationRepository(pool) },
    internalToken: TOKEN,
    resolveUser: resolveUserFromVerifiedRefreshToken,
    getDocuments: () => createDocumentRepository(pool),
  });
  citationRoutes.mount(ownApp, {
    resolveUser: resolveUserFromVerifiedRefreshToken,
    getRepository: () => createCitationRepository(pool),
    getDocuments: () => createDocumentRepository(pool),
  });
  const routes = beleidskompasRoutes(ownApp);
  const onCase = Object.keys(KINDS).filter((route) => route.includes("/my/cases/:id"));
  assert.equal(onCase.length, 13);

  for (const route of onCase) {
    pool.asked.length = 0;
    const answer = await call(routes[route], {
      ...asUser("user-b"),
      query: { user_id: "user-a" },
      body: { user_id: "user-a", title: "x", starred: true, filename: "a.txt", mime_type: "text/plain", content_base64: "QQ==" },
    });
    // A case of another user has no citations, like a case that does not exist (citation-repository.js).
    const refused = route.endsWith("/citations") ? { status: 200, body: { citations: [] } } : { status: 404, body: answer.body };
    assert.deepEqual(answer, refused, route);
    assert.ok(pool.asked.length > 0, `${route} asks the database`);
    for (const { params } of pool.asked) {
      assert.ok(params.includes("user-b") && !params.includes("user-a"), `${route} checks the case against user B only`);
    }
  }
});
