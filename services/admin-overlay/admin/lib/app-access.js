"use strict";

// Who may use which app. An app without groups or users is open to everyone
// who is logged in. A restricted app is only for users whose login token
// carries at least one of its groups or roles (for example an Entra ID group
// id), and for the individual users listed by e-mail address.
//
// Precedence: settings saved in the admin panel, then the environment, then
// the default (no restrictions). The private file holds the saved settings;
// the published file only says which apps are restricted, never for whom.
// E-mail addresses are personal data: they stay in the private file.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILENAME = "app-access.json";
const DEFAULT_CLAIMS = ["groups", "roles"];
// Navigation only: the start page and the chat itself. Who may log in at all
// is decided by LibreChat (OPENID_REQUIRED_ROLE), not here.
const ALWAYS_OPEN = new Set(["start", "chat"]);
// API paths (as the admin service sees them) that belong to an app.
const APP_API_PATHS = {
  versimpelaar: ["/api/versimpelaar"],
  vertaler: ["/api/vertaler"],
  transcriptie: ["/api/transcriptie", "/api/transcript-sessions"],
  "afbeelding-generator": ["/api/image-jobs"],
  beleidskompas: ["/api/beleidskompas-feedback"],
  anonimiseren: ["/api/anonimiseren"],
  "alt-teksten": ["/api/alt-teksten"],
  vergelijken: ["/api/vergelijken"],
};
const MAX_APPS = 100, MAX_GROUPS = 200, MAX_GROUPS_PER_APP = 50, MAX_USERS_PER_APP = 500, MAX_CLAIMS = 5;
const APP_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const GROUP_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CLAIM = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const EMAIL = /^[^\s@<>"',;:\\()[\]\p{Cc}\p{Cf}]{1,64}@[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// status 400: refused input. status 503: what is stored or set on the server cannot be used.
class AccessConfigError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (message, status) => { throw new AccessConfigError(message, status); };
const object = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// Entra ID writes group ids as GUIDs, where case carries no meaning. Role names stay exact.
const canonical = id => (UUID.test(id) ? id.toLowerCase() : id);

function validateGroupId(value) {
  if (typeof value !== "string" || !GROUP_ID.test(value.trim())) fail("Een groep of rol is 1 tot 128 tekens: letters, cijfers, punt, streepje, dubbele punt of underscore");
  return canonical(value.trim());
}

function validateRules(value) {
  if (!object(value)) fail("Toegangsregels moeten per app een lijst met groepen bevatten");
  const entries = Object.entries(value);
  if (entries.length > MAX_APPS) fail(`Maximaal ${MAX_APPS} apps met toegangsregels`);
  const rules = {};
  for (const [app, list] of entries) {
    if (!APP_ID.test(app)) fail(`Ongeldige app-id: ${String(app).slice(0, 80)}`);
    if (!Array.isArray(list) || list.length > MAX_GROUPS_PER_APP) fail(`Geef voor ${app} een lijst van maximaal ${MAX_GROUPS_PER_APP} groepen`);
    const ids = [...new Set(list.map(validateGroupId))];
    if (!ids.length) continue;
    if (ALWAYS_OPEN.has(app)) fail(`De app ${app} is alleen navigatie en kan niet per groep worden afgeschermd`);
    rules[app] = ids;
  }
  return rules;
}

function normalizeEmail(value) { return typeof value === "string" ? value.trim().toLowerCase() : ""; }

function validateUsers(value) {
  if (!object(value)) fail("Gebruikers moeten per app een lijst met e-mailadressen zijn");
  const entries = Object.entries(value);
  if (entries.length > MAX_APPS) fail(`Maximaal ${MAX_APPS} apps met toegangsregels`);
  const users = {};
  for (const [app, list] of entries) {
    if (!APP_ID.test(app)) fail(`Ongeldige app-id: ${String(app).slice(0, 80)}`);
    if (!Array.isArray(list) || list.length > MAX_USERS_PER_APP) fail(`Geef voor ${app} een lijst van maximaal ${MAX_USERS_PER_APP} e-mailadressen`);
    const emails = [...new Set(list.map(item => {
      const email = normalizeEmail(item);
      if (!EMAIL.test(email) || email.length > 254) fail(`Ongeldig e-mailadres bij ${app}`);
      return email;
    }))];
    if (!emails.length) continue;
    if (ALWAYS_OPEN.has(app)) fail(`De app ${app} is alleen navigatie en kan niet worden afgeschermd`);
    users[app] = emails;
  }
  return users;
}

function validateClaims(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_CLAIMS) fail(`Geef 1 tot ${MAX_CLAIMS} claimnamen`);
  const claims = [...new Set(value.map(name => {
    if (typeof name !== "string" || !CLAIM.test(name.trim())) fail("Een claimnaam bestaat uit letters, cijfers en underscores");
    return name.trim();
  }))];
  return claims;
}

function validateGroups(value) {
  if (!Array.isArray(value) || value.length > MAX_GROUPS) fail(`Maximaal ${MAX_GROUPS} groepen`);
  const seen = new Set(), groups = [];
  for (const entry of value) {
    if (!object(entry) || Object.keys(entry).some(key => !["id", "name"].includes(key))) fail("Een groep heeft alleen een id en een naam");
    const id = validateGroupId(entry.id);
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (name.length > 100 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u.test(name)) fail("Een groepsnaam is platte tekst van maximaal 100 tekens");
    if (seen.has(id)) fail(`Groep ${id} staat er dubbel in`);
    seen.add(id);
    groups.push({ id, name });
  }
  return groups;
}

function validateSettings(value) {
  if (!object(value) || Object.keys(value).some(key => !["claims", "groups", "rules", "users"].includes(key))) fail("Uitsluitend claims, groups, rules en users toegestaan");
  return {
    claims: validateClaims(value.claims === undefined ? DEFAULT_CLAIMS : value.claims),
    groups: validateGroups(value.groups === undefined ? [] : value.groups),
    rules: validateRules(value.rules === undefined ? {} : value.rules),
    users: validateUsers(value.users === undefined ? {} : value.users),
  };
}

function environmentSettings(env) {
  const rawRules = String(env.GOVCHAT_APP_ACCESS_RULES || "").trim();
  const rawClaims = String(env.GOVCHAT_APP_ACCESS_CLAIMS || "").trim();
  const rawUsers = String(env.GOVCHAT_APP_ACCESS_USERS || "").trim();
  const json = (name, raw) => { try { return JSON.parse(raw); } catch { return fail(`${name} is geen geldige JSON`, 503); } };
  // A wrong value on the server is not the administrator's input in the panel.
  const fromServer = (name, action) => { try { return action(); } catch (error) { return fail(`${name}: ${error.message}`, 503); } };
  const rules = rawRules ? fromServer("GOVCHAT_APP_ACCESS_RULES", () => validateRules(json("GOVCHAT_APP_ACCESS_RULES", rawRules))) : {};
  const users = rawUsers ? fromServer("GOVCHAT_APP_ACCESS_USERS", () => validateUsers(json("GOVCHAT_APP_ACCESS_USERS", rawUsers))) : {};
  const claims = rawClaims ? fromServer("GOVCHAT_APP_ACCESS_CLAIMS", () => validateClaims(rawClaims.split(",").map(part => part.trim()).filter(Boolean))) : [...DEFAULT_CLAIMS];
  return { claims, groups: [], rules, users, source: rawRules || rawUsers || rawClaims ? "environment" : "default" };
}

const restrictedApps = settings => [...new Set([...Object.keys(settings.rules), ...Object.keys(settings.users)])].sort();
const copyLists = lists => Object.fromEntries(Object.entries(lists).map(([app, items]) => [app, [...items]]));

function createAppAccessStore({ dataDir, publishDir, env = process.env }) {
  const directory = path.resolve(dataDir, "private");
  const publicDirectory = path.resolve(publishDir);
  if (directory === publicDirectory || directory.startsWith(publicDirectory + path.sep)) throw new Error("Toegangsopslag mag niet publiek zijn");
  const filename = path.join(directory, FILENAME);
  const publicFilename = path.join(publicDirectory, FILENAME);
  let cached = null;
  function rejectSymlinks() {
    for (const target of [directory, filename, publicDirectory, publicFilename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Toegangsopslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function atomicWrite(target, value, mode) {
    const temporary = path.join(path.dirname(target), `.access-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function publish(settings) {
    fs.mkdirSync(publicDirectory, { recursive: true });
    // Only which apps are restricted. Group ids and names stay private.
    const metadata = { version: 1, restricted: restrictedApps(settings) };
    const serialized = JSON.stringify(metadata);
    let previous;
    try { previous = fs.readFileSync(publicFilename, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (previous !== serialized) atomicWrite(publicFilename, metadata, 0o644);
  }
  function load() {
    rejectSymlinks();
    let settings;
    try {
      const stored = JSON.parse(fs.readFileSync(filename, "utf8"));
      if (!object(stored) || stored.version !== 1) throw new Error("Ongeldige opslag");
      const { version, ...rest } = stored;
      settings = { ...validateSettings(rest), source: "admin" };
    } catch (error) {
      if (error.code !== "ENOENT") throw new AccessConfigError("Opgeslagen toegangsinstellingen zijn ongeldig of onleesbaar; herstel of reset vereist", 503);
      settings = environmentSettings(env);
    }
    publish(settings);
    return settings;
  }
  function invalidate() { cached = null; }
  function read() {
    if (!cached) cached = load();
    return { version: 1, source: cached.source, claims: [...cached.claims], groups: cached.groups.map(g => ({ ...g })),
      rules: copyLists(cached.rules), users: copyLists(cached.users), restricted: restrictedApps(cached) };
  }
  function environment() {
    try { const { source, ...rest } = environmentSettings(env); return { ...rest, configured: source === "environment" }; }
    catch (error) { return { error: error.message }; }
  }
  function save(value) {
    const settings = validateSettings(value);
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    atomicWrite(filename, { version: 1, ...settings }, 0o600);
    invalidate();
    return read();
  }
  function reset() {
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    invalidate();
    return read();
  }
  return { read, save, reset, environment, filename, publicFilename };
}

// Reads the groups and roles from a login token. The token must already be
// verified (see createTokenVerifier): this function only decodes.
function membershipFromToken(token, claims) {
  const empty = { ids: new Set(), overage: false };
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return empty;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")); } catch { return empty; }
  if (!object(payload)) return empty;
  const ids = new Set();
  for (const name of claims) {
    const value = payload[name];
    for (const item of Array.isArray(value) ? value : typeof value === "string" ? [value] : []) {
      if (typeof item === "string" && GROUP_ID.test(item)) ids.add(canonical(item));
    }
  }
  // With too many groups Entra ID leaves the list out of the token and only
  // points to Microsoft Graph. The user then counts as a member of no group.
  const names = object(payload._claim_names) ? payload._claim_names : {};
  const overage = payload.hasgroups === true || payload.hasgroups === "true" || claims.some(name => name in names && !Array.isArray(payload[name]));
  return { ids, overage };
}

// The two cookies that tell LibreChat which kind of bearer token it gets.
// After an OpenID login with OPENID_REUSE_TOKENS=true the token comes from
// the identity provider, and without token_provider=openid LibreChat checks
// it as its own token and refuses it. Never the session or refresh token.
function strategyCookie(req) {
  const header = typeof req.get === "function" ? req.get("cookie") : req.headers?.cookie;
  return String(header || "").slice(0, 8192).split(";").map(value => value.trim()).filter(value =>
    /^token_provider=[A-Za-z0-9_-]{1,100}$/.test(value) || /^openid_user_id=[A-Za-z0-9_.-]{1,2048}$/.test(value)).join("; ");
}

// Lets LibreChat decide whether the bearer token is valid, belongs to an
// existing account and is not banned. Only the two cookies that tell
// LibreChat which kind of token it is are passed along, never the session.
function createTokenVerifier({ baseUrl, fetchImpl = fetch, ttl = 60000, now = Date.now }) {
  const cache = new Map();
  return async function verify(req) {
    const authorization = String(req.get("authorization") || "").trim();
    if (!/^Bearer [A-Za-z0-9._~+/=-]{20,8192}$/.test(authorization)) return null;
    const cookie = strategyCookie(req);
    const key = crypto.createHash("sha256").update(`${authorization}\n${cookie}`).digest("hex");
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return hit.user;
    const ask = endpoint => fetchImpl(`${baseUrl.replace(/\/$/, "")}${endpoint}`, {
      headers: { accept: "application/json", authorization, ...(cookie ? { cookie } : {}), "x-requested-with": "govchat-overlay-admin" },
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    try {
      // /api/user refuses deleted accounts; the second route sits behind LibreChat's ban check.
      const [user, ban] = await Promise.all([ask("/api/user"), ask("/api/permissions/promptGroup/roles")]);
      if (!user.ok || !ban.ok) return null;
      const body = await user.json().catch(() => null);
      const id = String(body?.id || body?._id || "").trim();
      if (!id) return null;
      if (cache.size > 5000) cache.clear();
      const result = { id, email: normalizeEmail(body.email), token: authorization.slice(7) };
      cache.set(key, { user: result, expires: now() + ttl });
      return result;
    } catch { return null; }
  };
}

// The decision for one request. Never throws: a broken configuration closes
// the restricted routes instead of opening them.
function createAppAccess({ store, verify }) {
  async function membership(req, settings) {
    const user = await verify(req);
    if (!user) return null;
    return { user, ...membershipFromToken(user.token, settings.claims) };
  }
  // A member of one of the app's groups, or a user listed for the app by e-mail address.
  const permits = (settings, app, member) => (settings.rules[app] || []).some(id => member.ids.has(id)) ||
    Boolean(member.user.email) && (settings.users[app] || []).includes(member.user.email);
  async function check(req, app) {
    let settings;
    try { settings = store.read(); } catch { return { allowed: false, status: 503, errorCode: "APP_CONFIG_UNAVAILABLE" }; }
    if (!settings.restricted.includes(app)) return { allowed: true, restricted: false };
    const member = await membership(req, settings);
    if (!member) return { allowed: false, status: 401, errorCode: "UNAUTHORIZED" };
    if (permits(settings, app, member)) return { allowed: true, restricted: true };
    return { allowed: false, status: 403, errorCode: "APP_ACCESS_DENIED", overage: member.overage };
  }
  // For the launcher and the start page: which restricted apps this user may open.
  async function overview(req) {
    let settings;
    try { settings = store.read(); } catch { return { status: 503, errorCode: "APP_CONFIG_UNAVAILABLE" }; }
    const { restricted } = settings;
    if (!restricted.length) return { status: 200, restricted, allowed: [] };
    const member = await membership(req, settings);
    if (!member) return { status: 401, errorCode: "UNAUTHORIZED" };
    return { status: 200, restricted, allowed: restricted.filter(app => permits(settings, app, member)) };
  }
  return { check, overview };
}

module.exports = { ALWAYS_OPEN, APP_API_PATHS, DEFAULT_CLAIMS, FILENAME, AccessConfigError, createAppAccess, createAppAccessStore, createTokenVerifier,
  membershipFromToken, strategyCookie, validateSettings };
