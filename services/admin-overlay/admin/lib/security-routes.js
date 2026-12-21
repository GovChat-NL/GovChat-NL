'use strict';
// Beheerpagina Beveiliging en de API erachter (alleen met beheerderssessie).
// Lezen mag iedere rol die de pagina mag zien; wijzigen (instellingen, een
// sessie afmelden) vraagt volledig beheer: die routes staan niet in
// WRITE_AREAS van lib/admin-accounts.js.

const fs = require('node:fs');
const path = require('node:path');
const { matcher, plainAddress } = require('./client-address');
const { configChecks, loginSummary, sensitiveChanges, summarizeChecks } = require('./security-overview');
const { detectAttacks, findingsPerDay, LIMITS } = require('./attack-patterns');
const { periodFromQuery, between, shift } = require('./period');

const API = '/api/admin/security';
const KEYS = Object.freeze(['enabled', 'mapEnabled', 'minGroup', 'adminFailureCities', 'retentionDays', 'allowedNetworks']);
const MAP_FILE = path.join(__dirname, '..', 'views', 'admin-assets', 'wereldkaart.json');

function sameOrigin(req) {
  const origin = req.get('origin'), site = req.get('sec-fetch-site');
  let allowed = !origin;
  if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
  return allowed && (!site || ['same-origin', 'none'].includes(site));
}

function registerSecurityRoutes(app, {
  settings, audit, geo, geoLookup, visitLog = () => null, sessions, snapshot, isAuthenticated, requireAdmin, sendView,
  errors = () => [], failedPerHour = () => 0, now = () => Date.now(),
}) {
  app.get('/beveiliging', requireAdmin, (req, res) => sendView(res, 'beveiliging.html', {}));

  // Kaartcontouren: vaste, openbare gegevens (Natural Earth), maar alleen voor beheerders nodig.
  app.get('/admin-assets/wereldkaart.json', (req, res) => {
    if (!isAuthenticated(req)) return res.status(401).end();
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
    res.type('application/json').sendFile(MAP_FILE);
  });

  app.use(API, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });

  const placeName = (ip) => {
    if (!geoLookup) return '';
    const place = geoLookup.lookup(ip);
    if (place.kind === 'intern') return 'Intern netwerk';
    if (place.kind !== 'plaats') return '';
    return place.city ? `${place.city}, ${place.country}` : place.country;
  };

  app.get(API, (req, res) => {
    const values = settings.values();
    if (!values.enabled) return res.status(409).json({ ok: false, error: { code: 'DISABLED', message: 'Het beveiligingsoverzicht staat uit. Zet het aan onder Instellingen.' } });
    const entries = audit.all();
    const at = now();
    const checks = configChecks({ ...snapshot(req), allowedNetworks: values.allowedNetworks, mapEnabled: values.mapEnabled, geo: geoLookup ? geoLookup.status() : null, visitLog: visitLog() });
    const own = sessions.codeOf(req);
    res.json({
      ok: true,
      generatedAt: new Date(at).toISOString(),
      you: { ip: plainAddress(req.ip), place: placeName(req.ip), session: own },
      logins: loginSummary(entries, { now: at, place: placeName }),
      changes: sensitiveChanges(entries, { now: at, days: 30 }),
      checks, checkCounts: summarizeChecks(checks),
      sessions: sessions.list().map(session => ({ ...session, place: session.ip ? placeName(session.ip) : '', own: session.code === own })),
      map: { enabled: values.mapEnabled },
    });
  });

  app.get(`${API}/kaart`, (req, res) => {
    const values = settings.values();
    if (!values.mapEnabled) return res.status(409).json({ ok: false, error: { code: 'DISABLED', message: 'De kaart staat uit. Zet hem aan onder Instellingen.' } });
    const days = [1, 7, 30, 90].includes(Number(req.query.dagen)) ? Number(req.query.dagen) : 7;
    geo.prune(values.retentionDays);
    res.json({ ok: true, ...geo.summary({ days: Math.min(days, values.retentionDays), minGroup: values.minGroup, alwaysShowAdminFailures: values.adminFailureCities }), geo: geoLookup ? geoLookup.status() : null, visitLog: visitLog() });
  });

  // Mogelijke aanvallen in de gekozen periode (hooguit 90 dagen). Zie lib/attack-patterns.js.
  app.get(`${API}/aanvallen`, (req, res) => {
    const values = settings.values();
    if (!values.enabled) return res.status(409).json({ ok: false, error: { code: 'DISABLED', message: 'Het beveiligingsoverzicht staat uit. Zet het aan onder Instellingen.' } });
    let period;
    try { period = periodFromQuery(req.query, { now: now(), fallback: 7, maxDays: 90 }); }
    catch (e) { return res.status(400).json({ ok: false, error: { code: e.code, message: e.message } }); }
    const from = Date.parse(`${period.from}T00:00:00Z`) - 2 * 3_600_000, to = Date.parse(`${period.to}T23:59:59Z`);
    const chatDays = between(shift(period.from, -7), period.to);
    const result = detectAttacks({
      audit: audit.all(), errors: errors(from - 8 * 86_400_000), failedPerHour: failedPerHour(),
      chatFailures: values.mapEnabled ? geo.daily('chat_mislukt', chatDays) : [],
      locate: (ip) => (geoLookup ? geoLookup.lookup(ip) : { kind: 'onbekend' }), from, to, now: now(),
    });
    const days = between(period.from, period.to);
    res.json({
      ok: true, period: { from: period.from, to: period.to, custom: period.custom }, ...result,
      perDay: findingsPerDay(result.findings, days), days,
      sources: { beheer: true, chat: Boolean(values.mapEnabled), filter: true },
      limits: LIMITS.map(([title, text]) => ({ title, text })),
    });
  });

  app.delete(`${API}/sessies/:code`, (req, res) => {
    const code = String(req.params.code || '');
    if (!/^[0-9a-f]{8}$/.test(code)) return res.status(400).json({ ok: false, error: { message: 'Ongeldige sessiecode' } });
    const ended = sessions.end(code, req);
    if (!ended) return res.status(404).json({ ok: false, error: { message: 'Deze sessie bestaat niet meer' } });
    res.json({ ok: true, own: ended.own });
  });

  const describe = () => ({ ok: true, settings: settings.describe(KEYS), environmentOnly: snapshot.environmentOnly ? snapshot.environmentOnly() : {} });
  app.get(`${API}/settings`, (req, res) => {
    try { res.json(describe()); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
  app.put(`${API}/settings`, (req, res) => {
    const input = req.body?.overrides;
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => !KEYS.includes(key))) return res.status(400).json({ ok: false, error: { message: 'Onbekende instelling' } });
    let next;
    try { next = settings.preview(input); } catch (e) { return res.status(400).json({ ok: false, error: { message: e.message } }); }
    // Een lijst waar het eigen adres niet in staat, sluit de beheerder buiten.
    if (next.allowedNetworks.length) {
      const allowed = matcher(next.allowedNetworks);
      if (!allowed(req.ip)) return res.status(400).json({ ok: false, error: { code: 'EIGEN_ADRES', message: `Je eigen adres (${plainAddress(req.ip)}) valt buiten deze netwerken. Voeg het toe, anders kun je het paneel niet meer bereiken.` } });
    }
    try { settings.save(input); res.json(describe()); }
    catch (e) { res.status(e.status === 400 ? 400 : 503).json({ ok: false, error: { message: e.status === 400 ? e.message : 'De instellingen konden niet worden opgeslagen' } }); }
  });
  app.delete(`${API}/settings`, (req, res) => {
    try { settings.reset(KEYS); res.json(describe()); } catch { res.status(503).json({ ok: false, error: { message: 'De instellingen konden niet worden teruggezet' } }); }
  });
}

/** Controleert bij het starten dat het kaartbestand er is (het hoort bij de code). */
function mapAssetPresent() {
  try { return fs.statSync(MAP_FILE).size > 0; } catch { return false; }
}

module.exports = { registerSecurityRoutes, mapAssetPresent, KEYS, API };
