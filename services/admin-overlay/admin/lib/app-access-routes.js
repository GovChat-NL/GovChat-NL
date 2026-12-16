"use strict";
const express = require("express");
const rateLimit = require("express-rate-limit");
const { ALWAYS_OPEN, APP_API_PATHS, AccessConfigError } = require("./app-access");
const { sameOriginWrite } = require("./admin-security");

const MESSAGES = {
  UNAUTHORIZED: "Niet ingelogd",
  APP_ACCESS_DENIED: "Je hebt geen toegang tot deze app. Vraag je beheerder om toegang.",
  APP_ACCESS_UNAVAILABLE: "De toegangsinstellingen zijn ongeldig of onbereikbaar. Neem contact op met je beheerder.",
};
// Older routes answer with a plain error text; their pages read it that way.
const PLAIN_ERROR_PATHS = new Set(["/api/image-jobs", "/api/transcript-sessions", "/api/beleidskompas-feedback"]);

// Register before the routes of the apps themselves. An app without groups
// passes straight through, so nothing changes until an administrator restricts an app.
function registerAppAccessGuards(app, { access, paths = APP_API_PATHS, log = console }) {
  for (const [id, mounts] of Object.entries(paths)) {
    for (const mount of mounts) {
      app.use(mount, async (req, res, next) => {
        const result = await access.check(req, id);
        if (result.allowed) return next();
        res.set("Cache-Control", "no-store");
        if (result.overage) log.warn(`[app-access] ${id}: token bevat geen groepenlijst (te veel groepen); toegang geweigerd`);
        const message = MESSAGES[result.code];
        return res.status(result.status).json(PLAIN_ERROR_PATHS.has(mount) ? { error: message, code: result.code } : { ok: false, error: { code: result.code, message } });
      });
    }
  }
}

function registerAppAccessRoutes(app, { store, access, isAuthenticated, requireAdminPage, sendView, readApps = () => null }) {
  const adminPath = "/api/admin/app-access";
  // Behind the proxy all requests can share one address: the limit is then per route, not per user.
  const limiter = limit => rateLimit({ windowMs: 60_000, limit, standardHeaders: "draft-7", legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { error: "Te veel verzoeken; probeer het zo opnieuw" } });
  const noStore = (req, res, next) => { res.set("Cache-Control", "no-store"); next(); };

  // The signed-in user's own answer: which restricted apps they may open.
  app.get("/api/apps/access", limiter(600), noStore, async (req, res) => {
    const result = await access.overview(req);
    if (result.status !== 200) return res.status(result.status).json({ ok: false, error: { code: result.code, message: MESSAGES[result.code] } });
    res.json({ ok: true, restricted: result.restricted, allowed: result.allowed });
  });

  if (requireAdminPage && sendView) app.get("/app-access-editor", requireAdminPage, (req, res) => sendView(res, "app-access-editor.html", {}));
  app.use(adminPath, limiter(60), noStore, express.json({ limit: "200kb", strict: true }), (req, res, next) => {
    if (!isAuthenticated(req)) return res.status(401).json({ error: "Beheerderssessie vereist" });
    if (req.method !== "GET") {
      if (!sameOriginWrite(req)) return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
      if (req.method === "PUT" && !req.is("application/json")) return res.status(415).json({ error: "JSON vereist" });
    }
    next();
  });
  app.use(adminPath, (err, req, res, next) => (err ? res.status(400).json({ error: "Ongeldige of te grote invoer" }) : next()));
  function describe() {
    let apps = [];
    try { apps = (readApps()?.apps || []).filter(a => a && typeof a.id === "string").map(a => ({ id: a.id, name: String(a.name || a.id), icon: String(a.icon || "") })); }
    catch { /* without the app list the editor shows the rules only */ }
    return { apps, always_open: [...ALWAYS_OPEN], enforced: Object.keys(APP_API_PATHS), environment: store.environment() };
  }
  const answer = (res, action) => {
    try { res.json({ ...action(), ...describe() }); }
    catch (error) {
      if (error instanceof AccessConfigError) return res.status(error.message.includes("reset vereist") || error.message.startsWith("GOVCHAT_") ? 503 : 400).json({ error: error.message, ...describe() });
      res.status(503).json({ error: "Toegangsinstellingen konden niet veilig worden gelezen of opgeslagen" });
    }
  };
  app.get(adminPath, (req, res) => answer(res, () => store.read()));
  app.put(adminPath, (req, res) => answer(res, () => store.save(req.body)));
  app.delete(adminPath, (req, res) => answer(res, () => store.reset()));
  // Publish the effective list of restricted apps before accepting traffic.
  try { store.read(); } catch (error) { console.error(`[app-access] ${error.message}; afgeschermde app-routes blijven dicht tot dit is hersteld`); }
}

module.exports = { registerAppAccessGuards, registerAppAccessRoutes };
