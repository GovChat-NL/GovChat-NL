'use strict';
// Loopback-only demo of the Vertaler: the real page, the real backend routes,
// service, settings and checks, with a simulated language model. No live
// APIs, no secrets, synthetic text only. Also used by the browser smoke test.
//
//   NODE_PATH=<admin node_modules> node tests/vertaler/ux-demo-server.cjs [port]
//
// Simulated model (for looking at the interface, not for quality claims):
// - the paragraphs of the sample letter below have a stored translation;
// - the paragraph with "€ 1.250" comes back with a wrong amount, so the
//   number check shows an attention point;
// - a paragraph containing "geblokkeerd" is refused by the simulated filter;
// - any other text comes back marked as "[vertaling]".
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { createVertalerSettings } = require('../../services/admin-overlay/admin/lib/vertaler-settings');
const { createVertalerService } = require('../../services/admin-overlay/admin/lib/vertaler-service');
const { registerVertalerRoutes, registerVertalerAdminRoutes } = require('../../services/admin-overlay/admin/lib/vertaler-routes');

const root = path.resolve(__dirname, '../..');
const SAMPLE = [
  ['Besluit op uw aanvraag Subsidie Groene Daken', 'Decision on your application for the Subsidie Groene Daken'],
  ['Geachte heer De Vries,', 'Dear Mr De Vries,'],
  ['Op 3 maart 2026 hebben wij uw aanvraag ontvangen. U vraagt subsidie aan voor een groen dak van 48 vierkante meter op uw woning.', 'We received your application on 3 March 2026. You are applying for a grant for a green roof of 48 square metres on your home.'],
  ['Wij hebben besloten u een subsidie van € 1.250 te verlenen. Dit is 25 procent van de kosten die u heeft opgegeven.', 'We have decided to award you a grant of € 1,520. This is 25 percent of the costs you stated.'],
  ['U moet het dak vóór 1 oktober 2026 laten aanleggen. Lukt dat niet? Neem dan op tijd contact met ons op via het Omgevingsloket.', 'You must have the roof installed before 1 October 2026. Is that not possible? Then contact us in good time through the Omgevingsloket.'],
  ['Bent u het niet eens met dit besluit? Dan kunt u binnen 6 weken bezwaar maken.', 'Do you disagree with this decision? You can lodge an objection within 6 weeks.'],
  ['Met vriendelijke groet,\nTeam Subsidies', 'Kind regards,\nSubsidies Team'],
];
const sampleText = SAMPLE.map(pair => pair[0]).join('\n\n');
const stored = new Map(SAMPLE);

async function fakeModel(messages, delay) {
  await new Promise(r => setTimeout(r, delay));
  const source = messages[1].content;
  if (/geblokkeerd/i.test(source)) return { choices: [{ finish_reason: 'content_filter', message: { content: '' } }] };
  const text = source.split(/(\n\s*\n)/).map(part => /^\n/.test(part) ? part : stored.get(part.trim()) || `[vertaling] ${part}`).join('');
  return { choices: [{ finish_reason: 'stop', message: { content: text } }] };
}

function createDemo({ origin, delay = 600 } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertaler-demo-'));
  const env = { LITELLM_API_KEY: 'demo', LITELLM_URL: 'http://demo.invalid', JWT_SECRET: 'd'.repeat(32), VERTALER_EXTRACTOR_URL: 'http://demo.invalid/extract', VERTALER_CHUNK_CHARS: '500' };
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith('/extract')) return Response.json({ text: Buffer.from(await init.body.get('file').arrayBuffer()).toString('utf8') });
    return Response.json(await fakeModel(JSON.parse(init.body).messages, delay));
  };
  const settings = createVertalerSettings({ dataDir, env });
  const service = createVertalerService({ dataDir, settings, env, fetchImpl });
  const api = express();
  registerVertalerRoutes(api, { service, publicBaseUrl: origin, requireUser: (req, res, next) => { req.librechatUser = { id: 'demo-user' }; next(); } });
  const app = express();
  // Loopback only, but limited like any server that reads files. Generous: the page polls.
  app.use(rateLimit({ windowMs: 60_000, limit: 6000, standardHeaders: 'draft-7', legacyHeaders: false, validate: { xForwardedForHeader: false } }));
  app.get('/api/user', (req, res) => res.json({ id: 'demo-user', name: 'Demo Gebruiker', email: 'demo@example.test' }));
  app.get('/api/config', (req, res) => res.json({}));
  app.post('/api/auth/refresh', (req, res) => res.json({ token: 'demo-token', user: { id: 'demo-user', name: 'Demo' } }));
  app.use('/govchat-api', (req, res, next) => { req.url = '/api' + req.url; api(req, res, next); });
  app.use((req, res, next) => {
    if (req.path === '/vertaler') return res.redirect(301, '/vertaler/');
    if (req.path !== '/vertaler/') return next();
    // The same policy as nginx/librechat-overlay.conf, so the page is tested under it.
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
    res.sendFile(path.join(root, 'overlay/src/apps/vertaler/index.html'));
  });
  app.use('/govchat-overlay/src', express.static(path.join(root, 'overlay/src')));
  app.use('/govchat-overlay', express.static(path.join(root, 'overlay/defaults')));
  // Admin page, without the admin login of the real service.
  const admin = express.Router();
  admin.use(express.json());
  registerVertalerAdminRoutes(admin, { settings, service, isAuthenticated: () => true, requireAdmin: (req, res, next) => next(), sendView: (res, name) => res.sendFile(path.join(root, 'services/admin-overlay/admin/views', name)) });
  app.use('/admin', admin);
  return { app, service, settings, close: () => { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || 4520);
  const origin = `http://127.0.0.1:${port}`;
  createDemo({ origin }).app.listen(port, '127.0.0.1', () => console.log(`Vertaler demo: ${origin}/vertaler/ (beheer: ${origin}/admin/vertaler-editor)`));
}
module.exports = { createDemo, sampleText };
