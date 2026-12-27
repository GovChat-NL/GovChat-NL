'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const lib = '../../services/admin-overlay/admin/lib/';
const { createLimitsStore, createLimitCounters, createUsageLimits } = require(lib + 'usage-limits');
const { TASK_STARTS, createMembers, createModelLimit, registerUsageLimitGuards, registerUsageLimitRoutes } = require(lib + 'usage-limits-routes');
const { createModelStore } = require(lib + 'orchestrator-models');
const auto = require(lib + 'auto-model');
const { registerModelRoutes } = require(lib + 'orchestrator-model-routes');
const { checkImageLimit, imageLimitNode, NODE_NAME } = require('../../scripts/image-limit-workflow');
const { applyImageEditWorkflow } = require('../../scripts/image-edit-workflow');
const autoGenerator = require('../../scripts/orchestrator-auto-model-workflow');

// Verzonnen gegevens: een nagemaakt token zonder handtekening en een niet-bestaand domein.
const GRIFFIE = '11111111-2222-3333-4444-555555555555';
const TOKEN = 'verzonnen-intern-token';
const jwt = payload => `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.verzonnen`;
const as = (id, groups = [], email = '') => ({ authorization: `Bearer ${jwt({ sub: id, groups })}`, 'x-test-user': id, 'x-test-email': email });
const internal = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
const admin = { cookie: 'session=admin', 'content-type': 'application/json' };
const quiet = { error() {}, warn() {}, log() {} };

async function setup(t, settings, { env = {}, autoOn = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'limieten-http-'));
  const publishDir = path.join(root, 'publish');
  const store = createLimitsStore({ dataDir: root, env });
  if (settings) store.save(settings);
  const counters = createLimitCounters({ dataDir: root, saveDelayMs: 0, logger: quiet });
  const limits = createUsageLimits({ store, counters, modelLabels: () => ({ luna: 'Luna', terra: 'Terra', sol: 'Sol' }), logger: quiet });
  // Staat voor LibreChat: wie een nagemaakt token meestuurt, is die gebruiker.
  const state = { verifyFails: false };
  const verify = async req => {
    if (state.verifyFails) throw new Error('LibreChat onbereikbaar');
    const header = req.get('authorization') || '';
    return header.startsWith('Bearer e30.') ? { id: req.get('x-test-user'), email: String(req.get('x-test-email') || ''), token: header.slice(7) } : null;
  };
  const members = createMembers({ verify, claims: () => ['groups', 'roles'] });
  const app = express();
  const extractToken = req => (req.get('authorization') || '').replace(/^Bearer /, '');
  registerUsageLimitGuards(app, { limits, store, members, token: TOKEN, extractToken, log: quiet });
  const isAuthenticated = req => req.headers.cookie === 'session=admin';
  registerUsageLimitRoutes(app, { store, limits, groupNames: () => [{ id: GRIFFIE, name: 'Griffie' }], models: () => [{ slot: 'sol', label: 'Sol' }], isAuthenticated,
    requireAdminPage: (req, res, next) => (isAuthenticated(req) ? next() : res.redirect('login')), sendView: (res, name) => res.type('html').send(name) });
  const autoStore = auto.createAutoModelStore({ dataDir: root, publishDir, env: {} });
  if (autoOn) autoStore.save({ ...auto.DEFAULTS, enabled: true, models: ['luna', 'terra', 'sol'] });
  await registerModelRoutes(app, { store: createModelStore({ dataDir: root, publishDir, env: {} }), auto: autoStore, limit: createModelLimit({ limits, members }),
    isAuthenticated, token: TOKEN, extractToken, log: quiet });
  for (const [mount] of TASK_STARTS) app.all([mount, `${mount}/:id`], (req, res) => res.json({ reached: true }));
  const server = http.createServer(app).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, options = {}) => {
    const response = await fetch(base + url, { redirect: 'manual', ...options });
    const text = await response.text();
    let body = text; try { body = JSON.parse(text); } catch { /* geen JSON */ }
    return { status: response.status, body, headers: response.headers };
  };
  const chat = (headers, id = 'ref-1', method = 'POST') => call('/api/internal/limits/chat', { headers: { ...headers, 'x-original-method': method, 'x-request-id': id } });
  return { base, call, chat, store, limits, state };
}

test('uit: geen enkele route wordt geteld of geweigerd', async t => {
  const { call, chat, limits } = await setup(t);
  for (const [mount] of TASK_STARTS) assert.deepEqual((await call(mount, { method: 'POST', headers: as('gebruiker-0001') })).body, { reached: true });
  assert.equal((await chat(as('gebruiker-0001'))).status, 204);
  assert.equal(limits.overview().total.questions?.month || 0, 0);
});

test('chatvraag: 204 tot de limiet, daarna 403 en de melding op dezelfde referentiecode', async t => {
  const { call, chat } = await setup(t, { enabled: true, user: { questions: { day: 2 } } });
  const who = as('gebruiker-0001');
  assert.equal((await chat(who)).status, 204);
  assert.equal((await chat(who, 'ref-1', 'GET')).status, 204, 'alleen het versturen van een vraag telt');
  assert.equal((await chat({})).status, 204, 'zonder token beslist LibreChat');
  assert.equal((await chat(who)).status, 204);
  const refused = await chat(who, 'ref-geweigerd');
  assert.equal(refused.status, 403);
  assert.equal(refused.headers.get('cache-control'), 'no-store');
  const answer = await call('/api/internal/limits/refused', { headers: { ...who, 'x-request-id': 'ref-geweigerd' } });
  assert.equal(answer.status, 429);
  const message = 'Je hebt je limiet van 2 vragen per dag bereikt. Morgen kun je weer verder.';
  assert.deepEqual(answer.body, { ok: false, code: 'LIMIT_REACHED', kind: 'questions', scope: 'day', limit: 2, error: message, message });
  // Zonder bekende referentiecode: opnieuw bepaald voor deze gebruiker, en anders een algemene melding.
  assert.equal((await call('/api/internal/limits/refused', { headers: who })).body.message, message);
  assert.equal((await call('/api/internal/limits/refused')).body.message, 'Je hebt je limiet bereikt. Probeer het later opnieuw.');
  assert.equal((await chat(as('gebruiker-0002'))).status, 204);
});

test('chatvraag: een storing bij het controleren houdt niemand tegen', async t => {
  const { chat, state } = await setup(t, { enabled: true, user: { questions: { day: 1 } } });
  const who = as('gebruiker-0001');
  assert.equal((await chat(who)).status, 204);
  assert.equal((await chat(who)).status, 403);
  state.verifyFails = true;
  assert.equal((await chat(who)).status, 204);
});

test('apps: alleen het starten van een taak telt; lopend werk blijft bereikbaar', async t => {
  const { call } = await setup(t, { enabled: true, user: { questions: { day: 1 } } });
  const who = as('gebruiker-0001');
  assert.deepEqual((await call('/api/vertaler/jobs', { method: 'POST', headers: who })).body, { reached: true });
  const refused = await call('/api/versimpelaar/jobs', { method: 'POST', headers: who });
  assert.equal(refused.status, 429);
  assert.equal(refused.body.error.code, 'LIMIT_REACHED');
  assert.match(refused.body.error.message, /limiet van 1 vraag per dag bereikt/);
  assert.deepEqual((await call('/api/vertaler/jobs/abc', { headers: who })).body, { reached: true }, 'resultaat ophalen');
  assert.deepEqual((await call('/api/vertaler/jobs', { headers: who })).body, { reached: true }, 'lijst ophalen');
  assert.deepEqual((await call('/api/vertaler/jobs', { method: 'POST' })).body, { reached: true }, 'niet ingelogd: de app geeft zelf 401');
});

test('groepen uit het token: een groepslimiet geldt voor leden, ook via n8n dat alleen het id kent', async t => {
  const { call, chat } = await setup(t, { enabled: true, user: { images: { day: 1 } },
    groups: [{ id: GRIFFIE, name: 'Griffie', user: { images: { day: 2 } }, total: { questions: 2 } }] });
  const lid = as('gebruiker-0001', [GRIFFIE]);
  const consume = (user, kind = 'images', headers = internal) => call('/api/internal/limits/consume', { method: 'POST', headers, body: JSON.stringify({ user, kind }) });
  // Onbekende gebruiker: alleen de standaard (1 afbeelding per dag).
  assert.deepEqual((await consume('gebruiker-0001')).body, { allowed: true });
  assert.equal((await consume('gebruiker-0001')).body.allowed, false);
  // Na een verzoek met het token kent het paneel de groep: 2 per dag.
  assert.equal((await chat(lid)).status, 204);
  assert.deepEqual((await consume('gebruiker-0001')).body, { allowed: true });
  const refused = (await consume('gebruiker-0001')).body;
  assert.deepEqual(refused, { allowed: false, code: 'LIMIT_REACHED', message: 'Je hebt je limiet van 2 afbeeldingen per dag bereikt. Morgen kun je weer afbeeldingen maken.' });
  assert.equal((await chat(as('gebruiker-0002', [GRIFFIE]))).status, 204);
  assert.equal((await chat(as('gebruiker-0003', [GRIFFIE]), 'ref-groep')).status, 403, 'de groep samen is op');
  assert.match((await call('/api/internal/limits/refused', { headers: { 'x-request-id': 'ref-groep' } })).body.message, /voor de groep Griffie is bereikt/);
  assert.equal((await chat(as('gebruiker-0004'))).status, 204, 'wie niet in de groep zit, kan verder');
});

test('interne route: alleen met het interne token en met geldige invoer', async t => {
  const { call } = await setup(t, { enabled: true });
  const post = (body, headers = internal) => call('/api/internal/limits/consume', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  assert.equal((await post({ user: 'gebruiker-0001', kind: 'images' }, { 'content-type': 'application/json' })).status, 401);
  assert.equal((await post({ user: 'gebruiker-0001', kind: 'images' }, { ...internal, authorization: 'Bearer fout-token' })).status, 401);
  assert.equal((await post({ user: 'gebruiker-0001', kind: 'images' }, as('gebruiker-0001'))).status, 401, 'een token van een gebruiker is niet genoeg');
  assert.equal((await post({ user: '../x', kind: 'images' })).status, 400);
  assert.equal((await post({ user: 'gebruiker-0001', kind: 'tokens' })).status, 400);
  assert.equal((await post('{kapot')).status, 400);
  assert.equal((await post({ user: 'gebruiker-0001', kind: 'model:sol' })).status, 200);
});

test('model: de limiet geeft de melding mee en de al getelde vraag gaat terug', async t => {
  const { call, chat, limits } = await setup(t, { enabled: true, user: { questions: { day: 3 }, models: { sol: { day: 1 } } } });
  const who = as('gebruiker-0001');
  const model = query => call(`/api/internal/orchestrator/models?${query}`, { headers: internal });
  assert.equal((await chat(who)).status, 204);
  assert.deepEqual((await model('model=sol&user=gebruiker-0001')).body, { slot: 'sol', litellm_model: 'govchat-sol' });
  assert.equal((await chat(who)).status, 204);
  const limited = (await model('model=sol&user=gebruiker-0001')).body;
  assert.equal(limited.slot, 'sol');
  assert.equal(limited.limit_message, 'Je hebt je limiet van 1 vraag aan Sol per dag bereikt. Morgen kun je Sol weer gebruiken. Kies tot die tijd een ander model.');
  assert.equal(limits.overview().total.questions.month, 1, 'de geweigerde vraag telt niet mee');
  assert.deepEqual((await model('model=luna&user=gebruiker-0001')).body, { slot: 'luna', litellm_model: 'gpt-5.4' });
  assert.deepEqual((await model('model=sol')).body, { slot: 'sol', litellm_model: 'govchat-sol' }, 'zonder gebruiker (oude workflow) verandert er niets');
  assert.deepEqual((await model('model=sol&user=gebruiker-0002')).body, { slot: 'sol', litellm_model: 'govchat-sol' });
});

test('model: Auto wijkt uit naar een model waar nog ruimte is', async t => {
  const { call } = await setup(t, { enabled: true, user: { models: { sol: { day: 1 } } } }, { autoOn: true });
  const model = query => call(`/api/internal/orchestrator/models?${query}`, { headers: internal });
  assert.deepEqual((await model('model=auto&heavy=1&user=gebruiker-0001')).body, { slot: 'sol', litellm_model: 'govchat-sol', auto: true });
  assert.deepEqual((await model('model=auto&heavy=1&user=gebruiker-0001')).body, { slot: 'terra', litellm_model: 'govchat-terra', auto: true });
  assert.deepEqual((await model('model=auto&heavy=1&user=gebruiker-0002')).body, { slot: 'sol', litellm_model: 'govchat-sol', auto: true });
});

test('beheer: alleen met sessie, valideert, en reset keert terug naar de serverinstellingen', async t => {
  const { call, base } = await setup(t, null, { env: { GOVCHAT_LIMITS_ENABLED: 'true', GOVCHAT_LIMITS_USER_DAILY: '40' } });
  const api = '/api/admin/limits';
  assert.equal((await call(api)).status, 401);
  assert.equal((await call('/limieten')).status, 302);
  assert.equal((await call('/limieten', { headers: admin })).body, 'limieten.html');
  const first = (await call(api, { headers: admin })).body;
  assert.equal(first.source, 'environment');
  assert.equal(first.user.questions.day, 40);
  assert.deepEqual(first.knownGroups, [{ id: GRIFFIE, name: 'Griffie' }]);
  assert.equal(first.overview.enabled, true);
  const put = (body, headers = admin) => call(api, { method: 'PUT', headers, body: JSON.stringify(body) });
  const saved = await put({ enabled: true, user: { questions: { day: 5 }, images: { month: 20 } }, groups: [{ id: GRIFFIE, name: 'Griffie', total: { questions: 100 } }] });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.source, 'admin');
  assert.deepEqual(saved.body.user, { questions: { day: 5 }, images: { month: 20 } });
  assert.equal(saved.body.environment.user.questions.day, 40);
  assert.equal((await put({ enabled: true, user: { questions: { day: -3 } } })).status, 400);
  assert.equal((await put({ enabled: true }, { ...admin, origin: 'https://elders.example' })).status, 403);
  assert.equal((await put({ enabled: true }, { ...admin, 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call(api, { headers: admin })).body.user.questions.day, 5, 'een geweigerde wijziging verandert niets');
  const reset = await call(api, { method: 'DELETE', headers: admin });
  assert.deepEqual([reset.body.source, reset.body.user.questions.day], ['environment', 40]);
  assert.ok(base);
});

test('beheer: het overzicht noemt geen personen', async t => {
  const { call, chat } = await setup(t, { enabled: true, user: { questions: { day: 1 } }, users: [{ email: 'test.persoon@voorbeeld.example', user: { questions: { day: 2 } } }] });
  const who = as('gebruiker-geheim-0001', [], 'test.persoon@voorbeeld.example');
  await chat(who); await chat(who); await chat(who);
  const { overview } = (await call('/api/admin/limits', { headers: admin })).body;
  assert.equal(overview.total.questions.month, 2, 'de uitzondering op e-mailadres gold');
  assert.equal(overview.users.month, 1);
  assert.equal(overview.refused.month, 1);
  assert.doesNotMatch(JSON.stringify(overview), /gebruiker-geheim|voorbeeld\.example/);
});

// ── De workflows ────────────────────────────────────────────────────

const workflows = name => JSON.parse(fs.readFileSync(path.join(__dirname, '../../agents/n8n/workflows/algemeen', name), 'utf8'));
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

test('orkestrator: het blok stuurt het gebruikers-id mee en zet de melding klaar als antwoord', async () => {
  const code = workflows('orchestrator-litellm.json')[0].nodes.find(node => node.id === 'DetectImageMessages').parameters.jsCode;
  assert.ok(code.includes(autoGenerator.BLOCK), 'draai node scripts/orchestrator-auto-model-workflow.js en commit het resultaat');
  assert.match(code, /let precomputedResponse = String\(orchestratorLimitMessage \|\| raw\.precomputed_response \|\| ''\);/);
  assert.ok(code.indexOf('let precomputedResponse') > code.indexOf(autoGenerator.BLOCK_END), 'de melding is bekend voordat het antwoord wordt bepaald');
  const run = async (raw, payload, answer) => {
    const urls = [];
    const body = `const isObj = v => v && typeof v === 'object' && !Array.isArray(v);\n${autoGenerator.BLOCK}\nreturn { orchestratorModel, orchestratorLimitMessage, urls };`;
    const fn = new AsyncFunction('raw', 'payload', 'messages', 'requestJson', 'overlayBaseUrl', 'promptToken', 'urls', body);
    return fn(raw, payload, [{ role: 'user', content: 'Hallo' }], async url => { urls.push(url); if (answer instanceof Error) throw answer; return answer; }, 'http://paneel', 'token', urls);
  };
  const limited = await run({ query: { model: 'sol' } }, { userId: 'gebruiker-0001' }, { litellm_model: 'govchat-sol', limit_message: 'Je hebt je limiet bereikt.' });
  assert.equal(new URL(limited.urls[0]).searchParams.get('user'), 'gebruiker-0001');
  assert.equal(limited.orchestratorLimitMessage, 'Je hebt je limiet bereikt.');
  const normal = await run({ query: { model: 'sol' } }, { userId: 'gebruiker-0001' }, { litellm_model: 'govchat-sol' });
  assert.deepEqual([normal.orchestratorModel, normal.orchestratorLimitMessage], ['govchat-sol', '']);
  const anonymous = await run({ query: { model: 'sol' } }, {}, { litellm_model: 'govchat-sol' });
  assert.equal(anonymous.urls[0], 'http://paneel/api/internal/orchestrator/models?model=sol', 'zonder gebruiker blijft het verzoek zoals het was');
  const weird = await run({ query: { model: 'sol' } }, { userId: 'a b&model=luna' }, { litellm_model: 'govchat-sol' });
  assert.equal(new URL(weird.urls[0]).searchParams.get('model'), 'sol', 'een vreemd id kan het verzoek niet veranderen');
  const down = await run({ query: { model: 'sol' } }, { userId: 'gebruiker-0001' }, new Error('paneel onbereikbaar'));
  assert.equal(down.orchestratorLimitMessage, '', 'een storing houdt niemand tegen');
});

test('afbeeldingen: de workflow controleert de limiet voordat hij een afbeelding maakt', () => {
  const before = fs.readFileSync(path.join(__dirname, '../../agents/n8n/workflows/algemeen/image-generator-litellm.json'), 'utf8');
  const data = JSON.parse(before);
  const [workflow] = data;
  const node = workflow.nodes.find(item => item.name === NODE_NAME);
  assert.deepEqual(node, imageLimitNode(), 'draai node scripts/enable-image-to-image.js en commit het resultaat');
  assert.deepEqual(workflow.connections['Prepare Image Edit'].main[0].map(link => link.node), [NODE_NAME]);
  assert.deepEqual(workflow.connections[NODE_NAME].main[0].map(link => link.node), ['Route Image Operation']);
  assert.equal(workflow.nodes.filter(item => item.name === NODE_NAME).length, 1);
  for (const item of data) applyImageEditWorkflow(item);
  assert.equal(JSON.stringify(data, null, 2) + '\n', before, 'de generator is idempotent');
  assert.doesNotMatch(node.parameters.jsCode, /https?:\/\/(?!govchat-overlay-admin)/, 'geen ander adres dan het beheerpaneel');
});

test('afbeeldingen: de controle geeft de melding door en houdt bij een storing niemand tegen', async t => {
  const seen = [];
  let reply = { status: 200, body: { allowed: false, message: 'Je hebt je limiet van 5 afbeeldingen per dag bereikt.<script>' } };
  const server = http.createServer((req, res) => {
    let text = ''; req.on('data', chunk => { text += chunk; });
    req.on('end', () => { seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(text) }); res.writeHead(reply.status, { 'content-type': 'application/json' }); res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)); });
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const env = { CRAWLER_ADMIN_BASE_URL: `http://127.0.0.1:${server.address().port}/`, CRAWLER_INTERNAL_TOKEN: TOKEN };
  const check = (user = 'gebruiker-0001', environment = env) => checkImageLimit(user, environment, http, require('node:https'));
  assert.equal(await check(), 'Je hebt je limiet van 5 afbeeldingen per dag bereikt. script');
  assert.deepEqual(seen[0], { url: '/api/internal/limits/consume', auth: `Bearer ${TOKEN}`, body: { user: 'gebruiker-0001', kind: 'images' } });
  reply = { status: 200, body: { allowed: true } }; assert.equal(await check(), '');
  reply = { status: 503, body: { error: 'x' } }; assert.equal(await check(), '');
  reply = { status: 200, body: '<html>' }; assert.equal(await check(), '');
  const calls = seen.length;
  assert.equal(await check('x'), '', 'zonder geldig gebruikers-id geen verzoek');
  assert.equal(await check('gebruiker-0001', { ...env, CRAWLER_INTERNAL_TOKEN: '' }), '', 'zonder token geen verzoek');
  assert.equal(seen.length, calls);
  assert.equal(await check('gebruiker-0001', { ...env, CRAWLER_ADMIN_BASE_URL: 'http://127.0.0.1:1' }), '', 'paneel onbereikbaar');
});
