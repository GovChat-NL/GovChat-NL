"use strict";

// Vectordatabases synchroniseren (docs/vectordatabases-synchroniseren.md).
// Vaste proxy naar de dienst vector-sync: geen door de browser gekozen URL,
// methode of token. Repo, token en collecties blijven serverinstellingen;
// hier gaan alleen schema, bewaartermijnen en de vastgezette release voor.
const path = require("node:path");

const SETTING_KEYS = ["schedule", "hour", "weekday", "keep_releases", "keep_collections", "pin_tag"];
const SOURCES = ["admin", "environment", "default"];
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const text = (value, max = 300) => typeof value === "string" ? value.slice(0, max) : null;
const count = value => Number.isInteger(value) && value >= 0 && value <= 1e13 ? value : null;
const stamp = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) ? value : null;
const name = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
const tag = value => typeof value === "string" && /^[a-z0-9-]{1,40}-\d{8}t\d{6}z$/.test(value) ? value : null;

function validateSettings(input) {
  const body = object(input);
  const keys = Object.keys(body);
  if (!keys.length || keys.some(key => !SETTING_KEYS.includes(key))) throw new Error("Alleen schema, uur, weekdag, bewaartermijnen en vaste release zijn in te stellen");
  // Loop over de vaste sleutellijst, zodat een sleutelnaam nooit uit de aanvraag komt.
  const result = {};
  for (const key of SETTING_KEYS) {
    if (!Object.hasOwn(body, key)) continue;
    const value = body[key];
    if (value === null) { result[key] = null; continue; }
    if (key === "schedule") {
      if (!["off", "daily", "weekly"].includes(value)) throw new Error("Schema moet uit, dagelijks of wekelijks zijn");
    } else if (key === "pin_tag") {
      const known = typeof value === "string" && (value.length === 0 || Boolean(tag(value)));
      if (!known) throw new Error("Vaste release heeft een onbekende vorm");
    } else {
      const limits = { hour: [0, 23], weekday: [1, 7], keep_releases: [1, 52], keep_collections: [0, 5] }[key];
      if (!Number.isInteger(value) || value < limits[0] || value > limits[1]) throw new Error(`Waarde voor ${key} moet tussen ${limits[0]} en ${limits[1]} liggen`);
    }
    result[key] = value;
  }
  return result;
}

function sanitizeRun(input) {
  const run = object(input);
  if (!Object.keys(run).length) return null;
  return {
    action: ["publish", "pull", "rollback"].includes(run.action) ? run.action : null,
    result: ["ok", "error"].includes(run.result) ? run.result : null,
    message: text(run.message, 500),
    started_at: stamp(run.started_at), ended_at: stamp(run.ended_at),
    tag: tag(run.tag), skipped: text(run.skipped, 60), bytes: count(run.bytes),
    collections: Array.isArray(run.collections) ? run.collections.slice(0, 20).map(item => ({
      name: name(object(item).name) || name(object(item).alias), collection: name(object(item).collection),
      points_count: count(object(item).points_count) })) : [],
    removed: [...(Array.isArray(run.removed_releases) ? run.removed_releases : []),
      ...(Array.isArray(run.removed_collections) ? run.removed_collections : [])].slice(0, 50).filter(value => tag(value) || name(value)),
  };
}

function sanitizeStatus(input) {
  const data = object(input), status = object(data.status), settings = object(data.settings), sources = object(data.sources);
  const pairs = value => Object.entries(object(value)).slice(0, 20).filter(([alias, collection]) => name(alias) && name(collection))
    .map(([alias, collection]) => ({ alias, collection }));
  return {
    configured: true,
    mode: ["off", "publish", "pull"].includes(data.mode) ? data.mode : "off",
    repo: typeof data.repo === "string" && /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(data.repo) ? data.repo : "",
    token_configured: data.token_configured === true,
    state_dir_configured: data.state_dir_configured === true,
    collections: Array.isArray(data.collections) ? data.collections.filter(name).slice(0, 20) : [],
    running: data.running === true,
    settings: Object.fromEntries(SETTING_KEYS.map(key => [key, key === "schedule" ? (["off", "daily", "weekly"].includes(settings[key]) ? settings[key] : "off")
      : key === "pin_tag" ? (tag(settings[key]) || "") : (Number.isInteger(settings[key]) ? settings[key] : null)])),
    sources: Object.fromEntries(SETTING_KEYS.map(key => [key, SOURCES.includes(sources[key]) ? sources[key] : "default"])),
    current: status.current ? { action: text(object(status.current).action, 20), started_at: stamp(object(status.current).started_at) } : null,
    last_run: sanitizeRun(status.last_run),
    last_success: sanitizeRun(status.last_success),
    active_tag: tag(status.active_tag),
    active: pairs(status.active),
    previous: pairs(status.previous),
  };
}

async function callService({ env, fetchImpl, method, route, body }) {
  const base = new URL(env.VECTOR_SYNC_URL || "http://vector-sync:8093");
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) {
    throw Object.assign(new Error("configuration"), { status: 503 });
  }
  const token = String(env.VECTOR_SYNC_API_TOKEN || "").trim();
  if (token.length < 16 || /\s/.test(token)) throw Object.assign(new Error("configuration"), { status: 503 });
  const response = await fetchImpl(new URL(route, base), {
    method, redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await response.text();
  if (raw.length > 256 * 1024) throw Object.assign(new Error("invalid_response"), { status: 503 });
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error("invalid_response"), { status: 503 }); }
  return { status: response.status, data };
}

function registerVectorSyncRoutes(app, { requireAuth, sendView, env = process.env, fetchImpl = fetch } = {}) {
  let window = 0, requests = 0;
  const limited = () => {
    const now = Date.now();
    if (now - window >= 60000) { window = now; requests = 0; }
    return ++requests > 60;
  };
  app.get("/vector-sync", requireAuth, (req, res) => {
    res.set("Cache-Control", "no-store");
    if (sendView) return sendView(res, "vector-sync.html");
    res.sendFile(path.join(__dirname, "../views/vector-sync.html"));
  });
  const relay = (method, route, makeBody) => async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    if (limited()) { res.set("Retry-After", "60"); return res.status(429).json({ error: "Te veel verzoeken; probeer het zo opnieuw" }); }
    let body;
    try { body = makeBody ? makeBody(req) : undefined; }
    catch (error) { return res.status(400).json({ error: error.message }); }
    try {
      const { status, data } = await callService({ env, fetchImpl, method, route, body });
      if (status === 202) return res.status(202).json({ started: ["publish", "pull", "rollback"].includes(object(data).started) ? data.started : null });
      if (status === 200) return res.json(sanitizeStatus(data));
      if ([400, 409].includes(status)) return res.status(status).json({ error: text(object(data).error, 300) || "Geweigerd door vector-sync" });
      throw Object.assign(new Error("upstream"), { status: 503 });
    } catch (error) {
      if (error.message === "configuration" && method === "GET") return res.json({ configured: false });
      // Nooit de upstreamfout, URL of het token doorgeven.
      return res.status(503).json({ error: "Vector-sync is niet bereikbaar of niet ingericht (VECTOR_SYNC_URL en VECTOR_SYNC_API_TOKEN)" });
    }
  };
  app.get("/api/vector-sync", requireAuth, relay("GET", "/status"));
  app.post("/api/vector-sync/run", requireAuth, relay("POST", "/run"));
  app.post("/api/vector-sync/rollback", requireAuth, relay("POST", "/rollback"));
  app.put("/api/vector-sync/settings", requireAuth, relay("PUT", "/settings", req => validateSettings(req.body)));
  app.delete("/api/vector-sync/settings", requireAuth, relay("DELETE", "/settings"));
}

module.exports = { registerVectorSyncRoutes, sanitizeStatus, validateSettings };
