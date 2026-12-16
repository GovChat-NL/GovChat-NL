const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('node:crypto');
const { ApiError } = require('./versimpelaar-service');
const { createVersimpelaarContract } = require('./versimpelaar-contract');
const { createMcpServer } = require('./versimpelaar-mcp');

const sameToken = (expected, given) => {
  const a = Buffer.from(String(expected || '')), b = Buffer.from(String(given || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
};

function registerVersimpelaarRoutes(app, { service, requireUser, publicBaseUrl }) {
  const router = express.Router();
  const sendError = (res, e) => {
    const status = e.status || (e.code === 'INPUT_TOO_LARGE' ? 413 : ['INVALID_INPUT', 'SENTENCE_TOO_LONG', 'TOO_MANY_CHUNKS'].includes(e.code) ? 400 : 503);
    return res.status(status).json({ ok: false, error: { code: e.code || 'SERVICE_UNAVAILABLE', message: status === 503 ? 'Versimpelaar is niet beschikbaar' : e.message } });
  };
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff');
    if (!service.config.enabled) return sendError(res, new ApiError(404, 'DISABLED', 'Versimpelaar staat uit'));
    next();
  }, cookieParser(), (req, res, next) => Promise.resolve(requireUser(req, res, next)).catch(e => sendError(res, e)));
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
    express.json({ limit: '700kb', strict: true }),
  ];
  router.get('/config', route((req, res) => res.json({ ok: true, levels: ['B1', 'B2'], defaultLevel: 'B1', defaultPreservedWords: service.config.defaultPreservedWords, maxCharacters: service.config.maxChars, maxUploadBytes: service.config.maxBytes, chunkCharacters: service.config.chunkChars, formats: ['pdf', 'docx', 'doc', 'odt', 'txt', 'rtf'], retentionDays: service.config.retentionDays, historyLimit: service.config.historyLimit, uploadRetentionHours: 24, maxUploads: 10, maxActiveJobs: 2 })));
  router.get('/uploads', route((req, res) => res.json({ ok: true, uploads: service.uploads(user(req)) })));
  router.post('/uploads', express.raw({ type: () => true, limit: service.config.maxBytes }), route(async (req, res) => {
    const upload = await service.upload(user(req), req.body, req.get('x-filename'), req.get('content-type'));
    res.status(201).json({ ok: true, upload });
  }));
  router.delete('/uploads/:id', route((req, res) => { service.remove(user(req), req.params.id, 'upload'); res.json({ ok: true }); }));
  router.get('/jobs', route((req, res) => res.json({ ok: true, jobs: service.jobs(user(req)) })));
  router.post('/jobs', ...json, route((req, res) => res.status(202).json({ ok: true, job: service.createJob(user(req), req.body) })));
  router.get('/jobs/:id', route((req, res) => res.json({ ok: true, job: service.getJob(user(req), req.params.id) })));
  router.post('/jobs/:id/cancel', route((req, res) => res.json({ ok: true, job: service.cancel(user(req), req.params.id) })));
  router.delete('/jobs/:id', route((req, res) => { service.remove(user(req), req.params.id, 'job'); res.json({ ok: true }); }));
  router.get('/history', route((req, res) => res.json({ ok: true, history: service.history(user(req)) })));
  router.get('/history/:id', route((req, res) => res.json({ ok: true, entry: service.getHistory(user(req), req.params.id) })));
  router.patch('/history/:id', ...json, route((req, res) => {
    if (!req.body || Object.keys(req.body).join(',') !== 'title') throw new ApiError(400, 'INVALID_INPUT', 'Alleen title mag gewijzigd worden');
    service.getHistory(user(req), req.params.id);
    res.json({ ok: true, entry: service.rename(user(req), req.params.id, req.body.title) });
  }));
  router.delete('/history/:id', route((req, res) => { service.getHistory(user(req), req.params.id); service.remove(user(req), req.params.id, 'job'); res.json({ ok: true }); }));
  router.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return sendError(res, new ApiError(413, 'INPUT_TOO_LARGE', 'Invoer is te groot'));
    if (err.type === 'entity.parse.failed') return sendError(res, new ApiError(400, 'INVALID_JSON', 'Ongeldige JSON'));
    return sendError(res, err);
  });
  app.use('/api/versimpelaar', router);
  // Internal: n8n stores a chat-tool result for the authenticated chat user.
  // Not proxied publicly (nginx returns 404 for /govchat-api/internal/).
  const internal = express.Router();
  internal.post('/import', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const expected = Buffer.from(String(service.config.webhookToken || ''));
    const given = Buffer.from(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
    if (!service.config.enabled || !expected.length || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return sendError(res, new ApiError(401, 'UNAUTHORIZED', 'Niet toegestaan'));
    next();
  }, express.json({ limit: '1mb', strict: true }), route((req, res) => {
    const userId = String(req.body?.userId || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(userId)) throw new ApiError(400, 'INVALID_INPUT', 'Ongeldige gebruiker');
    const { id } = service.importResult(userId, { request: req.body.request, result: req.body.result });
    res.status(201).json({ ok: true, id, url: `/versimpelaar/#open=${id}` });
  }));
  // Internal MCP server (docs/versimpelaar-mcp.md). Only reachable inside the
  // Docker network: LibreChat or n8n send their own token and the id of the
  // signed-in user, which they take from their own session, never from the model.
  const contract = createVersimpelaarContract({ service, publicBaseUrl });
  const mcp = createMcpServer({
    name: 'govchat-versimpelaar', title: 'Versimpelaar', version: '1.0.0', contract,
    instructions: 'De Versimpelaar herschrijft Nederlandse teksten naar begrijpelijke taal (B1 of B2) en controleert dat de feiten gelijk blijven. Gebruik versimpelaar_analyseren om te meten, versimpelaar_vereenvoudigen om te herschrijven en versimpelaar_herschrijven om een resultaat aan te passen. Geef de gebruiker altijd de link open_url, zodat die het resultaat in de app kan bekijken.',
    log: message => console.warn(message),
  });
  internal.all('/mcp', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!service.config.mcpToken) return res.status(404).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'MCP staat uit' } });
    if (!sameToken(service.config.mcpToken, String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''))) return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Niet toegestaan' } });
    const userId = String(req.get('x-govchat-user-id') || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(userId)) return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Gebruiker ontbreekt' } });
    req.mcpUser = userId;
    next();
  }, express.json({ limit: '700kb', strict: false }), (req, res) => Promise.resolve(mcp.http(req, res)).catch(() => res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } })));
  internal.use((err, req, res, next) => {
    if (req.path === '/mcp') return res.status(err.type === 'entity.too.large' ? 413 : 400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return sendError(res, err);
  });
  app.use('/api/internal/versimpelaar', internal);
}

module.exports = { registerVersimpelaarRoutes };
