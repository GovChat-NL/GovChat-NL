"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { dom, settle } = require("./manual/editor-dom-fixture");
const { Api, mount, canReplace } = require("../services/admin-overlay/admin/views/document-library");
const directory = path.resolve(__dirname, "../services/admin-overlay/admin/views");
const { applyAdminShell } = require("../services/admin-overlay/admin/lib/admin-shell");
const html = fs.readFileSync(path.join(directory, "document-library.html"), "utf8");
const source = fs.readFileSync(path.join(directory, "document-library.js"), "utf8");
const ID = "11111111-1111-4111-8111-111111111111", VERSION = "22222222-2222-4222-8222-222222222222";
const poison = '<img src=x onerror="globalThis.poison=1"><script>alert(1)</script>&';
const upload = () => ({ id: ID, version_id: VERSION, desired_version_id: "33333333-3333-4333-8333-333333333333", title: poison, filename: "beleid.txt", description: poison, source: "upload:" + ID, status: "failed", error: poison, deleted: false });
async function ui(overrides = {}) {
  const document = dom(html), calls = [], state = { documents: [upload()], next_cursor: null, previewError: false, confirm: true, failure: false, enabled: false, configured: true, policyError: false, ...overrides };
  const window = { location: { href: "https://govchat.invalid/management/document-library" }, confirm: text => { state.confirmText = text; return state.confirm; }, fetch: async (url, options) => {
    calls.push({ url, options });
    if (state.failure && options.method !== "GET") throw Error("private network details");
    let data;
    if (url.endsWith("/csrf")) data = { csrfToken: "session-csrf-fixture" };
    else if (url.endsWith("/config")) data = { configured: state.configured, maxUploadBytes: 8, formats: ["txt", "pdf"] };
    else if (url.endsWith("/policy")) {
      if (state.policyError) return { ok: false, status: 503, json: async () => ({ error: { code: "CONFIG_UNAVAILABLE", message: poison } }) };
      if (options.method === "POST") state.enabled = JSON.parse(options.body).enabled;
      data = { enabled: state.enabled };
    }
    else if (/\/source-(links|originals)$/.test(url)) {
      const key = url.endsWith("links") ? "links" : "originals";
      state[key] ||= { enabled: true, source: "default" };
      if (options.method === "POST") state[key] = { enabled: JSON.parse(options.body).enabled, source: "admin" };
      if (options.method === "DELETE") state[key] = { enabled: true, source: "default" };
      data = state[key];
    }
    else if (options.method === "GET" && url.includes("/documents?")) data = { documents: state.documents, next_cursor: state.next_cursor };
    else if (options.method === "GET" && url.includes("/content?")) {
      if (state.previewError) return { ok: false, status: 409, json: async () => ({ error: { code: "stale_version" } }) };
      data = { id: ID, version_id: VERSION, passages: [{ ordinal: 0, passage_id: VERSION + ":0", text: poison }], next_offset: null };
    } else data = { id: ID, status: "queued", duplicate: false };
    return { ok: true, status: 200, json: async () => data };
  } };
  const control = mount(document, window); await settle();
  const $ = id => document.getElementById(id);
  const click = async id => { $(id).click(); await settle(); };
  const submit = async id => { $(id).dispatch("submit"); await settle(); };
  return { document, state, calls, window, control, $, click, submit };
}
test("Dutch UI uses external self-hosted assets, accessibility/status hooks and management-prefix-safe navigation", () => {
  assert.match(html, /lang="nl"/); assert.match(html, /defer/); assert.match(html, /aria-live="polite"/); assert.match(html, /<noscript>/);
  assert.doesNotMatch(html, /\{\{|<script[^>]*>\s*[^<\s]|on(?:click|submit|error)=|DOCUMENT_LIBRARY_.*TOKEN/);
  assert.doesNotMatch(source, /\.innerHTML\s*=|insertAdjacentHTML|readAsDataURL|\.arrayBuffer\(|btoa\(/);
  // De navigatie is gedeeld: elke pagina krijgt dezelfde zijbalk via de markering.
  for (const page of ["dashboard.html", "help-editor.html", "apps-editor.html", "crawler-editor.html", "orchestrator-editor.html", "beleidskompas-editor.html", "document-library.html"]) {
    const rendered = applyAdminShell(fs.readFileSync(path.join(directory, page), "utf8"), page);
    assert.match(rendered, /href="document-library"/, page);
  }
});
test("catalog metadata, errors and published preview are rendered as inert text; failed replacement retains published-version preview", async () => {
  const f = await ui(); assert.equal(f.calls[0].url, "/management/api/admin/document-library/csrf");
  assert.ok(f.$("documents").textContent.includes(poison)); assert.equal(f.$("documents").querySelectorAll("img").length, 0); assert.equal(f.$("documents").querySelectorAll("script").length, 0);
  f.control.select(f.state.documents[0]); assert.equal(f.$("retry").disabled, false); assert.equal(f.$("preview").disabled, false);
  assert.ok(f.$("detail-identifiers").textContent.includes(f.state.documents[0].desired_version_id));
  assert.equal(f.$("title").value, poison); await f.click("preview");
  assert.equal(f.$("preview-panel").hidden, false); assert.equal(f.$("passages").querySelectorAll("script").length, 0); assert.ok(f.$("passages").textContent.includes(poison));
  const call = f.calls.at(-1); assert.equal(new URL(call.url, f.window.location.href).searchParams.get("version_id"), VERSION); assert.match(f.$("preview-version").textContent, new RegExp(VERSION));
  assert.equal(f.$("more-passages").disabled, true);
});
test("watch/deleted document replacement and inappropriate retries are disabled, but published watch text remains readable", async () => {
  const f = await ui(); const watch = { ...upload(), source: "watch:beleid.txt", status: "published" };
  f.control.select(watch); assert.equal(f.$("replace").disabled, true); assert.equal(f.$("replace-file").disabled, true); assert.equal(f.$("retry").disabled, true); assert.equal(f.$("preview").disabled, false);
  assert.equal(canReplace(watch), false); assert.throws(() => f.control.api.upload(new File(["tiny"], "a.txt"), watch), /bronmap/);
  f.control.select({ ...upload(), deleted: true });
  for (const id of ["save", "replace", "retry", "delete", "preview"]) assert.equal(f.$(id).disabled, true, id);
});
test("raw File upload checks size before fetch and encodes filename as query, never as a header or base64", async () => {
  const calls = [], api = new Api(async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => ({ status: "queued" }) }; }, "/api/admin/document-library");
  api.csrf = "csrf"; api.config = { configured: true, maxUploadBytes: 8, formats: ["txt"] };
  for (const file of [new File([], "a.txt"), new File(["123456789"], "a.txt"), new File(["x"], "a.html")]) assert.throws(() => api.upload(file));
  assert.equal(calls.length, 0);
  const file = new File(["12345678"], "beleid & # + %.txt"); await api.upload(file, upload());
  assert.equal(calls[0].options.body, file); assert.equal(calls[0].options.headers["Content-Type"], "application/octet-stream"); assert.equal(calls[0].options.headers["X-CSRF-Token"], "csrf");
  assert.equal(new URL(calls[0].url, "https://govchat.invalid").searchParams.get("filename"), file.name); assert.equal(new URL(calls[0].url, "https://govchat.invalid").searchParams.get("document_id"), ID);
  assert.equal(calls[0].options.credentials, "same-origin"); assert.equal(calls[0].options.cache, "no-store");
});
test("deletion requires explicit user confirmation and supplies the server confirmation header; cancellation performs no mutation", async () => {
  const f = await ui(); f.control.select(upload()); f.state.confirm = false;
  await f.click("delete"); assert.equal(f.calls.filter(c => c.options.method === "DELETE").length, 0);
  f.state.confirm = true; await f.click("delete");
  const call = f.calls.find(c => c.options.method === "DELETE"); assert.ok(call); assert.equal(call.options.headers["X-Document-Library-Confirm-Delete"], ID); assert.equal(call.options.headers["X-CSRF-Token"], "session-csrf-fixture");
  assert.match(f.state.confirmText, /direct ingetrokken/); assert.equal(f.$("detail").hidden, true);
});
test("pagination carries cursors and search safely; stale preview errors clear content rather than showing obsolete citations", async () => {
  const f = await ui(); f.state.next_cursor = ID; await f.click("refresh"); await f.click("next");
  let call = f.calls.filter(c => c.url.includes("/documents?")).at(-1); assert.equal(new URL(call.url, f.window.location.href).searchParams.get("cursor"), ID); assert.equal(f.$("page-label").textContent, "Pagina 2");
  f.$("query").value = "beleid & #"; await f.submit("search-form"); call = f.calls.filter(c => c.url.includes("/documents?")).at(-1);
  const params = new URL(call.url, f.window.location.href).searchParams; assert.equal(params.get("query"), "beleid & #"); assert.equal(params.has("cursor"), false);
  f.control.select(upload()); await f.click("preview"); f.state.previewError = true; await f.click("preview");
  assert.equal(f.$("preview-panel").hidden, true); assert.equal(f.$("passages").textContent, ""); assert.match(f.$("notice").textContent, /stale_version/);
});
test("metadata and retry are CSRF protected; uncertain mutation outcomes lock further edits until a successful status refresh", async () => {
  const f = await ui(); f.control.select(upload()); f.$("title").value = "Nieuwe titel"; f.$("description").value = "";
  await f.submit("metadata-form"); const patch = f.calls.find(c => c.options.method === "PATCH"); assert.deepEqual(JSON.parse(patch.options.body), { title: "Nieuwe titel", description: "" });
  assert.equal(patch.options.headers["X-CSRF-Token"], "session-csrf-fixture");
  f.control.select(upload()); await f.click("retry"); const retry = f.calls.find(c => c.url.endsWith("/retry")); assert.equal(retry.options.body, "");
  f.state.failure = true; f.control.select(upload()); await f.submit("metadata-form");
  assert.match(f.$("notice").textContent, /kan al verwerkt zijn/); assert.equal(f.$("save").disabled, true); assert.equal(f.$("upload").disabled, true); assert.doesNotMatch(f.$("notice").textContent, /private network details/);
  await assert.rejects(f.control.api.retry(upload()), /Vernieuw eerst/);
  f.state.failure = false; await f.click("refresh"); assert.equal(f.$("save").disabled, false); assert.equal(f.control.api.uncertain, false);
});

test("visible Dutch policy switch confirms installation-wide enabling, cancels safely and sends session-CSRF protected booleans", async () => {
  const f = await ui(); assert.match(f.$("policy-help").textContent, /ALLE aangemelde gebruikers/); assert.match(f.$("policy-help").textContent, /stopt de ingestie en samenvattingen niet/);
  assert.equal(f.$("policy-toggle").disabled, false); assert.equal(f.$("policy-toggle").getAttribute("aria-checked"), "false");
  f.state.confirm = false; await f.click("policy-toggle"); assert.equal(f.calls.filter(c => c.options.method === "POST").length, 0);
  f.state.confirm = true; await f.click("policy-toggle"); assert.match(f.state.confirmText, /ALLE aangemelde gebruikers/);
  assert.equal(f.$("policy-toggle").getAttribute("aria-checked"), "true"); assert.match(f.$("policy-toggle").textContent, /uitschakelen/);
  await f.click("policy-toggle"); assert.equal(f.$("policy-toggle").getAttribute("aria-checked"), "false");
  const mutations = f.calls.filter(c => c.options.method === "POST"); assert.deepEqual(mutations.map(c => JSON.parse(c.options.body)), [{ enabled: true }, { enabled: false }]);
  for (const call of mutations) { assert.equal(call.url, "/management/api/admin/document-library/policy"); assert.equal(call.options.headers["X-CSRF-Token"], "session-csrf-fixture"); assert.equal(call.options.headers["Content-Type"], "application/json"); }
});
test("policy is configurable with missing backend but policy errors/invalid values lock the switch without rendering unsafe text", async () => {
  const f = await ui({ configured: false }); assert.equal(f.$("upload").disabled, true); assert.equal(f.$("policy-toggle").disabled, false);
  await f.click("policy-toggle"); assert.equal(f.control.api.policy, true); assert.equal(f.calls.some(c => c.url.includes("/documents?")), false);
  f.state.policyError = true; await f.click("refresh"); assert.equal(f.$("policy-toggle").disabled, true); assert.equal(f.control.api.policy, null);
  assert.match(f.$("policy-status").textContent, /onbekend/); assert.doesNotMatch(f.$("notice").textContent, /<img|<script/);
  f.state.policyError = false; f.state.enabled = poison; await f.click("refresh"); assert.equal(f.$("policy-toggle").disabled, true); assert.equal(f.$("policy-status").querySelectorAll("script").length, 0);
  f.state.enabled = false; await f.click("refresh"); assert.equal(f.$("policy-toggle").disabled, false);
});
test("uncertain policy save locks repeat mutations until current policy refresh even without backend", async () => {
  const f = await ui({ configured: false }); f.state.failure = true; await f.click("policy-toggle");
  assert.equal(f.$("policy-toggle").disabled, true); assert.equal(f.control.api.policy, null); assert.match(f.$("notice").textContent, /kan al verwerkt zijn/);
  const count = f.calls.length; await f.click("policy-toggle"); assert.equal(f.calls.length, count);
  f.state.failure = false; f.state.enabled = true; await f.click("refresh"); assert.equal(f.control.api.policy, true); assert.equal(f.$("policy-toggle").disabled, false);
});
test("source settings show their origin, save through CSRF-protected booleans and reset only an admin override", async () => {
  const f = await ui({ originals: { enabled: false, source: "environment" } });
  assert.match(f.$("originals-help").textContent, /ALLE aangemelde gebruikers/);
  assert.match(f.$("links-status").textContent, /Ingeschakeld \(GovChat-standaard\)/);
  assert.match(f.$("originals-status").textContent, /Uitgeschakeld \(ingesteld via DOCUMENT_LIBRARY_SOURCE_ORIGINALS\)/);
  assert.equal(f.$("links-reset").disabled, true); assert.equal(f.$("originals-toggle").getAttribute("aria-checked"), "false");
  await f.click("originals-toggle");
  const post = f.calls.at(-1); assert.equal(post.url, "/management/api/admin/document-library/source-originals");
  assert.deepEqual(JSON.parse(post.options.body), { enabled: true }); assert.equal(post.options.headers["X-CSRF-Token"], "session-csrf-fixture");
  assert.match(f.$("originals-status").textContent, /Ingeschakeld \(ingesteld in dit beheerpaneel\)/); assert.equal(f.$("originals-reset").disabled, false);
  await f.click("links-toggle"); assert.match(f.$("links-toggle").textContent, /Klikbare bronnen inschakelen/);
  await f.click("links-reset"); assert.equal(f.calls.at(-1).options.method, "DELETE"); assert.match(f.$("links-status").textContent, /GovChat-standaard/);
});
