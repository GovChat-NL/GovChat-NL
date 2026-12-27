'use strict';
// Beheerpagina Inzicht → Gebruik en de API erachter (alleen met beheerderssessie).
const { toCsv } = require('./usage-insights');
const { periodFromQuery } = require('./period');

const KEYS = Object.freeze(['usageEnabled', 'minGroup', 'usageMonths', 'slowFactor', 'targetUsers', 'monthlyBudget']);
const MESSAGES = Object.freeze({
  NOT_CONFIGURED: 'Inzicht is nog niet gekoppeld aan de gesprekkendatabase. Zie de uitleg op deze pagina.',
  UNAVAILABLE: 'De gesprekkendatabase is nu niet bereikbaar. Probeer het later opnieuw.',
  QUERY_FAILED: 'De telling is niet gelukt. Probeer het later opnieuw.',
  DISABLED: 'Het overzicht van gebruik staat uit. Zet het aan onder Instellingen.',
});
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function sameOrigin(req) {
  const origin = req.get('origin'), site = req.get('sec-fetch-site');
  let allowed = !origin;
  if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
  return allowed && (!site || ['same-origin', 'none'].includes(site));
}

function registerUsageInsightsRoutes(app, { insights, quality = null, appUsage = null, toolCalls = null, settings, configured, costsConfigured, requireAdmin, isAuthenticated, sendView }) {
  const api = '/api/admin/insights/usage';
  app.get('/gebruik', requireAdmin, (req, res) => sendView(res, 'gebruik.html', {}));
  app.use(api, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });
  function failed(res, error) {
    const code = MESSAGES[error.code] ? error.code : 'QUERY_FAILED';
    if (!['NOT_CONFIGURED', 'DISABLED'].includes(code)) console.error(`[inzicht] Gebruik: ${code}${error.cause?.codeName ? ` ${error.cause.codeName}` : ''}`);
    res.status(code === 'DISABLED' ? 409 : 503).json({ ok: false, error: { code, message: MESSAGES[code] } });
  }
  app.get(api, async (req, res) => {
    try { res.json({ ok: true, ...(await insights.overview({ fresh: req.query.fresh === '1' })) }); }
    catch (error) { failed(res, error); }
  });
  // Kwaliteit: responstijd per model, uploads, adoptie, kosten per gebruiker en budget.
  app.get(`${api}/kwaliteit`, async (req, res) => {
    if (!quality) return res.status(404).json({ ok: false, error: { message: 'Niet beschikbaar' } });
    try { res.json({ ok: true, ...(await quality.overview({ fresh: req.query.fresh === '1' })) }); }
    catch (error) { failed(res, error); }
  });
  // Apps buiten de chat: tellingen van het beheerpaneel zelf, ook zonder gesprekkendatabase.
  app.get(`${api}/apps`, (req, res) => {
    if (!appUsage) return res.status(404).json({ ok: false, error: { message: 'Niet beschikbaar' } });
    const values = settings.values();
    if (!values.usageEnabled) return failed(res, Object.assign(new Error('uit'), { code: 'DISABLED' }));
    let period;
    try { period = periodFromQuery(req.query, { allowed: [1, 7, 30, 90] }); } catch (error) { return res.status(400).json({ ok: false, error: { code: error.code, message: error.message } }); }
    const current = appUsage.summary({ dayKeys: period.days, minGroup: values.minGroup });
    const before = appUsage.summary({ dayKeys: period.previous, minGroup: values.minGroup });
    const visible = list => list.filter(a => a.used && !a.hidden);
    res.json({ ok: true, ...current, period: { from: period.from, to: period.to, custom: period.custom }, previous: { tasks: visible(before.apps).reduce((sum, a) => sum + a.tasks, 0), failed: visible(before.apps).reduce((sum, a) => sum + a.failed, 0) } });
  });
  // Hulpmiddelen van de assistent: aanroepen die via het beheerpaneel lopen, geslaagd en mislukt per foutcode.
  app.get(`${api}/hulpmiddelen`, (req, res) => {
    if (!toolCalls) return res.status(404).json({ ok: false, error: { message: 'Niet beschikbaar' } });
    if (!settings.values().usageEnabled) return failed(res, Object.assign(new Error('uit'), { code: 'DISABLED' }));
    let period;
    try { period = periodFromQuery(req.query, { allowed: [1, 7, 30, 90] }); } catch (error) { return res.status(400).json({ ok: false, error: { code: error.code, message: error.message } }); }
    const before = toolCalls.summary({ dayKeys: period.previous });
    res.json({ ok: true, ...toolCalls.summary({ dayKeys: period.days }), period: { from: period.from, to: period.to, custom: period.custom }, previous: { calls: before.calls, failed: before.failed } });
  });
  app.get(`${api}/export.csv`, async (req, res) => {
    const month = req.query.month === undefined ? '' : String(req.query.month);
    if (month && !MONTH.test(month)) return res.status(400).json({ ok: false, error: { message: 'Maand moet de vorm JJJJ-MM hebben' } });
    try {
      const csv = toCsv(await insights.overview(), month);
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="govchat-gebruik-${month || 'alle-maanden'}.csv"`);
      res.send(csv);
    } catch (error) { failed(res, error); }
  });
  const describe = () => ({ ok: true, configured, costsConfigured, settings: settings.describe(KEYS) });
  app.get(`${api}/settings`, (req, res) => {
    try { res.json(describe()); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
  app.put(`${api}/settings`, (req, res) => {
    const input = req.body?.overrides;
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => !KEYS.includes(key))) return res.status(400).json({ ok: false, error: { message: 'Onbekende instelling' } });
    try { settings.save(input); res.json(describe()); }
    catch (e) { res.status(e.status === 400 ? 400 : 503).json({ ok: false, error: { message: e.status === 400 ? e.message : 'De instellingen konden niet worden opgeslagen' } }); }
  });
  app.delete(`${api}/settings`, (req, res) => {
    try { settings.reset(KEYS); res.json(describe()); } catch { res.status(503).json({ ok: false, error: { message: 'De instellingen konden niet worden teruggezet' } }); }
  });
}

module.exports = { registerUsageInsightsRoutes, KEYS };
