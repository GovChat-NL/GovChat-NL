"use strict";
const rateLimit = require("express-rate-limit");
const { validateLanguage, LANGUAGE_CHOICES } = require("./speech-language");

function registerSpeechLanguageRoutes(app, { store, isAuthenticated }) {
  const adminPath = "/api/speech/language";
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
    try { res.json({ ...store.read(), choices: LANGUAGE_CHOICES }); }
    catch { res.status(503).json({ error: "Spraaktaalconfiguratie ongeldig of onbereikbaar; herstel of reset vereist" }); }
  });
  app.post(adminPath, (req, res) => {
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).join(",") !== "language") return res.status(400).json({ error: "Uitsluitend language toegestaan" });
    try { validateLanguage(req.body.language); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    try { res.json({ ...store.save(req.body.language), choices: LANGUAGE_CHOICES }); }
    catch { res.status(503).json({ error: "Spraaktaal kon niet veilig worden opgeslagen of gepubliceerd" }); }
  });
  app.delete(adminPath, (req, res) => {
    try { res.json({ ...store.reset(), choices: LANGUAGE_CHOICES }); }
    catch { res.status(503).json({ error: "Reset mislukt; controleer opslag en GOVCHAT_STT_DEFAULT_LANGUAGE" }); }
  });
  // Publish the effective environment/default language before accepting traffic.
  try { store.read(); }
  catch (error) { console.error("Spraaktaal: " + error.message); }
}

module.exports = { registerSpeechLanguageRoutes };
