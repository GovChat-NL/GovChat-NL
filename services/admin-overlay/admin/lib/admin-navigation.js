"use strict";

const ADMIN_PAGES = new Set([
  "/login", "/logout", "/dashboard", "/help-editor", "/apps-editor",
  "/crawler-editor", "/orchestrator-editor", "/beleidskompas-editor", "/ingest-history", "/vector-sync", "/transcriptie-editor", "/vertaler-editor", "/anonimiseren-editor", "/alt-teksten-editor", "/vergelijken-editor", "/office-editor", "/status", "/mededeling-editor", "/app-access-editor", "/audit", "/tour-editor", "/beheerders", "/foutmeldingen", "/waardering", "/gebruik", "/functionaliteiten", "/beveiliging", "/signalering", "/mijn-dashboard", "/maandrapport", "/archief",
]);

/** Resolve a fixed admin page without discarding a browser-side proxy prefix. */
function adminRedirectPath(requestPath, target) {
  if (!ADMIN_PAGES.has(target)) throw new TypeError("Expected a fixed admin page");
  const parentLevels = Math.max(0, requestPath.split("/").length - 2);
  return "../".repeat(parentLevels) + target.slice(1);
}

/** Relative links and fetches use the same directory on every admin page. */
function canonicalizeAdminPage(req, res, next) {
  const target = req.path.slice(0, -1);
  if (req.method !== "GET" || !req.path.endsWith("/") || !ADMIN_PAGES.has(target)) {
    return next();
  }
  res.set("Cache-Control", "no-store");
  return res.redirect(adminRedirectPath(req.path, target));
}

module.exports = { adminRedirectPath, canonicalizeAdminPage };
