'use strict';
// Beheerpagina Foutmeldingen (zoeken op referentiecode) en de route waarmee de
// chat een fout met zijn code meldt. Geregistreerd na de cookie- en JSON-parsers.
const { rateLimit } = require('express-rate-limit');
const { PARTS, normalizeReference } = require('./error-references');
const { summarizeErrors } = require('./error-kinds');
const { periodFromQuery } = require('./period');

function sameOrigin(req) {
  const origin = req.get('origin'), site = req.get('sec-fetch-site');
  let allowed = !origin;
  if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
  return allowed && (!site || ['same-origin', 'none'].includes(site));
}

function registerErrorReferenceRoutes(app, { references, requireAdmin, isAuthenticated, requireUser, sendView }) {
  const api = '/api/admin/error-references';
  app.get('/foutmeldingen', requireAdmin, (req, res) => sendView(res, 'foutmeldingen.html', {}));
  app.use(api, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });
  app.get(api, (req, res) => {
    const raw = String(req.query.code || '').slice(0, 40);
    if (raw) {
      const reference = normalizeReference(raw);
      if (!reference) return res.status(400).json({ ok: false, error: { message: 'Een referentiecode bestaat uit tien tekens: cijfers en de letters a tot en met f.' } });
      return res.json({ ok: true, reference, entries: references.find(reference), command: `make referentie CODE=${reference}` });
    }
    res.json({ ok: true, entries: references.recent(req.query.limit) });
  });
  // Fouten per soort (foutcode, of de status als er geen code is) over 1, 7 of 30 dagen.
  app.get(`${api}/soorten`, (req, res) => {
    const now = Date.now();
    let period;
    try { period = periodFromQuery(req.query, { now, allowed: [1, 7, 30, 90], fallback: 7, maxDays: 90 }); } catch (error) { return res.status(400).json({ ok: false, error: { code: error.code, message: error.message } }); }
    // Het register bewaart fouten hooguit 90 dagen; ophalen vanaf het begin van de vorige periode.
    const entries = references.since(Date.parse(`${period.previous[0]}T00:00:00Z`) - 86_400_000);
    const before = summarizeErrors(entries, { dayKeys: period.previous });
    res.json({ ok: true, ...summarizeErrors(entries, { dayKeys: period.days }), period: { from: period.from, to: period.to, custom: period.custom }, previous: { total: before.total }, retentionDays: references.values().retentionDays, generatedAt: new Date(now).toISOString() });
  });
  app.get(`${api}/settings`, (req, res) => {
    try { res.json({ ok: true, ...references.describe() }); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
  app.put(`${api}/settings`, (req, res) => {
    try { res.json({ ok: true, ...references.save(req.body?.overrides) }); }
    catch (e) {
      const input = e.status === 400;
      res.status(input ? 400 : 503).json({ ok: false, error: { message: input ? e.message : 'De instellingen konden niet worden opgeslagen' } });
    }
  });
  app.delete(`${api}/settings`, (req, res) => {
    try { res.json({ ok: true, ...references.reset() }); } catch { res.status(503).json({ ok: false, error: { message: 'De instellingen konden niet worden teruggezet' } }); }
  });

  // De chat meldt een fout die LibreChat toonde, met de code van het verzoek.
  // Alleen met het toegangstoken van LibreChat (Bearer), niet met een cookie: een
  // andere website kan dit verzoek dus niet namens de gebruiker sturen. Wie het
  // was, wordt niet bewaard.
  const reportPath = '/api/error-references';
  const limit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { error: 'Te veel verzoeken' } });
  app.post(reportPath, limit, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { code: 'CROSS_SITE' } });
    if (!req.is('application/json')) return res.status(415).json({ ok: false, error: { code: 'JSON_REQUIRED' } });
    next();
  }, requireUser, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reference = normalizeReference(body.reference);
    const part = PARTS.includes(body.part) && body.part !== 'beheer' ? body.part : '';
    const status = body.status === null || body.status === undefined ? null : Number(body.status);
    if (!reference || !part || (status !== null && !(Number.isInteger(status) && status >= 0 && status <= 599))) {
      return res.status(400).json({ ok: false, error: { code: 'INVALID_REPORT' } });
    }
    // Dezelfde code twee keer melden (bijvoorbeeld na opnieuw tekenen) levert één regel op.
    if (!references.find(reference).some(entry => entry.source === 'browser')) {
      references.record({ reference, source: 'browser', part, status });
    }
    res.status(204).end();
  });
}

module.exports = { registerErrorReferenceRoutes };
