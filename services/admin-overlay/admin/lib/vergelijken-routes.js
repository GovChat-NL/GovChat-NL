'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const { ApiError, MAX_BYTES_CEILING } = require('./vergelijken-service');
const { DOCX_MIME } = require('./vergelijken-export');

// User routes of the app Vergelijken (/govchat-api/vergelijken/ behind the proxy).
function registerVergelijkenRoutes(app, { service, requireUser, publicBaseUrl }) {
  const router = express.Router();
  const sendError = (res, e) => {
    const status = Number.isInteger(e.status) ? e.status : 503;
    return res.status(status).json({ ok: false, error: { code: e.code || 'SERVICE_UNAVAILABLE', message: status === 503 ? 'Vergelijken is niet beschikbaar' : e.message } });
  };
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff');
    if (!service.config().enabled) return sendError(res, new ApiError(404, 'DISABLED', 'Vergelijken staat uit'));
    next();
  }, cookieParser(), (req, res, next) => Promise.resolve(requireUser(req, res, next)).catch(e => sendError(res, e)));
  router.use((req, res, next) => {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(req.librechatUser?.id || ''))) return sendError(res, new ApiError(401, 'UNAUTHORIZED', 'Niet ingelogd'));
    const origin = req.get('origin'), site = req.get('sec-fetch-site');
    const bearerOnly = /^Bearer /i.test(req.get('authorization') || '') && !req.get('cookie') && !site;
    const mutation = !['GET', 'HEAD'].includes(req.method);
    if (site && site !== 'same-origin') return sendError(res, new ApiError(403, 'CROSS_SITE', 'Cross-site verzoek geweigerd'));
    if (origin || (mutation && !bearerOnly)) {
      let expected;
      try { expected = new URL(publicBaseUrl).origin; } catch { return sendError(res, new ApiError(503, 'ORIGIN_NOT_CONFIGURED', 'PUBLIC_BASE_URL ontbreekt')); }
      if (origin !== expected) return sendError(res, new ApiError(403, 'CROSS_SITE', 'Cross-origin verzoek geweigerd'));
    }
    next();
  });
  const user = req => req.librechatUser.id;
  const route = handler => (req, res) => Promise.resolve().then(() => handler(req, res)).catch(e => sendError(res, e));
  const json = [
    (req, res, next) => req.is('application/json') ? next() : sendError(res, new ApiError(415, 'INVALID_CONTENT_TYPE', 'Gebruik application/json')),
    // Two versions of at most 400.000 characters each.
    express.json({ limit: '4mb', strict: true }),
  ];
  router.get('/config', route((req, res) => res.json({ ok: true, ...service.publicConfig() })));
  // Reads the text of one document; nothing is stored. The admin limit is
  // checked in the service; this is the hard ceiling.
  router.post('/uploads', express.raw({ type: () => true, limit: MAX_BYTES_CEILING }), route(async (req, res) => {
    res.json({ ok: true, upload: await service.extract(user(req), req.body, req.get('x-filename')) });
  }));
  router.get('/comparisons', route((req, res) => res.json({ ok: true, comparisons: service.list(user(req)) })));
  router.post('/comparisons', ...json, route((req, res) => res.status(201).json({ ok: true, comparison: service.create(user(req), req.body) })));
  router.get('/comparisons/:id', route((req, res) => res.json({ ok: true, comparison: service.get(user(req), req.params.id) })));
  router.patch('/comparisons/:id', ...json, route((req, res) => {
    if (!req.body || Object.keys(req.body).join(',') !== 'title') throw new ApiError(400, 'INVALID_INPUT', 'Alleen title mag gewijzigd worden');
    res.json({ ok: true, comparison: service.rename(user(req), req.params.id, req.body.title) });
  }));
  router.delete('/comparisons/:id', route((req, res) => { service.remove(user(req), req.params.id); res.json({ ok: true }); }));
  router.put('/comparisons/:id/rows/:row/note', ...json, route((req, res) => {
    if (!req.body || Object.keys(req.body).join(',') !== 'text') throw new ApiError(400, 'INVALID_INPUT', 'Alleen text mag gewijzigd worden');
    res.json({ ok: true, row: service.setNote(user(req), req.params.id, req.params.row, req.body.text) });
  }));
  router.post('/comparisons/:id/explanation', route((req, res) => res.status(202).json({ ok: true, comparison: service.startExplanation(user(req), req.params.id) })));
  router.post('/comparisons/:id/explanation/cancel', route((req, res) => res.json({ ok: true, comparison: service.cancelExplanation(user(req), req.params.id) })));
  // The was-wordt table as a Word document. `toelichting=0` leaves the
  // explanations out, `opmaak=0` the changes in only layout or numbering.
  router.get('/comparisons/:id/export.docx', route(async (req, res) => {
    const file = await service.exportDocx(user(req), req.params.id, { notes: req.query.toelichting !== '0', layout: req.query.opmaak !== '0' });
    res.set('Content-Type', DOCX_MIME);
    res.set('Content-Disposition', `attachment; filename="was-wordt.docx"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    res.send(file.buffer);
  }));
  router.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return sendError(res, new ApiError(413, 'INPUT_TOO_LARGE', 'Invoer is te groot'));
    if (err.type === 'entity.parse.failed') return sendError(res, new ApiError(400, 'INVALID_JSON', 'Ongeldige JSON'));
    return sendError(res, err);
  });
  app.use('/api/vergelijken', router);
}

// Admin panel (admin-overlay login): every setting, saved values win over the
// environment. Registered after the cookie and JSON parsers of the admin app.
function registerVergelijkenAdminRoutes(app, { settings, service, requireAdmin, isAuthenticated, sendView, onChange = () => {} }) {
  const api = '/api/admin/vergelijken/settings';
  app.get('/vergelijken-editor', requireAdmin, (req, res) => sendView(res, 'vergelijken-editor.html', {}));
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
  const describe = () => ({ ok: true, ...settings.describe(), state: service.state() });
  const changed = () => { try { onChange(); } catch (error) { console.error(`[vergelijken] apps.json niet gepubliceerd: ${error.message}`); } };
  app.get(api, (req, res) => {
    try { res.json(describe()); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
  app.put(api, (req, res) => {
    try { settings.save(req.body?.overrides); } catch (e) { return res.status(400).json({ ok: false, error: { message: e.message } }); }
    changed();
    res.json(describe());
  });
  app.delete(api, (req, res) => {
    try { settings.reset(); changed(); res.json(describe()); } catch (e) { res.status(503).json({ ok: false, error: { message: e.message } }); }
  });
}

module.exports = { registerVergelijkenRoutes, registerVergelijkenAdminRoutes };
