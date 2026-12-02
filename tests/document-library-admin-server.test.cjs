"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const http = require("node:http");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
test("real Admin server preserves existing login auth, safe page/assets/config, pre-parser CSRF bounds, tool fail-closed policy and logout revocation", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "library-admin-http-"));
  const socket = net.createServer(); await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve)); const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const calls = [], backend = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk); calls.push({ headers: req.headers, url: req.url, body: Buffer.concat(chunks) });
    res.writeHead(req.method === "POST" ? 202 : 200, { "content-type": "application/json" }); res.end(JSON.stringify(req.method === "POST" ? { status: "queued" } : { documents: [], next_cursor: null }));
  });
  await new Promise(resolve => backend.listen(0, "127.0.0.1", resolve));
  const serverPath = path.resolve(__dirname, "../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw Error('TEST: forbid outbound identity/provider network')};require(${JSON.stringify(serverPath)})`], {
    cwd: path.resolve(__dirname, ".."), env: { ...process.env, PORT: String(port), ADMIN_PASSWORD: "library-test-password", DATA_DIR: path.join(root, "data"), PUBLISH_DIR: path.join(root, "public"), PUBLIC_BASE_URL: `http://127.0.0.1:${port}`, GOVCHAT_MANUAL_CONFIG_FILE: "", GOVCHAT_MANUAL_HARD_DISABLED: "false", GOVCHAT_ORCHESTRATOR_WORKFLOW_FILE: path.join(root, "missing-policy.json"), IMAGE_JOBS_ENABLED: "false", CRAWLER_INTERNAL_TOKEN: "test-utility-token", DOCUMENT_LIBRARY_URL: `http://127.0.0.1:${backend.address().port}`, DOCUMENT_LIBRARY_ADMIN_TOKEN: "a".repeat(40), DOCUMENT_LIBRARY_TOOL_TOKEN: "t".repeat(40), DOCUMENT_LIBRARY_MAX_BYTES: "8" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = ""; child.stdout.on("data", data => logs += data); child.stderr.on("data", data => logs += data);
  t.after(async () => { if (child.exitCode === null) { const exit = new Promise(resolve => child.once("exit", resolve)); child.kill("SIGTERM"); await exit; } await new Promise(resolve => { backend.closeAllConnections(); backend.close(resolve); }); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`, request = (route, options = {}) => fetch(base + route, { redirect: "manual", ...options });
  let ready = false; for (let index = 0; index < 150; index++) { if (child.exitCode !== null) assert.fail(logs); try { await request("/login"); ready = true; break; } catch { await delay(30); } }
  assert.equal(ready, true, logs);
  assert.equal((await request("/document-library")).status, 302);
  for (const asset of ["document-library.js", "document-library.css"]) assert.equal((await request("/document-library-assets/" + asset)).status, 401);
  assert.equal((await request("/api/admin/document-library/csrf")).status, 401);
  const login = await request("/login", { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"library-test-password"}' }); const cookie = login.headers.get("set-cookie").split(";")[0], headers = { cookie };
  const page = await request("/document-library", { headers }); assert.equal(page.status, 200); const html = await page.text(); assert.doesNotMatch(html, /aaaaa|ttttt|csrfToken|\{\{json/); assert.match(page.headers.get("content-security-policy"), /script-src 'self'/); assert.match(page.headers.get("cache-control"), /no-store/);
  for (const [asset, type] of [["document-library.js", "javascript"], ["document-library.css", "css"]]) { const res = await request("/document-library-assets/" + asset, { headers }); assert.equal(res.status, 200); assert.match(res.headers.get("content-type"), new RegExp(type)); assert.match(res.headers.get("cache-control"), /private, no-store/); }
  assert.equal((await request("/document-library-assets/server.js", { headers })).status, 404);
  const trailing = await request("/document-library/", { headers }); assert.equal(trailing.status, 302); assert.equal(trailing.headers.get("location"), "../document-library");
  const csrf = await (await request("/api/admin/document-library/csrf", { headers })).json(); assert.ok(csrf.csrfToken);
  const mutation = { ...headers, origin: base, "x-csrf-token": csrf.csrfToken, "content-type": "application/octet-stream" };
  assert.equal((await request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: { ...mutation, origin: undefined }, body: "tiny" })).status, 403);
  assert.equal((await request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: mutation, body: Buffer.alloc(9) })).status, 413);
  assert.equal((await request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: mutation, body: "tiny" })).status, 202); assert.equal(calls.length, 1); assert.equal(calls[0].headers.authorization, "Bearer " + "a".repeat(40));
  assert.equal((await request("/api/document-library/tools", { method: "POST", headers: { authorization: "Bearer test-utility-token", "content-type": "application/json" }, body: '{"action":"catalog"}' })).status, 403);
  assert.equal((await request("/api/document-library/documents/11111111-1111-4111-8111-111111111111/content?version_id=22222222-2222-4222-8222-222222222222")).status, 401);
  const publicConfig = await (await request("/api/manual/config")).text(); assert.doesNotMatch(publicConfig, /aaaaa|ttttt|document-library.*127\.0\.0\.1|csrfToken/);
  assert.match(await (await request("/dashboard", { headers })).text(), /document-library/);
  const policyRoute = "/api/admin/document-library/policy", policyHeaders = { ...mutation, "content-type": "application/json" };
  assert.deepEqual(await (await request(policyRoute, { headers })).json(), { ok: true, enabled: false });
  // Existing orchestrator API retains its current scope; legacy partial saves
  // and the new bounded library save both preserve all unrelated settings.
  const oldSave = await request("/api/orchestrator/config", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ tools: { calculator: false }, default_timezone: "UTC", image_data_url_max_chars: 987654, image_max_resolution_px: 2048, documents: { max_count: 7 } }) });
  assert.equal(oldSave.status, 200); const original = (await oldSave.json()).config;
  for (const enabled of [true, false, true]) {
    const result = await request(policyRoute, { method: "POST", headers: policyHeaders, body: JSON.stringify({ enabled }) });
    assert.equal(result.status, 200); assert.deepEqual(await result.json(), { ok: true, enabled });
    const expected = { ...original, features: { ...original.features, document_library: enabled } };
    for (const directory of ["data", "public"]) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, directory, "orchestrator-config.json"), "utf8")), expected);
  }
  const legacyPartial = await request("/api/orchestrator/config", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: '{"tools":{"time":false}}' });
  assert.equal(legacyPartial.status, 200); assert.equal((await legacyPartial.json()).config.features.document_library, true);
  const legacyBody = '{"features":{"document_library":false}}';
  for (const changes of [{ origin: undefined }, { "x-csrf-token": undefined }, { origin: "https://evil.invalid" }]) {
    const h = { ...policyHeaders, ...changes }; for (const key of Object.keys(h)) if (h[key] === undefined) delete h[key];
    assert.equal((await request("/api/orchestrator/config", { method: "POST", headers: h, body: legacyBody })).status, 403);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, "data", "orchestrator-config.json"))).features.document_library, true);
  }
  assert.equal((await request("/api/orchestrator/config", { method: "POST", headers: policyHeaders, body: ' '.repeat(16384) + legacyBody })).status, 413);
  assert.equal((await request("/api/orchestrator/config", { method: "POST", headers: policyHeaders, body: legacyBody })).status, 200);
  assert.equal((await request(policyRoute, { method: "POST", headers: policyHeaders, body: '{"enabled":true}' })).status, 200);
  const policyFile = path.join(root, "data", "orchestrator-config.json"), saved = fs.readFileSync(policyFile, "utf8");
  fs.writeFileSync(policyFile, '{"features":{"document_library":"true"}}');
  for (const method of ["GET", "POST"]) {
    const result = await request(policyRoute, { method, headers: policyHeaders, ...(method === "POST" ? { body: '{"enabled":false}' } : {}) });
    assert.equal(result.status, 503); assert.doesNotMatch(await result.text(), /must be boolean|features/);
  }
  assert.equal(fs.readFileSync(policyFile, "utf8"), '{"features":{"document_library":"true"}}'); fs.writeFileSync(policyFile, saved);
  // Atomic publication failure invalidates stale enabled policy, not success.
  const published = path.join(root, "public", "orchestrator-config.json"); fs.rmSync(path.join(root, "public"), { recursive: true }); fs.writeFileSync(path.join(root, "public"), "blocked");
  assert.equal((await request(policyRoute, { method: "POST", headers: policyHeaders, body: '{"enabled":false}' })).status, 503);
  assert.equal(fs.existsSync(published), false); assert.equal(JSON.parse(fs.readFileSync(policyFile, "utf8")).features.document_library, false);
  assert.equal(calls.length, 1);
  await request("/logout", { headers }); assert.equal((await request("/api/admin/document-library/csrf", { headers })).status, 401);
  assert.equal((await request(policyRoute, { method: "POST", headers: policyHeaders, body: '{"enabled":true}' })).status, 401);
  assert.equal((await request("/api/admin/document-library/documents?filename=a.txt", { method: "POST", headers: mutation, body: "tiny" })).status, 401); assert.equal(calls.length, 1);
});
