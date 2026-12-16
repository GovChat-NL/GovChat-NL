'use strict';
// Loopback-only UX demo of the Versimpelaar: the real page, the real backend
// service/routes and the real core (retries, checks, fallback), with a
// simulated language model. No live APIs, no secrets, synthetic data only.
//
//   NODE_PATH=<admin node_modules> node tests/versimpelaar/ux-demo-server.cjs [port]
//
// Simulated model behaviour (for UX testing, not for quality claims):
// - texts from tests/versimpelaar/corpus use the stored LLM drafts and their
//   stored verification (so "review" warnings appear where a verifier doubted);
// - other text gets a crude word-substitution rewrite;
// - text containing "cocaïne" is blocked by the simulated provider filter.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createVersimpelaarService } = require('../../services/admin-overlay/admin/lib/versimpelaar-service');
const { registerVersimpelaarRoutes } = require('../../services/admin-overlay/admin/lib/versimpelaar-routes');
const { createVersimpelaarCore } = require('../../services/admin-overlay/admin/lib/versimpelaar-core');

const root = path.resolve(__dirname, '../..');
const port = Number(process.argv[2] || process.env.PORT || 4510);
const origin = `http://127.0.0.1:${port}`;
const core = createVersimpelaarCore();
const corpusDir = path.join(__dirname, 'corpus');
const norm = s => s.replace(/\s+/g, ' ').trim();
const drafts = new Map();
for (const file of fs.existsSync(path.join(corpusDir, 'llm-drafts')) ? fs.readdirSync(path.join(corpusDir, 'llm-drafts')) : []) {
  const m = file.match(/^(.*)\.(B1|B2)\.json$/); if (!m) continue;
  const source = fs.readFileSync(path.join(corpusDir, m[1] + '.txt'), 'utf8');
  const draft = JSON.parse(fs.readFileSync(path.join(corpusDir, 'llm-drafts', file), 'utf8'));
  const verifyFile = path.join(corpusDir, 'llm-drafts', `${m[1]}.${m[2]}.verify.json`);
  const verify = fs.existsSync(verifyFile) ? JSON.parse(fs.readFileSync(verifyFile, 'utf8')) : null;
  drafts.set(`${m[2]}|${norm(source)}`, { draft, verify, source });
}
const swaps = [[/\bIndien\b/g, 'Als'], [/\bindien\b/g, 'als'], [/\bTeneinde\b/g, 'Om'], [/\bteneinde\b/g, 'om'], [/\balsmede\b/g, 'en'], [/\bdient u\b/g, 'moet u'], [/\bten behoeve van\b/g, 'voor'], [/\binzake\b/g, 'over'], [/\bonverwijld\b/g, 'direct'], [/\bAlvorens\b/g, 'Voordat'], [/\balvorens\b/g, 'voordat'], [/\bdoch\b/g, 'maar'], [/\bhetgeen\b/g, 'wat'], [/\bdan wel\b/g, 'of'], [/\breeds\b/g, 'al'], [/\bverzoeken wij u\b/g, 'vragen wij u'], [/\bbehoudens\b/g, 'behalve'], [/\bnaar aanleiding van\b/gi, 'na'], [/\bverschuldigd\b/g, 'moet u betalen'], [/\bten aanzien van\b/g, 'over']];
function crude(text) { let out = text; for (const [a, b] of swaps) out = out.replace(a, b); return out; }
async function fakeModel(messages) {
  const user = JSON.parse(messages[1].content);
  await new Promise(r => setTimeout(r, 400));
  if (user.rewritten !== undefined) {
    for (const entry of drafts.values()) if (norm(entry.draft.text) === norm(user.rewritten) && entry.verify) return JSON.stringify(entry.verify);
    return JSON.stringify({ equivalent: true, legal_equivalent: true, complete: true, no_added_facts: true, discrepancies: [] });
  }
  if (/cocaïne/i.test(user.source)) { const e = new Error(); e.code = 'CONTENT_FILTERED'; throw e; }
  const level = messages[0].content.match(/taalniveau (B[12])/)[1];
  const stored = drafts.get(`${level}|${norm(user.source)}`) || drafts.get(`B1|${norm(user.source)}`);
  if (stored) return JSON.stringify({ ...stored.draft, level });
  const text = crude(user.source);
  return JSON.stringify({ text, level, changes: text === user.source ? [] : ['Formele woorden vervangen door alledaagse woorden.'], warnings: text === user.source ? ['De tekst is al passend.'] : [] });
}
// Simulated n8n webhook: the same core as production, with the fake model.
async function fetchImpl(url, init) {
  if (String(url).includes('extract')) {
    const file = init.body.get('file');
    const text = Buffer.from(await file.arrayBuffer()).toString('utf8');
    return Response.json({ text });
  }
  const request = JSON.parse(init.body);
  try { return Response.json(await core.simplify(request, fakeModel, { maxAttempts: 3 })); }
  catch (e) { return Response.json({ ok: false, error: { code: e.code || 'MODEL_UNAVAILABLE', message: 'x' } }, { status: 502 }); }
}
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'versimpelaar-demo-'));
const service = createVersimpelaarService({ dataDir, fetchImpl, env: { VERSIMPELAAR_WEBHOOK_TOKEN: 'demo', JWT_SECRET: 'd'.repeat(32), VERSIMPELAAR_EXTRACTOR_URL: 'http://demo/extract' } });
const api = express();
registerVersimpelaarRoutes(api, { service, publicBaseUrl: origin, requireUser: (req, res, next) => { req.librechatUser = { id: 'demo-user' }; next(); } });
const app = express();
app.get('/api/user', (req, res) => res.json({ id: 'demo-user', name: 'Jeannot Demo', email: 'demo@example.test' }));
app.post('/api/auth/refresh', (req, res) => res.json({ token: 'demo-token', user: { id: 'demo-user', name: 'Demo' } }));
app.use('/govchat-api', (req, res, next) => { req.url = '/api' + req.url; api(req, res, next); });
app.use((req, res, next) => {
  if (req.path === '/versimpelaar') return res.redirect(301, '/versimpelaar/');
  if (req.path === '/versimpelaar/') return res.sendFile(path.join(root, 'overlay/src/apps/versimpelaar/index.html'));
  next();
});
app.use('/govchat-overlay/src', express.static(path.join(root, 'overlay/src')));
app.use('/govchat-overlay', express.static(path.join(root, 'overlay/defaults')));
app.listen(port, '127.0.0.1', () => console.log(`Versimpelaar UX demo: ${origin}/versimpelaar/`));
