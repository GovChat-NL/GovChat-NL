'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('node:crypto');
const { ApiError } = require('./transcriptie-service');
const { exportSession, FORMATS } = require('./transcriptie-export');
const { MAX_BYTES_CEILING } = require('./transcriptie-documents');

// User-facing API under /api/transcriptie. Same origin checks as the
// Versimpelaar. Resolving the LibreChat user costs a request to LibreChat,
// and the page polls while a meeting is transcribed, so a successful
// resolution is cached for 60 seconds per credential.
function registerTranscriptieRoutes(app, { service, resolveUser, resolveProfile, publicBaseUrl, requireAdmin, archiveSettings = () => ({}) }) {
  const router = express.Router();
  // These routes are registered before the app-wide cookie parser, and the
  // login check reads the refresh-token cookie.
  router.use(cookieParser());
  const userCache = new Map();
  const sendError = (res, e) => {
    const status = e.status || 503;
    if (status >= 500) console.error('[transcriptie]', e.message);
    return res.status(status).json({ ok: false, error: { code: e.code || 'SERVICE_UNAVAILABLE', message: status >= 500 ? 'Transcriptie is tijdelijk niet beschikbaar' : e.message } });
  };
  async function requireUser(req, res, next) {
    const credential = `${req.get('cookie') || ''}|${req.get('authorization') || ''}`;
    const key = crypto.createHash('sha256').update(credential).digest('hex');
    const hit = userCache.get(key);
    if (hit && hit.expires > Date.now()) { req.librechatUser = hit.user; return next(); }
    const user = await resolveUser(req);
    if (!user) return sendError(res, new ApiError(401, 'UNAUTHORIZED', 'Niet ingelogd'));
    if (userCache.size > 5000) userCache.clear();
    userCache.set(key, { user, expires: Date.now() + 60000 });
    req.librechatUser = user;
    next();
  }
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff');
    if (!service.config.enabled) return sendError(res, new ApiError(404, 'DISABLED', 'Transcriptie staat uit'));
    next();
  }, (req, res, next) => Promise.resolve(requireUser(req, res, next)).catch(e => sendError(res, e)));
  router.use((req, res, next) => {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(req.librechatUser?.id || ''))) return sendError(res, new ApiError(401, 'UNAUTHORIZED', 'Niet ingelogd'));
    const origin = req.get('origin'); const site = req.get('sec-fetch-site');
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
    express.json({ limit: '2mb', strict: true }),
  ];

  router.get('/config', route((req, res) => res.json({
    ok: true,
    user: { id: req.librechatUser.id, name: req.librechatUser.name || req.librechatUser.username || '' },
    settings: service.userSettings(user(req)),
    chunking: (({ chunkMinMs, chunkPauseMs }) => ({ minMs: chunkMinMs, pauseMs: chunkPauseMs }))(service.adminSettings()),
    aiLabel: service.adminSettings().aiLabel,
    livePreview: service.adminSettings().livePreview,
    limits: { maxUploadBytes: service.config.maxUploadBytes, maxChunkBytes: service.config.maxChunkBytes, maxDurationMs: service.config.maxDurationMs },
    exportFormats: Object.keys(FORMATS),
    documents: service.documentSettings(),
    stt: service.sttState(),
  })));
  router.post('/warmup', route((req, res) => res.json({ ok: true, stt: service.warmup() })));
  router.put('/settings', ...json, route((req, res) => res.json({ ok: true, settings: service.saveUserSettings(user(req), req.body) })));
  router.get('/sessions', route((req, res) => res.json({ ok: true, sessions: service.list(user(req), { q: req.query.q }), shared: service.listShared(user(req), { q: req.query.q }) })));
  router.post('/sessions', ...json, route((req, res) => res.status(201).json({ ok: true, session: service.create(user(req), req.body) })));
  router.get('/sessions/:id', route((req, res) => {
    const since = Number(req.query.rev);
    let s;
    try { s = service.get(user(req), req.params.id); }
    catch (e) { if (e.status !== 404 || !service.canRead(user(req), req.params.id)) throw e; s = service.getShared(user(req), req.params.id).view; }
    if (Number.isFinite(since) && since === s.rev) return res.json({ ok: true, changed: false, rev: s.rev });
    res.json({ ok: true, changed: true, session: s });
  }));
  // The owner's name shown to colleagues comes from LibreChat, not from the request body.
  router.put('/sessions/:id/shares', ...json, route(async (req, res) => {
    let name = '';
    try {
      const profile = resolveProfile ? await resolveProfile(req) : null;
      if (profile && String(profile.id || profile._id || '') === user(req)) name = profile.name || profile.username || profile.email || '';
    } catch { name = ''; }
    res.json({ ok: true, session: service.setShares(user(req), req.params.id, req.body, { name }) });
  }));
  router.patch('/sessions/:id', ...json, route((req, res) => res.json({ ok: true, session: service.patch(user(req), req.params.id, req.body) })));
  router.delete('/sessions/:id', route(async (req, res) => { await service.remove(user(req), req.params.id); res.json({ ok: true }); }));
  router.put('/sessions/:id/chunks/:idx', express.raw({ type: () => true, limit: service.config.maxChunkBytes }), route((req, res) => {
    const chunk = service.putChunk(user(req), req.params.id, req.params.idx, req.body, { startMs: req.get('x-start-ms'), durationMs: req.get('x-duration-ms') });
    res.status(chunk.duplicate ? 200 : 202).json({ ok: true, chunk });
  }));
  router.post('/sessions/:id/finish', ...json, route((req, res) => res.json({ ok: true, session: service.finish(user(req), req.params.id, req.body) })));
  router.post('/sessions/:id/resume', route((req, res) => res.json({ ok: true, ...service.resume(user(req), req.params.id) })));
  router.post('/sessions/:id/retry', route((req, res) => res.json({ ok: true, ...service.retryFailed(user(req), req.params.id) })));
  router.post('/sessions/:id/upload', route(async (req, res) => {
    const session = await service.receiveUpload(user(req), req.params.id, req, { filename: req.get('x-filename'), contentLength: req.get('content-length') });
    res.status(202).json({ ok: true, session });
  }));
  // A document with the meeting (slides, agenda). The body is the file; the
  // admin limit is checked in the service, this is the hard ceiling.
  router.post('/sessions/:id/documents', express.raw({ type: () => true, limit: MAX_BYTES_CEILING }), route(async (req, res) => {
    res.status(201).json({ ok: true, session: await service.addDocument(user(req), req.params.id, req.body, { filename: req.get('x-filename') }) });
  }));
  router.delete('/sessions/:id/documents/:doc', route((req, res) => res.json({ ok: true, session: service.removeDocument(user(req), req.params.id, req.params.doc) })));
  router.post('/sessions/:id/outputs/:kind', ...json, route((req, res) => res.status(202).json({ ok: true, session: service.requestOutput(user(req), req.params.id, req.params.kind, req.body) })));
  router.get('/sessions/:id/export', route(async (req, res) => {
    const include = req.query.include ? String(req.query.include).split(',').map(s => s.trim()).filter(Boolean).slice(0, 20) : null;
    let source;
    try { source = service.fullForExport(user(req), req.params.id); }
    catch (e) { if (e.status !== 404 || !service.canRead(user(req), req.params.id)) throw e; source = service.getShared(user(req), req.params.id, { action: 'export' }).view; }
    const out = await exportSession(source, String(req.query.format || 'docx'), { include, timestamps: req.query.timestamps !== '0', aiLabel: service.adminSettings().aiLabel, archive: archiveSettings() });
    if (!out) throw new ApiError(400, 'INVALID_FORMAT', 'Onbekend exportformaat');
    res.set('Content-Type', out.type);
    res.set('Content-Disposition', `attachment; filename="${out.filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(out.filename)}`);
    res.send(out.body);
  }));
  router.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return sendError(res, new ApiError(413, 'INPUT_TOO_LARGE', 'Invoer is te groot'));
    if (err.type === 'entity.parse.failed') return sendError(res, new ApiError(400, 'INVALID_JSON', 'Ongeldige JSON'));
    return sendError(res, err);
  });
  app.use('/api/transcriptie', router);
}

// Admin defaults (admin-overlay login): retention and templates. Registered
// after the cookie parser, which the admin login check needs.
function registerTranscriptieAdminRoutes(app, { service, requireAdmin, sendView }) {
  app.get('/transcriptie-editor', requireAdmin, (req, res) => sendView(res, 'transcriptie-editor.html', {}));
  app.get('/api/admin/transcriptie/settings', requireAdmin, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, settings: service.adminSettings(), queue: service.queueState(), documents: service.documentSettings() });
  });
  app.put('/api/admin/transcriptie/settings', requireAdmin, (req, res) => {
    try { res.json({ ok: true, settings: service.saveAdminSettings(req.body) }); } catch (e) { res.status(400).json({ ok: false, error: { message: e.message } }); }
  });
}

module.exports = { registerTranscriptieRoutes, registerTranscriptieAdminRoutes };
