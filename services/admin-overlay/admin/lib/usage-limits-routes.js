"use strict";
// Limieten per gebruiker en groep: de bewaking voor de apps, het antwoord voor
// de proxy bij een chatvraag, de interne route voor n8n (model en afbeelding)
// en de beheerpagina. Zie docs/limieten.md.
const crypto = require("node:crypto");
const express = require("express");
const rateLimit = require("express-rate-limit");
const { LimitConfigError, KINDS, QUESTIONS, IMAGES, modelKind } = require("./usage-limits");
const { membershipFromToken } = require("./app-access");
const { sameOriginWrite } = require("./admin-security");

// Het verzoek waarmee een app een nieuwe taak start. Alleen dat telt en wordt
// geweigerd: wie zijn limiet bereikt, kan lopend werk nog afmaken en downloaden.
const TASK_STARTS = Object.freeze([
  ["/api/vertaler/jobs", "vertaler"],
  ["/api/versimpelaar/jobs", "versimpelaar"],
  ["/api/anonimiseren/documents", "anonimiseren"],
  ["/api/alt-teksten/documents", "alt-teksten"],
  ["/api/transcriptie/sessions", "transcriptie"],
]);
const CHAT_CHECK = "/api/internal/limits/chat";
const CHAT_REFUSED = "/api/internal/limits/refused";
const CONSUME = "/api/internal/limits/consume";
const USER_ID = /^[A-Za-z0-9_-]{8,64}$/;
const MEMBER_TTL_MS = 12 * 3_600_000, MAX_MEMBERS = 20_000;

/**
 * Wie de gebruiker is en in welke groepen hij zit. De groepen staan in het
 * inlogtoken dat de browser meestuurt. n8n kent alleen het gebruikers-id;
 * daarom onthoudt het beheerpaneel de groepen van het laatste verzoek van die
 * gebruiker, alleen in het geheugen en hooguit twaalf uur.
 */
function createMembers({ verify, claims, now = () => Date.now() }) {
  const known = new Map();
  async function fromRequest(req) {
    const user = await verify(req);
    if (!user) return null;
    let names = ["groups", "roles"];
    try { names = claims(); } catch { /* zonder claims telt alleen de standaard en het e-mailadres */ }
    const member = { id: user.id, email: user.email, ids: membershipFromToken(user.token, names).ids };
    if (known.size >= MAX_MEMBERS) known.clear();
    known.set(member.id, { member, at: now() });
    return member;
  }
  function byId(id) {
    const hit = known.get(id);
    if (hit && now() - hit.at <= MEMBER_TTL_MS) return hit.member;
    known.delete(id);
    // Zonder recent verzoek: alleen de standaard geldt, geen groepen of uitzonderingen.
    return { id, email: "", ids: new Set() };
  }
  return { fromRequest, byId };
}

function registerUsageLimitGuards(app, { limits, store, members, token = "", extractToken = () => "", log = console }) {
  const enabled = () => { try { return store.read().enabled; } catch { return false; } };
  const body = result => ({ ok: false, code: result.code, kind: result.kind, scope: result.scope, limit: result.limit, error: result.message, message: result.message });
  const noStore = (req, res, next) => { res.set("Cache-Control", "no-store"); next(); };

  for (const [mount, id] of TASK_STARTS) {
    app.post(mount, async (req, res, next) => {
      if (!enabled()) return next();
      let result;
      // Wie niet is ingelogd, krijgt zijn 401 van de app zelf.
      try { const who = await members.fromRequest(req); if (!who) return next(); result = limits.consume(who, QUESTIONS); }
      catch (error) { log.error(`[limieten] ${id}: ${error.message}`); return next(); }
      if (result.allowed) return next();
      res.set("Cache-Control", "no-store");
      res.status(429).json({ ok: false, error: { code: result.code, message: result.message, kind: result.kind, scope: result.scope, limit: result.limit } });
    });
  }

  // Voor de proxy (auth_request) bij een chatvraag: 204 is doorgaan, 403 is
  // limiet bereikt. Bij twijfel altijd 204: of het token geldig is, beslist
  // LibreChat zelf, en een storing hier mag de chat niet stilleggen.
  const refused = new Map();
  app.get(CHAT_CHECK, noStore, async (req, res) => {
    if (req.get("x-original-method") !== "POST" || !enabled()) return res.status(204).end();
    try {
      const who = await members.fromRequest(req);
      if (!who) return res.status(204).end();
      const result = limits.consume(who, QUESTIONS);
      if (result.allowed) return res.status(204).end();
      if (refused.size > 5000) refused.clear();
      refused.set(String(req.get("x-request-id") || ""), { result, at: Date.now() });
      return res.status(403).end();
    } catch (error) { log.error(`[limieten] chat: ${error.message}`); return res.status(204).end(); }
  });
  // Het antwoord dat de gebruiker na een geweigerde chatvraag krijgt. De proxy
  // vraagt het direct na de weigering op met dezelfde referentiecode.
  app.get(CHAT_REFUSED, noStore, async (req, res) => {
    const key = String(req.get("x-request-id") || "");
    let result = refused.get(key)?.result;
    refused.delete(key);
    for (const [id, entry] of refused) if (Date.now() - entry.at > 60_000) refused.delete(id);
    if (!result) {
      try { const who = await members.fromRequest(req); const peek = who ? limits.peek(who, QUESTIONS) : null; if (peek && !peek.allowed) result = peek; } catch { /* algemene melding hieronder */ }
    }
    const fallback = "Je hebt je limiet bereikt. Probeer het later opnieuw.";
    res.status(429).json(result ? body(result) : { ok: false, code: "LIMIT_REACHED", error: fallback, message: fallback });
  });

  // Voor n8n, met het interne token: een afbeelding of een vraag aan een model
  // tellen voor de gebruiker van wie de bridge het id doorgaf.
  app.post(CONSUME, noStore, rateLimit({ windowMs: 60_000, limit: 2400, standardHeaders: "draft-7", legacyHeaders: false, validate: { xForwardedForHeader: false } }),
    express.json({ limit: "2kb", strict: true }), (req, res) => {
      if (!token) return res.status(503).json({ error: "Interne authenticatie is niet geconfigureerd" });
      const supplied = Buffer.from(String(extractToken(req) || "")), expected = Buffer.from(token);
      if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return res.status(401).json({ error: "Ongeldig intern token" });
      const user = typeof req.body?.user === "string" ? req.body.user.trim() : "", kind = String(req.body?.kind || "");
      if (!USER_ID.test(user) || !KINDS.includes(kind)) return res.status(400).json({ error: "Ongeldige gebruiker of soort" });
      const result = limits.consume(members.byId(user), kind);
      res.json(result.allowed ? { allowed: true } : { allowed: false, message: result.message, code: result.code });
    });
  app.use(CONSUME, (err, req, res, next) => (err ? res.status(400).json({ error: "Ongeldige invoer" }) : next()));
}

/**
 * Limiet per model, voor de route waar n8n het model van een vraag opvraagt.
 * Geeft null als de vraag door mag, anders de melding voor de gebruiker. De
 * vraag zelf is dan al geteld bij de proxy en gaat terug naar de gebruiker.
 */
function createModelLimit({ limits, members }) {
  return {
    /** Telt de vraag voor dit model; { allowed, message }. */
    consume(userId, slot) {
      if (!USER_ID.test(String(userId || ""))) return { allowed: true };
      const result = limits.consume(members.byId(userId), modelKind(slot));
      return result.allowed ? { allowed: true } : { allowed: false, message: result.message };
    },
    /** Kan dit model nog (zonder te tellen)? Voor de keuze Auto. */
    available(userId, slot) {
      if (!USER_ID.test(String(userId || ""))) return true;
      return limits.peek(members.byId(userId), modelKind(slot)).allowed;
    },
    refundQuestion(userId) { if (USER_ID.test(String(userId || ""))) limits.refund(members.byId(userId), QUESTIONS); },
  };
}

function registerUsageLimitRoutes(app, { store, limits, groupNames = () => [], models = () => [], isAuthenticated, requireAdminPage, sendView }) {
  const api = "/api/admin/limits";
  const limiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { error: "Te veel verzoeken; probeer het zo opnieuw" } });
  if (requireAdminPage && sendView) app.get("/limieten", requireAdminPage, (req, res) => sendView(res, "limieten.html", {}));
  app.use(api, limiter, express.json({ limit: "200kb", strict: true }), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!isAuthenticated(req)) return res.status(401).json({ error: "Beheerderssessie vereist" });
    if (req.method !== "GET") {
      if (!sameOriginWrite(req)) return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
      if (req.method === "PUT" && !req.is("application/json")) return res.status(415).json({ error: "JSON vereist" });
    }
    next();
  });
  app.use(api, (err, req, res, next) => (err ? res.status(400).json({ error: "Ongeldige of te grote invoer" }) : next()));
  const safe = (read, fallback) => { try { return read(); } catch { return fallback; } };
  // Groepen die bij Toegang tot apps al een naam hebben, en de modellen uit de modelkeuze.
  const describe = () => ({ environment: store.environment(), knownGroups: safe(groupNames, []), models: safe(models, []), overview: limits.overview() });
  const answer = (res, action) => {
    try { res.json({ ...action(), ...describe() }); }
    catch (error) {
      if (error instanceof LimitConfigError) return res.status(error.status).json({ error: error.message, ...describe() });
      res.status(503).json({ error: "De limieten konden niet veilig worden gelezen of opgeslagen" });
    }
  };
  app.get(api, (req, res) => answer(res, () => store.describe()));
  app.put(api, (req, res) => answer(res, () => { const { version, source, ...settings } = req.body || {}; return store.save(settings); }));
  app.delete(api, (req, res) => answer(res, () => store.reset()));
}

module.exports = { TASK_STARTS, CHAT_CHECK, CHAT_REFUSED, CONSUME, IMAGES, createMembers, createModelLimit, registerUsageLimitGuards, registerUsageLimitRoutes };
