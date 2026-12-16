"use strict";
// HTTP surface for Office documents:
//   /api/office/tools/:type      internal, called by the orchestrator workflow (service token)
//   /api/office/uploads/:type    internal, a file the user uploaded in the chat, kept so it can be changed (service token)
//   /api/office/files/:id        the user's own generated file (verified LibreChat session)
//   /api/office/config|templates administration (admin session, same-origin writes)

const crypto = require("node:crypto");
const express = require("express");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const { safeTokenEqual } = require("./utility-tools");
const { OfficeError, TYPES, TEMPLATE_MODES, TTL_HOURS } = require("./office-store");
const { createOfficeTool } = require("./office-tools");
const word = require("./office-word");
const powerpoint = require("./office-powerpoint");
const excel = require("./office-excel");
const { TEMPLATE_LIMITS, TemplateError, safeFilename } = require("./office-package");
const { cleanText } = require("./office-markdown");
const { openUpload } = require("./office-upload");

const TOOL_BODY_LIMIT = "512kb";
const MIME = Object.freeze({ word: word.DOCX_MIME, powerpoint: powerpoint.PPTX_MIME, excel: excel.XLSX_MIME });
const RENDERERS = Object.freeze({ word, powerpoint, excel });
const SAMPLE = Object.freeze({
  title: "Voorbeelddocument",
  subtitle: "Zo ziet een document met dit sjabloon eruit",
  markdown: [
    "## Aanleiding", "Dit is een voorbeeld met **vette** en *cursieve* tekst, zodat je de opmaak van het sjabloon kunt beoordelen.", "",
    "## Opsomming", "- Eerste punt", "- Tweede punt", "  - Onderliggend punt", "",
    "### Stappen", "1. Eerste stap", "2. Tweede stap", "",
    "## Tabel", "| Onderdeel | Waarde |", "|---|---|", "| Voorbeeld A | 12 |", "| Voorbeeld B | 34 |",
  ].join("\n"),
});

function attachment(res, filename, type, buffer) {
  const ascii = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  res.set({
    "Content-Type": type,
    "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Content-Length": String(buffer.length),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  res.end(buffer);
}

function fail(res, error) {
  if (error instanceof OfficeError || error instanceof TemplateError) {
    return res.status(error.status || 400).json({ ok: false, error: { code: error.code, message: error.message, ...(error.details || {}) } });
  }
  console.error(`[office] ${error?.code || error?.name || "INTERNAL_ERROR"}`);
  return res.status(500).json({ ok: false, error: { code: "INTERNAL_ERROR", message: "Er ging iets mis" } });
}

// The service sits behind the proxy and sees one address for everyone, so a limit counts per
// signed-in user, administrator session or service; only callers without any of those share one counter.
const limiter = (limit, identity) => rateLimit({ windowMs: 60_000, limit, standardHeaders: "draft-7", legacyHeaders: false,
  keyGenerator: (req) => { const who = identity(req); return who ? crypto.createHash("sha256").update(who).digest("hex") : "anonymous"; },
  validate: { xForwardedForHeader: false }, message: { ok: false, error: { code: "RATE_LIMITED", message: "Te veel verzoeken; probeer het zo opnieuw" } } });

/**
 * Body parsers that must run before the server's general 20 MB JSON parser. The caller is
 * checked first, so nothing is read into memory for someone who may not use the route.
 */
function registerOfficeParsers(app, { token, extractToken, isAuthenticated }) {
  const service = (req) => (token && safeTokenEqual(extractToken(req), token) ? "service" : "");
  app.use("/api/office/tools", limiter(600, service), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!token) return fail(res, new OfficeError("AUTH_NOT_CONFIGURED", "Interne authenticatie is niet ingesteld", 503));
    if (!safeTokenEqual(extractToken(req), token)) return fail(res, new OfficeError("UNAUTHORIZED", "Niet geautoriseerd", 401));
    return next();
  }, express.json({ limit: TOOL_BODY_LIMIT, strict: true }));
  // A file from the chat comes as raw bytes from the orchestrator workflow, never from a browser.
  app.use("/api/office/uploads", limiter(600, service), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!token) return fail(res, new OfficeError("AUTH_NOT_CONFIGURED", "Interne authenticatie is niet ingesteld", 503));
    if (!safeTokenEqual(extractToken(req), token)) return fail(res, new OfficeError("UNAUTHORIZED", "Niet geautoriseerd", 401));
    return next();
  }, express.raw({ type: "application/octet-stream", limit: TEMPLATE_LIMITS.bytes }));
  app.use("/api/office/templates", cookieParser(), limiter(120, (req) => (isAuthenticated(req) ? `admin:${req.cookies?.session}` : "")), (req, res, next) => {
    if (isAuthenticated(req)) return next();
    res.set("Cache-Control", "no-store");
    return res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Beheerderssessie vereist" } });
  }, express.raw({ type: "application/octet-stream", limit: TEMPLATE_LIMITS.bytes }));
  app.use(["/api/office/tools", "/api/office/uploads", "/api/office/templates"], (error, req, res, next) => {
    if (!error) return next();
    const tooLarge = error.type === "entity.too.large";
    return res.status(tooLarge ? 413 : 400).json({ ok: false, error: { code: tooLarge ? "INPUT_TOO_LARGE" : "INVALID_JSON", message: tooLarge ? "De invoer is te groot" : "Ongeldige invoer" } });
  });
}

function registerOfficeRoutes(app, { store, token, extractToken, isAuthenticated, requireAdminPage, sendView, resolveUser, timeZone }) {
  const tool = createOfficeTool({ store, timeZone });
  const wrap = (handler) => (req, res) => Promise.resolve().then(() => handler(req, res)).catch((error) => fail(res, error));

  // ── Orchestrator tool ──────────────────────────────────────────────
  app.post("/api/office/tools/:type", wrap(async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!token) throw new OfficeError("AUTH_NOT_CONFIGURED", "Interne authenticatie is niet ingesteld", 503);
    if (!safeTokenEqual(extractToken(req), token)) throw new OfficeError("UNAUTHORIZED", "Niet geautoriseerd", 401);
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new OfficeError("INVALID_INPUT", "JSON-object vereist");
    // The user id comes from the service-authenticated workflow, never from a model argument.
    if (typeof body.userId !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(body.userId)) throw new OfficeError("USER_REQUIRED", "Gebruikerscontext ontbreekt");
    res.json(await tool(req.params.type, body.userId, body.request));
  }));

  // ── A file the user uploaded in the chat ───────────────────────────
  // Kept for the same time as a generated file and only for its owner, so the assistant can change it on request.
  app.post("/api/office/uploads/:type", wrap((req, res) => {
    res.set("Cache-Control", "no-store");
    if (!token) throw new OfficeError("AUTH_NOT_CONFIGURED", "Interne authenticatie is niet ingesteld", 503);
    if (!safeTokenEqual(extractToken(req), token)) throw new OfficeError("UNAUTHORIZED", "Niet geautoriseerd", 401);
    const type = req.params.type;
    if (!Object.hasOwn(TYPES, type)) throw new OfficeError("UNKNOWN_TOOL", "Onbekend documenttype", 404);
    // The user id comes from the service-authenticated workflow, never from a model argument.
    const userId = String(req.query.user || "");
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(userId)) throw new OfficeError("USER_REQUIRED", "Gebruikerscontext ontbreekt");
    const settings = store.settings();
    if (settings[type].enabled !== true || settings[type].edit_enabled !== true) throw new OfficeError("EDIT_DISABLED", "Bestanden aanpassen is uitgeschakeld door de beheerder.", 403);
    if (!req.is("application/octet-stream") || !Buffer.isBuffer(req.body) || !req.body.length) throw new OfficeError("FILE_REQUIRED", "Stuur het bestand als bytes", 415);
    // A view on the same bytes that is a Buffer by construction, whatever the body parser produced.
    const bytes = Buffer.from(req.body.buffer, req.body.byteOffset, req.body.length);
    openUpload(bytes, type);
    const extension = `.${TYPES[type].extension}`;
    let filename = cleanText(String(req.query.filename || "")).replace(/[\\/<>:"|?*]/g, "_").replace(/\s+/g, " ").trim().slice(0, 120) || `bestand${extension}`;
    if (!filename.toLowerCase().endsWith(extension)) filename += extension;
    const meta = store.saveUpload(userId, { type, filename, buffer: bytes });
    res.status(201).json({ ok: true, file: { id: meta.id, name: meta.filename, expires_at: new Date(meta.expires_at).toISOString() } });
  }));

  // ── The user's own files ───────────────────────────────────────────
  const fileUser = (req) => { if (req.officeUser === undefined) req.officeUser = resolveUser(req) || null; return req.officeUser; };
  app.get("/api/office/files/:id/:name?", limiter(120, (req) => { const user = fileUser(req); return user ? `user:${user.id}` : ""; }), (req, res) => {
    const user = fileUser(req);
    // ?view=preview gives the read-only HTML view the chat shows before downloading.
    const preview = req.query.view === "preview";
    const file = user ? store.readFile(user.id, req.params.id, { preview }) : null;
    if (!file) {
      res.set("Cache-Control", "no-store");
      return res.status(404).type("text/plain; charset=utf-8").send("Dit bestand bestaat niet (meer), of je bent niet aangemeld als de gebruiker die het heeft laten maken.");
    }
    if (preview) {
      res.set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox" });
      return res.end(file.buffer);
    }
    return attachment(res, file.meta.filename, MIME[file.meta.type], file.buffer);
  });

  // ── Administration ─────────────────────────────────────────────────
  app.get("/office-editor", requireAdminPage, (req, res) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
    sendView(res, "office-editor.html");
  });

  const admin = ["/api/office/config", "/api/office/templates"];
  app.use(admin, limiter(120, (req) => (isAuthenticated(req) ? `admin:${req.cookies?.session}` : "")), (req, res, next) => {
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

  const overview = () => ({ ok: true, settings: store.settings(), templates: store.listTemplates(),
    types: Object.fromEntries(Object.entries(TYPES).map(([type, spec]) => [type, { label: spec.label, templateExtensions: spec.templateExtensions }])),
    limits: { template_modes: TEMPLATE_MODES, ttl_hours: TTL_HOURS, template_bytes: TEMPLATE_LIMITS.bytes } });

  app.get("/api/office/config", wrap((req, res) => res.json(overview())));
  app.post("/api/office/config", wrap((req, res) => {
    if (!req.is("application/json")) throw new OfficeError("JSON_REQUIRED", "JSON vereist", 415);
    store.saveSettings(req.body);
    res.json(overview());
  }));
  app.delete("/api/office/config", wrap((req, res) => { store.resetSettings(); res.json(overview()); }));

  app.post("/api/office/templates", wrap(async (req, res) => {
    const type = String(req.query.type || "");
    if (!Object.hasOwn(TYPES, type)) throw new OfficeError("INVALID_INPUT", "Onbekend documenttype");
    if (!req.is("application/octet-stream") || !Buffer.isBuffer(req.body) || !req.body.length) throw new OfficeError("FILE_REQUIRED", "Stuur het sjabloon als bestand", 415);
    const filename = String(req.query.filename || "").slice(0, 200);
    const extension = filename.split(".").pop().toLowerCase();
    if (!TYPES[type].templateExtensions.includes(extension)) {
      throw new OfficeError("TEMPLATE_EXTENSION", `Een ${TYPES[type].label}-sjabloon moet een ${TYPES[type].templateExtensions.map((ext) => `.${ext}`).join("- of ")}-bestand zijn`);
    }
    const template = store.addTemplate(type, filename, await RENDERERS[type].inspectTemplate(req.body));
    res.status(201).json({ ...overview(), created: template.id });
  }));
  app.patch("/api/office/templates/:id", wrap((req, res) => {
    if (!req.is("application/json")) throw new OfficeError("JSON_REQUIRED", "JSON vereist", 415);
    store.updateTemplate(req.params.id, req.body);
    res.json(overview());
  }));
  app.delete("/api/office/templates/:id", wrap((req, res) => { store.removeTemplate(req.params.id); res.json(overview()); }));
  // Lets an administrator check the result of a template before the assistant uses it.
  app.get("/api/office/templates/:id/preview", wrap(async (req, res) => {
    const template = store.loadTemplate(req.params.id);
    const fields = Object.fromEntries(template.fields.map((field) => [field, `(${field})`]));
    const buffer = await RENDERERS[template.type].renderTemplate({ ...SAMPLE, template, fields, timeZone: timeZone() });
    attachment(res, `voorbeeld-${safeFilename(template.name)}.${TYPES[template.type].extension}`, MIME[template.type], buffer);
  }));
  app.get("/api/office/preview/:type", (req, res, next) => (isAuthenticated(req) ? next() : res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Beheerderssessie vereist" } })),
    wrap(async (req, res) => {
      if (!Object.hasOwn(TYPES, req.params.type)) throw new OfficeError("INVALID_INPUT", "Onbekend documenttype", 404);
      attachment(res, `voorbeeld-zonder-sjabloon.${TYPES[req.params.type].extension}`, MIME[req.params.type], await RENDERERS[req.params.type].renderPlain({ ...SAMPLE, timeZone: timeZone() }));
    }));

  // Publish the effective policy before n8n asks for it, and drop expired files regularly.
  try { store.publish(); } catch (error) { console.error(`[office] Instellingen ongeldig: ${error.message}`); }
  const sweep = setInterval(() => { try { store.cleanupFiles(); } catch { /* next round */ } }, 15 * 60_000);
  sweep.unref();
  try { store.cleanupFiles(); } catch { /* next round */ }
}

module.exports = { registerOfficeParsers, registerOfficeRoutes, SAMPLE };
