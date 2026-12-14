"use strict";

const crypto = require("node:crypto");
const rateLimit = require("express-rate-limit");
const { resolveModel, SLOTS } = require("./orchestrator-models");

// Admin: GET/POST/DELETE /api/orchestrator/models (admin session, same-origin writes).
// Runtime (n8n): GET /api/internal/orchestrator/models?model=<slot> (bearer token) →
// only the LiteLLM model for that request, never the full private configuration.
function registerModelRoutes(app, { store, isAuthenticated, token, extractToken }) {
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
  app.use(adminPath, adminLimit, noStore, adminAuth);
  app.use(runtimePath, runtimeLimit, noStore, runtimeAuth);
  app.get(adminPath, (req, res) => {
    try { res.json(store.read()); }
    catch { res.status(503).json({ error: "Modelkeuze ongeldig of onbereikbaar; herstel of reset vereist" }); }
  });
  app.get(runtimePath, (req, res) => {
    const requested = typeof req.query.model === "string" ? req.query.model.slice(0, 32) : "";
    try { res.json(resolveModel(store.read(), requested)); }
    catch { res.status(503).json({ error: "Modelkeuze ongeldig of onbereikbaar" }); }
  });
  app.post(adminPath, (req, res) => {
    const { validateConfig } = require("./orchestrator-models");
    try { validateConfig(req.body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    try { res.json(store.save(req.body)); }
    catch { res.status(503).json({ error: "Modelkeuze kon niet veilig worden opgeslagen of gepubliceerd" }); }
  });
  app.delete(adminPath, (req, res) => {
    try { res.json(store.reset()); }
    catch { res.status(503).json({ error: "Reset mislukt; controleer opslag en omgeving" }); }
  });
  // Publish the effective environment/default metadata before accepting traffic.
  try { store.read(); } catch (error) { console.error(`[models] ${error.message}`); }
}

module.exports = { registerModelRoutes, SLOTS };
