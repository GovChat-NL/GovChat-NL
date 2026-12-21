"use strict";

const crypto = require("node:crypto");
const rateLimit = require("express-rate-limit");
const { resolveModel, SLOTS } = require("./orchestrator-models");
const { checkModels, describeMissing } = require("./litellm-model-catalog");
const { AUTO, RULES, chooseSlot, validateSettings, createAutoChoiceMemory } = require("./auto-model");

// Admin: GET/POST/DELETE /api/orchestrator/models (admin session, same-origin writes).
// Runtime (n8n): GET /api/internal/orchestrator/models?model=<slot> (bearer token) →
// only the LiteLLM model for that request, never the full private configuration.
// With a LiteLLM catalog, saving a model LiteLLM does not serve is refused and the
// admin view reports missing models. Without a catalog (or when LiteLLM is down)
// nothing is blocked; the check then reports "unavailable".
function registerModelRoutes(app, { store, auto = null, isAuthenticated, requireUser = null, choices = createAutoChoiceMemory(), token, extractToken, catalog, log = console }) {
  async function modelCheck(config, fresh = false) {
    if (!catalog) return checkModels(config, null);
    try { return checkModels(config, await catalog.list({ fresh })); }
    catch { return checkModels(config, null); }
  }
  const adminPath = "/api/orchestrator/models";
  const runtimePath = "/api/internal/orchestrator/models";
  function noStore(req, res, next) {
    res.set("Cache-Control", "no-store");
    res.set("Pragma", "no-cache");
    next();
  }
  function adminAuth(req, res, next) {
    if (!isAuthenticated(req)) return res.status(401).json({ error: "Beheerderssessie vereist" });
    if (req.method !== "GET") {
      const origin = req.get("origin");
      const site = req.get("sec-fetch-site");
      let allowed = !origin;
      if (origin) {
        try {
          const parsed = new URL(origin);
          allowed = ["http:", "https:"].includes(parsed.protocol) && parsed.origin === origin && parsed.host === req.get("host");
        } catch { allowed = false; }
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
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
      return res.status(401).json({ error: "Ongeldig intern token" });
    }
    next();
  }
  // n8n asks once per chat message, so the runtime limit is generous; it only caps abuse.
  // Behind the proxy all requests can share one address: the limit is then per route, not per user.
  const limits = { standardHeaders: "draft-7", legacyHeaders: false, validate: { xForwardedForHeader: false },
    message: { error: "Te veel verzoeken; probeer het zo opnieuw" } };
  const adminLimit = rateLimit({ ...limits, windowMs: 60_000, limit: 60 });
  const runtimeLimit = rateLimit({ ...limits, windowMs: 60_000, limit: 1200 });
  // De chat vraagt welk model Auto voor het laatste antwoord in dit gesprek koos. Alleen voor
  // ingelogde gebruikers; het antwoord is de naam van de keuze, nooit het LiteLLM-model.
  if (auto && requireUser) {
    const choiceLimit = rateLimit({ ...limits, windowMs: 60_000, limit: 600 });
    app.get("/api/orchestrator/auto-choice", choiceLimit, noStore, requireUser, (req, res) => {
      const found = choices.get(typeof req.query.chat === "string" ? req.query.chat : "");
      if (!found) return res.json({ slot: null });
      let label = "";
      try { const config = store.read(); if (config.models[found.slot].visible) label = config.models[found.slot].label; } catch { /* zonder naam geen regel */ }
      if (!label) return res.json({ slot: null });
      res.json({ slot: found.slot, label, at: found.at });
    });
  }
  app.use(adminPath, adminLimit, noStore, adminAuth);
  app.use(runtimePath, runtimeLimit, noStore, runtimeAuth);
  app.get(adminPath, async (req, res) => {
    let config;
    try { config = store.read(); }
    catch { return res.status(503).json({ error: "Modelkeuze ongeldig of onbereikbaar; herstel of reset vereist" }); }
    res.json({ ...config, modelCheck: await modelCheck(config) });
  });
  app.get(runtimePath, (req, res) => {
    const requested = typeof req.query.model === "string" ? req.query.model.slice(0, 32) : "";
    try {
      const config = store.read();
      // Keuze Auto: n8n stuurt kenmerken van het gesprek mee (alleen getallen), GovChat Admin
      // kiest het model. Staat Auto uit of is de instelling onleesbaar, dan de standaardkeuze.
      if (auto && requested.trim().toLowerCase() === AUTO && config.enabled) {
        let settings = null;
        try { settings = auto.read(); } catch (error) { log.error(`[models] ${error.message}`); }
        if (settings?.enabled) {
          const chosen = chooseSlot(config, settings, req.query);
          auto.record(chosen);
          // Het gespreksnummer gaat alleen mee om de keuze onder het antwoord te kunnen tonen.
          choices.remember(typeof req.query.chat === "string" ? req.query.chat : "", chosen.slot);
          return res.json({ slot: chosen.slot, litellm_model: config.models[chosen.slot].litellm_model, auto: true });
        }
      }
      res.json(resolveModel(config, requested));
    } catch { res.status(503).json({ error: "Modelkeuze ongeldig of onbereikbaar" }); }
  });
  // Auto: instellingen en hoe vaak Auto welk model koos (alleen tellingen per dag).
  if (auto) {
    const describe = () => ({ ...auto.read(), rules: RULES, usage: auto.summary({ days: 30 }) });
    app.get(`${adminPath}/auto`, (req, res) => {
      try { res.json(describe()); }
      catch { res.status(503).json({ error: "Instellingen van Auto ongeldig of onbereikbaar; herstel of reset vereist" }); }
    });
    app.post(`${adminPath}/auto`, (req, res) => {
      try { validateSettings(req.body); }
      catch (error) { return res.status(400).json({ error: error.message }); }
      try { auto.save(req.body); res.json(describe()); }
      catch { res.status(503).json({ error: "Instellingen van Auto konden niet veilig worden opgeslagen of gepubliceerd" }); }
    });
    app.delete(`${adminPath}/auto`, (req, res) => {
      try { auto.reset(); res.json(describe()); }
      catch { res.status(503).json({ error: "Reset mislukt; controleer opslag en omgeving" }); }
    });
    // Publiceer de instelling voordat LibreChat ernaar vraagt.
    try { auto.read(); } catch (error) { log.error(`[models] ${error.message}`); }
  }
  app.post(adminPath, async (req, res) => {
    const { validateConfig } = require("./orchestrator-models");
    let config;
    try { config = validateConfig(req.body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    const check = await modelCheck(config, true);
    if (check.status === "missing") {
      return res.status(400).json({ error: `LiteLLM kent deze modellen niet: ${describeMissing(check.missing)}. ` +
        `Kies een model uit de lijst van LiteLLM.`, modelCheck: check });
    }
    let saved;
    try { saved = store.save(req.body); }
    catch { return res.status(503).json({ error: "Modelkeuze kon niet veilig worden opgeslagen of gepubliceerd" }); }
    res.json({ ...saved, modelCheck: check });
  });
  app.delete(adminPath, async (req, res) => {
    let config;
    try { config = store.reset(); }
    catch { return res.status(503).json({ error: "Reset mislukt; controleer opslag en omgeving" }); }
    res.json({ ...config, modelCheck: await modelCheck(config, true) });
  });
  // Publish the effective environment/default metadata before accepting traffic.
  let startup;
  try { startup = store.read(); } catch (error) { log.error(`[models] ${error.message}`); }
  // Startup check: say loudly when a chosen model does not exist in LiteLLM,
  // instead of letting every chat fail with an empty reply.
  if (startup && catalog) {
    return modelCheck(startup, true).then(check => {
      if (check.status === "missing") {
        log.error(`[models] LiteLLM kent deze gekozen modellen niet: ${describeMissing(check.missing)}. ` +
          `Chats met deze keuze mislukken. Beschikbaar in LiteLLM: ${check.available.join(", ") || "(geen)"}. ` +
          "Pas N8N_ORCHESTRATOR_MODEL_* in .env of de modelkeuze in GovChat Admin aan.");
      } else if (check.status === "unavailable") {
        log.warn(`[models] Modelnamen niet gecontroleerd: ${check.reason}`);
      } else {
        log.log("[models] Alle gekozen modellen bestaan in LiteLLM");
      }
      return check;
    });
  }
  return Promise.resolve(null);
}

module.exports = { registerModelRoutes, SLOTS };
