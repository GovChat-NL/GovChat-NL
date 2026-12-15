"use strict";
const rateLimit = require("express-rate-limit");
const { validateOverride, MODE_CHOICES } = require("./tour");

function registerTourRoutes(app, { store, isAuthenticated }) {
  const adminPath = "/api/tour";
  // Behind the proxy all requests can share one address: the limit is then per route, not per user.
  const limit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { error: "Te veel verzoeken; probeer het zo opnieuw" } });
  app.use(adminPath, limit, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("Pragma", "no-cache");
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
  });
  app.get(adminPath, (req, res) => {
    try { res.json({ ...store.read(), choices: MODE_CHOICES }); }
    catch { res.status(503).json({ error: "Rondleidingconfiguratie ongeldig of onbereikbaar; herstel of reset vereist" }); }
  });
  app.post(adminPath, (req, res) => {
    try { validateOverride(req.body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    try { res.json({ ...store.save(req.body), choices: MODE_CHOICES }); }
    catch { res.status(503).json({ error: "Rondleiding kon niet veilig worden opgeslagen of gepubliceerd" }); }
  });
  app.delete(adminPath, (req, res) => {
    try { res.json({ ...store.reset(), choices: MODE_CHOICES }); }
    catch { res.status(503).json({ error: "Reset mislukt; controleer opslag, GOVCHAT_TOUR_MODE en GOVCHAT_TOUR_QUIZ" }); }
  });
  // Publish the effective environment/default settings before accepting traffic.
  try { store.read(); }
  catch (error) { console.error("Rondleiding: " + error.message); }
}

module.exports = { registerTourRoutes };
