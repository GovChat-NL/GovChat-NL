'use strict';
// Beheerpagina Signalering en de API erachter (alleen met beheerderssessie en
// volledig beheer: de routes staan niet in WRITE_AREAS en de pagina niet in
// PAGE_AREAS van lib/admin-accounts.js).
const { KEYS } = require('./alert-settings');

const API = '/api/admin/alerts';

function sameOrigin(req) {
  const origin = req.get('origin'), site = req.get('sec-fetch-site');
  let allowed = !origin;
  if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
  return allowed && (!site || ['same-origin', 'none'].includes(site));
}

function registerAlertRoutes(app, { settings, alerts, signals, secrets, environmentOnly = () => ({}), actorOf = () => '', isAuthenticated, requireAdmin, sendView, now = () => Date.now() }) {
  app.get('/signalering', requireAdmin, (req, res) => sendView(res, 'signalering.html', {}));

  app.use(API, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });

  app.get(API, async (req, res) => {
    try {
      const values = settings.values();
      const list = await signals();
      res.json({
        ok: true,
        generatedAt: new Date(now()).toISOString(),
        enabled: values.enabled,
        minSeverity: values.minSeverity,
        signals: list,
        secrets: secrets.list({ maxAgeDays: values.secretMaxAgeDays, warnDays: values.secretWarnDays, expiry: values.secretExpiry }),
        channels: alerts.channels(),
        history: alerts.history(Math.min(200, Number(req.query.aantal) || 50)),
      });
    } catch (error) {
      res.status(503).json({ ok: false, error: { message: 'De signalen konden niet worden berekend' } });
    }
  });

  app.post(`${API}/test`, async (req, res) => {
    try { res.json({ ok: true, alert: await alerts.test(actorOf(req)) }); }
    catch { res.status(503).json({ ok: false, error: { message: 'De testmelding kon niet worden verstuurd' } }); }
  });

  const describe = () => ({ ok: true, settings: settings.describe(KEYS), environmentOnly: environmentOnly() });
  app.get(`${API}/settings`, (req, res) => {
    try { res.json(describe()); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
  app.put(`${API}/settings`, (req, res) => {
    const input = req.body?.overrides;
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => !KEYS.includes(key))) return res.status(400).json({ ok: false, error: { message: 'Onbekende instelling' } });
    try { settings.save(input); res.json(describe()); }
    catch (e) { res.status(e.status === 400 ? 400 : 503).json({ ok: false, error: { message: e.status === 400 ? e.message : 'De instellingen konden niet worden opgeslagen' } }); }
  });
  app.delete(`${API}/settings`, (req, res) => {
    try { settings.reset(KEYS); res.json(describe()); } catch { res.status(503).json({ ok: false, error: { message: 'De instellingen konden niet worden teruggezet' } }); }
  });
}

module.exports = { registerAlertRoutes, API };
