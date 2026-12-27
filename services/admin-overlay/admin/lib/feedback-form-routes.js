'use strict';
// Feedback en ideeën (docs/feedback-en-ideeen.md): de route waarmee een ingelogde
// gebruiker een bericht instuurt, en de beheerpagina met de API erachter.
// Geregistreerd na de cookie- en JSON-parsers van de admin-app.
const { rateLimit } = require('express-rate-limit');
const { TYPES, STATUSES, MAX_NOTE } = require('./feedback-form-store');

function sameOrigin(req) {
  const origin = req.get('origin'), site = req.get('sec-fetch-site');
  let allowed = !origin;
  if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
  return allowed && (!site || ['same-origin', 'none'].includes(site));
}
const filterFrom = query => ({
  type: Object.hasOwn(TYPES, query.type) ? query.type : '',
  status: Object.hasOwn(STATUSES, query.status) ? query.status : '',
});

function registerFeedbackFormRoutes(app, { store, settings, requireUser, requireAdmin, isAuthenticated, sendView }) {
  // ── Gebruikers ──────────────────────────────────────────────────
  // Alleen met het toegangstoken van LibreChat (Bearer), niet met een cookie: een andere
  // website kan dit verzoek dus niet namens de gebruiker sturen. Wie het was, komt uit
  // dat token en nooit uit de invoer.
  const userPath = '/api/feedback';
  // Achter de proxy kunnen alle verzoeken één adres delen; deze grens geldt dus voor de
  // route als geheel. Het maximum per gebruiker per dag staat in de opslag.
  const limit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { ok: false, error: { code: 'RATE_LIMITED', message: 'Te veel verzoeken; probeer het zo opnieuw' } } });
  app.post(userPath, limit, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { code: 'CROSS_SITE', message: 'Cross-site verzoek geweigerd' } });
    if (!req.is('application/json')) return res.status(415).json({ ok: false, error: { code: 'JSON_REQUIRED', message: 'JSON vereist' } });
    next();
  }, requireUser, (req, res) => {
    let values;
    try { values = settings.values(); }
    catch { return res.status(503).json({ ok: false, error: { code: 'UNAVAILABLE', message: 'Feedback sturen kan nu niet. Probeer het later opnieuw.' } }); }
    if (!values.enabled) return res.status(404).json({ ok: false, error: { code: 'DISABLED', message: 'Feedback sturen staat uit' } });
    try {
      const entry = store.add(req.librechatUser, req.body, { allowContact: values.allowContact, perUserPerDay: values.perUserPerDay });
      res.status(201).json({ ok: true, id: entry.id, contact: Boolean(entry.contact) });
    } catch (error) {
      if (error.code && error.status) return res.status(error.status).json({ ok: false, error: { code: error.code, message: error.message } });
      console.error(`[feedback] Opslaan mislukt: ${error.code || error.message}`);
      res.status(503).json({ ok: false, error: { code: 'UNAVAILABLE', message: 'Je bericht kon niet worden opgeslagen. Probeer het later opnieuw.' } });
    }
  });

  // ── Beheerders ──────────────────────────────────────────────────
  const api = '/api/admin/feedback';
  app.get('/feedback', requireAdmin, (req, res) => sendView(res, 'feedback.html', {}));
  app.use(api, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });
  const failed = (res, error, fallback) => {
    if (error.code && error.status) return res.status(error.status).json({ ok: false, error: { code: error.code, message: error.message } });
    console.error(`[feedback] ${fallback}: ${error.code || error.message}`);
    res.status(503).json({ ok: false, error: { message: fallback } });
  };
  const describeSettings = () => ({ ok: true, settings: settings.describe() });
  app.get(`${api}/settings`, (req, res) => {
    try { res.json(describeSettings()); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
  app.put(`${api}/settings`, (req, res) => {
    try { settings.save(req.body?.overrides); res.json(describeSettings()); }
    catch (e) { res.status(e.status === 400 ? 400 : 503).json({ ok: false, error: { message: e.status === 400 ? e.message : 'De instellingen konden niet worden opgeslagen' } }); }
  });
  app.delete(`${api}/settings`, (req, res) => {
    try { settings.reset(); res.json(describeSettings()); } catch { res.status(503).json({ ok: false, error: { message: 'De instellingen konden niet worden teruggezet' } }); }
  });
  app.get(`${api}/export.csv`, (req, res) => {
    try {
      const body = store.csv(filterFrom(req.query));
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="feedback-en-ideeen-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(body);
    } catch (error) { failed(res, error, 'De export is niet gelukt'); }
  });
  app.get(api, (req, res) => {
    try {
      const values = settings.values();
      res.json({ ok: true, enabled: values.enabled, retentionDays: values.retentionDays, entries: store.list(filterFrom(req.query)), counts: store.counts(), types: TYPES, statuses: STATUSES, maxNote: MAX_NOTE });
    } catch (error) { failed(res, error, 'De feedback kon niet worden geladen'); }
  });
  app.put(`${api}/:id`, (req, res) => {
    try { res.json({ ok: true, entry: store.update(String(req.params.id), req.body), counts: store.counts() }); }
    catch (error) { failed(res, error, 'De wijziging kon niet worden opgeslagen'); }
  });
  app.delete(`${api}/:id`, (req, res) => {
    try { store.remove(String(req.params.id)); res.json({ ok: true, counts: store.counts() }); }
    catch (error) { failed(res, error, 'De inzending kon niet worden verwijderd'); }
  });
}

module.exports = { registerFeedbackFormRoutes };
