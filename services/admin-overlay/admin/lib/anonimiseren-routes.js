'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const { ApiError, MAX_BYTES_CEILING } = require('./anonimiseren-service');

// A signed-in LibreChat user, on a request from GovChat itself.
function sameSiteUser(publicBaseUrl, sendError) {
  return (req, res, next) => {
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
  };
}

// User routes of the Anonimiseren app (/govchat-api/anonimiseren/ behind the proxy).
function registerAnonimiserenRoutes(app, { service, requireUser, publicBaseUrl }) {
  const router = express.Router();
  const sendError = (res, e) => {
    const status = Number.isInteger(e.status) ? e.status : 503;
    return res.status(status).json({ ok: false, error: { code: e.code || 'SERVICE_UNAVAILABLE', message: e instanceof ApiError ? e.message : 'Anonimiseren is niet beschikbaar' } });
  };
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff');
    if (!service.config().enabled) return sendError(res, new ApiError(404, 'DISABLED', 'Anonimiseren staat uit'));
    next();
  }, cookieParser(), (req, res, next) => Promise.resolve(requireUser(req, res, next)).catch(e => sendError(res, e)));
  router.use(sameSiteUser(publicBaseUrl, sendError));
  const user = req => req.librechatUser.id;
  const route = handler => (req, res) => Promise.resolve().then(() => handler(req, res)).catch(e => sendError(res, e));
  const json = [
    (req, res, next) => req.is('application/json') ? next() : sendError(res, new ApiError(415, 'INVALID_CONTENT_TYPE', 'Gebruik application/json')),
    express.json({ limit: '2mb', strict: true }),
  ];
  // Downloads are attachments with a fixed type; the name is encoded, never
  // placed raw in the header.
  const download = (res, type, filename, body) => {
    res.set('Content-Type', type);
    res.set('Content-Disposition', `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(body);
  };
  router.get('/config', route((req, res) => res.json({ ok: true, ...service.publicConfig() })));
  router.get('/documents', route((req, res) => res.json({ ok: true, documents: service.documents(user(req)) })));
  // The admin limit is checked in the service; this is the hard ceiling.
  router.post('/documents', express.raw({ type: () => true, limit: MAX_BYTES_CEILING }), route((req, res) => {
    res.status(202).json({ ok: true, document: service.upload(user(req), req.body, req.get('x-filename')) });
  }));
  router.get('/inventory.csv', route((req, res) => { const file = service.inventory(user(req)); download(res, 'text/csv; charset=utf-8', file.filename, file.csv); }));
  router.get('/documents/:id', route((req, res) => res.json({ ok: true, document: service.getDocument(user(req), req.params.id) })));
  router.patch('/documents/:id', ...json, route((req, res) => {
    if (!req.body || Object.keys(req.body).join(',') !== 'title') throw new ApiError(400, 'INVALID_INPUT', 'Alleen title mag gewijzigd worden');
    res.json({ ok: true, document: service.rename(user(req), req.params.id, req.body.title) });
  }));
  router.delete('/documents/:id', route((req, res) => { service.remove(user(req), req.params.id); res.json({ ok: true }); }));
  router.post('/documents/:id/retry', route((req, res) => res.status(202).json({ ok: true, document: service.retry(user(req), req.params.id) })));
  router.get('/documents/:id/pages/:page', route(async (req, res) => {
    const image = await service.pageImage(user(req), req.params.id, req.params.page);
    res.set('Content-Type', 'image/png'); res.send(image);
  }));
  router.post('/documents/:id/decisions', ...json, route((req, res) => res.json({ ok: true, document: service.decide(user(req), req.params.id, req.body?.updates) })));
  router.post('/documents/:id/findings', ...json, route((req, res) => res.status(201).json({ ok: true, ...service.addManual(user(req), req.params.id, req.body) })));
  router.post('/documents/:id/search', ...json, route(async (req, res) => res.json({ ok: true, ...await service.addSearch(user(req), req.params.id, req.body) })));
  router.post('/documents/:id/findings/remove', ...json, route((req, res) => res.json({ ok: true, document: service.removeFinding(user(req), req.params.id, Array.isArray(req.body?.ids) ? req.body.ids : null) })));
  router.delete('/documents/:id/findings/:finding', route((req, res) => res.json({ ok: true, document: service.removeFinding(user(req), req.params.id, req.params.finding) })));
  router.get('/documents/:id/export.pdf', route(async (req, res) => {
    const file = await service.exportPdf(user(req), req.params.id);
    res.set('X-Anonimiseren-Redactions', String(file.redactions));
    download(res, 'application/pdf', file.filename, file.pdf);
  }));
  router.get('/documents/:id/review.pdf', route(async (req, res) => { const file = await service.reviewCopy(user(req), req.params.id); download(res, 'application/pdf', file.filename, file.pdf); }));
  router.get('/documents/:id/final-check.txt', route((req, res) => { const file = service.finalCheck(user(req), req.params.id); download(res, 'text/plain; charset=utf-8', file.filename, file.text); }));
  router.get('/documents/:id/justification.csv', route((req, res) => { const file = service.justification(user(req), req.params.id); download(res, 'text/csv; charset=utf-8', file.filename, file.csv); }));
  router.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return sendError(res, new ApiError(413, 'UPLOAD_TOO_LARGE', 'Invoer is te groot'));
    if (err.type === 'entity.parse.failed') return sendError(res, new ApiError(400, 'INVALID_JSON', 'Ongeldige JSON'));
    return sendError(res, err);
  });
  app.use('/api/anonimiseren', router);
}

// Persoonsgegevens verbergen in de chat (/govchat-api/chat-mask/ behind the
// proxy; docs/persoonsgegevens-verbergen.md). The chat asks which places in a
// message are personal data before it sends the message to the model. Only
// places and kinds come back; the text is not stored or logged. Works while
// the Anonimiseren app itself is off: it has its own switch.
const CHAT_MASK_FILE = 'chat-mask.json';
function chatMaskPublic(values) {
  return { version: 1, enabled: values.chatMaskEnabled === true, defaultOn: values.chatMaskDefaultOn !== false, alwaysOn: values.chatMaskAlwaysOn === true };
}
function registerChatMaskRoutes(app, { settings, service, requireUser, publicBaseUrl }) {
  const router = express.Router();
  const sendError = (res, e) => {
    const status = Number.isInteger(e.status) ? e.status : 503;
    return res.status(status).json({ ok: false, error: { code: e.code || 'SERVICE_UNAVAILABLE', message: e instanceof ApiError ? e.message : 'Herkenning is niet beschikbaar' } });
  };
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff');
    if (settings.current().chatMaskEnabled !== true) return sendError(res, new ApiError(404, 'DISABLED', 'Persoonsgegevens verbergen staat uit'));
    next();
  }, cookieParser(), (req, res, next) => Promise.resolve(requireUser(req, res, next)).catch(e => sendError(res, e)));
  router.use(sameSiteUser(publicBaseUrl, sendError));
  // Of namen nu herkend worden: de chat zegt het vóór het versturen als dat niet zo is.
  router.get('/status', (req, res) => Promise.resolve(service.state()).then(state => res.json({ ok: true, names: state.serviceReachable === true })).catch(e => sendError(res, e)));
  router.post('/detect',
    (req, res, next) => req.is('application/json') ? next() : sendError(res, new ApiError(415, 'INVALID_CONTENT_TYPE', 'Gebruik application/json')),
    express.json({ limit: '256kb', strict: true }),
    (req, res) => Promise.resolve().then(async () => res.json({ ok: true, hits: await service.detectText(req.body?.text) })).catch(e => sendError(res, e)));
  router.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return sendError(res, new ApiError(413, 'TEXT_TOO_LONG', 'De tekst is te lang'));
    if (err.type === 'entity.parse.failed') return sendError(res, new ApiError(400, 'INVALID_JSON', 'Ongeldige JSON'));
    return sendError(res, err);
  });
  app.use('/api/chat-mask', router);
}

// Admin panel (admin-overlay login): every setting, saved values win over the
// environment. Registered after the cookie and JSON parsers of the admin app.
function registerAnonimiserenAdminRoutes(app, { settings, service, requireAdmin, isAuthenticated, sendView, onChange = () => {} }) {
  const api = '/api/admin/anonimiseren/settings';
  app.get('/anonimiseren-editor', requireAdmin, (req, res) => sendView(res, 'anonimiseren-editor.html', {}));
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
  const changed = () => { try { onChange(); } catch (error) { console.error(`[anonimiseren] apps.json niet gepubliceerd: ${error.message}`); } };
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

module.exports = { registerAnonimiserenRoutes, registerAnonimiserenAdminRoutes, registerChatMaskRoutes, chatMaskPublic, CHAT_MASK_FILE };
