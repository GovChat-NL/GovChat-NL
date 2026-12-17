"use strict";
// HTTP-oppervlak voor datasets:
//   /api/datasets/tool    intern, aangeroepen door de orkestrator-workflow en door andere tools (servicetoken)
//   /api/datasets/config  beheer (beheerderssessie, alleen schrijven vanaf dezelfde herkomst)

const crypto = require("node:crypto");
const express = require("express");
const rateLimit = require("express-rate-limit");
const { safeTokenEqual } = require("./utility-tools");
const { DatasetError, TTL_HOURS, MAX_ROWS } = require("./dataset-store");
const { createDatasetTool } = require("./dataset-tool");

// Een tool mag een volledige tabel aanleveren; dat is meer dan een model in één keer typt.
const TOOL_BODY_LIMIT = "8mb";

function fail(res, error) {
  if (error instanceof DatasetError) {
    return res.status(error.status || 400).json({ ok: false, error: { code: error.code, message: error.message, ...(error.details || {}) } });
  }
  console.error(`[datasets] ${error?.code || error?.name || "INTERNAL_ERROR"}`);
  return res.status(500).json({ ok: false, error: { code: "INTERNAL_ERROR", message: "Er ging iets mis" } });
}

const limiter = (limit, identity) => rateLimit({ windowMs: 60_000, limit, standardHeaders: "draft-7", legacyHeaders: false,
  keyGenerator: (req) => { const who = identity(req); return who ? crypto.createHash("sha256").update(who).digest("hex") : "anonymous"; },
  validate: { xForwardedForHeader: false }, message: { ok: false, error: { code: "RATE_LIMITED", message: "Te veel verzoeken; probeer het zo opnieuw" } } });

/** Moet vóór de algemene JSON-parser van de server staan. De aanroeper wordt eerst gecontroleerd. */
function registerDatasetParsers(app, { token, extractToken }) {
  const service = (req) => (token && safeTokenEqual(extractToken(req), token) ? "service" : "");
  app.use("/api/datasets/tool", limiter(600, service), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!token) return fail(res, new DatasetError("AUTH_NOT_CONFIGURED", "Interne authenticatie is niet ingesteld", 503));
    if (!safeTokenEqual(extractToken(req), token)) return fail(res, new DatasetError("UNAUTHORIZED", "Niet geautoriseerd", 401));
    return next();
  }, express.json({ limit: TOOL_BODY_LIMIT, strict: true }));
  app.use("/api/datasets/tool", (error, req, res, next) => {
    if (!error) return next();
    const tooLarge = error.type === "entity.too.large";
    return res.status(tooLarge ? 413 : 400).json({ ok: false, error: { code: tooLarge ? "INPUT_TOO_LARGE" : "INVALID_JSON", message: tooLarge ? "De invoer is te groot" : "Ongeldige invoer" } });
  });
}

function registerDatasetRoutes(app, { store, token, extractToken, isAuthenticated }) {
  const tool = createDatasetTool({ store });
  const wrap = (handler) => (req, res) => Promise.resolve().then(() => handler(req, res)).catch((error) => fail(res, error));

  app.post("/api/datasets/tool", wrap((req, res) => {
    res.set("Cache-Control", "no-store");
    if (!token) throw new DatasetError("AUTH_NOT_CONFIGURED", "Interne authenticatie is niet ingesteld", 503);
    if (!safeTokenEqual(extractToken(req), token)) throw new DatasetError("UNAUTHORIZED", "Niet geautoriseerd", 401);
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new DatasetError("INVALID_INPUT", "JSON-object vereist");
    // De gebruiker komt uit de workflow met servicetoken, nooit uit een argument van het model.
    if (typeof body.userId !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(body.userId)) throw new DatasetError("USER_REQUIRED", "Gebruikerscontext ontbreekt");
    res.json(tool(body.userId, body.request));
  }));

  app.use("/api/datasets/config", limiter(120, (req) => (isAuthenticated(req) ? `admin:${req.cookies?.session}` : "")), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Beheerderssessie vereist" } });
    if (!["GET", "HEAD"].includes(req.method)) {
      const origin = req.get("origin");
      const site = req.get("sec-fetch-site");
      let allowed = !origin;
      if (origin) {
        try { const parsed = new URL(origin); allowed = ["http:", "https:"].includes(parsed.protocol) && parsed.host === req.get("host"); }
        catch { allowed = false; }
      }
      if (!allowed || (site && !["same-origin", "none"].includes(site))) return res.status(403).json({ ok: false, error: { code: "CROSS_SITE", message: "Cross-site verzoek geweigerd" } });
    }
    return next();
  });
  const overview = () => ({ ok: true, settings: store.settings(), limits: { ttl_hours: TTL_HOURS, max_rows: MAX_ROWS } });
  app.get("/api/datasets/config", wrap((req, res) => res.json(overview())));
  app.post("/api/datasets/config", wrap((req, res) => {
    if (!req.is("application/json")) throw new DatasetError("JSON_REQUIRED", "JSON vereist", 415);
    store.saveSettings(req.body);
    res.json(overview());
  }));
  app.delete("/api/datasets/config", wrap((req, res) => { store.resetSettings(); res.json(overview()); }));

  // Publiceer het geldende beleid voordat n8n erom vraagt, en ruim verlopen datasets regelmatig op.
  try { store.publish(); } catch (error) { console.error(`[datasets] Instellingen ongeldig: ${error.message}`); }
  const sweep = setInterval(() => { try { store.cleanup(); } catch { /* volgende ronde */ } }, 15 * 60_000);
  sweep.unref();
  try { store.cleanup(); } catch { /* volgende ronde */ }
}

module.exports = { registerDatasetParsers, registerDatasetRoutes };
