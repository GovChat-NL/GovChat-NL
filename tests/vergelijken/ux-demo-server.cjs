'use strict';
// Loopback-only demo of the app Vergelijken: the real page, the real backend
// routes, service, settings and comparison, with a simulated language model
// for the optional explanation. No live APIs, no secrets, synthetic text
// only. Also used by the browser smoke test.
//
//   NODE_PATH=<admin node_modules> node tests/vergelijken/ux-demo-server.cjs [port]
//
// Simulated model (for looking at the interface, not for quality claims):
// every change gets a fixed sentence; a change that contains "geblokkeerd"
// is refused by the simulated filter.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { createVergelijkenSettings } = require('../../services/admin-overlay/admin/lib/vergelijken-settings');
const { createVergelijkenService } = require('../../services/admin-overlay/admin/lib/vergelijken-service');
const { registerVergelijkenRoutes, registerVergelijkenAdminRoutes } = require('../../services/admin-overlay/admin/lib/vergelijken-routes');
const { sampleWas, sampleWordt } = require('./fixtures');

const root = path.resolve(__dirname, '../..');

async function fakeModel(messages, delay) {
  await new Promise(r => setTimeout(r, delay));
  if (/geblokkeerd/i.test(messages[1].content)) return { choices: [{ finish_reason: 'content_filter', message: { content: '' } }] };
  if (/summary/.test(messages[0].content)) return { choices: [{ finish_reason: 'stop', message: { content: '- Het tarief gaat van € 85,00 naar € 92,50 per hond.\n- Er komt een vrijstelling voor assistentiehonden.\n- Er is een nieuw artikel over kwijtschelding.\n- De overige wijzigingen zijn redactioneel.' } }] };
  const changes = JSON.parse(messages[1].content).map(change => ({ id: change.id, aard: /€|termijn|weken|kwijtschelding/i.test(`${change.was} ${change.wordt}`) ? 'inhoudelijk' : 'redactioneel',
    toelichting: change.was === null ? 'Dit onderdeel is nieuw.' : change.wordt === null ? 'Dit onderdeel vervalt.' : /€/.test(change.was) ? 'Het tarief gaat van € 85,00 naar € 92,50 per hond per jaar.' : 'De tekst is aangepast.' }));
  return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ changes }) } }] };
}

function createDemo({ origin, delay = 600 } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vergelijken-demo-'));
  const env = { VERGELIJKEN_ENABLED: 'true', LITELLM_API_KEY: 'demo', LITELLM_URL: 'http://demo.invalid', JWT_SECRET: 'd'.repeat(32), VERGELIJKEN_EXTRACTOR_URL: 'http://demo.invalid/extract' };
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith('/extract')) return Response.json({ text: Buffer.from(await init.body.get('file').arrayBuffer()).toString('utf8') });
    return Response.json(await fakeModel(JSON.parse(init.body).messages, delay));
  };
  const settings = createVergelijkenSettings({ dataDir, env });
  const service = createVergelijkenService({ dataDir, settings, env, fetchImpl });
  const api = express();
  registerVergelijkenRoutes(api, { service, publicBaseUrl: origin, requireUser: (req, res, next) => { req.librechatUser = { id: 'demo-user' }; next(); } });
  const app = express();
  // Loopback only, but limited like any server that reads files. Generous: the page polls.
  app.use(rateLimit({ windowMs: 60_000, limit: 6000, standardHeaders: 'draft-7', legacyHeaders: false, validate: { xForwardedForHeader: false } }));
  app.get('/api/user', (req, res) => res.json({ id: 'demo-user', name: 'Demo Gebruiker', email: 'demo@example.test' }));
  app.get('/api/config', (req, res) => res.json({}));
  app.post('/api/auth/refresh', (req, res) => res.json({ token: 'demo-token', user: { id: 'demo-user', name: 'Demo' } }));
  app.use('/govchat-api', (req, res, next) => { req.url = '/api' + req.url; api(req, res, next); });
  app.use((req, res, next) => {
    if (req.path === '/vergelijken') return res.redirect(301, '/vergelijken/');
    if (req.path !== '/vergelijken/') return next();
    // The same policy as nginx/librechat-overlay.conf, so the page is tested under it.
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
    res.sendFile(path.join(root, 'overlay/src/apps/vergelijken/index.html'));
  });
  app.use('/govchat-overlay/src', express.static(path.join(root, 'overlay/src')));
  app.use('/govchat-overlay', express.static(path.join(root, 'overlay/defaults')));
  // Admin page, without the admin login of the real service.
  const admin = express.Router();
  admin.use(express.json());
  admin.use('/admin-assets', express.static(path.join(root, 'services/admin-overlay/admin/views/admin-assets')));
  registerVergelijkenAdminRoutes(admin, { settings, service, isAuthenticated: () => true, requireAdmin: (req, res, next) => next(), sendView: (res, name) => res.sendFile(path.join(root, 'services/admin-overlay/admin/views', name)) });
  app.use('/admin', admin);
  return { app, service, settings, close: () => { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || 4530);
  const origin = `http://127.0.0.1:${port}`;
  createDemo({ origin }).app.listen(port, '127.0.0.1', () => console.log(`Vergelijken demo: ${origin}/vergelijken/ (beheer: ${origin}/admin/vergelijken-editor)`));
}
module.exports = { createDemo, sampleWas, sampleWordt };
