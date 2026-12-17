"use strict";
const rateLimit = require("express-rate-limit");
const linkPreview = require("./link-preview");

const LOGO_FILES = ["assets/logo.svg", "assets/maskable-icon.png", "assets/icon-192x192.png"];
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

async function fetchBuffer(url, { timeoutMs = 3000, maxBytes = MAX_LOGO_BYTES, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!data.length || data.length > maxBytes) throw new Error("Bestand leeg of te groot");
  return data;
}

/**
 * Everything the image needs besides the admin settings, read from the running
 * chat: its active logo (GovChat-NL, own branding or LibreChat) and, with own
 * branding, the theme colour from its webmanifest.
 */
function createImageRenderer({ env = process.env, librechatURL, sharp = require("sharp"), fetchImpl = fetch, fontDir = linkPreview.DEFAULT_FONT_DIR }) {
  const base = librechatURL.endsWith("/") ? librechatURL : librechatURL + "/";
  async function logo() {
    for (const file of LOGO_FILES) {
      try { return await fetchBuffer(new URL(file, base).href, { fetchImpl }); } catch { /* next */ }
    }
    return null;
  }
  async function manifestColor() {
    if (env.BRANDING_MODE !== "custom") return "";
    try {
      const manifest = JSON.parse((await fetchBuffer(new URL("manifest.webmanifest", base).href, { fetchImpl, maxBytes: 64 * 1024 })).toString("utf8"));
      return linkPreview.validateColor(String(manifest.theme_color || ""));
    } catch { return ""; }
  }
  function host() {
    try { return new URL(linkPreview.httpURL(env.PUBLIC_BASE_URL || "", "PUBLIC_BASE_URL")).host; } catch { return ""; }
  }
  async function defaultColor() {
    const configured = (env.APP_PREVIEW_COLOR || "").trim();
    if (configured) { try { return linkPreview.validateColor(configured); } catch { /* fall through */ } }
    return (await manifestColor()) || linkPreview.DEFAULT_COLOR;
  }
  async function render(settings) {
    const appName = env.APP_TITLE || "GovChat-NL";
    return linkPreview.renderPreviewImage({
      sharp, appName, fontDir,
      description: linkPreview.effectiveDescription(settings.description, appName),
      color: settings.color || await defaultColor(),
      logo: await logo(), host: host(),
    });
  }
  return { render, defaultColor, host };
}

function registerLinkPreviewRoutes(app, { store, renderer, isAuthenticated, env = process.env }) {
  const adminPath = "/api/link-preview";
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
  async function describe(settings) {
    return {
      ...settings,
      appName: env.APP_TITLE || "GovChat-NL",
      host: renderer.host(),
      defaultColor: await renderer.defaultColor(),
      defaultDescription: linkPreview.effectiveDescription("", env.APP_TITLE || "GovChat-NL"),
      maxDescription: linkPreview.MAX_DESCRIPTION,
    };
  }
  function parse(req, res) {
    try { return linkPreview.validateSettings(req.body); }
    catch (error) { res.status(400).json({ error: error.message }); return null; }
  }
  app.get(adminPath, async (req, res) => {
    try { res.json(await describe(store.read())); }
    catch { res.status(503).json({ error: "Instellingen voor gedeelde links ongeldig of onbereikbaar; herstel of reset vereist" }); }
  });
  app.post(adminPath, async (req, res) => {
    const settings = parse(req, res);
    if (!settings) return;
    try { res.json(await describe(await store.save(settings))); }
    catch { res.status(503).json({ error: "Instellingen voor gedeelde links konden niet veilig worden opgeslagen of gepubliceerd" }); }
  });
  app.delete(adminPath, async (req, res) => {
    try { res.json(await describe(store.reset())); }
    catch { res.status(503).json({ error: "Reset mislukt; controleer de opslag en de serverinstellingen" }); }
  });
  // Preview of the image for settings that are not saved yet.
  app.post(`${adminPath}/image`, async (req, res) => {
    const settings = parse(req, res);
    if (!settings) return;
    try { res.type("png").send(await renderer.render(settings)); }
    catch { res.status(503).json({ error: "Voorbeeldafbeelding kon niet worden gemaakt" }); }
  });
}

module.exports = { registerLinkPreviewRoutes, createImageRenderer, fetchBuffer };
