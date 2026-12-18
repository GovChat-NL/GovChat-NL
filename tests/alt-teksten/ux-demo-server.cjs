'use strict';
// Loopback-only demo of the Alt-teksten app: the real page and the real backend
// routes, service and settings. No live APIs, no secrets, made-up documents only.
// The model is simulated: it answers with a fixed proposal per kind of input.
// Also used by the route tests and the browser smoke test.
//
//   NODE_PATH=<admin node_modules> node tests/alt-teksten/ux-demo-server.cjs [port]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { createAltTekstenSettings } = require('../../services/admin-overlay/admin/lib/alt-teksten-settings');
const { createAltTekstenService } = require('../../services/admin-overlay/admin/lib/alt-teksten-service');
const { registerAltTekstenRoutes, registerAltTekstenAdminRoutes } = require('../../services/admin-overlay/admin/lib/alt-teksten-routes');

const root = path.resolve(__dirname, '../..');
// The simulated model looks at what it was sent, never at a real picture.
function simulatedAnswer(body) {
  const content = body.messages[1].content;
  const text = content.find(part => part.type === 'text').text;
  if (/grafiek uit een Word-document/.test(text)) return { soort: 'grafiek', decoratief: false, alt: 'Staafdiagram: op dinsdag fietsen meer mensen over de Kanaalbrug dan op maandag.', lang: 'Fietsers per dag op de Kanaalbrug in 2025:\n- maandag: 1.200\n- dinsdag: 1.350' };
  if (/Huidige alt-tekst[^\n]*kaart\.png/.test(text)) return { soort: 'kaart', decoratief: false, alt: 'Kaart van de nieuwe fietsroute van Voorbeelddorp naar het station.', lang: 'De route begint bij het dorpsplein, gaat over de nieuwe Kanaalbrug en eindigt bij het station. De route is 4 kilometer lang.' };
  if (/Social media/.test(text)) return { soort: 'foto', decoratief: false, alt: 'Fietsers rijden over de nieuwe brug.', lang: '' };
  return { soort: 'foto', decoratief: false, alt: 'Wethouder knipt het lint door bij de opening van de nieuwe fietsbrug over het kanaal.', lang: '' };
}

function createDemo({ origin, overrides = {}, delay = 250 } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alt-teksten-demo-'));
  const env = { LITELLM_API_KEY: 'demo', LITELLM_URL: 'http://model.invalid', ALT_TEKSTEN_ENABLED: 'true', ...overrides };
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (delay) await new Promise(r => setTimeout(r, delay));
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(simulatedAnswer(body)) } }] });
  };
  const settings = createAltTekstenSettings({ dataDir, env });
  const service = createAltTekstenService({ dataDir, settings, env, fetchImpl, sleep: async () => {} });
  const api = express();
  registerAltTekstenRoutes(api, { service, publicBaseUrl: origin, requireUser: (req, res, next) => { req.librechatUser = { id: 'demo-user' }; next(); } });
  const app = express();
  // Loopback only, but limited like any server that reads files. Generous: the page polls.
  app.use(rateLimit({ windowMs: 60_000, limit: 6000, standardHeaders: 'draft-7', legacyHeaders: false, validate: { xForwardedForHeader: false } }));
  app.get('/api/user', (req, res) => res.json({ id: 'demo-user', name: 'Demo Gebruiker', email: 'demo@example.test' }));
  app.get('/api/config', (req, res) => res.json({}));
  app.post('/api/auth/refresh', (req, res) => res.json({ token: 'demo-token', user: { id: 'demo-user', name: 'Demo' } }));
  app.use('/govchat-api', (req, res, next) => { req.url = '/api' + req.url; api(req, res, next); });
  app.use((req, res, next) => {
    if (req.path === '/alt-teksten') return res.redirect(301, '/alt-teksten/');
    if (req.path !== '/alt-teksten/') return next();
    // The same policy as nginx/librechat-overlay.conf, so the page is tested under it.
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
    res.sendFile(path.join(root, 'overlay/src/apps/alt-teksten/index.html'));
  });
  app.use('/govchat-overlay/src', express.static(path.join(root, 'overlay/src')));
  app.use('/govchat-overlay', express.static(path.join(root, 'overlay/defaults')));
  // Admin page, without the admin login of the real service.
  const admin = express.Router();
  admin.use(express.json());
  admin.use('/admin-assets', express.static(path.join(root, 'services/admin-overlay/admin/views/admin-assets')));
  registerAltTekstenAdminRoutes(admin, { settings, service, isAuthenticated: () => true, requireAdmin: (req, res, next) => next(), sendView: (res, name) => res.sendFile(path.join(root, 'services/admin-overlay/admin/views', name)) });
  app.use('/admin', admin);
  return { app, service, settings, calls, close: () => { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || 4531);
  const origin = `http://127.0.0.1:${port}`;
  createDemo({ origin }).app.listen(port, '127.0.0.1', () => console.log(`Alt-teksten demo: ${origin}/alt-teksten/ (beheer: ${origin}/admin/alt-teksten-editor)`));
}
module.exports = { createDemo, simulatedAnswer };
