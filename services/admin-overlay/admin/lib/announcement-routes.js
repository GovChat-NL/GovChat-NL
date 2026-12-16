'use strict';
// Beheerpagina en API voor de mededeling aan gebruikers (inlog van het
// beheerpaneel). Geregistreerd na de cookie- en JSON-parsers van de admin-app.
function registerAnnouncementRoutes(app, { settings, requireAdmin, isAuthenticated, sendView }) {
  const api = '/api/admin/announcement';
  app.get('/mededeling-editor', requireAdmin, (req, res) => sendView(res, 'mededeling-editor.html', {}));
  app.use(api, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      const origin = req.get('origin'), site = req.get('sec-fetch-site');
      let allowed = !origin;
      if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
      if (!allowed || (site && !['same-origin', 'none'].includes(site))) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });
  const describe = () => ({ ok: true, ...settings.describe() });
  app.get(api, (req, res) => {
    try { res.json(describe()); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
  app.put(api, (req, res) => {
    try { settings.save(req.body?.overrides); }
    catch (e) {
      const input = e.status === 400;
      return res.status(input ? 400 : 503).json({ ok: false, error: { message: input ? e.message : 'De mededeling kon niet worden opgeslagen of gepubliceerd' } });
    }
    res.json(describe());
  });
  app.delete(api, (req, res) => {
    try { settings.reset(); res.json(describe()); } catch { res.status(503).json({ ok: false, error: { message: 'De mededeling kon niet worden teruggezet' } }); }
  });
}

module.exports = { registerAnnouncementRoutes };
