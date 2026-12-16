"use strict";

// Aanmelden bij GovChat Admin via een (verzonnen) identiteitsprovider, met
// rollen per groep. Start het echte beheerpaneel en een kleine OpenID
// Connect-provider op 127.0.0.1; er gaat niets naar buiten.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { createOidcClient, oidcSettings } = require("../../services/admin-overlay/admin/lib/admin-oidc");

const CLIENT_ID = "fixture-govchat-admin";
const CLIENT_SECRET = "fixture-only-client-secret";
const PASSWORD = "fixture-only-admin-password";

async function freePort() {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

// Een minimale provider: elke aanvraag op /authorize slaagt voor `next.user`.
async function startProvider() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { privateKey: strangerKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "sleutel-1", use: "sig", alg: "RS256" };
  const codes = new Map();
  const state = { user: null, tamper: null, tokenRequests: [] };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const json = (body, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (url.pathname === "/.well-known/openid-configuration") {
      return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
        token_endpoint_auth_methods_supported: ["client_secret_post"] });
    }
    if (url.pathname === "/jwks") return json({ keys: [jwk] });
    if (url.pathname === "/authorize") {
      assert.equal(url.searchParams.get("client_id"), CLIENT_ID);
      assert.equal(url.searchParams.get("code_challenge_method"), "S256");
      const code = crypto.randomBytes(12).toString("hex");
      codes.set(code, { nonce: url.searchParams.get("nonce"), challenge: url.searchParams.get("code_challenge"), redirect: url.searchParams.get("redirect_uri"), user: state.user });
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state"));
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (url.pathname === "/token" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const form = new URLSearchParams(body);
      state.tokenRequests.push(Object.fromEntries(form));
      const entry = codes.get(form.get("code"));
      codes.delete(form.get("code"));
      const verifier = form.get("code_verifier") || "";
      if (!entry || form.get("client_secret") !== CLIENT_SECRET || form.get("redirect_uri") !== entry.redirect
        || crypto.createHash("sha256").update(verifier).digest("base64url") !== entry.challenge) return json({ error: "invalid_grant" }, 400);
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: issuer, aud: CLIENT_ID, sub: entry.user.sub, name: entry.user.name, groups: entry.user.groups, nonce: entry.nonce, iat: now, exp: now + 300, ...(state.tamper?.claims || {}) };
      const header = { alg: "RS256", kid: "sleutel-1", typ: "JWT" };
      const unsigned = `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
      const signature = crypto.sign("sha256", Buffer.from(unsigned), state.tamper?.wrongKey ? strangerKey : privateKey).toString("base64url");
      return json({ id_token: `${unsigned}.${signature}`, access_token: "fixture-access", token_type: "Bearer" });
    }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const issuer = `http://127.0.0.1:${server.address().port}`;
  return { issuer, state, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}

async function startPanel(t, provider, extraEnv = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "admin-oidc-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const serverPath = path.resolve(__dirname, "../../services/admin-overlay/admin/server.js");
  // Alleen de provider op 127.0.0.1 is bereikbaar; elk ander adres faalt.
  // De adressen gaan via de omgeving mee, niet als code.
  const guard = "const f=globalThis.fetch;globalThis.fetch=(u,o)=>String(u).startsWith(process.env.TEST_IDP_ORIGIN)?f(u,o):Promise.reject(new Error('TEST: geen uitgaand verkeer'));require(process.env.TEST_ADMIN_SERVER)";
  const child = cp.spawn(process.execPath, ["-e", guard], {
    env: { TEST_IDP_ORIGIN: provider.issuer, TEST_ADMIN_SERVER: serverPath, PATH: process.env.PATH, ...(process.env.NODE_PATH ? { NODE_PATH: process.env.NODE_PATH } : {}),
      PORT: String(port), ADMIN_PASSWORD: PASSWORD, DATA_DIR: path.join(root, "data"), PUBLISH_DIR: path.join(root, "publish"),
      CRAWLER_INTERNAL_TOKEN: "fixture-only-internal-token", IMAGE_JOBS_ENABLED: "false", TRANSCRIPTIE_ENABLED: "false",
      N8N_ORCHESTRATOR_ENABLE_NOS_NEWS: "false",
      GOVCHAT_ADMIN_OIDC_ISSUER: provider.issuer, GOVCHAT_ADMIN_OIDC_CLIENT_ID: CLIENT_ID, GOVCHAT_ADMIN_OIDC_CLIENT_SECRET: CLIENT_SECRET,
      GOVCHAT_ADMIN_OIDC_REDIRECT_URI: `${base}/auth/callback`,
      GOVCHAT_ADMIN_GROUPS_BEHEER: "grp-beheer", GOVCHAT_ADMIN_GROUPS_TEKSTEN: "grp-communicatie",
      GOVCHAT_ADMIN_GROUPS_APPS: "grp-apps", GOVCHAT_ADMIN_GROUPS_LEZEN: "grp-lezen", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", chunk => { logs += chunk; });
  child.stderr.on("data", chunk => { logs += chunk; });
  t.after(async () => {
    if (child.exitCode === null) { const exit = new Promise(resolve => child.once("exit", resolve)); child.kill("SIGTERM"); await exit; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) assert.fail(`Beheerpaneel gestopt: ${logs}`);
    try { if ((await fetch(base + "/login")).status === 200) break; } catch { await delay(30); }
  }
  return { base, data: path.join(root, "data"), logs: () => logs };
}

function cookieFrom(response, name) {
  const header = response.headers.getSetCookie().find(line => line.startsWith(name + "="));
  return header ? header.split(";")[0] : "";
}

// Doorloopt de hele aanmelding zoals een browser dat doet.
async function signIn(panel, provider, user) {
  provider.state.user = user;
  const start = await fetch(panel.base + "/auth/login", { redirect: "manual" });
  assert.equal(start.status, 302);
  const stateCookie = cookieFrom(start, "admin_oidc_state");
  assert.match(stateCookie, /^admin_oidc_state=/);
  assert.match(start.headers.getSetCookie().join(), /SameSite=Lax/i);
  const authorize = await fetch(start.headers.get("location"), { redirect: "manual" });
  assert.equal(authorize.status, 302);
  const callback = await fetch(authorize.headers.get("location"), { redirect: "manual", headers: { cookie: stateCookie } });
  return { callback, session: cookieFrom(callback, "session"), stateCookie, callbackUrl: authorize.headers.get("location") };
}

const json = (body) => ({ "content-type": "application/json", body: JSON.stringify(body) });

test("a text editor signs in with an own account and sees and changes only texts", async (t) => {
  const provider = await startProvider();
  t.after(provider.close);
  const panel = await startPanel(t, provider);
  const loginPage = await (await fetch(panel.base + "/login")).text();
  assert.match(loginPage, /href="auth\/login"/);
  assert.match(loginPage, /of met het gedeelde wachtwoord/);

  const { callback, session } = await signIn(panel, provider, { sub: "fictief-1", name: "Fictieve Redacteur", groups: ["grp-communicatie", "irrelevant"] });
  assert.equal(callback.status, 200);
  assert.match(await callback.text(), /url=\.\.\/dashboard/);
  assert.match(callback.headers.getSetCookie().join(), /SameSite=Strict/i);
  const headers = { cookie: session };

  const dashboard = await (await fetch(panel.base + "/dashboard", { headers })).text();
  assert.match(dashboard, /Fictieve Redacteur/);
  assert.match(dashboard, /Teksten en mededelingen/);
  assert.match(dashboard, /href="mededeling-editor"/);
  assert.doesNotMatch(dashboard, /href="orchestrator-editor"|href="beheerders"|href="audit"/);

  const forbidden = await fetch(panel.base + "/orchestrator-editor", { headers });
  assert.equal(forbidden.status, 403);
  assert.match(await forbidden.text(), /Geen toegang tot deze pagina/);
  assert.equal((await fetch(panel.base + "/mededeling-editor", { headers })).status, 200);

  const allowed = await fetch(panel.base + "/api/admin/announcement", { method: "PUT", headers: { ...headers, ...json({}) }, body: json({ overrides: { text: "Fictieve mededeling" } }).body });
  assert.equal(allowed.status, 200, await allowed.clone().text());
  const denied = await fetch(panel.base + "/api/orchestrator/name", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ name: "Fictief" }) });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error.code, "ROL");
  const accounts = await fetch(panel.base + "/api/admin/accounts", { method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ groups: { teksten: ["grp-x"] } }) });
  assert.equal(accounts.status, 403);

  // Het logboek noemt de beheerder bij naam, ook bij een geweigerde wijziging.
  const log = fs.readFileSync(path.join(panel.data, "admin-audit.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.ok(log.some(entry => entry.event === "aanmelding" && entry.actor === "Fictieve Redacteur"));
  assert.ok(log.some(entry => entry.route === "/api/admin/announcement" && entry.status === 200 && entry.actor === "Fictieve Redacteur"));
  assert.ok(log.some(entry => entry.route === "/api/orchestrator/name" && entry.status === 403 && entry.actor === "Fictieve Redacteur"));
  // Alleen groepen die een rol geven komen in het logboek of de sessie; ook nooit het token.
  assert.doesNotMatch(JSON.stringify(log), /irrelevant|fixture-access|eyJ/);
});

test("read-only administrators see every page but cannot change anything", async (t) => {
  const provider = await startProvider();
  t.after(provider.close);
  const panel = await startPanel(t, provider);
  const { session } = await signIn(panel, provider, { sub: "fictief-2", name: "Fictieve Auditor", groups: ["grp-lezen"] });
  const headers = { cookie: session };
  const page = await (await fetch(panel.base + "/orchestrator-editor", { headers })).text();
  assert.match(page, /class="notice admin-readonly"/);
  assert.match(page, /href="beheerders"/);
  const audit = await fetch(panel.base + "/api/admin/audit", { headers });
  assert.equal(audit.status, 200);
  const write = await fetch(panel.base + "/api/admin/announcement", { method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ overrides: {} }) });
  assert.equal(write.status, 403);
  // Gebruikersroutes (de chat in dezelfde browser) blijven buiten de rolcontrole.
  const progress = await fetch(panel.base + "/api/tour-progress", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: "{}" });
  assert.notEqual(progress.status, 403);
});

test("accounts without a role, tampered tokens and foreign callbacks are refused", async (t) => {
  const provider = await startProvider();
  t.after(provider.close);
  const panel = await startPanel(t, provider);

  const none = await signIn(panel, provider, { sub: "fictief-3", name: "Fictieve Buitenstaander", groups: ["grp-anders"] });
  assert.equal(none.callback.status, 302);
  assert.match(none.callback.headers.get("location"), /login\?fout=geen_rol$/);
  assert.equal(none.session, "");

  provider.state.tamper = { wrongKey: true };
  const forged = await signIn(panel, provider, { sub: "fictief-4", name: "Fictieve Beheerder", groups: ["grp-beheer"] });
  assert.match(forged.callback.headers.get("location"), /fout=mislukt$/);
  assert.equal(forged.session, "");

  provider.state.tamper = { claims: { aud: "andere-client" } };
  const otherAudience = await signIn(panel, provider, { sub: "fictief-4", name: "Fictieve Beheerder", groups: ["grp-beheer"] });
  assert.equal(otherAudience.session, "");

  provider.state.tamper = { claims: { exp: Math.floor(Date.now() / 1000) - 3600 } };
  const expired = await signIn(panel, provider, { sub: "fictief-4", name: "Fictieve Beheerder", groups: ["grp-beheer"] });
  assert.equal(expired.session, "");
  provider.state.tamper = null;

  // Een terugkeeradres uit een andere browser (zonder de state-cookie) wordt geweigerd.
  provider.state.user = { sub: "fictief-4", name: "Fictieve Beheerder", groups: ["grp-beheer"] };
  const start = await fetch(panel.base + "/auth/login", { redirect: "manual" });
  const authorize = await fetch(start.headers.get("location"), { redirect: "manual" });
  const foreign = await fetch(authorize.headers.get("location"), { redirect: "manual" });
  assert.match(foreign.headers.get("location"), /fout=verlopen$/);
  assert.equal(cookieFrom(foreign, "session"), "");
  // Dezelfde code twee keer gebruiken lukt niet.
  const again = await fetch(authorize.headers.get("location"), { redirect: "manual", headers: { cookie: cookieFrom(start, "admin_oidc_state") } });
  assert.equal(cookieFrom(again, "session"), "");
  const failures = fs.readFileSync(path.join(panel.data, "admin-audit.jsonl"), "utf8").split("\n").filter(line => line.includes("mislukte aanmelding"));
  assert.ok(failures.length >= 5);
});

test("a full administrator can switch off the shared password, and then it no longer works", async (t) => {
  const provider = await startProvider();
  t.after(provider.close);
  const panel = await startPanel(t, provider);
  const loginWithPassword = () => fetch(panel.base + "/login", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });

  const shared = await loginWithPassword();
  assert.equal(shared.status, 302);
  const sharedHeaders = { cookie: cookieFrom(shared, "session"), "content-type": "application/json" };
  // Met het gedeelde wachtwoord kan het wachtwoord niet uit: eerst zelf via de provider aanmelden.
  const refused = await fetch(panel.base + "/api/admin/accounts", { method: "PUT", headers: sharedHeaders, body: JSON.stringify({ passwordLogin: false }) });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error.message, /Meld eerst zelf aan/);

  const { session } = await signIn(panel, provider, { sub: "fictief-5", name: "Fictieve Beheerder", groups: ["grp-beheer"] });
  const headers = { cookie: session, "content-type": "application/json" };
  const info = await (await fetch(panel.base + "/api/admin/accounts", { headers })).json();
  assert.equal(info.me.canEdit, true);
  assert.equal(info.oidc.enabled, true);
  const lockout = await fetch(panel.base + "/api/admin/accounts", { method: "PUT", headers, body: JSON.stringify({ groups: { beheer: ["grp-ander"] } }) });
  assert.equal(lockout.status, 400);
  const off = await fetch(panel.base + "/api/admin/accounts", { method: "PUT", headers, body: JSON.stringify({ passwordLogin: false, groups: { teksten: ["grp-redactie"] } }) });
  assert.equal(off.status, 200, await off.clone().text());
  assert.equal((await off.json()).passwordLogin.enabled, false);

  assert.equal((await loginWithPassword()).status, 403);
  const loginPage = await (await fetch(panel.base + "/login")).text();
  assert.match(loginPage, /<form method="POST" action="login" hidden>/);
  // De nieuwe groep geldt bij de volgende aanmelding.
  const editor = await signIn(panel, provider, { sub: "fictief-6", name: "Fictieve Redacteur", groups: ["grp-redactie"] });
  assert.equal(editor.callback.status, 200);
});

test("settings: incomplete configuration keeps the identity provider off and says why", () => {
  assert.equal(oidcSettings({}).enabled, false);
  assert.deepEqual(oidcSettings({}).problems, []);
  const partial = oidcSettings({ GOVCHAT_ADMIN_OIDC_ISSUER: "http://idp.example.invalid", GOVCHAT_ADMIN_OIDC_REDIRECT_URI: "https://beheer.example.invalid/elders" });
  assert.equal(partial.enabled, false);
  assert.ok(partial.problems.some(text => /https-adres/.test(text)));
  assert.ok(partial.problems.some(text => /CLIENT_ID/.test(text)));
  assert.ok(partial.problems.some(text => /auth\/callback/.test(text)));
  const ready = oidcSettings({ GOVCHAT_ADMIN_OIDC_ISSUER: "https://idp.example.invalid/tenant/v2.0/", GOVCHAT_ADMIN_OIDC_CLIENT_ID: "x", GOVCHAT_ADMIN_OIDC_REDIRECT_URI: "https://beheer.example.invalid/auth/callback" });
  assert.equal(ready.enabled, true);
  assert.equal(ready.issuer, "https://idp.example.invalid/tenant/v2.0");
  assert.equal(ready.groupsClaim, "groups");
});

test("groups can come from a nested claim, and a name falls back to the user name", () => {
  const client = createOidcClient({ ...oidcSettings({ GOVCHAT_ADMIN_OIDC_GROUPS_CLAIM: "realm_access.roles" }), clientId: "x" }, { fetchImpl: () => assert.fail("geen verkeer") });
  const person = client.identity({ sub: "s", preferred_username: "fictief@example.invalid", realm_access: { roles: ["grp-beheer", 4] } });
  assert.deepEqual(person.groups, ["grp-beheer"]);
  assert.equal(person.name, "fictief@example.invalid");
  const overage = createOidcClient({ ...oidcSettings({}), clientId: "x" }).identity({ sub: "s", _claim_names: { groups: "src1" } });
  assert.equal(overage.overage, true);
  assert.deepEqual(overage.groups, []);
});
