"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const http = require("node:http");
const path = require("node:path");
const adminRequire = require("node:module").createRequire(path.resolve(__dirname, "../services/admin-overlay/admin/package.json"));
const express = adminRequire("express");
const { registerDocumentLibraryRoutes } = require("../services/admin-overlay/admin/lib/document-library-routes");
const { configuration } = require("../services/admin-overlay/admin/lib/document-library");
const { createSourceLinkStore, createSourceOriginalStore, originalResponse, enabledFromEnv, sourceLink, withSourceLinks, ENV_NAME, ORIGINALS_ENV_NAME } = require("../services/admin-overlay/admin/lib/document-library-links");
const builder = require("../scripts/orchestrator-document-library-workflow");

const DOC = "11111111-1111-4111-8111-111111111111", VERSION = "22222222-2222-4222-8222-222222222222";
const LINK = `#kennisbank/${DOC}/${VERSION}`;
const passage = ordinal => ({ version_id: VERSION, passage_id: `${VERSION}:${ordinal}`, ordinal, text: "Verzonnen passage." });
function tempStore(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-source-links-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir, store: createSourceLinkStore({ dataDir, env }) };
}

test("precedence is admin override, then environment, then enabled", t => {
  assert.deepEqual(enabledFromEnv({}), { enabled: true, source: "default" });
  assert.deepEqual(enabledFromEnv({ [ENV_NAME]: "  " }), { enabled: true, source: "default" });
  assert.deepEqual(enabledFromEnv({ [ENV_NAME]: " FALSE " }), { enabled: false, source: "environment" });
  assert.throws(() => enabledFromEnv({ [ENV_NAME]: "ja" }));
  const { store } = tempStore(t, { [ENV_NAME]: "false" });
  assert.deepEqual(store.read(), { enabled: false, source: "environment" });
  assert.deepEqual(store.save(true), { enabled: true, source: "admin" });
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.deepEqual(store.reset(), { enabled: false, source: "environment" });
  assert.throws(() => store.save("true"));
});

test("a corrupt override or invalid environment value is an error, never a silent default", t => {
  const { store } = tempStore(t);
  store.save(false);
  fs.writeFileSync(store.filename, '{"version":1,"enabled":"yes"}');
  assert.throws(() => store.read(), /ongeldig of onleesbaar/);
  assert.deepEqual(store.reset(), { enabled: true, source: "default" });
  assert.throws(() => tempStore(t, { [ENV_NAME]: "soms" }).store.read());
});

test("links hold only validated identifiers", () => {
  assert.equal(sourceLink(DOC, VERSION), LINK);
  assert.equal(sourceLink(DOC, VERSION, 7), `${LINK}/7`);
  for (const [id, version, ordinal] of [["x", VERSION], [DOC, "../etc"], [DOC, VERSION, -1], [DOC, VERSION, 2001], [DOC, VERSION, "3"], ["ABCDEF11-1111-4111-8111-111111111111", VERSION]]) {
    assert.equal(sourceLink(id, version, ordinal), null);
  }
});

test("every source in a tool response gets its link; errors and unknown shapes stay untouched", () => {
  const catalog = withSourceLinks({ documents: [{ id: DOC, version_id: VERSION, title: "Thuiswerkbeleid" }, { id: "broken", version_id: VERSION }], next_cursor: null }, { action: "catalog" });
  assert.equal(catalog.documents[0].link, LINK);
  assert.equal(Object.hasOwn(catalog.documents[1], "link"), false);
  assert.equal(withSourceLinks({ matches: [{ id: DOC, ...passage(4) }] }, { action: "search" }).matches[0].link, `${LINK}/4`);
  assert.deepEqual(withSourceLinks({ id: DOC, version_id: VERSION, passages: [passage(0), passage(1)], next_offset: 2 }, { action: "read" }).passages.map(item => item.link), [`${LINK}/0`, `${LINK}/1`]);
  assert.equal(withSourceLinks({ id: DOC, version_id: VERSION, text: "x" }, { action: "read_full" }).link, LINK);
  const failure = { ok: false, error: { code: "stale_version" } };
  assert.equal(withSourceLinks(failure, { action: "read" }), failure);
  assert.deepEqual(withSourceLinks({ documents: "nee" }, { action: "catalog" }), { documents: "nee" });
});

test("the n8n formatter passes a link on only when it matches the identifiers exactly", () => {
  const search = { matches: [{ id: DOC, ...passage(3), title: "Thuiswerkbeleid", filename: "thuiswerkbeleid.pdf", score: 0.8 }] };
  const request = { action: "search", query: "thuiswerken" };
  assert.equal(Object.hasOwn(JSON.parse(builder.formatResult(search, request)).matches[0], "link"), false);
  const linked = withSourceLinks(search, request);
  assert.equal(JSON.parse(builder.formatResult(linked, request)).matches[0].link, `${LINK}/3`);
  for (const link of ["https://example.org/x", `${LINK}/4`, `${LINK}/3?x=1`, `javascript:alert(1)`, 5]) {
    assert.throws(() => builder.formatResult({ matches: [{ ...search.matches[0], link }] }, request), /INVALID_RESPONSE/);
  }
  const read = { action: "read", document_id: DOC, version_id: VERSION, limit: 2 };
  const body = withSourceLinks({ id: DOC, version_id: VERSION, passages: [passage(0), passage(1)], next_offset: null }, read);
  assert.deepEqual(JSON.parse(builder.formatResult(body, read)).passages.map(item => item.link), [`${LINK}/0`, `${LINK}/1`]);
  const catalog = withSourceLinks({ documents: [{ id: DOC, version_id: VERSION, title: "Thuiswerkbeleid", filename: "thuiswerkbeleid.pdf" }], next_cursor: null }, { action: "catalog" });
  assert.equal(JSON.parse(builder.formatResult(catalog, { action: "catalog" })).documents[0].link, LINK);
  const full = { id: DOC, version_id: VERSION, completeness: true, total_chars: 4, total_passages: 1, limit_chars: 100, text: "abcd", passage_ranges: [{ passage_id: `${VERSION}:0`, ordinal: 0, start_char: 0, end_char: 4 }] };
  const fullRequest = { action: "read_full", document_id: DOC, version_id: VERSION };
  assert.equal(JSON.parse(builder.formatResult({ ...full, link: LINK }, fullRequest)).link, LINK);
  assert.equal(Object.hasOwn(JSON.parse(builder.formatResult(full, fullRequest)), "link"), false);
  assert.throws(() => builder.formatResult({ ...full, link: `${LINK}/0` }, fullRequest), /INVALID_RESPONSE/);
});

test("the prompt tells the model to copy links and never to compose them; regeneration upgrades the earlier rule once", () => {
  assert.match(builder.RULE, /Neem link letterlijk en volledig over, stel er nooit zelf een samen/);
  assert.ok(builder.DESCRIPTION.endsWith(builder.LINK_RULE));
  const earlier = builder.RULE.slice(0, -builder.LINK_RULE.length);
  const workflow = { nodes: [{ id: "AIAgentOrchestrator", name: "Agent", parameters: { options: { systemMessage: "Start. " + earlier } } }], connections: {} };
  builder.applyDocumentLibraryTool(workflow); builder.applyDocumentLibraryTool(workflow);
  const message = workflow.nodes[0].parameters.options.systemMessage;
  assert.equal(message, "Start. " + builder.RULE);
});

async function gateway(t, { env = {}, backend, download }) {
  const { store, dataDir } = tempStore(t, env);
  const originals = createSourceOriginalStore({ dataDir, env });
  const downloads = [];
  const sessions = new Map([["first", { created: Date.now() }]]), features = { value: "available" };
  const config = configuration({ DOCUMENT_LIBRARY_URL: "http://backend.invalid", DOCUMENT_LIBRARY_ADMIN_TOKEN: "a".repeat(40), DOCUMENT_LIBRARY_TOOL_TOKEN: "t".repeat(40) });
  const app = express();
  registerDocumentLibraryRoutes(app, {
    config, client: { request: async (route, options) => ({ status: 200, data: backend(route, options) }), download: async route => { downloads.push(route); return download(route); } }, token: "utility-test-token", sourceLinks: store, sourceOriginals: originals,
    isAuthenticated: req => sessions.has(req.cookies?.session), getSession: req => sessions.get(req.cookies?.session),
    requireUser: (req, res, next) => { if (req.get("authorization") !== "Bearer installation-user") return res.status(401).json({ error: "UNAUTHORIZED" }); req.librechatUser = { id: "verified-user" }; next(); },
    readFeatures: () => ({ toolAvailability: { document_library: features.value } }),
    getPolicy: () => true, setPolicy: () => {},
  });
  const server = http.createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const url = `http://127.0.0.1:${server.address().port}`;
  const request = (route, options = {}) => fetch(url + route, options);
  const csrf = (await (await request("/api/admin/document-library/csrf", { headers: { cookie: "session=first" } })).json()).csrfToken;
  const tool = async body => (await request("/api/document-library/tools", { method: "POST", headers: { authorization: "Bearer utility-test-token", "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  return { store, originals, downloads, features, request, tool, admin: { cookie: "session=first", origin: url, "x-csrf-token": csrf } };
}

test("gateway adds links to tool responses only while the setting is enabled", async t => {
  const f = await gateway(t, { backend: () => ({ matches: [{ id: DOC, ...passage(2), title: "Thuiswerkbeleid", filename: "thuiswerkbeleid.pdf", score: 0.5 }] }) });
  const body = { action: "search", query: "thuiswerken" };
  assert.equal((await f.tool(body)).matches[0].link, `${LINK}/2`);
  f.store.save(false);
  assert.equal(Object.hasOwn((await f.tool(body)).matches[0], "link"), false);
  fs.writeFileSync(f.store.filename, "corrupt");
  const plain = await f.tool(body);
  assert.equal(plain.matches.length, 1);
  assert.equal(Object.hasOwn(plain.matches[0], "link"), false);
});

test("admin route needs a session, same origin and CSRF; it saves, reports the source and resets", async t => {
  const f = await gateway(t, { env: { [ENV_NAME]: "false" }, backend: () => ({}) });
  const route = "/api/admin/document-library/source-links";
  assert.equal((await f.request(route)).status, 401);
  assert.deepEqual(await (await f.request(route, { headers: { cookie: "session=first" } })).json(), { ok: true, enabled: false, source: "environment" });
  const post = (headers, body) => f.request(route, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await post({ cookie: "session=first", origin: f.admin.origin }, { enabled: true })).status, 403);
  assert.equal((await post({ ...f.admin, origin: "https://elders.example" }, { enabled: true })).status, 403);
  assert.equal((await post(f.admin, { enabled: "true" })).status, 400);
  assert.equal((await post(f.admin, { enabled: true, extra: 1 })).status, 400);
  assert.deepEqual(await (await post(f.admin, { enabled: true })).json(), { ok: true, enabled: true, source: "admin" });
  assert.deepEqual(await (await f.request(route, { method: "DELETE", headers: f.admin })).json(), { ok: true, enabled: false, source: "environment" });
  fs.mkdirSync(path.dirname(f.store.filename), { recursive: true }); fs.writeFileSync(f.store.filename, "corrupt");
  assert.equal((await f.request(route, { headers: { cookie: "session=first" } })).status, 503);
});

test("original files have their own setting with the same precedence", t => {
  const { dataDir } = tempStore(t);
  const store = createSourceOriginalStore({ dataDir, env: { [ORIGINALS_ENV_NAME]: "false", [ENV_NAME]: "true" } });
  assert.deepEqual(store.read(), { enabled: false, source: "environment" });
  assert.deepEqual(store.save(true), { enabled: true, source: "admin" });
  assert.deepEqual(createSourceLinkStore({ dataDir, env: {} }).read(), { enabled: true, source: "default" });
  assert.deepEqual(store.reset(), { enabled: false, source: "environment" });
  assert.deepEqual(createSourceOriginalStore({ dataDir, env: {} }).read(), { enabled: true, source: "default" });
});

test("only a real PDF is served inline; every other original is a download with a safe name", () => {
  const pdf = Buffer.from("%PDF-1.7 verzonnen"), disposition = name => `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
  assert.deepEqual(originalResponse(pdf, disposition("thuiswerk beleid.pdf")), { type: "application/pdf", disposition: "inline; filename*=UTF-8''thuiswerk%20beleid.pdf" });
  assert.deepEqual(originalResponse(Buffer.from("<html>"), disposition("nep.pdf")), { type: "application/octet-stream", disposition: "attachment; filename*=UTF-8''nep.pdf" });
  assert.match(originalResponse(pdf, disposition("nota.docx")).disposition, /^attachment; /);
  assert.equal(originalResponse(pdf, disposition("nota.docx")).type, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(originalResponse(pdf, disposition("pagina.html")).type, "application/octet-stream");
  for (const header of ["", "attachment", disposition("../geheim.pdf"), disposition('a"b.pdf'), "attachment; filename*=UTF-8''%E0%A4%A"]) {
    assert.deepEqual(originalResponse(pdf, header), { type: "application/octet-stream", disposition: "attachment; filename*=UTF-8''document" });
  }
});

test("a signed-in user gets the original only while policy and setting allow it", async t => {
  const pdf = Buffer.from("%PDF-1.7 verzonnen inhoud");
  const f = await gateway(t, { backend: () => ({ id: DOC, version_id: VERSION, passages: [passage(0)], next_offset: null }), download: async () => ({ buffer: pdf, disposition: "attachment; filename*=UTF-8''thuiswerkbeleid.pdf" }) });
  const route = `/api/document-library/documents/${DOC}/original?version_id=${VERSION}`, user = { authorization: "Bearer installation-user" };
  assert.equal((await f.request(route)).status, 401);
  assert.equal((await f.request(route, { headers: { ...user, origin: "https://elders.example" } })).status, 403);
  assert.equal((await f.request(`/api/document-library/documents/${DOC}/original?version_id=x`, { headers: user })).status, 400);
  assert.equal((await f.request(route + "&mode=download", { headers: user })).status, 400);
  assert.equal(f.downloads.length, 0);
  const response = await f.request(route, { headers: user });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("content-disposition"), "inline; filename*=UTF-8''thuiswerkbeleid.pdf");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
  assert.deepEqual(f.downloads, [`/v1/documents/${DOC}/content?version_id=${VERSION}&mode=download`]);
  const preview = () => f.request(`/api/document-library/documents/${DOC}/content?version_id=${VERSION}`, { headers: user }).then(result => result.json());
  assert.equal((await preview()).original, true);
  f.originals.save(false);
  const refused = await f.request(route, { headers: user });
  assert.equal(refused.status, 403); assert.equal((await refused.json()).error.code, "ORIGINAL_DISABLED");
  assert.equal((await preview()).original, false);
  assert.equal(f.downloads.length, 1);
  f.originals.save(true); f.features.value = "disabled";
  assert.equal((await (await f.request(route, { headers: user })).json()).error.code, "TOOL_DISABLED");
  f.features.value = "available"; fs.writeFileSync(f.originals.filename, "corrupt");
  assert.equal((await f.request(route, { headers: user })).status, 403);
});

test("admin can switch original files with the same protections", async t => {
  const f = await gateway(t, { backend: () => ({}) });
  const route = "/api/admin/document-library/source-originals";
  assert.equal((await f.request(route)).status, 401);
  assert.equal((await f.request(route, { method: "POST", headers: { cookie: "session=first", "content-type": "application/json" }, body: '{"enabled":false}' })).status, 403);
  assert.deepEqual(await (await f.request(route, { method: "POST", headers: { ...f.admin, "content-type": "application/json" }, body: '{"enabled":false}' })).json(), { ok: true, enabled: false, source: "admin" });
  assert.deepEqual(f.store.read(), { enabled: true, source: "default" });
  assert.deepEqual(await (await f.request(route, { method: "DELETE", headers: f.admin })).json(), { ok: true, enabled: true, source: "default" });
});

test("the download client uses the management credential, caps the size and maps backend errors", async t => {
  const { createClient } = require("../services/admin-overlay/admin/lib/document-library");
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.headers.authorization);
    if (req.url.includes("gone")) { res.writeHead(404, { "Content-Type": "application/json" }); return res.end('{"error":"document_not_published"}'); }
    if (req.url.includes("redirect")) { res.writeHead(302, { Location: "http://elders.invalid/" }); return res.end(); }
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": "attachment; filename*=UTF-8''a.pdf" });
    res.end(Buffer.alloc(req.url.includes("large") ? 9 : 8, 1));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const config = configuration({ DOCUMENT_LIBRARY_URL: `http://127.0.0.1:${server.address().port}`, DOCUMENT_LIBRARY_ADMIN_TOKEN: "a".repeat(40), DOCUMENT_LIBRARY_TOOL_TOKEN: "t".repeat(40), DOCUMENT_LIBRARY_MAX_BYTES: "8" });
  const client = createClient(config, { timeoutMs: 500 });
  const result = await client.download("/ok");
  assert.equal(result.buffer.length, 8); assert.match(result.disposition, /a\.pdf/);
  assert.equal(seen[0], "Bearer " + "a".repeat(40));
  await assert.rejects(client.download("/large"), { status: 502, code: "UPSTREAM_UNAVAILABLE" });
  await assert.rejects(client.download("/gone"), { status: 404, code: "document_not_published" });
  await assert.rejects(client.download("/redirect"), { status: 502 });
  await assert.rejects(createClient(configuration({}), {}).download("/ok"), { code: "CONFIG_UNAVAILABLE" });
});
