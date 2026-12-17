"use strict";

// Workflows that deliberately stay off on this server (N8N_DISABLED_WORKFLOWS).
// Precedence: admin override → environment → none. n8n-bootstrap asks for the
// effective list at every workflow reload; the admin panel itself loads no workflows.
// Admin: GET/POST/DELETE /api/n8n/disabled-workflows (admin session, same-origin writes).
// Runtime (n8n-bootstrap): GET /api/internal/n8n/disabled-workflows (bearer token).

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const rateLimit = require("express-rate-limit");

const ORCHESTRATOR_ID = "govchat-orchestrator-litellm";
const WORKFLOW_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_IDS = 100;

function parseIds(value, field = "N8N_DISABLED_WORKFLOWS") {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(/[\s,]+/);
  if (Array.isArray(value) && value.some(id => typeof id !== "string")) throw new Error(`${field} moet een lijst met workflow-id's zijn`);
  const ids = [...new Set(raw.map(id => String(id).trim()).filter(Boolean))];
  if (ids.length > MAX_IDS) throw new Error(`${field}: maximaal ${MAX_IDS} workflow-id's`);
  for (const id of ids) {
    if (!WORKFLOW_ID.test(id)) throw new Error(`${field} bevat een ongeldige workflow-id: ${id.slice(0, 40)}`);
  }
  if (ids.includes(ORCHESTRATOR_ID)) throw new Error(`${field} mag de orchestrator niet uitzetten`);
  return ids;
}

function createDisabledWorkflowsStore({ dataDir, env = process.env }) {
  const directory = path.resolve(dataDir, "private");
  const filename = path.join(directory, "n8n-disabled-workflows.json");
  function rejectSymlinks() {
    for (const target of [directory, filename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Opslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function environment() { return parseIds(env.N8N_DISABLED_WORKFLOWS || ""); }
  function read() {
    rejectSymlinks();
    const fromEnv = environment();
    let raw;
    try { raw = fs.readFileSync(filename, "utf8"); }
    catch (error) {
      if (error.code === "ENOENT") return { ids: fromEnv, source: fromEnv.length ? "environment" : "none", environment: fromEnv };
      throw new Error("Opgeslagen lijst onleesbaar");
    }
    let stored;
    try { stored = JSON.parse(raw); } catch { stored = null; }
    if (!stored || stored.version !== 1 || Object.keys(stored).sort().join() !== "ids,version") {
      throw new Error("Opgeslagen lijst ongeldig; herstel of reset vereist");
    }
    return { ids: parseIds(stored.ids, "Opgeslagen lijst"), source: "admin", environment: fromEnv };
  }
  function save(ids) {
    const valid = parseIds(ids, "Lijst");
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    const temporary = path.join(directory, `.disabled-workflows-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, ids: valid }), { encoding: "utf8", mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
    return read();
  }
  function reset() {
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    return read();
  }
  return { read, save, reset, filename };
}

function registerDisabledWorkflowRoutes(app, { store, isAuthenticated, token, extractToken }) {
  const adminPath = "/api/n8n/disabled-workflows";
  const runtimePath = "/api/internal/n8n/disabled-workflows";
  function noStore(req, res, next) { res.set("Cache-Control", "no-store"); next(); }
  function adminAuth(req, res, next) {
    if (!isAuthenticated(req)) return res.status(401).json({ error: "Beheerderssessie vereist" });
    if (req.method !== "GET") {
      const origin = req.get("origin");
      const site = req.get("sec-fetch-site");
      let allowed = !origin;
      if (origin) {
        try { const parsed = new URL(origin); allowed = ["http:", "https:"].includes(parsed.protocol) && parsed.host === req.get("host"); }
        catch { allowed = false; }
      }
      if (!allowed || (site && !["same-origin", "none"].includes(site))) return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
      if (req.method === "POST" && !req.is("application/json")) return res.status(415).json({ error: "JSON vereist" });
    }
    next();
  }
  function runtimeAuth(req, res, next) {
    if (!token) return res.status(503).json({ error: "Interne authenticatie is niet geconfigureerd" });
    const supplied = Buffer.from(String(extractToken(req) || ""));
    const expected = Buffer.from(token);
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return res.status(401).json({ error: "Ongeldig intern token" });
    next();
  }
  const limits = { standardHeaders: "draft-7", legacyHeaders: false, validate: { xForwardedForHeader: false },
    windowMs: 60_000, limit: 60, message: { error: "Te veel verzoeken; probeer het zo opnieuw" } };
  app.use(adminPath, rateLimit(limits), noStore, adminAuth);
  app.use(runtimePath, rateLimit(limits), noStore, runtimeAuth);
  const failure = res => res.status(503).json({ error: "Lijst ongeldig of onleesbaar; herstel of reset vereist" });
  app.get(adminPath, (req, res) => { try { res.json(store.read()); } catch { failure(res); } });
  app.get(runtimePath, (req, res) => {
    try { const { ids, source } = store.read(); res.json({ ids, source }); } catch { failure(res); }
  });
  app.post(adminPath, (req, res) => {
    const ids = req.body && req.body.ids;
    try { parseIds(ids, "Lijst"); } catch (error) { return res.status(400).json({ error: error.message }); }
    try { res.json(store.save(ids)); } catch { res.status(503).json({ error: "Lijst kon niet veilig worden opgeslagen" }); }
  });
  app.delete(adminPath, (req, res) => { try { res.json(store.reset()); } catch { failure(res); } });
}

module.exports = { ORCHESTRATOR_ID, parseIds, createDisabledWorkflowsStore, registerDisabledWorkflowRoutes };
