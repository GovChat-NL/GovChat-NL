"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { start } = require("../lib/beleidskompas");

/** An express app that only remembers its routes, and calls one the way
 *  express would. */
function fakeApp() {
  const routes = {};
  const add = (method) => (path, handler) => {
    routes[`${method} ${path}`] = handler;
  };
  async function call(method, path, req) {
    let status = 0;
    let body = null;
    const res = { status: (code) => ((status = code), res), json: (data) => ((body = data), res) };
    await routes[`${method} ${path}`]({ headers: {}, params: {}, query: {}, body: {}, ...req }, res);
    return { status, body };
  }
  return { get: add("GET"), put: add("PUT"), post: add("POST"), delete: add("DELETE"), call };
}

const silent = { log: () => {}, error: () => {} };
const TOKEN = "store-secret";
const asN8n = { headers: { authorization: `Bearer ${TOKEN}` }, query: { user_id: "user-a" } };

test("without a database host the endpoints answer 503", async () => {
  const app = fakeApp();
  await start(app, {}, { BELEIDSKOMPAS_STORE_TOKEN: TOKEN }, { openPool: () => null, log: silent });
  assert.equal((await app.call("GET", "/api/beleidskompas/cases", asN8n)).status, 503);
});

test("the endpoints answer 503 until the database can be reached, and work after that", async () => {
  const app = fakeApp();
  const pool = { query: async () => ({ rows: [] }) };
  // The first attempt fails; the second reaches the database.
  let attempts = 0;
  const migrate = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("connect ECONNREFUSED");
    return [];
  };
  let releaseWait;
  const wait = () => new Promise((resolve) => (releaseWait = resolve));

  const storeCitations = async ({ text }) => ({ text });
  const ready = start(app, { storeCitations }, { BELEIDSKOMPAS_STORE_TOKEN: TOKEN }, { openPool: () => pool, migrate, wait, log: silent });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await app.call("GET", "/api/beleidskompas/cases", asN8n)).status, 503);
  // Every write waits for the database in the same way.
  const write = { headers: asN8n.headers, params: { id: "conv-1" }, body: { user_id: "user-a", substep_id: "1.1", text: "Tekst" } };
  for (const path of ["reports", "factsheets"]) assert.equal((await app.call("POST", `/api/beleidskompas/cases/:id/${path}`, write)).status, 503, path);

  releaseWait();
  await ready;
  assert.equal((await app.call("GET", "/api/beleidskompas/cases", asN8n)).status, 200);
});
