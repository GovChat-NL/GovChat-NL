"use strict";

// Beheerroutes voor CBS StatLine: status van de catalogus en de zoekindex, en een handmatige sync.
function registerCbsStatlineRoutes(app, { service, requireAuth }) {
  const base = "/api/orchestrator/cbs-statline";
  function noStore(req, res, next) { res.set("Cache-Control", "no-store"); next(); }
  function sameOrigin(req, res, next) {
    const origin = req.get("origin");
    const site = req.get("sec-fetch-site");
    let allowed = !origin;
    if (origin) {
      try { allowed = new URL(origin).host === req.get("host"); } catch { allowed = false; }
    }
    if (!allowed || (site && !["same-origin", "none"].includes(site))) return res.status(403).json({ ok: false, error: "Cross-site verzoek geweigerd" });
    next();
  }
  app.get(`${base}/status`, requireAuth, noStore, (req, res) => res.json({ ok: true, status: service.status() }));
  app.post(`${base}/sync`, requireAuth, noStore, sameOrigin, (req, res) => {
    // De sync kan minuten duren (embeddings); het paneel vraagt de voortgang op via status.
    service.sync().catch(() => {});
    res.status(202).json({ ok: true, status: service.status() });
  });
}

module.exports = { registerCbsStatlineRoutes };
