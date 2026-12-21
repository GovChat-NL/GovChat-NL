'use strict';
// Beheerpagina Inzicht → Waardering en de API erachter (alleen met beheerderssessie).
const KEYS = Object.freeze(['feedbackEnabled', 'minGroup', 'weeks', 'suggestionsEnabled', 'suggestionsPerConversation']);
const MESSAGES = Object.freeze({
  NOT_CONFIGURED: 'Inzicht is nog niet gekoppeld aan de gesprekkendatabase. Zie de uitleg op deze pagina.',
  UNAVAILABLE: 'De gesprekkendatabase is nu niet bereikbaar. Probeer het later opnieuw.',
  QUERY_FAILED: 'De telling is niet gelukt. Probeer het later opnieuw.',
  DISABLED: 'Het overzicht van waarderingen staat uit. Zet het aan onder Instellingen.',
});

function sameOrigin(req) {
  const origin = req.get('origin'), site = req.get('sec-fetch-site');
  let allowed = !origin;
  if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
  return allowed && (!site || ['same-origin', 'none'].includes(site));
}

function registerFeedbackInsightsRoutes(app, { insights, settings, configured, requireAdmin, isAuthenticated, sendView, onSettingsChange = () => {} }) {
  const api = '/api/admin/insights/feedback';
  app.get('/waardering', requireAdmin, (req, res) => sendView(res, 'waardering.html', {}));
  app.use(api, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });
  app.get(api, async (req, res) => {
    try { res.json({ ok: true, ...(await insights.overview({ fresh: req.query.fresh === '1' })) }); }
    catch (error) {
      const code = MESSAGES[error.code] ? error.code : 'QUERY_FAILED';
      if (!['NOT_CONFIGURED', 'DISABLED'].includes(code)) console.error(`[inzicht] Waardering: ${code}${error.cause?.codeName ? ` ${error.cause.codeName}` : ''}`);
      res.status(code === 'DISABLED' ? 409 : 503).json({ ok: false, error: { code, message: MESSAGES[code] } });
    }
  });
  const describe = () => ({ ok: true, configured, settings: settings.describe(KEYS) });
  app.get(`${api}/settings`, (req, res) => {
    try { res.json(describe()); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
  app.put(`${api}/settings`, (req, res) => {
    const input = req.body?.overrides;
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => !KEYS.includes(key))) return res.status(400).json({ ok: false, error: { message: 'Onbekende instelling' } });
    try { settings.save(input); onSettingsChange(); res.json(describe()); }
    catch (e) { res.status(e.status === 400 ? 400 : 503).json({ ok: false, error: { message: e.status === 400 ? e.message : 'De instellingen konden niet worden opgeslagen' } }); }
  });
  app.delete(`${api}/settings`, (req, res) => {
    try { settings.reset(KEYS); onSettingsChange(); res.json(describe()); } catch { res.status(503).json({ ok: false, error: { message: 'De instellingen konden niet worden teruggezet' } }); }
  });
}

module.exports = { registerFeedbackInsightsRoutes, KEYS };
