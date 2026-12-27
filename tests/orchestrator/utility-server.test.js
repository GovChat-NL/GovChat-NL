"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const cp = require("node:child_process");
const crypto = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

// Synthetic LibreChat refresh cookie, signed with a test-only secret.
const REFRESH_SECRET = "synthetic-refresh-secret";
function userCookie(id, secret = REFRESH_SECRET) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ id, exp: Math.floor(Date.now() / 1000) + 300 })}`;
  return "refreshToken=" + unsigned + "." + crypto.createHmac("sha256", secret).update(unsigned).digest("base64url");
}

async function startServer(t, { token = "utility-test-token", legacy = { image_data_url_max_chars: 700000, image_max_resolution_px: 2048 }, seed = () => {}, env = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-utility-server-"));
  const data = path.join(root, "data");
  const publish = path.join(root, "publish");
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, "orchestrator-config.json"), JSON.stringify(legacy));
  seed(data);
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(serverPath)});`], {
    env: { ...process.env, PORT: String(port), ADMIN_PASSWORD: "test-password", DATA_DIR: data, PUBLISH_DIR: publish, CRAWLER_INTERNAL_TOKEN: token, N8N_WEBHOOK_TOKEN: "", N8N_ORCHESTRATOR_ENABLE_NOS_NEWS: "false", N8N_ORCHESTRATOR_DEFAULT_TIMEZONE: "Europe/Amsterdam", IMAGE_JOBS_ENABLED: "false", JWT_REFRESH_SECRET: REFRESH_SECRET, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => logs += chunk);
  child.stderr.on("data", (chunk) => logs += chunk);
  t.after(async () => {
    if (child.exitCode === null) {
      const exit = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await exit;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  // A busy CI runner can need more than a few seconds to start the server;
  // wait up to 30 seconds, and stop at once when the server has exited.
  for (let i = 0; i < 1000; i++) {
    if (child.exitCode !== null) assert.fail(`Server exited: ${logs}`);
    try { await fetch(base + "/login"); ready = true; break; } catch { await delay(30); }
  }
  assert.equal(ready, true, logs);
  const login = await fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "test-password" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const policy = () => JSON.parse(fs.readFileSync(path.join(publish, "orchestrator-config.json")));
  const request = async (route, body, headers = {}) => {
    const result = await fetch(base + route, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: result.status, body: await result.json() };
  };
  return { base, data, publish, cookie, policy, request, logs: () => logs };
}

test('PR13 publication keeps policy and app config but never publishes code or private feedback', async (t) => {
  const server = await startServer(t);
  // The real image mounts overlay/defaults next to server.js. Seed the same
  // documents here without writing into the read-only source checkout. Manual HTML is private.
  for (const file of ['apps.json', 'help-content.json']) {
    fs.copyFileSync(path.resolve(__dirname, '../../overlay/defaults', file), path.join(server.data, file));
  }
  // publishAll also runs on the periodic refresh, after policy-only startup.
  await delay(15100);
  assert.ok(server.policy().tools);
  for (const file of ['apps.json', 'manual-config.json', 'beleidskompas-config.json']) {
    assert.ok(fs.existsSync(path.join(server.publish, file)), `Missing public config: ${file}`);
  }
  for (const file of ['loader.js', 'custom.css', 'help-content.json', 'beleidskompas-feedback.json']) {
    assert.equal(fs.existsSync(path.join(server.publish, file)), false);
  }
  const feedback = { rating: 'up', comment: 'Test feedback', step_id: 'stap1', user_id: 'must-not-be-stored', conversation_id: 'private' };
  // Feedback needs a signed-in chat user; anonymous, forged or cross-site requests are refused.
  assert.equal((await server.request('/api/beleidskompas-feedback', feedback)).status, 401);
  assert.equal((await server.request('/api/beleidskompas-feedback', feedback, { cookie: userCookie('alice', 'wrong-secret') })).status, 401);
  assert.equal((await server.request('/api/beleidskompas-feedback', feedback, { cookie: userCookie('alice'), origin: 'https://elders.example' })).status, 403);
  assert.equal((await server.request('/api/beleidskompas-feedback', { rating: 'invalid' }, { cookie: userCookie('alice') })).status, 400);
  assert.equal((await server.request('/api/beleidskompas-feedback', feedback, { cookie: userCookie('alice') })).status, 201);
  const stored = JSON.parse(fs.readFileSync(path.join(server.data, 'beleidskompas-feedback.json')));
  assert.deepEqual(Object.keys(stored.items[0]).sort(), ['comment', 'created_at', 'id', 'rating', 'step_id']);
  const unauthorized = await fetch(server.base + '/api/beleidskompas-feedback', { redirect: 'manual' });
  assert.ok([302, 401, 403].includes(unauthorized.status));
  const authorized = await fetch(server.base + '/api/beleidskompas-feedback', { headers: { cookie: server.cookie } });
  assert.equal(authorized.status, 200);
  assert.equal((await authorized.json()).totals.total, 1);
  assert.equal(fs.existsSync(path.join(server.publish, 'beleidskompas-feedback.json')), false);
});

test("real server: startup publishes normalized env/legacy config; authenticated partial saves publish full policy", async (t) => {
  const server = await startServer(t);
  const before = server.policy();
  assert.equal(before.tools.nos_news, false);
  assert.equal(before.tools.calculator, true);
  assert.equal(before.default_timezone, "Europe/Amsterdam");
  assert.equal(before.image_data_url_max_chars, 700000);
  // Exercise the delayed publishAll path while private storage is still legacy/image-only.
  await delay(15100);
  assert.deepEqual(server.policy(), before);
  let result = await server.request("/api/orchestrator/config", { tools: { time: false } }, { cookie: server.cookie });
  assert.equal(result.status, 200);
  assert.deepEqual(server.policy(), result.body.config);
  assert.equal(result.body.config.tools.nos_news, false);
  assert.equal(result.body.config.image_max_resolution_px, 2048);
  result = await server.request("/api/orchestrator/config", { default_timezone: "UTC" }, { cookie: server.cookie });
  assert.equal(result.body.config.tools.time, false);
  assert.equal(server.policy().default_timezone, "UTC");
  assert.deepEqual(fs.readdirSync(server.publish).filter((file) => file.startsWith("orchestrator-config")), ["orchestrator-config.json"]);
  const original = server.policy();
  for (const body of [{ tools: { time: "false" } }, { default_timezone: "Invalid/Timezone" }, { tools: [] }]) {
    assert.equal((await server.request("/api/orchestrator/config", body, { cookie: server.cookie })).status, 400);
    assert.deepEqual(server.policy(), original);
  }
});

test("real route: internal auth, dynamic disabled gate, unsupported calculator and stable input errors", async (t) => {
  const server = await startServer(t);
  const auth = { authorization: "Bearer utility-test-token" };
  assert.equal((await server.request("/api/orchestrator/tools/time", {})).status, 401);
  assert.equal((await server.request("/api/orchestrator/tools/time", {}, { cookie: server.cookie })).status, 401);
  assert.equal((await server.request("/api/orchestrator/tools/calculator", {}, auth)).body.error.code, "UNKNOWN_TOOL");
  assert.equal((await server.request("/api/orchestrator/tools/nos_news", { action: "headlines" }, auth)).body.error.code, "TOOL_DISABLED");
  const converted = await server.request("/api/orchestrator/tools/time", { action: "convert", datetime: "2026-03-29T01:30:00Z", target_timezone: "Europe/Amsterdam" }, auth);
  assert.equal(converted.body.datetime, "2026-03-29T03:30:00+02:00");
  assert.equal(converted.body.ok, true);
  assert.equal((await server.request("/api/orchestrator/tools/time", {}, { "x-govchat-token": "utility-test-token" })).status, 200);
  assert.equal((await server.request("/api/orchestrator/tools/time", null, auth)).body.error.code, "INVALID_INPUT");
  await server.request("/api/orchestrator/config", { tools: { time: false } }, { cookie: server.cookie });
  assert.equal((await server.request("/api/orchestrator/tools/time", {}, auth)).body.error.code, "TOOL_DISABLED");
  const bad = await fetch(server.base + "/api/orchestrator/tools/time", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "{" });
  assert.equal((await bad.json()).error.code, "INVALID_JSON");
  const large = await server.request("/api/orchestrator/tools/time", { query: "x".repeat(17000) }, auth);
  assert.equal(large.status, 413);
  assert.equal(large.body.error.code, "INPUT_TOO_LARGE");
  fs.writeFileSync(path.join(server.data, "orchestrator-config.json"), "{broken");
  const corrupt = await server.request("/api/orchestrator/tools/time", {}, auth);
  assert.equal(corrupt.status, 503);
  assert.equal(corrupt.body.error.code, "CONFIG_UNAVAILABLE");
});

test("real route rejects every utility call when internal token is not configured", async (t) => {
  const server = await startServer(t, { token: "" });
  const result = await server.request("/api/orchestrator/tools/time", {}, { authorization: "Bearer guessed" });
  assert.equal(result.status, 503);
  assert.equal(result.body.error.code, "AUTH_NOT_CONFIGURED");
});

test("admin saves document limits into the live publication and the next document turn consumes them", async (t) => {
  const server = await startServer(t);
  const { normalizeDocumentContext } = require("../../scripts/n8n-document-context");
  const { createTextPdf } = require("../fixtures/document-pdf");
  const input = { body: { messages: [{ role: "user", content: [{ type: "file", file: {
    filename: "synthetic-policy.pdf", file_data: "data:application/pdf;base64," + createTextPdf().toString("base64"),
  } }] }] } };
  const env = { N8N_ORCHESTRATOR_POLICY_FILE: path.join(server.publish, "orchestrator-config.json") };
  const text = "A".repeat(214790);
  const run = async () => (await normalizeDocumentContext(input, env, async () => text))[0].json;
  assert.equal((await run()).documentContext.status, "ok");
  const before = server.policy();
  const saved = await server.request("/api/orchestrator/config", { documents: { max_chars: 120000 } }, { cookie: server.cookie });
  assert.equal(saved.status, 200);
  assert.equal((await run()).documentContext.code, "TEXT_TOO_LARGE");
  assert.deepEqual(server.policy().tools, before.tools);
  assert.equal(server.policy().image_data_url_max_chars, before.image_data_url_max_chars);
  assert.equal((await server.request("/api/orchestrator/config", { documents: { max_chars: 4000001 } }, { cookie: server.cookie })).status, 400);
  assert.equal(server.policy().documents.max_chars, 120000);
  await server.request("/api/orchestrator/config", { documents: { max_chars: 2000000 } }, { cookie: server.cookie });
  assert.equal((await run()).documentContext.status, "ok");
  const page = await fetch(server.base + "/orchestrator-editor", { headers: { cookie: server.cookie } });
  const html = await page.text();
  for (const id of ["documentMaxChars", "documentMaxBytes", "documentMaxCount", "documentTimeoutMs"]) assert.ok(html.includes(`id="${id}"`));
});

test("full server keeps prompt out of public API, HTML seeds, publications and logs", async t => {
  const server = await startServer(t);
  const prompt = "PRIVATE-CANARY\n</script><img src=x onerror=alert(1)>\n${notExecuted()}";
  const headers = { cookie: server.cookie, "content-type": "application/json", origin: server.base, "sec-fetch-site": "same-origin" };
  const saved = await fetch(server.base + "/api/orchestrator/prompt", { method: "POST", headers, body: JSON.stringify({ prompt }) });
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get("cache-control"), "no-store");
  assert.equal((await saved.json()).prompt, prompt);
  const internal = await fetch(server.base + "/api/internal/orchestrator/prompt", { headers: { authorization: "Bearer utility-test-token" } });
  // The model-facing copy also gets the pointer to the Vertaler, which is on by default.
  // The apps that are on by default (Vertaler, Vergelijken) each add their pointer.
  const { VERTALER_HINT, VERGELIJKEN_HINT } = require("../../services/admin-overlay/admin/lib/orchestrator-app-hints");
  assert.equal((await internal.json()).prompt, `${prompt}\n\n${VERTALER_HINT}\n\n${VERGELIJKEN_HINT}`);
  for (const route of ["/api/config/orchestrator", "/orchestrator-editor"]) {
    const response = await fetch(server.base + route, { headers: { cookie: server.cookie } });
    assert.ok(!(await response.text()).includes("PRIVATE-CANARY"));
  }
  for (const file of fs.readdirSync(server.publish)) {
    const target = path.join(server.publish, file);
    if (fs.statSync(target).isFile()) assert.ok(!fs.readFileSync(target, "utf8").includes("PRIVATE-CANARY"));
  }
  assert.ok(!server.logs().includes("PRIVATE-CANARY"));
  for (const body of ["{", JSON.stringify({ prompt: "x".repeat(210000) })]) {
    const response = await fetch(server.base + "/api/orchestrator/prompt", { method: "POST", headers, body });
    assert.ok([400, 413].includes(response.status));
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("startup with corrupt stored config invalidates an obsolete published policy and exits closed", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-invalid-policy-"));
  try {
    const data = path.join(root, "data");
    const publish = path.join(root, "publish");
    fs.mkdirSync(data);
    fs.mkdirSync(publish);
    fs.writeFileSync(path.join(data, "orchestrator-config.json"), "{broken");
    fs.writeFileSync(path.join(publish, "orchestrator-config.json"), JSON.stringify({ tools: { calculator: true } }));
    const result = cp.spawnSync(process.execPath, [path.resolve(__dirname, "../../services/admin-overlay/admin/server.js")], { env: { ...process.env, DATA_DIR: data, PUBLISH_DIR: publish, PORT: "0" }, timeout: 5000, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.equal(result.signal, null);
    assert.equal(fs.existsSync(path.join(publish, "orchestrator-config.json")), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('image normalization never exceeds the configured limits, whatever the caller asks', async (t) => {
  const server = await startServer(t, { legacy: { image_data_url_max_chars: 700000, image_max_resolution_px: 600 } });
  // Locally the admin's own node_modules are used; in the regression image sharp comes from NODE_PATH.
  const local = path.resolve(__dirname, '../../services/admin-overlay/admin/node_modules/sharp');
  const sharp = require(fs.existsSync(local) ? local : 'sharp');
  const png = await sharp({ create: { width: 1600, height: 800, channels: 3, background: { r: 20, g: 90, b: 160 } } }).png().toBuffer();
  const image_data_url = `data:image/png;base64,${png.toString('base64')}`;
  const size = async (body) => {
    const result = await server.request('/api/config/orchestrator/normalize-image', { image_data_url, ...body });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const meta = await sharp(Buffer.from(result.body.image_data_url.split(',')[1], 'base64')).metadata();
    return Math.max(meta.width, meta.height);
  };
  assert.equal(await size({}), 600);
  assert.equal(await size({ max_resolution_px: 100000, max_chars: 99999999 }), 600);
  assert.equal(await size({ max_resolution_px: 'veel' }), 600);
  assert.equal(await size({ max_resolution_px: 512 }), 512);
});

test('published Beleidskompas configuration holds page texts only, never a token', async (t) => {
  const secret = 'beleidskompas-webhook-token-must-stay-private';
  const stored = 'token-saved-by-an-earlier-version';
  const flow = {
    title: 'Beleidskompas', webhook_token: stored, orchestrator_workflow_id: 'private-workflow', orchestrator_webhook_path: 'private-path',
    steps: [{ id: 'stap1', title: 'Eerste stap', description: 'Korte uitleg', prompt: 'Infotekst', workflow_id: 'private-step', webhook_path: 'private-step-path', doc_tags: ['intern'], substeps: [{ id: '1.1', title: 'Vraag', description: 'Verdieping' }] }],
  };
  const server = await startServer(t, {
    env: { N8N_WEBHOOK_TOKEN: secret },
    // State written by a version that still kept the token in the flow.
    seed: (data) => fs.writeFileSync(path.join(data, 'beleidskompas-state.json'), JSON.stringify({ draft: flow, live: flow, versions: [{ id: 'v1', snapshot: flow }], live_version_id: 'v1' })),
  });
  await delay(15100);
  const file = path.join(server.publish, 'beleidskompas-config.json');
  const published = fs.readFileSync(file, 'utf8');
  for (const forbidden of [secret, stored, 'webhook_token', 'private-workflow', 'private-path', 'private-step', 'doc_tags', 'rag']) {
    assert.equal(published.includes(forbidden), false, `Published configuration contains ${forbidden}`);
  }
  assert.deepEqual(JSON.parse(published).steps, [{ id: 'stap1', title: 'Eerste stap', description: 'Korte uitleg', prompt: 'Infotekst', substeps: [{ id: '1.1', title: 'Vraag', description: 'Verdieping' }] }]);
  // Publishing from the admin panel uses the same projection, and the admin API no longer returns a token.
  const headers = { cookie: server.cookie };
  assert.equal((await server.request('/api/beleidskompas/publish', { note: 'test' }, headers)).status, 200);
  assert.equal(fs.readFileSync(file, 'utf8').includes('token'), false);
  const state = await (await fetch(server.base + '/api/beleidskompas/state', { headers })).text();
  for (const forbidden of [secret, stored, 'webhook_token"']) assert.equal(state.includes(forbidden), false);
});

test("configuration API sends no CORS header unless one origin is configured, and never for feedback", async (t) => {
  const closed = await startServer(t);
  const plain = await fetch(closed.base + "/api/config/orchestrator");
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get("access-control-allow-origin"), null);
  const feedback = await fetch(closed.base + "/api/beleidskompas-feedback", { method: "OPTIONS", headers: { origin: "https://elders.example" } });
  assert.equal(feedback.headers.get("access-control-allow-origin"), null);

  const open = await startServer(t, { env: { CORS_ORIGIN: "https://chat.example" } });
  const allowed = await fetch(open.base + "/api/config/orchestrator", { headers: { origin: "https://chat.example" } });
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://chat.example");
  assert.doesNotMatch(allowed.headers.get("access-control-allow-methods"), /POST/);
  const openFeedback = await fetch(open.base + "/api/beleidskompas-feedback", { method: "OPTIONS", headers: { origin: "https://chat.example" } });
  assert.equal(openFeedback.headers.get("access-control-allow-origin"), null);
});

test("one signed-in user can send a limited number of feedback ratings per hour", async (t) => {
  const server = await startServer(t);
  const body = { rating: "down", step_id: "stap1" };
  for (let i = 0; i < 30; i++) {
    assert.equal((await server.request("/api/beleidskompas-feedback", body, { cookie: userCookie("bob") })).status, 201);
  }
  assert.equal((await server.request("/api/beleidskompas-feedback", body, { cookie: userCookie("bob") })).status, 429);
  assert.equal((await server.request("/api/beleidskompas-feedback", body, { cookie: userCookie("carol") })).status, 201);
});
