"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const adminRequire = require("node:module").createRequire(path.resolve(__dirname, "../services/admin-overlay/admin/package.json"));
const express = adminRequire("express");
const { registerDocumentLibraryRoutes } = require("../services/admin-overlay/admin/lib/document-library-routes");
const { configuration, createClient, parseBody, toolBody, metadata, filename } = require("../services/admin-overlay/admin/lib/document-library");
const { isAdminSessionValid, ADMIN_SESSION_TTL_MS } = require("../services/admin-overlay/admin/lib/admin-session");
const ID = "11111111-1111-4111-8111-111111111111", VERSION = "22222222-2222-4222-8222-222222222222";
const ADMIN = "a".repeat(40), TOOL = "t".repeat(40), INTERNAL = "utility-only-test-secret";
async function listen(t, handler) {
  const server = http.createServer(handler); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}
async function fixture(t, options = {}) {
  const calls = [], sessions = new Map([["first", { created: Date.now() }], ["second", { created: Date.now() }]]);
  let features = { toolAvailability: { document_library: "available" } }, response = { status: 200, data: { documents: [], next_cursor: null } }, enabled = false, policyError = false;
  const backend = await listen(t, async (req, res) => {
    const parts = []; for await (const chunk of req) parts.push(chunk);
    calls.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(parts) });
    const result = options.backend ? options.backend(req, calls.at(-1)) : response;
    res.writeHead(result.status, { "Content-Type": "application/json", ...(result.headers || {}) }); res.end(JSON.stringify(result.data));
  });
  const config = configuration({ DOCUMENT_LIBRARY_URL: backend.url, DOCUMENT_LIBRARY_ADMIN_TOKEN: ADMIN, DOCUMENT_LIBRARY_TOOL_TOKEN: TOOL, DOCUMENT_LIBRARY_MAX_BYTES: "8", ...options.env });
  const app = express(); let legacyReads = 0, userCalls = 0, policyCalls = 0;
  registerDocumentLibraryRoutes(app, {
    config, client: options.client || createClient(config, { timeoutMs: 500 }), token: INTERNAL, maxInflightBytes: options.maxInflightBytes,
    isAuthenticated: req => isAdminSessionValid(sessions, req.cookies?.session), getSession: req => sessions.get(req.cookies?.session),
    requireUser: (req, res, next) => { userCalls++; if (req.get("authorization") !== "Bearer installation-user") return res.status(401).json({ error: "UNAUTHORIZED" }); req.librechatUser = { id: "verified-user" }; next(); },
    readFeatures: () => { policyCalls++; if (features instanceof Error) throw features; return features; },
    getPolicy: () => { if (policyError) throw Error("private policy failure"); return enabled; },
    setPolicy: value => { enabled = value; },
  });
  app.use((req, res, next) => { legacyReads++; next(); }, express.json({ limit: "20mb" }));
  const gateway = await listen(t, app);
  const request = (route, options = {}) => fetch(gateway.url + route, { redirect: "manual", ...options });
  const auth = { cookie: "session=first" };
  const csrfResponse = await request("/api/admin/document-library/csrf", { headers: auth });
  const csrf = (await csrfResponse.json()).csrfToken;
  const mutation = { ...auth, origin: gateway.url, "x-csrf-token": csrf };
  return { calls, sessions, config, request, auth, mutation, csrfResponse, url: gateway.url, setPolicyError: value => { policyError = value; }, setFeatures: value => { features = value; }, setResponse: value => { response = value; }, counts: () => ({ legacyReads, userCalls, policyCalls }) };
}
test("every management route authenticates; session-bound CSRF endpoint is private and expires with existing Admin sessions", async t => {
  const f = await fixture(t);
  for (const method of ["GET", "POST"]) assert.equal((await f.request("/api/admin/document-library/policy", { method })).status, 401);
  const routes = [["GET", "/csrf"], ["GET", "/config"], ["GET", "/health"], ["GET", "/documents"], ["POST", "/documents?filename=a.txt"], ["PATCH", `/documents/${ID}`], ["DELETE", `/documents/${ID}`], ["POST", `/documents/${ID}/retry`], ["GET", `/documents/${ID}/content?version_id=${VERSION}`]];
  for (const [method, route] of routes) assert.equal((await f.request("/api/admin/document-library" + route, { method })).status, 401, route);
  assert.match(f.csrfResponse.headers.get("cache-control"), /private, no-store/); assert.match(f.csrfResponse.headers.get("vary"), /Cookie/);
  assert.equal(f.csrfResponse.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await (await f.request("/api/admin/document-library/csrf", { headers: f.auth })).json()).csrfToken, f.mutation["x-csrf-token"]);
  f.sessions.get("first").created = Date.now() - ADMIN_SESSION_TTL_MS - 1;
  assert.equal((await f.request("/api/admin/document-library/config", { headers: f.auth })).status, 401);
  assert.equal(f.calls.length, 0); assert.equal(f.counts().legacyReads, 0);
});
test("aggregate admission rejects headers before buffering and stays held until upstream settles even after browser abort", async t => {
  let entered, unblock;
  const started = new Promise(resolve => { entered = resolve; }), blocked = new Promise(resolve => { unblock = resolve; });
  const f = await fixture(t, { maxInflightBytes: 8, client: { request: async () => { entered(); await blocked; return { status: 202, data: { status: "queued" } }; } } });
  t.after(() => unblock());
  const abort = new AbortController();
  const first = f.request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream" }, body: "12345678", signal: abort.signal }).catch(() => null);
  await started; abort.abort();
  async function headersOnly() {
    return new Promise((resolve, reject) => {
      const req = http.request(f.url + "/api/admin/document-library/documents?filename=b.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream", "content-length": "1" } }, res => { const chunks = []; res.on("data", c => chunks.push(c)); res.on("end", () => { resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(chunks)) }); req.destroy(); }); });
      req.on("error", reject); req.setTimeout(1000, () => req.destroy(Error("Gateway buffered before aggregate rejection"))); req.flushHeaders();
    });
  }
  try { const rejected = await headersOnly(); assert.equal(rejected.status, 503); assert.equal(rejected.data.error.code, "BODY_CAPACITY_EXCEEDED"); }
  finally { unblock(); await first; }
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal((await f.request("/api/admin/document-library/documents?filename=c.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream" }, body: "x" })).status, 202);
});
test("aggregate admission releases after parser errors, upstream errors, truncated bodies and prebuffer aborts", async t => {
  let fail = true;
  const f = await fixture(t, { maxInflightBytes: 8, client: { request: async () => { if (fail) throw Error("synthetic upstream failure"); return { status: 202, data: { status: "queued" } }; } } });
  const upload = body => f.request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream" }, body });
  for (let i = 0; i < 3; i++) assert.equal((await upload("12345678")).status, 503);
  fail = false;
  for (let i = 0; i < 3; i++) assert.equal((await f.request(`/api/admin/document-library/documents/${ID}`, { method: "PATCH", headers: { ...f.mutation, "content-type": "application/json" }, body: "not-json" })).status, 400);
  const req = http.request(f.url + "/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream", "content-length": "8" } });
  req.on("error", () => {}); req.flushHeaders(); req.write("x");
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal((await upload("x")).status, 503);
  req.destroy();
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal((await upload("12345678")).status, 202);
});
test("default gateway budget allows 50 MiB per-file admission but rejects a 65 MiB aggregate before bodies", async t => {
  const f = await fixture(t, { env: { DOCUMENT_LIBRARY_MAX_BYTES: String(50 * 1024 * 1024) } });
  const headers = { ...f.mutation, "content-type": "application/octet-stream" };
  const first = http.request(f.url + "/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...headers, "content-length": String(50 * 1024 * 1024) } });
  first.on("error", () => {}); first.flushHeaders(); t.after(() => first.destroy());
  await new Promise(resolve => setTimeout(resolve, 40));
  const status = await new Promise((resolve, reject) => {
    const req = http.request(f.url + "/api/admin/document-library/documents?filename=b.txt", { method: "POST", headers: { ...headers, "content-length": String(15 * 1024 * 1024) } }, res => { res.resume(); resolve(res.statusCode); req.destroy(); });
    req.on("error", reject); req.setTimeout(1000, () => req.destroy(Error("Aggregate admission waited for body"))); req.flushHeaders();
  });
  assert.equal(status, 503); first.destroy();
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal((await f.request("/api/admin/document-library/documents?filename=c.txt", { method: "POST", headers, body: "x" })).status, 200);
  assert.equal(f.calls.length, 1);
});
test("all mutations reject missing/null/foreign origins, cross-site hints and missing/wrong/cross-session CSRF before reading bodies", async t => {
  const f = await fixture(t);
  for (const [method, route] of [["POST", "/policy"], ["POST", "/documents?filename=a.txt"], ["PATCH", `/documents/${ID}`], ["POST", `/documents/${ID}/retry`], ["DELETE", `/documents/${ID}`]]) {
    for (const changes of [{ origin: undefined }, { origin: "null" }, { origin: "https://evil.invalid" }, { origin: f.url + "/" }, { "sec-fetch-site": "cross-site" }, { "x-csrf-token": undefined }, { "x-csrf-token": "wrong" }, { cookie: "session=second" }]) {
      const headers = { ...f.mutation, ...changes }; for (const key of Object.keys(headers)) if (headers[key] === undefined) delete headers[key];
      assert.equal((await f.request("/api/admin/document-library" + route, { method, headers })).status, 403, JSON.stringify(changes));
    }
  }
  assert.equal((await f.request("/api/admin/document-library/csrf", { headers: { ...f.auth, "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal(f.calls.length, 0); assert.equal(f.counts().legacyReads, 0);
});
test("declared upload limit and auth reject headers-only requests before buffering; chunked/compressed/oversized inputs are rejected", async t => {
  const f = await fixture(t);
  async function headersOnly(headers) {
    return new Promise((resolve, reject) => {
      const req = http.request(f.url + "/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { "content-type": "application/octet-stream", "content-length": "99999999", ...headers } }, res => { res.resume(); resolve(res.statusCode); req.destroy(); });
      req.on("error", reject); req.setTimeout(1000, () => { req.destroy(); reject(Error("Gateway waited for body before rejection")); }); req.flushHeaders();
    });
  }
  assert.equal(await headersOnly({}), 401); assert.equal(await headersOnly(f.mutation), 413);
  assert.equal((await f.request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream" }, body: Buffer.alloc(9) })).status, 413);
  assert.equal((await f.request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream", "content-encoding": "gzip" }, body: Buffer.from("tiny") })).status, 415);
  const chunked = await new Promise((resolve, reject) => { const req = http.request(f.url + "/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream", "transfer-encoding": "chunked" } }, res => { res.resume(); resolve(res.statusCode); }); req.on("error", reject); req.end("tiny"); });
  assert.equal(chunked, 411); assert.equal(f.calls.length, 0); assert.equal(f.counts().legacyReads, 0);
});
test("raw upload at the bound preserves bytes, safely encodes filenames and preserves authoritative upload-only replacement conflicts", async t => {
  const f = await fixture(t); f.setResponse({ status: 202, data: { id: ID, version_id: VERSION, status: "queued", duplicate: false } });
  const name = "beleid & # + %.txt", bytes = Buffer.from([0, 255, 10, 13, 1, 2, 3, 4]);
  assert.equal((await f.request("/api/admin/document-library/documents?" + new URLSearchParams({ filename: name, document_id: ID }), { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream" }, body: bytes })).status, 202);
  const call = f.calls[0]; assert.deepEqual(call.body, bytes); assert.equal(call.headers.authorization, "Bearer " + ADMIN); assert.equal(call.headers["content-length"], "8"); assert.equal(call.headers["content-type"], "application/octet-stream");
  assert.equal(new URL(call.url, f.url).searchParams.get("filename"), name); assert.equal(new URL(call.url, f.url).searchParams.get("document_id"), ID);
  f.setResponse({ status: 409, data: { error: "watched_document_replacement_forbidden" } });
  const rejected = await f.request("/api/admin/document-library/documents?filename=a.txt&document_id=" + ID, { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream" }, body: "tiny" });
  assert.equal(rejected.status, 409); assert.equal((await rejected.json()).error.code, "watched_document_replacement_forbidden");
});
test("metadata, pagination, published preview, retry and confirmed deletion match backend contract without permitting downloads", async t => {
  const f = await fixture(t);
  const catalog = await f.request("/api/admin/document-library/documents?" + new URLSearchParams({ limit: "25", cursor: ID, query: "a & b" }), { headers: f.auth }); assert.equal(catalog.status, 200);
  assert.equal(new URL(f.calls.at(-1).url, f.url).searchParams.get("admin"), "true");
  assert.equal((await f.request(`/api/admin/document-library/documents/${ID}`, { method: "PATCH", headers: { ...f.mutation, "content-type": "application/json" }, body: JSON.stringify({ title: "<script>alert(1)</script>", description: "" }) })).status, 200);
  assert.equal(JSON.parse(f.calls.at(-1).body).description, "");
  assert.equal((await f.request(`/api/admin/document-library/documents/${ID}/retry`, { method: "POST", headers: f.mutation, body: "" })).status, 200); assert.equal(f.calls.at(-1).body.length, 0); assert.equal(f.calls.at(-1).headers["content-length"], "0");
  assert.equal((await f.request(`/api/admin/document-library/documents/${ID}/content?version_id=${VERSION}&limit=3&offset=0`, { headers: f.auth })).status, 200);
  assert.equal((await f.request(`/api/admin/document-library/documents/${ID}/content?version_id=${VERSION}&mode=download`, { headers: f.auth })).status, 400);
  assert.equal((await f.request(`/api/admin/document-library/documents/${ID}`, { method: "DELETE", headers: f.mutation })).status, 409);
  assert.equal((await f.request(`/api/admin/document-library/documents/${ID}`, { method: "DELETE", headers: { ...f.mutation, "x-document-library-confirm-delete": ID } })).status, 200);
  for (const call of f.calls) assert.equal(call.headers.authorization, "Bearer " + ADMIN);
});
test("unknown/duplicate query fields, malformed/duplicate JSON, metadata bounds and base64 wrappers never reach backend", async t => {
  const f = await fixture(t);
  for (const route of ["/documents?limit=1&limit=2", "/documents?admin=true", "/documents?limit=0", "/documents?limit=101", "/documents?cursor=../x", "/documents?query=" + "x".repeat(1001)]) assert.equal((await f.request("/api/admin/document-library" + route, { headers: f.auth })).status, 400, route.slice(0, 60));
  for (const body of ['{"title":"one","title":"two"}', '{"title":"one","ti\\u0074le":"two"}', '{"title":{}}', '{"title":"one",}', '{"title":NaN}', '{}', '{"title":""}', JSON.stringify({ title: "x".repeat(201) }), JSON.stringify({ description: "x".repeat(2001) }), '{"title":"a","roles":"admin"}']) assert.equal((await f.request(`/api/admin/document-library/documents/${ID}`, { method: "PATCH", headers: { ...f.mutation, "content-type": "application/json" }, body })).status, 400, body.slice(0, 60));
  assert.equal((await f.request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...f.mutation, "content-type": "application/json" }, body: '{"base64":"eA=="}' })).status, 415);
  for (const name of ["../a.txt", "a/b.txt", "CON.txt", "https://a.txt", "a.html", "a.exe"]) assert.equal((await f.request("/api/admin/document-library/documents?" + new URLSearchParams({ filename: name }), { method: "POST", headers: { ...f.mutation, "content-type": "application/octet-stream" }, body: "x" })).status, 400);
  assert.equal(f.calls.length, 0);
});
test("read-only tool gateway uses utility bearer authentication, TOOL credential only, and rechecks current manual feature on every call", async t => {
  const f = await fixture(t), route = "/api/document-library/tools", headers = { authorization: "Bearer " + INTERNAL, "content-type": "application/json" };
  for (const bad of [{}, { authorization: "Bearer wrong" }, { "x-govchat-token": INTERNAL }, f.auth]) assert.equal((await f.request(route, { method: "POST", headers: { "content-type": "application/json", ...bad }, body: '{"action":"catalog"}' })).status, 401);
  for (const body of [{ action: "catalog", limit: 25 }, { action: "search", query: "beleid", limit: 5 }, { action: "read", document_id: ID, version_id: VERSION, offset: 0, limit: 3 }, { action: "read", document_id: ID, version_id: VERSION, passage_id: VERSION + ":0" }]) assert.equal((await f.request(route, { method: "POST", headers, body: JSON.stringify(body) })).status, 200);
  assert.equal(f.calls.length, 4); for (const call of f.calls) { assert.equal(call.url, "/v1/tools"); assert.equal(call.headers.authorization, "Bearer " + TOOL); }
  for (const value of [{}, { document_library: true }, { toolAvailability: { document_library: "disabled" } }, { toolAvailability: { document_library: "unknown" } }, { toolAvailability: { document_library: true } }]) { f.setFeatures(value); assert.equal((await f.request(route, { method: "POST", headers, body: '{"action":"catalog"}' })).status, 403); }
  f.setFeatures(Error("private feature failure")); assert.equal((await f.request(route, { method: "POST", headers, body: '{"action":"catalog"}' })).status, 503);
  assert.equal(f.calls.length, 4); assert.equal(f.counts().policyCalls, 10);
});
test("tools reject mutations, spoofed identity/context/admin flags, invalid bounds and duplicate keys", async t => {
  const f = await fixture(t), headers = { authorization: "Bearer " + INTERNAL, "content-type": "application/json" };
  for (const value of [{ action: "delete", document_id: ID }, { action: "upload" }, { action: "catalog", admin: true }, { action: "catalog", userId: "admin" }, { action: "search", query: "x", limit: 21 }, { action: "search", query: "x".repeat(1001) }, { action: "read", document_id: ID, version_id: VERSION, mode: "download" }, { action: "read", document_id: ID, version_id: VERSION, limit: 11 }, { action: "read", document_id: ID, version_id: "stale" }]) assert.equal((await f.request("/api/document-library/tools", { method: "POST", headers, body: JSON.stringify(value) })).status, 400);
  assert.equal((await f.request("/api/document-library/tools", { method: "POST", headers, body: '{"action":"catalog","action":"search"}' })).status, 400);
  assert.equal((await f.request("/api/document-library/tools", { method: "POST", headers, body: JSON.stringify({ action: "search", query: "x".repeat(17000) }) })).status, 413);
  assert.equal(f.calls.length, 0);
});
test("authenticated installation-user content proxy uses requireUser and TOOL token; original/admin/download routes stay closed", async t => {
  const f = await fixture(t), route = `/api/document-library/documents/${ID}/content?version_id=${VERSION}`;
  assert.equal((await f.request(route)).status, 401); assert.equal((await f.request(route, { headers: f.auth })).status, 401);
  const headers = { authorization: "Bearer installation-user" }; assert.equal((await f.request(route, { headers })).status, 200);
  assert.equal(f.calls.at(-1).headers.authorization, "Bearer " + TOOL);
  assert.equal((await f.request(route + "&mode=download", { headers })).status, 400);
  assert.equal((await f.request(route + "&admin=true", { headers })).status, 400);
  assert.equal((await f.request(route, { method: "POST", headers })).status, 404);
  assert.equal((await f.request("/api/document-library/documents", { headers })).status, 404);
  f.setFeatures({ toolAvailability: { document_library: "disabled" } }); assert.equal((await f.request(route, { headers })).status, 403);
  assert.equal(f.calls.length, 1); assert.ok(f.counts().userCalls >= 6);
});
test("missing/invalid service configuration fails closed and config endpoint never projects credentials or documents", async t => {
  for (const env of [{ DOCUMENT_LIBRARY_URL: "" }, { DOCUMENT_LIBRARY_URL: "https://user:password@private.invalid" }, { DOCUMENT_LIBRARY_MAX_BYTES: "999999999" }, { DOCUMENT_LIBRARY_ADMIN_TOKEN: TOOL }]) {
    const f = await fixture(t, { env });
    const res = await f.request("/api/admin/document-library/config", { headers: f.auth }); const data = await res.json();
    assert.equal(data.configured, false); assert.equal(data.maxUploadBytes, null); assert.deepEqual(Object.keys(data).sort(), ["configured", "formats", "maxUploadBytes", "ok"]);
    assert.equal((await f.request("/api/admin/document-library/documents", { headers: f.auth })).status, 503);
    assert.equal((await f.request("/api/document-library/tools", { method: "POST", headers: { authorization: "Bearer " + INTERNAL, "content-type": "application/json" }, body: '{"action":"catalog"}' })).status, 503);
    assert.equal(f.calls.length, 0);
  }
  const f = await fixture(t, { env: { DOCUMENT_LIBRARY_TOOL_TOKEN: "" } });
  assert.equal((await f.request(`/api/document-library/documents/${ID}/content?version_id=${VERSION}`, { headers: { authorization: "Bearer installation-user" } })).status, 503); assert.equal(f.calls.length, 0);
});
test("backend stale/unpublished/failure status is not converted to empty success and private diagnostics are sanitized", async t => {
  const f = await fixture(t);
  for (const [status, code] of [[409, "stale_version"], [404, "document_not_published"], [502, "private URL and credential"], [504, "upstream_timeout"]]) {
    f.setResponse({ status, data: { error: code, secret: ADMIN } });
    const res = await f.request("/api/admin/document-library/documents", { headers: f.auth }); assert.equal(res.status, status);
    const body = await res.text(); assert.doesNotMatch(body, /private URL|aaaaa/); assert.match(body, new RegExp(code.includes(" ") ? "BACKEND_REJECTED" : code));
  }
});
test("strict scalar parsing and validation accept contract boundaries without nested or non-JSON fallbacks", () => {
  assert.equal(metadata(parseBody(Buffer.from('{"title":"a","description":""}'))).title, "a");
  assert.equal(filename("Notitie + & # %.txt"), "Notitie + & # %.txt");
  assert.equal(toolBody({ action: "read", document_id: ID, version_id: VERSION, offset: 2000, limit: 10 }).limit, 10);
  for (const body of [Buffer.from([255]), Buffer.from('{\u00a0"title":"a"}'), Buffer.from('[]'), Buffer.from('{"title":"a"} garbage')]) assert.throws(() => parseBody(body));
});
test("bounded transport refuses redirects, malformed/non-JSON/oversized responses and total timeout without leaking upstream data", async t => {
  let mode = "redirect";
  const backend = await listen(t, (req, res) => {
    if (mode === "timeout") return;
    if (mode === "redirect") { res.writeHead(302, { location: "http://private.invalid" }); return res.end(); }
    res.writeHead(200, { "content-type": mode === "html" ? "text/html" : "application/json" }); res.end(mode === "malformed" ? "private malformed" : JSON.stringify({ text: "x".repeat(1000) }));
  });
  const config = configuration({ DOCUMENT_LIBRARY_URL: backend.url, DOCUMENT_LIBRARY_ADMIN_TOKEN: ADMIN, DOCUMENT_LIBRARY_TOOL_TOKEN: TOOL });
  const client = createClient(config, { timeoutMs: 50, maxResponseBytes: 64 });
  for (mode of ["redirect", "malformed", "html", "large", "timeout"]) await assert.rejects(client.request("/health"), e => e.code === (mode === "timeout" ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE"));
});

test("ingestion start/status use utility authentication and ADMIN backend credential independently of retrieval policy", async t => {
  const f = await fixture(t);
  f.setFeatures({ toolAvailability: { document_library: "disabled" } });
  f.setResponse({ status: 200, data: { status: "processing", document_id: ID, version_id: VERSION, attempt: 1, attempt_id: ID, duration_ms: 0, secret: ADMIN, text: "private original" } });
  const headers = { authorization: "Bearer " + INTERNAL, "content-type": "application/json" };
  const start = await f.request("/api/document-library/ingestion/run", { method: "POST", headers, body: "" });
  assert.equal(start.status, 200);
  assert.deepEqual(await start.json(), { status: "processing", document_id: ID, version_id: VERSION, attempt: 1, attempt_id: ID, duration_ms: 0, error_code: null });
  const status = await f.request("/api/document-library/ingestion/status", { method: "POST", headers, body: JSON.stringify({ version_id: VERSION, attempt: 1, attempt_id: ID }) });
  assert.equal(status.status, 200);
  assert.equal(f.calls[0].url, "/v1/ingestion/run"); assert.equal(f.calls[0].body.length, 0);
  assert.equal(f.calls[1].url, "/v1/ingestion/status");
  for (const call of f.calls) assert.equal(call.headers.authorization, "Bearer " + ADMIN);
  assert.equal(f.counts().policyCalls, 0);
});
test("ingestion coordination rejects browsers, installation users, backend credentials and model-selected arguments", async t => {
  const f = await fixture(t);
  for (const route of ["run", "status"]) for (const headers of [{}, f.auth, { authorization: "Bearer installation-user" }, { authorization: "Bearer " + ADMIN }, { authorization: "Bearer " + TOOL }]) {
    assert.equal((await f.request("/api/document-library/ingestion/" + route, { method: "POST", headers, body: "" })).status, 401);
  }
  const headers = { authorization: "Bearer " + INTERNAL, "content-type": "application/json" };
  assert.equal((await f.request("/api/document-library/ingestion/run?filename=x", { method: "POST", headers, body: "" })).status, 400);
  assert.equal((await f.request("/api/document-library/ingestion/run", { method: "POST", headers, body: "{}" })).status, 413);
  for (const body of ['{}', JSON.stringify({ version_id: VERSION, attempt: 1, role: "admin" }), JSON.stringify({ version_id: VERSION, attempt: true }), '{"version_id":"' + VERSION + '","attempt":1,"attempt":2}']) {
    assert.equal((await f.request("/api/document-library/ingestion/status", { method: "POST", headers, body })).status, 400);
  }
  assert.equal(f.calls.length, 0);
});
test("ingestion outcome projection permits only fixed statuses/metadata and never unsafe backend errors", async t => {
  const f = await fixture(t), headers = { authorization: "Bearer " + INTERNAL };
  for (const data of [{ status: "private source" }, { status: "published", document_id: ID, version_id: VERSION, attempt: 1, duration_ms: "private" }]) {
    f.setResponse({ status: 200, data });
    const res = await f.request("/api/document-library/ingestion/run", { method: "POST", headers, body: "" });
    assert.equal(res.status, 502); assert.doesNotMatch(await res.text(), /private source|aaaaa/);
  }
  f.setResponse({ status: 200, data: { status: "failed", document_id: ID, version_id: VERSION, attempt: 4, attempt_id: ID, duration_ms: 12, error_code: "unsafe credentials" } });
  const safe = await (await f.request("/api/document-library/ingestion/run", { method: "POST", headers, body: "" })).json();
  assert.equal(safe.error_code, null);
});

test("policy toggles strict booleans without backend configuration or ingestion/retrieval side effects", async t => {
  const f = await fixture(t, { env: { DOCUMENT_LIBRARY_URL: "" } }), route = "/api/admin/document-library/policy";
  assert.deepEqual(await (await f.request(route, { headers: f.auth })).json(), { ok: true, enabled: false });
  for (const enabled of [true, false]) {
    const res = await f.request(route, { method: "POST", headers: { ...f.mutation, "content-type": "application/json" }, body: JSON.stringify({ enabled }) });
    assert.equal(res.status, 200); assert.deepEqual(await res.json(), { ok: true, enabled });
    assert.equal((await (await f.request(route, { headers: f.auth })).json()).enabled, enabled);
  }
  assert.equal(f.calls.length, 0); assert.equal(f.counts().policyCalls, 0); assert.equal(f.counts().legacyReads, 0);
});
test("policy rejects malformed/duplicate/non-boolean/extra inputs and unknown queries", async t => {
  const f = await fixture(t), route = "/api/admin/document-library/policy";
  for (const body of ['{}', '{"enabled":"true"}', '{"enabled":1}', '{"enabled":null}', '{"enabled":{}}', '{"enabled":true,"enabled":false}', '{"enabled":true,"features":{}}', '[]', '{']) {
    assert.equal((await f.request(route, { method: "POST", headers: { ...f.mutation, "content-type": "application/json" }, body })).status, 400, body);
  }
  for (const method of ["GET", "POST"]) assert.equal((await f.request(route + "?enabled=true", { method, headers: f.mutation })).status, 400);
  assert.equal((await (await f.request(route, { headers: f.auth })).json()).enabled, false);
  assert.equal(f.calls.length, 0);
});
test("policy errors fail closed and headers-only unauthorized/missing-origin/CSRF requests are rejected before body", async t => {
  const f = await fixture(t), route = "/api/admin/document-library/policy";
  for (const [headers, expected] of [[{}, 401], [f.auth, 403], [{ ...f.auth, origin: f.url }, 403]]) {
    const status = await new Promise((resolve, reject) => {
      const req = http.request(f.url + route, { method: "POST", headers: { ...headers, "content-type": "application/json", "content-length": "10000" } }, res => { res.resume(); resolve(res.statusCode); req.destroy(); });
      req.on("error", reject); req.setTimeout(1000, () => { req.destroy(); reject(Error("Waited for policy body")); }); req.flushHeaders();
    });
    assert.equal(status, expected);
  }
  f.setPolicyError(true);
  for (const method of ["GET", "POST"]) {
    const res = await f.request(route, { method, headers: { ...f.mutation, "content-type": "application/json" }, ...(method === "POST" ? { body: '{"enabled":true}' } : {}) });
    assert.equal(res.status, 503); assert.doesNotMatch(await res.text(), /private policy failure/);
  }
  f.setPolicyError(false); assert.equal((await (await f.request(route, { headers: f.auth })).json()).enabled, false);
  assert.equal(f.calls.length, 0); assert.equal(f.counts().legacyReads, 0);
});
