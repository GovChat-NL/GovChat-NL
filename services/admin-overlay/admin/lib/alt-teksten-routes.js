'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const { ApiError, MAX_BYTES_CEILING } = require('./alt-teksten-service');

// User routes of the Alt-teksten app (/govchat-api/alt-teksten/ behind the proxy).
function registerAltTekstenRoutes(app, { service, requireUser, publicBaseUrl }) {
  const router = express.Router();
  const sendError = (res, e) => {
    const status = Number.isInteger(e.status) ? e.status : 503;
    return res.status(status).json({ ok: false, error: { code: e.code || 'SERVICE_UNAVAILABLE', message: e instanceof ApiError ? e.message : 'Alt-teksten is niet beschikbaar' } });
  };
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff');
    if (!service.config().enabled) return sendError(res, new ApiError(404, 'DISABLED', 'Alt-teksten staat uit'));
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
    express.json({ limit: '1mb', strict: true }),
  ];
  const raw = express.raw({ type: () => true, limit: MAX_BYTES_CEILING });
  const header = (req, name) => { try { return decodeURIComponent(req.get(name) || ''); } catch { throw new ApiError(400, 'INVALID_INPUT', 'Ongeldige kopregel'); } };
  // Downloads are attachments with a fixed type; the name is encoded, never placed raw in the header.
  const download = (res, type, filename, body) => {
    res.set('Content-Type', type);
    res.set('Content-Disposition', `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(body);
  };
  router.get('/config', route((req, res) => res.json({ ok: true, ...service.publicConfig() })));
  router.get('/documents', route((req, res) => res.json({ ok: true, documents: service.documents(user(req)) })));
  // The admin limit is checked in the service; this is the hard ceiling.
  router.post('/documents', raw, route((req, res) => {
    res.status(202).json({ ok: true, document: service.upload(user(req), req.body, req.get('x-filename'), { context: req.get('x-context') || undefined, note: header(req, 'x-note') || undefined }) });
  }));
  router.get('/documents/:id', route((req, res) => res.json({ ok: true, document: service.getDocument(user(req), req.params.id) })));
  router.patch('/documents/:id', ...json, route((req, res) => res.json({ ok: true, document: service.update(user(req), req.params.id, req.body) })));
  router.delete('/documents/:id', route((req, res) => { service.remove(user(req), req.params.id); res.json({ ok: true }); }));
  router.post('/documents/:id/retry', route((req, res) => res.status(202).json({ ok: true, document: service.retry(user(req), req.params.id) })));
  router.post('/documents/:id/images', raw, route((req, res) => res.status(202).json({ ok: true, document: service.addPicture(user(req), req.params.id, req.body, req.get('x-filename')) })));
  router.get('/documents/:id/images/:image/preview', route((req, res) => { res.set('Content-Type', 'image/jpeg'); res.send(service.preview(user(req), req.params.id, req.params.image)); }));
  router.post('/documents/:id/images/:image/propose', route((req, res) => res.status(202).json({ ok: true, document: service.repropose(user(req), req.params.id, req.params.image) })));
  router.post('/documents/:id/decisions', ...json, route((req, res) => res.json({ ok: true, document: service.decide(user(req), req.params.id, req.body?.updates) })));
  router.get('/documents/:id/texts.txt', route((req, res) => { const file = service.texts(user(req), req.params.id); download(res, 'text/plain; charset=utf-8', file.filename, file.text); }));
  router.get('/documents/:id/export', route(async (req, res) => { const file = await service.exportDocument(user(req), req.params.id); download(res, file.type, file.filename, file.bytes); }));
  router.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return sendError(res, new ApiError(413, 'UPLOAD_TOO_LARGE', 'Invoer is te groot'));
    if (err.type === 'entity.parse.failed') return sendError(res, new ApiError(400, 'INVALID_JSON', 'Ongeldige JSON'));
    return sendError(res, err);
  });
  app.use('/api/alt-teksten', router);
}

// Admin panel (admin-overlay login): every setting, saved values win over the
// environment. Registered after the cookie and JSON parsers of the admin app.
function registerAltTekstenAdminRoutes(app, { settings, service, requireAdmin, isAuthenticated, sendView, onChange = () => {} }) {
  const api = '/api/admin/alt-teksten/settings';
  app.get('/alt-teksten-editor', requireAdmin, (req, res) => sendView(res, 'alt-teksten-editor.html', {}));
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
  const describe = async () => ({ ok: true, ...settings.describe(), state: await service.state() });
  // A failing publication must not undo a saved setting; the next start publishes again.
  const changed = () => { try { onChange(); } catch (error) { console.error(`[alt-teksten] apps.json niet gepubliceerd: ${error.message}`); } };
  const answer = (res, status) => error => res.status(status).json({ ok: false, error: { message: error.message } });
  app.get(api, (req, res) => { describe().then(body => res.json(body), answer(res, 503)); });
  app.put(api, (req, res) => {
    try { settings.save(req.body?.overrides); } catch (e) { return answer(res, 400)(e); }
    changed();
    describe().then(body => res.json(body), answer(res, 503));
  });
  app.delete(api, (req, res) => {
    try { settings.reset(); } catch (e) { return answer(res, 503)(e); }
    changed();
    describe().then(body => res.json(body), answer(res, 503));
  });
}

module.exports = { registerAltTekstenRoutes, registerAltTekstenAdminRoutes };
