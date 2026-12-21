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
const fixture = require("./template-fixture");
const presentations = require("./presentation-fixture");
const workbooks = require("./workbook-fixture");

const TOKEN = "office-test-token";
const REFRESH_SECRET = "office-test-refresh-secret";
const ALICE = "64a1b2c3d4e5f60718293a4b";
const BOB = "64a1b2c3d4e5f60718293a4c";

function refreshCookie(userId, { secret = REFRESH_SECRET, expiresIn = 600 } = {}) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${part({ alg: "HS256", typ: "JWT" })}.${part({ id: userId, exp: Math.floor(Date.now() / 1000) + expiresIn })}`;
  return `refreshToken=${input}.${crypto.createHmac("sha256", secret).update(input).digest("base64url")}`;
}

// Login via OpenID with OPENID_REUSE_TOKENS=true: refreshToken holds the identity
// provider's token and the user is in openid_user_id, bound to that token (LibreChat v0.8.8+).
function openIdCookie(userId, { secret = REFRESH_SECRET, refresh = "idp-refresh-token", bindTo = refresh, provider = "openid" } = {}) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { id: userId, exp: Math.floor(Date.now() / 1000) + 600 };
  if (bindTo !== null) claims.refreshTokenHash = crypto.createHash("sha256").update(bindTo).digest("base64url");
  const input = `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}`;
  const marker = `${input}.${crypto.createHmac("sha256", secret).update(input).digest("base64url")}`;
  return `refreshToken=${refresh}; token_provider=${provider}; openid_user_id=${marker}`;
}

async function startServer(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-office-server-"));
  const data = path.join(root, "data");
  const publish = path.join(root, "publish");
  fs.mkdirSync(data);
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const child = cp.spawn(process.execPath, ["-e", `globalThis.fetch=async()=>{throw new Error('TEST: unexpected outbound request')}; require(${JSON.stringify(path.join(fixture.admin, "server.js"))});`], {
    env: { ...process.env, PORT: String(port), ADMIN_PASSWORD: "test-password", DATA_DIR: data, PUBLISH_DIR: publish, CRAWLER_INTERNAL_TOKEN: TOKEN,
      N8N_WEBHOOK_TOKEN: "", JWT_REFRESH_SECRET: REFRESH_SECRET, IMAGE_JOBS_ENABLED: "false", ...env },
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
  // Up to about 15 seconds: a busy CI runner can need more than 3 to start.
  for (let i = 0; i < 500 && !ready; i++) {
    if (child.exitCode !== null) assert.fail(`Server exited: ${logs}`);
    try { await fetch(base + "/login"); ready = true; } catch { await delay(30); }
  }
  assert.equal(ready, true, logs);
  const login = await fetch(base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "test-password" }) });
  const admin = login.headers.get("set-cookie").split(";")[0];
  const tool = async (body, headers = { authorization: `Bearer ${TOKEN}` }) => {
    const response = await fetch(base + "/api/office/tools/word", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const call = async (method, route, { body, headers = {}, cookie = admin } = {}) => {
    const response = await fetch(base + route, { method, redirect: "manual", headers: { ...(cookie ? { cookie } : {}), ...headers }, body });
    const text = Buffer.from(await response.arrayBuffer());
    let json = null;
    try { json = JSON.parse(text.toString()); } catch { /* binary */ }
    return { status: response.status, headers: response.headers, buffer: text, json };
  };
  const json = (method, route, value, options = {}) => call(method, route, { ...options, body: JSON.stringify(value), headers: { "content-type": "application/json", ...(options.headers || {}) } });
  return { base, data, publish, tool, call, json, logs: () => logs };
}

const create = (userId, extra = {}) => ({ userId, request: { action: "create", title: "Memo laadpalen", markdown: "## Aanleiding\nVertrouwelijke tekst", ...extra } });

test("the tool needs the service token and a user id from the workflow, never from the model", async (t) => {
  const server = await startServer(t);
  assert.equal((await server.tool(create(ALICE), {})).status, 401);
  assert.equal((await server.tool(create(ALICE), { authorization: "Bearer wrong" })).body.error.code, "UNAUTHORIZED");
  assert.equal((await server.tool({ request: create(ALICE).request })).body.error.code, "USER_REQUIRED");
  assert.equal((await server.tool({ userId: "../../etc", request: {} })).body.error.code, "USER_REQUIRED");
  // A user id smuggled into the model's own arguments is refused, not honoured.
  assert.equal((await server.tool(create(ALICE, { userId: BOB }))).body.error.code, "INVALID_INPUT");
  const big = await fetch(server.base + "/api/office/tools/word", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(create(ALICE, { markdown: "x".repeat(600000) })) });
  assert.equal(big.status, 413);
  const ok = await server.tool(create(ALICE));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
});

test("only the requesting user can download the file, as an attachment", async (t) => {
  const server = await startServer(t);
  const { body } = await server.tool(create(ALICE));
  const route = body.file.download_url.replace("/govchat-api/", "/api/");
  const own = await server.call("GET", route, { cookie: refreshCookie(ALICE) });
  assert.equal(own.status, 200);
  assert.equal(own.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.match(own.headers.get("content-disposition"), /^attachment; filename="Memo-laadpalen\.docx"/);
  assert.equal(own.headers.get("x-content-type-options"), "nosniff");
  assert.match(own.headers.get("cache-control"), /no-store/);
  assert.match(fixture.documentText(own.buffer).body, /Vertrouwelijke tekst/);
  // The file name in the path is cosmetic; the id decides.
  assert.equal((await server.call("GET", route.replace(/\/[^/]+$/, ""), { cookie: refreshCookie(ALICE) })).status, 200);
  for (const cookie of [refreshCookie(BOB), null, refreshCookie(ALICE, { secret: "other-secret" }), refreshCookie(ALICE, { expiresIn: -10 }), "refreshToken=garbage"]) {
    const denied = await server.call("GET", route, { cookie });
    assert.equal(denied.status, 404);
    assert.doesNotMatch(denied.buffer.toString(), /Vertrouwelijke/);
  }
  // OpenID login with reused tokens: the signed marker identifies the owner.
  assert.equal((await server.call("GET", route, { cookie: openIdCookie(ALICE) })).status, 200);
  assert.equal((await server.call("GET", route + "?view=preview", { cookie: openIdCookie(ALICE) })).status, 200);
  assert.equal((await server.call("GET", route, { cookie: openIdCookie(ALICE, { bindTo: null }) })).status, 200);
  for (const cookie of [openIdCookie(BOB), openIdCookie(ALICE, { secret: "other-secret" }), openIdCookie(ALICE, { bindTo: "another-session" }),
    openIdCookie(ALICE, { provider: "librechat" })]) {
    assert.equal((await server.call("GET", route, { cookie })).status, 404);
  }
  // The read-only view in the chat: same owner check, escaped text, no scripts, nothing loaded.
  const html = await server.call("GET", route + "?view=preview", { cookie: refreshCookie(ALICE) });
  assert.equal(html.status, 200);
  assert.match(html.headers.get("content-type"), /^text\/html/);
  assert.match(html.headers.get("content-security-policy"), /default-src 'none'.*frame-ancestors 'self'.*sandbox/);
  assert.match(html.buffer.toString(), /<h1>Memo laadpalen<\/h1>[\s\S]*<h3>Aanleiding<\/h3>\s*<p>Vertrouwelijke tekst<\/p>/);
  assert.equal((await server.call("GET", route + "?view=preview", { cookie: refreshCookie(BOB) })).status, 404);
  // An administrator session is not a user session: admins cannot read users' documents.
  assert.equal((await server.call("GET", route)).status, 404);
  assert.equal((await server.call("GET", "/api/office/files/" + "0".repeat(32), { cookie: refreshCookie(ALICE) })).status, 404);
  // Document text is not written to the log.
  assert.doesNotMatch(server.logs(), /Vertrouwelijke|Memo laadpalen/);
});

test("administration needs an admin session and same-origin writes", async (t) => {
  const server = await startServer(t);
  for (const [method, route] of [["GET", "/api/office/config"], ["POST", "/api/office/config"], ["DELETE", "/api/office/config"], ["POST", "/api/office/templates?type=word&filename=a.docx"],
    ["DELETE", "/api/office/templates/abc"], ["GET", "/api/office/templates/abc/preview"], ["GET", "/api/office/preview/word"]]) {
    assert.equal((await server.call(method, route, { cookie: null })).status, 401, `${method} ${route}`);
    assert.equal((await server.call(method, route, { cookie: refreshCookie(ALICE) })).status, 401, `${method} ${route} as chat user`);
  }
  assert.ok([301, 302].includes((await server.call("GET", "/office-editor", { cookie: null })).status));
  const page = await server.call("GET", "/office-editor");
  assert.equal(page.status, 200);
  assert.match(page.buffer.toString(), /Word-sjablonen/);
  // De pagina laadt een eigen scriptbestand dat labels aan velden koppelt; de CSP moet dat toelaten.
  const scripts = [...page.buffer.toString().matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]);
  assert.ok(scripts.some(src => src.endsWith("form-labels.js")), "form-labels.js wordt geladen");
  assert.match(page.headers.get("content-security-policy"), /script-src 'self' 'unsafe-inline'/);
  assert.match(page.buffer.toString(), /\{\{inhoud\}\}/);
  assert.equal((await server.json("POST", "/api/office/config", { word: { enabled: false } }, { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await server.json("POST", "/api/office/config", { word: { enabled: false } }, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal((await server.call("GET", "/api/office/config")).json.settings.word.enabled, true);
});

test("settings: environment default, admin override, publication for n8n and reset", async (t) => {
  const server = await startServer(t, { GOVCHAT_OFFICE_WORD_TEMPLATE_MODE: "required", GOVCHAT_OFFICE_FILE_TTL_HOURS: "12" });
  const policy = () => JSON.parse(fs.readFileSync(path.join(server.publish, "office-config.json")));
  // Published before the first request, so n8n has a policy as soon as the admin is up.
  assert.deepEqual(policy(), { schemaVersion: 1, word: { enabled: true, edit_enabled: true }, powerpoint: { enabled: true, edit_enabled: true }, excel: { enabled: true, edit_enabled: true } });
  const initial = (await server.call("GET", "/api/office/config")).json;
  assert.deepEqual(initial.settings.word, { enabled: true, template_mode: "required", edit_enabled: true });
  assert.equal(initial.settings.sources.word.template_mode, "env");
  assert.equal((await server.tool(create(ALICE))).body.error.code, "TEMPLATE_REQUIRED_UNAVAILABLE");
  const saved = await server.json("POST", "/api/office/config", { word: { template_mode: "optional", enabled: false }, file_ttl_hours: 3 });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.settings.sources, { file_ttl_hours: "admin", watermark_default: "default", watermark_text: "default", word: { enabled: "admin", template_mode: "admin", edit_enabled: "default" }, powerpoint: { enabled: "default", template_mode: "default", edit_enabled: "default" }, excel: { enabled: "default", template_mode: "default", edit_enabled: "default" } });
  assert.equal(policy().word.enabled, false);
  assert.equal((await server.tool(create(ALICE))).body.error.code, "TOOL_DISABLED");
  assert.equal((await server.json("POST", "/api/office/config", { word: { template_mode: "soms" } })).status, 400);
  assert.equal((await server.call("POST", "/api/office/config", { body: "word=1", headers: { "content-type": "text/plain" } })).status, 415);
  const reset = await server.call("DELETE", "/api/office/config");
  assert.deepEqual(reset.json.settings.word, { enabled: true, template_mode: "required", edit_enabled: true });
  assert.equal(reset.json.settings.file_ttl_hours, 12);
  assert.equal(policy().word.enabled, true);
});

test("templates: upload, refusal of unsafe files, edit, preview, use by the tool and removal", async (t) => {
  const server = await startServer(t);
  const upload = (buffer, filename, type = "word") => server.call("POST", `/api/office/templates?type=${type}&filename=${encodeURIComponent(filename)}`, { body: buffer, headers: { "content-type": "application/octet-stream" } });
  const template = await fixture.houseStyleTemplate();
  assert.equal((await upload(fixture.withMacros(template), "macro.docx")).json.error.code, "TEMPLATE_MACROS");
  assert.equal((await upload(fixture.withExternal(template, "image", "https://tracker.example/p.png"), "extern.docx")).json.error.code, "TEMPLATE_EXTERNAL_REFERENCE");
  assert.equal((await upload(template, "sjabloon.docm")).json.error.code, "TEMPLATE_EXTENSION");
  assert.equal((await upload(template, "sjabloon.docx", "visio")).status, 400);
  assert.equal((await upload(Buffer.from("x"), "leeg.docx")).json.error.code, "TEMPLATE_NOT_WORD");
  assert.equal((await upload(Buffer.alloc(11 * 1024 * 1024), "groot.docx")).status, 413);
  assert.equal((await server.call("GET", "/api/office/config")).json.templates.length, 0);

  const created = await upload(fixture.asDotx(template), "Memo <huisstijl>.dotx");
  assert.equal(created.status, 201);
  const [stored] = created.json.templates;
  assert.equal(stored.name, "Memo huisstijl");
  assert.deepEqual(stored.fields, ["afdeling"]);
  assert.equal(Object.hasOwn(stored, "styles"), false);
  assert.equal((await upload(template, "Memo huisstijl.docx")).json.templates[1].name, "Memo huisstijl (2)");

  const edited = await server.json("PATCH", `/api/office/templates/${stored.id}`, { name: "Memo", description: "Voor memo's", is_default: true });
  assert.equal(edited.json.templates[0].is_default, true);
  assert.equal((await server.json("PATCH", `/api/office/templates/${stored.id}`, { filename: "x" })).status, 400);
  assert.equal((await server.json("PATCH", "/api/office/templates/../../etc", {})).status, 404);

  const preview = await server.call("GET", `/api/office/templates/${stored.id}/preview`);
  assert.equal(preview.status, 200);
  assert.match(fixture.documentText(preview.buffer).all, /GEMEENTE VOORBEELDSTAD/);
  assert.match(fixture.documentText(preview.buffer).body, /Voorbeelddocument[\s\S]*\(afdeling\)/);
  assert.equal((await server.call("GET", "/api/office/preview/word")).status, 200);

  const made = await server.tool(create(ALICE, { fields: { afdeling: "Ruimte" } }));
  assert.equal(made.body.file.template, "Memo");
  const file = await server.call("GET", made.body.file.download_url.replace("/govchat-api/", "/api/"), { cookie: refreshCookie(ALICE) });
  assert.match(fixture.documentText(file.buffer).all, /GEMEENTE VOORBEELDSTAD/);
  assert.match(fixture.documentText(file.buffer).body, /Ruimte/);

  // PowerPoint templates go through the same routes, with their own inspection and file types.
  const deck = presentations.houseStylePresentation();
  assert.equal((await upload(deck, "huisstijl.docx", "powerpoint")).json.error.code, "TEMPLATE_EXTENSION");
  assert.equal((await upload(template, "huisstijl.pptx", "powerpoint")).json.error.code, "TEMPLATE_NOT_POWERPOINT");
  assert.equal((await upload(presentations.withMacros(deck), "macro.pptx", "powerpoint")).json.error.code, "TEMPLATE_MACROS");
  const slides = await upload(presentations.asPotx(deck), "Huisstijl dia's.potx", "powerpoint");
  assert.equal(slides.status, 201);
  const storedDeck = slides.json.templates.find((entry) => entry.type === "powerpoint");
  assert.deepEqual(storedDeck.fields, ["afdeling"]);
  const deckPreview = await server.call("GET", `/api/office/templates/${storedDeck.id}/preview`);
  assert.equal(deckPreview.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  assert.match(deckPreview.headers.get("content-disposition"), /voorbeeld-Huisstijl-dia-s\.pptx/);
  assert.ok(presentations.presentationSlides(deckPreview.buffer).slides.length >= 4);
  assert.equal((await server.call("GET", "/api/office/preview/powerpoint")).headers.get("content-type"), "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  const madeDeck = await fetch(server.base + "/api/office/tools/powerpoint", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ userId: ALICE, request: { action: "create", title: "Laadpalen", markdown: "## Plan\n- Punt", template: "Huisstijl dia's", fields: { afdeling: "Ruimte" } } }) }).then((response) => response.json());
  assert.match(madeDeck.file.download_url, /\.pptx$/);
  const deckPath = madeDeck.file.download_url.replace("/govchat-api/", "/api/");
  const deckFile = await server.call("GET", deckPath, { cookie: refreshCookie(ALICE) });
  assert.equal(deckFile.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  assert.equal(presentations.presentationSlides(deckFile.buffer).text("ppt/slideMasters/slideMaster1.xml").includes("Gemeente Voorbeeldstad · Ruimte"), true);
  const deckView = await server.call("GET", `${deckPath}?view=preview`, { cookie: refreshCookie(ALICE) });
  assert.match(deckView.headers.get("content-security-policy"), /sandbox/);
  assert.match(deckView.buffer.toString(), /Dia 2 van 2/);
  assert.equal((await server.call("GET", deckPath, { cookie: refreshCookie(BOB) })).status, 404);
  await server.call("DELETE", `/api/office/templates/${storedDeck.id}`);

  // Excel templates and workbooks go through the same routes.
  const book = workbooks.houseStyleWorkbook();
  assert.equal((await upload(book, "huisstijl.pptx", "excel")).json.error.code, "TEMPLATE_EXTENSION");
  assert.equal((await upload(deck, "huisstijl.xlsx", "excel")).json.error.code, "TEMPLATE_NOT_EXCEL");
  assert.equal((await upload(workbooks.withConnection(book), "verbinding.xlsx", "excel")).json.error.code, "TEMPLATE_EXTERNAL_REFERENCE");
  const sheets = await upload(workbooks.asXltx(book), "Huisstijl werkmap.xltx", "excel");
  assert.equal(sheets.status, 201);
  const storedBook = sheets.json.templates.find((entry) => entry.type === "excel");
  const bookPreview = await server.call("GET", `/api/office/templates/${storedBook.id}/preview`);
  assert.equal(bookPreview.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.deepEqual(workbooks.workbookSheets(bookPreview.buffer).sheets.map((sheet) => sheet.name), ["Voorblad", "Tabel", "Toelichting"]);
  assert.equal((await server.call("GET", "/api/office/preview/excel")).headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const excelTool = (request) => fetch(server.base + "/api/office/tools/excel", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ userId: ALICE, request }) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  const noTable = await excelTool({ action: "create", title: "Leeg", markdown: "Geen tabel." });
  assert.equal(noTable.status, 400);
  assert.equal(noTable.body.error.code, "INVALID_INPUT");
  const madeBook = (await excelTool({ action: "create", title: "Laadpalen", markdown: "## Cijfers\n| Wijk | Aantal |\n|---|---|\n| Noord | 27 |\n| Totaal | =SUM(B2:B2) |", template: "Huisstijl werkmap", fields: { afdeling: "Ruimte" } })).body;
  assert.match(madeBook.file.download_url, /\.xlsx$/);
  const bookPath = madeBook.file.download_url.replace("/govchat-api/", "/api/");
  const bookFile = await server.call("GET", bookPath, { cookie: refreshCookie(ALICE) });
  assert.equal(bookFile.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(workbooks.workbookSheets(bookFile.buffer).sheet("Cijfers").cells.B3.formula, "SUM(B2:B2)");
  assert.match((await server.call("GET", `${bookPath}?view=preview`, { cookie: refreshCookie(ALICE) })).buffer.toString(), /<td class="formula">=SUM\(B2:B2\)<\/td>/);
  assert.equal((await server.call("GET", bookPath, { cookie: refreshCookie(BOB) })).status, 404);
  await server.call("DELETE", `/api/office/templates/${storedBook.id}`);

  const removed = await server.call("DELETE", `/api/office/templates/${stored.id}`);
  assert.equal(removed.json.templates.length, 1);
  assert.deepEqual(fs.readdirSync(path.join(server.data, "office-templates")).filter((name) => name.endsWith(".docx")).length, 1);
  assert.equal((await server.tool(create(ALICE, { template: "Memo" }))).body.error.code, "TEMPLATE_NOT_FOUND");
});

test("callers are checked before their body is read, and a limit counts per user", async (t) => {
  const server = await startServer(t);
  // Too large and not valid: without the right token or session the answer is 401, not a complaint about the body.
  const tooLarge = Buffer.alloc(11 * 1024 * 1024, 0x20);
  const upload = await fetch(`${server.base}/api/office/templates?type=word&filename=groot.docx`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: tooLarge });
  assert.equal(upload.status, 401);
  const invalid = await fetch(`${server.base}/api/office/tools/word`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer verkeerd" }, body: "{geen json" });
  assert.equal(invalid.status, 401);

  // One user who keeps asking does not use up the room of another user.
  const file = `${server.base}/api/office/files/${"a".repeat(32)}/nota.docx`;
  const statuses = [];
  for (let i = 0; i < 125; i++) statuses.push((await fetch(file, { headers: { cookie: refreshCookie(ALICE) } })).status);
  assert.equal(statuses[0], 404);
  assert.equal(statuses.at(-1), 429);
  assert.equal((await fetch(file, { headers: { cookie: refreshCookie(BOB) } })).status, 404);
});

test("an uploaded file reaches the server only through the workflow, is changed for its owner and stays private", async (t) => {
  const server = await startServer(t);
  const word = require(fixture.admin + "/lib/office-word");
  const document = await word.renderPlain({ title: "Memo fietspaden", markdown: "## Aanleiding\nVertrouwelijke tekst over 2027." });
  const upload = (buffer, { type = "word", user = ALICE, filename = "Memo fietspaden.docx", headers = { authorization: `Bearer ${TOKEN}` } } = {}) => server.call("POST",
    `/api/office/uploads/${type}?user=${encodeURIComponent(user)}&filename=${encodeURIComponent(filename)}`, { body: buffer, cookie: null, headers: { "content-type": "application/octet-stream", ...headers } });
  // Only the service token opens this route: no browser session, no administrator, no chat user.
  assert.equal((await upload(document, { headers: {} })).status, 401);
  assert.equal((await upload(document, { headers: { authorization: "Bearer wrong" } })).status, 401);
  assert.equal((await server.call("POST", `/api/office/uploads/word?user=${ALICE}&filename=a.docx`, { body: document, headers: { "content-type": "application/octet-stream" } })).status, 401);
  assert.equal((await server.call("POST", `/api/office/uploads/word?user=${ALICE}&filename=a.docx`, { body: document, cookie: refreshCookie(ALICE), headers: { "content-type": "application/octet-stream" } })).status, 401);
  assert.equal((await upload(document, { user: "../../etc" })).json.error.code, "USER_REQUIRED");
  assert.equal((await upload(document, { type: "visio" })).status, 404);
  assert.equal((await upload(document, { type: "excel" })).json.error.code, "UPLOAD_UNREADABLE");
  assert.equal((await upload(fixture.withMacros(document))).json.error.code, "UPLOAD_MACROS");
  assert.equal((await upload(Buffer.alloc(11 * 1024 * 1024))).status, 413);
  assert.equal((await server.call("POST", `/api/office/uploads/word?user=${ALICE}&filename=a.docx`, { body: JSON.stringify({ a: 1 }), cookie: null, headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` } })).json.error.code, "FILE_REQUIRED");

  const stored = await upload(document, { filename: "../Memo <fietspaden>" });
  assert.equal(stored.status, 201);
  assert.equal(stored.json.file.name, ".._Memo _fietspaden_.docx");
  assert.match(stored.json.file.id, /^[a-f0-9]{32}$/);
  assert.equal((await upload(document, { filename: "../Memo <fietspaden>" })).json.file.id, stored.json.file.id);
  // The file is kept under the user's own folder, with nothing of the name in the path.
  assert.deepEqual(fs.readdirSync(path.join(server.data, "office-files")), [ALICE]);
  assert.ok(fs.readdirSync(path.join(server.data, "office-files", ALICE)).every((name) => /^[a-f0-9]{32}\.(json|bin|html)$/.test(name)));

  const inspect = await server.tool({ userId: ALICE, request: { action: "inspect", file: stored.json.file.id } });
  assert.equal(inspect.status, 200);
  assert.match(inspect.body.content, /Vertrouwelijke tekst over 2027\./);
  assert.equal((await server.tool({ userId: BOB, request: { action: "inspect", file: stored.json.file.id } })).body.error.code, "FILE_NOT_FOUND");
  assert.deepEqual((await server.tool({ userId: BOB, request: { action: "files" } })).body.files, []);
  const edited = await server.tool({ userId: ALICE, request: { action: "edit", file: stored.json.file.id, operations: [{ op: "replace_text", find: "2027", replace: "2028" }] } });
  assert.equal(edited.status, 200);
  const route = edited.body.file.download_url.replace("/govchat-api", "/api");
  const own = await server.call("GET", route, { cookie: refreshCookie(ALICE) });
  assert.equal(own.status, 200);
  assert.match(fixture.documentText(own.buffer).body, /Vertrouwelijke tekst over 2028\./);
  assert.equal((await server.call("GET", route, { cookie: refreshCookie(BOB) })).status, 404);
  assert.equal((await server.call("GET", route)).status, 404);
  const view = await server.call("GET", route + "?view=preview", { cookie: refreshCookie(ALICE) });
  assert.match(view.buffer.toString(), /Vertrouwelijke tekst over 2028\./);
  assert.match(view.headers.get("content-security-policy"), /default-src 'none'.*sandbox/);
  const wrong = await server.tool({ userId: ALICE, request: { action: "edit", file: stored.json.file.id, operations: [{ op: "set_paragraph", paragraph: 99, text: "x" }] } });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error.code, "EDIT_INVALID");

  // An administrator switches it off: nothing more is kept and nothing is changed; making a new file still works.
  assert.equal((await server.json("POST", "/api/office/config", { word: { edit_enabled: false } })).json.settings.word.edit_enabled, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(server.publish, "office-config.json"))).word, { enabled: true, edit_enabled: false });
  assert.equal((await upload(document, { filename: "later.docx" })).json.error.code, "EDIT_DISABLED");
  assert.equal((await server.tool({ userId: ALICE, request: { action: "inspect", file: stored.json.file.id } })).body.error.code, "EDIT_DISABLED");
  assert.equal((await server.tool(create(ALICE))).status, 200);
  assert.equal((await server.json("POST", "/api/office/config", { word: { edit_enabled: "ja" } })).status, 400);
  // Document text and file names are not written to the log.
  assert.doesNotMatch(server.logs(), /Vertrouwelijke|fietspaden/);
  // The administration page offers the switch.
  const page = (await server.call("GET", "/office-editor")).buffer.toString();
  assert.match(page, /id="edit-enabled"/);
  assert.match(page, /De assistent mag geüploade Excel-werkmappen aanpassen/);
});
