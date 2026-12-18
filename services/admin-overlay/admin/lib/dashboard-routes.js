'use strict';
// Pagina's Dashboard en Maandrapport en de API voor de indeling (alleen met
// beheerderssessie en volledig beheer: de routes staan niet in WRITE_AREAS en
// de pagina's niet in PAGE_AREAS van lib/admin-accounts.js). De blokken halen
// hun gegevens zelf op bij de bestaande API's van Beveiliging, Signalering,
// Gebruik en Waardering.
const { BLOCKS, PRESETS, SIZES, MAX_BLOCKS, KEYS } = require('./dashboard');
const { periodFromQuery } = require('./period');

const API = '/api/admin/dashboard';

function sameOrigin(req) {
  const origin = req.get('origin'), site = req.get('sec-fetch-site');
  let allowed = !origin;
  if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
  return allowed && (!site || ['same-origin', 'none'].includes(site));
}

function registerDashboardRoutes(app, { store, settings, timeline = null, adminOf = () => null, actorOf = () => '', isAuthenticated, requireAdmin, sendView }) {
  app.get('/mijn-dashboard', requireAdmin, (req, res) => sendView(res, 'mijn-dashboard.html', {}));
  app.get('/maandrapport', requireAdmin, (req, res) => sendView(res, 'maandrapport.html', {}));

  app.use(API, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });

  const fail = (res, error, fallback) => res.status(error.status === 400 || error.status === 409 ? error.status : 503)
    .json({ ok: false, error: { message: error.status === 400 || error.status === 409 ? error.message : fallback } });
  const overview = (req) => {
    const values = settings.values();
    return {
      ok: true,
      blocks: BLOCKS,
      presets: Object.fromEntries(Object.entries(PRESETS).map(([key, value]) => [key, value])),
      sizes: SIZES,
      maxBlocks: MAX_BLOCKS,
      layout: store.layoutFor(adminOf(req)),
      settings: { preset: values.preset, locked: values.locked, home: values.home },
    };
  };

  // Totalen per dag voor de tijdlijn waarmee je een periode kiest.
  app.get(`${API}/tijdlijn`, (req, res) => {
    if (!timeline) return res.status(404).json({ ok: false, error: { message: 'Niet beschikbaar' } });
    const { days } = periodFromQuery({ dagen: req.query.dagen }, { allowed: [30, 90, 180, 365], fallback: 90 });
    res.json({ ok: true, ...timeline(days) });
  });
  app.get(API, (req, res) => {
    try { res.json(overview(req)); } catch (e) { fail(res, e, 'Het dashboard kon niet worden geladen'); }
  });
  app.put(`${API}/indeling`, (req, res) => {
    try { store.savePersonal(adminOf(req), req.body); res.json(overview(req)); } catch (e) { fail(res, e, 'De indeling kon niet worden opgeslagen'); }
  });
  app.delete(`${API}/indeling`, (req, res) => {
    try { store.resetPersonal(adminOf(req)); res.json(overview(req)); } catch (e) { fail(res, e, 'De indeling kon niet worden teruggezet'); }
  });
  app.put(`${API}/standaard`, (req, res) => {
    try { store.saveStandard(req.body, actorOf(req)); res.json(overview(req)); } catch (e) { fail(res, e, 'De standaardindeling kon niet worden opgeslagen'); }
  });
  app.delete(`${API}/standaard`, (req, res) => {
    try { store.resetStandard(); res.json(overview(req)); } catch (e) { fail(res, e, 'De standaardindeling kon niet worden teruggezet'); }
  });

  const describe = () => ({ ok: true, settings: settings.describe(KEYS) });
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

module.exports = { registerDashboardRoutes, API };
