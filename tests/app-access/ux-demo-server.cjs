'use strict';
// Loopback-only demo of access per group: the real start page, app menu,
// Vertaler page, admin page, routes and checks, with a stand-in for the
// login. No live APIs, no secrets, synthetic groups only.
//
//   NODE_PATH=<admin node_modules> node tests/app-access/ux-demo-server.cjs [port]
//
// /demo/als/lid       log in as a member of the demo group, then open /start/
// /demo/als/geen-lid  log in as a user without groups
// /demo/als/losse-gebruiker  log in as losse.gebruiker@example.test, without groups
// /admin/app-access-editor  the admin page, without the admin login of the real service
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { createAppAccess, createAppAccessStore } = require('../../services/admin-overlay/admin/lib/app-access');
const { registerAppAccessGuards, registerAppAccessRoutes } = require('../../services/admin-overlay/admin/lib/app-access-routes');
const { createDemo: createVertalerDemo } = require('../vertaler/ux-demo-server.cjs');

const root = path.resolve(__dirname, '../..');
const DEMO_GROUP = '0a1b2c3d-1111-2222-3333-444455556666';
const USERS = { lid: [DEMO_GROUP], 'geen-lid': [], 'losse-gebruiker': [] };
const DEMO_EMAIL = 'losse.gebruiker@example.test';
const token = (groups, who) => `e30.${Buffer.from(JSON.stringify({ sub: who, groups })).toString('base64url')}.demo-signature`;

function createDemo({ origin } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-access-demo-'));
  const publishDir = path.join(dataDir, 'publish');
  const store = createAppAccessStore({ dataDir, publishDir, env: {} });
  // Stand-in for LibreChat: a demo token is a valid login.
  const verify = async req => { const header = String(req.get('authorization') || ''); if (!header.startsWith('Bearer e30.')) return null;
    const who = JSON.parse(Buffer.from(header.split('.')[1], 'base64url').toString('utf8')).sub;
    return { id: 'demo-user', email: who === 'losse-gebruiker' ? DEMO_EMAIL : '', token: header.slice(7) }; };
  const access = createAppAccess({ store, verify });
  const readApps = () => JSON.parse(fs.readFileSync(path.join(root, 'overlay/defaults/apps.json'), 'utf8'));
  const vertaler = createVertalerDemo({ origin, delay: 50 });

  const app = express();
  // Loopback only, but limited like any server that reads files.
  app.use(rateLimit({ windowMs: 60_000, limit: 6000, standardHeaders: 'draft-7', legacyHeaders: false, validate: { xForwardedForHeader: false } }));
  // Which demo user the browser picked. Not a login: the demo has no accounts.
  const demoUser = req => { const who = /(?:^|;\s*)demo_user=([a-z-]{1,32})(?:;|$)/.exec(String(req.headers.cookie || ''))?.[1]; return Object.hasOwn(USERS, who || '') ? who : 'geen-lid'; };
  app.get('/demo/als/:who', (req, res) => {
    if (!Object.hasOwn(USERS, req.params.who)) return res.status(404).send('Onbekende demogebruiker');
    res.cookie('demo_user', req.params.who, { httpOnly: true, sameSite: 'lax' }).redirect('/start/');
  });
  app.post('/api/auth/refresh', (req, res) => {
    const who = demoUser(req);
    res.json({ token: token(USERS[who], who), user: { id: 'demo-user', name: 'Demo' } });
  });
  app.get('/govchat-overlay/app-access.json', (req, res) => { store.read(); res.set('Cache-Control', 'no-store').sendFile(store.publicFilename); });
  app.get(['/start/', '/c/new'], (req, res) => res.sendFile(path.join(root, 'overlay/src/apps/start/index.html')));

  const guarded = express();
  registerAppAccessGuards(guarded, { access, log: { warn() {} } });
  registerAppAccessRoutes(guarded, { store, access, isAuthenticated: () => false });
  app.use('/govchat-api', (req, res, next) => {
    const original = req.url;
    req.url = '/api' + req.url;
    guarded(req, res, error => { req.url = original; next(error); });
  });

  const admin = express.Router();
  registerAppAccessRoutes(admin, { store, access, isAuthenticated: () => true, requireAdminPage: (req, res, next) => next(), readApps,
    sendView: (res, name) => res.sendFile(path.join(root, 'services/admin-overlay/admin/views', name)) });
  app.use('/admin', admin);
  app.use(vertaler.app);
  return { app, store, DEMO_GROUP, DEMO_EMAIL, close: () => { vertaler.close(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || 4530);
  const origin = `http://127.0.0.1:${port}`;
  createDemo({ origin }).app.listen(port, '127.0.0.1', () => console.log(`Demo toegang tot apps: ${origin}/demo/als/lid (beheer: ${origin}/admin/app-access-editor, demogroep ${DEMO_GROUP})`));
}
module.exports = { createDemo, DEMO_GROUP, DEMO_EMAIL };
