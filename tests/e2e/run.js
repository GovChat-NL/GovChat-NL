#!/usr/bin/env node
'use strict';
/**
 * End-to-end tests: speelt gesprekken af door de hele keten
 * (LibreChat, bridge, n8n, LiteLLM, tools) en controleert de uitkomst.
 *
 *   node tests/e2e/run.js up      stack starten
 *   node tests/e2e/run.js rook    rooktest: containers, overlaybestanden, rechtenfouten
 *   node tests/e2e/run.js test    scenario's draaien en rapport schrijven
 *   node tests/e2e/run.js browser browsertest: inloggen, startscherm, rondleiding, bestandskaart
 *   node tests/e2e/run.js toegankelijkheid
 *                                 axe, toetsenbord en herschikken op startscherm, chat, apps en beheerpaneel
 *   node tests/e2e/run.js ronde   gebruikersronde: gesimuleerde gebruikers loggen in, volgen de rondleiding,
 *                                 stellen een vraag en openen elke app; met E2E_BASE_URL tegen een bestaande
 *                                 omgeving zoals de devserver
 *   node tests/e2e/run.js ronde-inloggen
 *                                 eenmalig zelf inloggen (bijvoorbeeld via Entra) en de sessie bewaren
 *                                 voor de gebruikersronde tegen een bestaande omgeving
 *   node tests/e2e/run.js avg     AVG-verzoek: export en verwijdering van een testgebruiker
 *   node tests/e2e/run.js down    stack en gegevens verwijderen
 *   node tests/e2e/run.js all     up, rook, test, browser, ronde, toegankelijkheid, avg en down achter elkaar
 *   node tests/e2e/run.js kern    alleen de kern starten, een vraag stellen, controleren
 *                                 dat de rest niet draait, en weer verwijderen
 *
 * Zie tests/e2e/README.md.
 */
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { runAvg } = require('./lib/avg');
const { loadPlaywright, runBrowser } = require('./lib/browser');
const { evaluateTurn, validateScenario, sourceWasUnavailable } = require('./lib/checks');
const { createClient } = require('./lib/librechat');
const { runSmoke } = require('./lib/rook');
const { createScrubber, findLeaks } = require('./lib/scrub');
const { runAccessibility } = require('./lib/toegankelijkheid');
const ronde = require('./lib/gebruikersronde');
const stack = require('./lib/stack');
const { secretNames } = require('./make-env');

// LibreChat laat het model ook een gesprekstitel bedenken; dat verzoek hoort niet bij het scenario.
const TITLE_ASIDE = { contains: 'title for the conversation', text: 'Testgesprek' };

function mode() {
  return process.env.E2E_ANTHROPIC_API_KEY ? 'model' : 'stub';
}

function budgetUsd() {
  const value = Number(process.env.E2E_RUN_BUDGET_USD || '1.5');
  if (!Number.isFinite(value) || value <= 0 || value > 25) throw new Error('E2E_RUN_BUDGET_USD moet tussen 0 en 25 liggen');
  return value;
}

/** Alle waarden die nooit in uitvoer mogen staan: de stackgeheimen en het modelgeheim. */
function secretsOf(env) {
  const secrets = Object.fromEntries(secretNames(env).map((name) => [name, env[name]]));
  if (process.env.E2E_ANTHROPIC_API_KEY) secrets.E2E_ANTHROPIC_API_KEY = process.env.E2E_ANTHROPIC_API_KEY;
  // Inloggegevens voor de gebruikersronde tegen een bestaande omgeving.
  for (const name of ['E2E_USER_EMAIL', 'E2E_USER_PASSWORD', 'E2E_ENTRA_EMAIL', 'E2E_ENTRA_PASSWORD']) {
    if (process.env[name]) secrets[name] = process.env[name];
  }
  return secrets;
}

function loadScenarios() {
  const dir = path.join(__dirname, 'scenarios');
  const only = (process.env.E2E_SCENARIOS || '').split(',').map((item) => item.trim()).filter(Boolean);
  const scenarios = fs.readdirSync(dir).filter((file) => file.endsWith('.json')).sort()
    .map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
  for (const scenario of scenarios) {
    const errors = validateScenario(scenario);
    if (errors.length) throw new Error(`Scenario ${scenario.id || '?'} is ongeldig: ${errors.join('; ')}`);
  }
  return only.length ? scenarios.filter((scenario) => only.includes(scenario.id)) : scenarios;
}

function ensureEnv(p) {
  if (!fs.existsSync(p.envFile)) {
    stack.privateDir(p.workDir);
    const made = spawnSync(process.execPath, [path.join(__dirname, 'make-env.js'), p.envFile, p.dataRoot], { stdio: 'inherit' });
    if (made.status !== 0) throw new Error('Envbestand maken is mislukt');
  }
  return stack.readEnvFile(p.envFile);
}

async function stub(pathname, body) {
  const response = await fetch(`${stack.STUB_URL}${pathname}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
  if (response.status !== 200) throw new Error(`Nepmodel gaf status ${response.status} op ${pathname}`);
  return response.json();
}

async function runScenario(scenario, client, runMode) {
  const turns = [];
  let conversationId = null;
  let parentMessageId = null;
  for (const turn of scenario.turns) {
    const marker = `E2E-${randomUUID()}`;
    let requests = [];
    let result;
    try {
      if (runMode === 'stub') {
        await stub('/__e2e/script', { match: marker, steps: turn.stub.steps, asides: [TITLE_ASIDE] });
      }
      const text = runMode === 'stub' ? `${turn.user} [${marker}]` : turn.user;
      result = await client.chat({ text, conversationId, parentMessageId });
      if (runMode === 'stub') {
        requests = (await stub('/__e2e/requests')).requests.filter((request) => request.matched === marker || request.unsupported);
      }
    } catch (error) {
      turns.push({ user: turn.user, ok: false, checks: [{ check: 'beurt uitgevoerd', ok: false, detail: error.message }], answer: '' });
      break;
    }
    const steps = turn.stub.steps;
    // Bij een ingevuld toolveld staat de verwachte tekst niet vast; dan gelden alleen de andere controles.
    const scripted = steps[steps.length - 1].text;
    const expectedText = runMode === 'stub' && !scripted.includes('{{tool.') ? scripted : null;
    const checks = evaluateTurn({ turn, result, requests, mode: runMode, expectedText });
    turns.push({ user: turn.user, ok: checks.every((item) => item.ok), checks, answer: result.text.slice(0, 600), tools: result.tools.map((tool) => tool.name) });
    conversationId = result.conversationId;
    parentMessageId = result.messageId;
    if (!result.completed) break;
  }
  const complete = turns.length === scenario.turns.length;
  return { id: scenario.id, beschrijving: scenario.beschrijving, ok: complete && turns.every((turn) => turn.ok), turns, conversationId };
}

// Een scenario dat mislukt omdat een openbare bron even niet bereikbaar was, krijgt nog
// twee pogingen met een pauze ertussen. Blijft de bron weg, of is er iets anders mis, dan
// mislukt het scenario gewoon. Het rapport noemt het aantal pogingen.
const SOURCE_RETRIES = 2;
const SOURCE_RETRY_MS = Number(process.env.E2E_BRON_WACHTTIJD_MS || 30000);
async function runWithSourceRetry(run, { id, retries = SOURCE_RETRIES, waitMs = SOURCE_RETRY_MS, log = console.log } = {}) {
  let result;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    result = { ...(await run()), attempts: attempt };
    if (!sourceWasUnavailable(result) || attempt > retries) break;
    log(`Bron niet bereikbaar bij ${id}; over ${waitMs / 1000} seconden opnieuw (poging ${attempt + 1} van ${retries + 1}).`);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  return result;
}

function markdown(report) {
  const lines = [`## End-to-end tests (${report.mode === 'stub' ? 'nepmodel' : 'echt model'})`, '',
    `${report.passed} van ${report.total} scenario's geslaagd.`, '',
    '| Scenario | Uitkomst | Wat het controleert |', '|---|---|---|'];
  for (const scenario of report.scenarios) {
    const attempts = scenario.attempts > 1 ? ` (na ${scenario.attempts} pogingen: de bron was eerst niet bereikbaar)` : '';
    lines.push(`| ${scenario.id} | ${scenario.ok ? 'geslaagd' : 'MISLUKT'}${attempts} | ${scenario.beschrijving} |`);
  }
  for (const scenario of report.scenarios.filter((item) => !item.ok)) {
    lines.push('', `### ${scenario.id}`);
    scenario.turns.forEach((turn, index) => {
      for (const item of turn.checks.filter((entry) => !entry.ok)) {
        lines.push(`- Beurt ${index + 1}: ${item.check}${item.detail ? `: \`${item.detail.replace(/[`\n|]/g, ' ')}\`` : ''}`);
      }
    });
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Schrijft het rapport en doet de eindcontrole: staat er toch een geheime
 * waarde in een bestand dat naar buiten gaat, dan wordt dat bestand
 * overschreven en mislukt de run.
 */
function writeOutputs(outputDir, files, secrets) {
  const scrub = createScrubber(secrets);
  stack.privateDir(outputDir);
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(outputDir, name), scrub(content));
  const leaked = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(file); continue; }
      const names = findLeaks(fs.readFileSync(file, 'utf8'), secrets);
      if (names.length) {
        names.forEach((name) => leaked.add(name));
        fs.writeFileSync(file, 'Verwijderd: dit bestand bevatte een geheime waarde.\n');
      }
    }
  };
  walk(outputDir);
  return [...leaked];
}

async function test(p, env) {
  const runMode = mode();
  const secrets = secretsOf(env);
  const scenarios = loadScenarios();
  if (!scenarios.length) throw new Error('Geen scenario\'s gevonden');
  const client = createClient({ baseUrl: stack.BASE_URL });
  await client.login(env.DEV_SEED_ADMIN_EMAIL, env.DEV_SEED_ADMIN_PASSWORD);
  if (runMode === 'stub') await stub('/__e2e/reset', {});

  const results = [];
  for (const scenario of scenarios) {
    const result = await runWithSourceRetry(() => runScenario(scenario, client, runMode), { id: scenario.id });
    console.log(`${result.ok ? 'geslaagd' : 'MISLUKT '}  ${scenario.id}${result.attempts > 1 ? ` (poging ${result.attempts})` : ''}`);
    results.push(result);
  }
  const report = { mode: runMode, total: results.length, passed: results.filter((item) => item.ok).length, scenarios: results };
  const scrub = createScrubber(secrets);
  if (report.passed !== report.total && runMode === 'stub') {
    stack.collectLogs({ envFile: p.envFile, scrub, targetDir: path.join(p.outputDir, 'logboeken') });
  }
  const summary = markdown(report);
  const leaked = writeOutputs(p.outputDir, { 'rapport.json': `${JSON.stringify(report, null, 2)}\n`, 'rapport.md': summary }, secrets);
  process.stdout.write(`\n${scrub(summary)}`);
  console.log(`Rapport: ${p.outputDir}`);
  if (leaked.length) {
    console.error(`Eindcontrole mislukt: geheime waarde gevonden in de uitvoer (${leaked.join(', ')}). De bestanden zijn overschreven.`);
    return 3;
  }
  return report.passed === report.total ? 0 : 1;
}

/** Schrijft het verslag van de rooktest of de browsertest en geeft de exitcode. */
function checksReport(p, env, name, title, checks) {
  const lines = [`## ${title}`, '', '| Controle | Uitkomst | Toelichting |', '|---|---|---|'];
  for (const item of checks) {
    lines.push(`| ${item.check} | ${item.ok ? 'geslaagd' : 'MISLUKT'} | ${String(item.detail || '').replace(/[`\n|]/g, ' ').slice(0, 1200)} |`);
  }
  const summary = `${lines.join('\n')}\n`;
  const secrets = secretsOf(env);
  const leaked = writeOutputs(p.outputDir, { [`${name}.md`]: summary }, secrets);
  process.stdout.write(`\n${createScrubber(secrets)(summary)}`);
  if (leaked.length) {
    console.error(`Eindcontrole mislukt: geheime waarde gevonden in de uitvoer (${leaked.join(', ')}).`);
    return 3;
  }
  return checks.every((item) => item.ok) ? 0 : 1;
}

async function smoke(p, env) {
  const checks = await runSmoke({
    baseUrl: stack.BASE_URL,
    repoRoot: stack.REPO_ROOT,
    containers: async () => stack.containers(),
    logs: async (service) => stack.serviceLogs(p.envFile, service),
    waitHealthy: () => stack.waitHealthy(),
  });
  const code = checksReport(p, env, 'rook', `Rooktest van de stack (LibreChat ${stack.librechatVersion()})`, checks);
  if (code !== 0) stack.collectLogs({ envFile: p.envFile, scrub: createScrubber(secretsOf(env)), targetDir: path.join(p.outputDir, 'logboeken') });
  return code;
}

/** Speelt een scenario met het nepmodel af en geeft het gesprek terug, voor de browsertest. */
async function scenarioConversation(env, id, failure) {
  const scenario = loadScenarios().find((item) => item.id === id)
    || JSON.parse(fs.readFileSync(path.join(__dirname, 'scenarios', `${id}.json`), 'utf8'));
  const client = createClient({ baseUrl: stack.BASE_URL });
  await client.login(env.DEV_SEED_ADMIN_EMAIL, env.DEV_SEED_ADMIN_PASSWORD);
  const result = await runScenario(scenario, client, 'stub');
  if (!result.ok) throw new Error(`${failure} (zie scenario ${id})`);
  return result.conversationId;
}

async function browserTest(p, env) {
  if (mode() !== 'stub') {
    console.log('Browsertest overgeslagen: die draait alleen met het nepmodel.');
    return 0;
  }
  let conversation = null, feedbackConversation = null;
  const checks = [];
  try {
    conversation = await scenarioConversation(env, 'word-document', 'het nepmodel kon geen Word-document laten maken');
  } catch (error) {
    checks.push({ check: 'Word-document laten maken voor de bestandskaart', ok: false, detail: error.message });
  }
  try {
    feedbackConversation = await scenarioConversation(env, 'feedbacksuggestie', 'het gesprek voor de feedbacksuggestie mislukte');
  } catch (error) {
    checks.push({ check: 'gesprek met een correctie voor de feedbacksuggestie', ok: false, detail: error.message });
  }
  checks.push(...await runBrowser({
    baseUrl: stack.BASE_URL, email: env.DEV_SEED_ADMIN_EMAIL, password: env.DEV_SEED_ADMIN_PASSWORD,
    outputDir: p.outputDir, officeConversation: conversation, feedbackConversation,
  }));
  return checksReport(p, env, 'browser', `Browsertest (LibreChat ${stack.librechatVersion()})`, checks);
}

/** Toegankelijkheidstoets op de draaiende stack; zie lib/toegankelijkheid.js en docs/toegankelijkheid.md. */
async function accessibilityTest(p, env) {
  if (mode() !== 'stub') {
    console.log('Toegankelijkheidstoets overgeslagen: die draait alleen met het nepmodel.');
    return 0;
  }
  const { chromium } = loadPlaywright();
  const checks = await runAccessibility({
    chromium,
    baseUrl: stack.BASE_URL,
    userLogin: async (page) => {
      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.locator('input[name="email"], #email').first().fill(env.DEV_SEED_ADMIN_EMAIL);
      await page.locator('input[name="password"], #password').first().fill(env.DEV_SEED_ADMIN_PASSWORD);
      await page.locator('button[type="submit"]').first().click();
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30000 });
    },
    adminUrl: `http://127.0.0.1:${env.GOVCHAT_OVERLAY_ADMIN_PORT || '3002'}`,
    adminPassword: env.GOVCHAT_ADMIN_PASSWORD,
    outputDir: p.outputDir,
  });
  return checksReport(p, env, 'toegankelijkheid', `Toegankelijkheid (LibreChat ${stack.librechatVersion()})`, checks);
}

/**
 * De kern: een vraag gaat van LibreChat rechtstreeks via LiteLLM naar het model,
 * en wat niet tot de kern hoort, draait niet. Zie docs/kern-en-profielen.md.
 */
async function kernTest(p, env) {
  const checks = [];
  const runMode = mode();
  try {
    const client = createClient({ baseUrl: stack.BASE_URL, endpoint: 'govchat' });
    await client.login(env.DEV_SEED_ADMIN_EMAIL, env.DEV_SEED_ADMIN_PASSWORD);
    const marker = `E2E-${randomUUID()}`;
    const answer = 'De kern geeft antwoord zonder n8n en zonder bridge.';
    const turn = { user: 'Wat is de hoofdstad van Nederland?', stub: { steps: [{ text: answer }] }, expect: { tools: [] } };
    let requests = [];
    if (runMode === 'stub') {
      await stub('/__e2e/reset', {});
      await stub('/__e2e/script', { match: marker, steps: turn.stub.steps, asides: [TITLE_ASIDE] });
    }
    const result = await client.chat({ text: runMode === 'stub' ? `${turn.user} [${marker}]` : turn.user, model: stack.KERN_MODEL });
    if (runMode === 'stub') {
      requests = (await stub('/__e2e/requests')).requests.filter((request) => request.matched === marker || request.unsupported);
      checks.push({ check: 'vraag ging rechtstreeks naar het model (chat completions, niet via n8n)',
        ok: requests.some((request) => /\/chat\/completions$/.test(request.path)) && !requests.some((request) => /\/responses$/.test(request.path)),
        detail: requests.map((request) => request.path).join(', ') });
    }
    for (const item of evaluateTurn({ turn, result, requests, mode: runMode, expectedText: runMode === 'stub' ? answer : null })) {
      checks.push({ ...item, check: `antwoord: ${item.check}` });
    }
  } catch (error) {
    checks.push({ check: 'vraag gesteld aan de kern', ok: false, detail: error.message });
  }

  const allowed = new Set(stack.kernServices(p.envFile));
  const forbidden = stack.NOT_IN_KERN.filter((name) => allowed.has(name));
  checks.push({ check: 'Compose rekent geen uitgeschakeld onderdeel tot de kern', ok: forbidden.length === 0, detail: forbidden.join(', ') });
  const present = stack.containers();
  const services = new Set(present.map((item) => item.service));
  for (const name of stack.NOT_IN_KERN) {
    checks.push({ check: `draait niet: ${name}`, ok: !services.has(name), detail: 'er bestaat een container voor dit onderdeel' });
  }
  const extra = [...services].filter((name) => !allowed.has(name));
  checks.push({ check: 'alleen kernonderdelen hebben een container', ok: extra.length === 0, detail: extra.join(', ') });
  for (const name of ['librechat', 'librechat-proxy', 'mongodb', 'litellm', 'govchat-retention']) {
    const container = present.find((item) => item.service === name);
    checks.push({ check: `draait: ${name}`, ok: Boolean(container && container.state.Running && container.restarts === 0),
      detail: container ? `status ${container.state.Status}, ${container.restarts} herstarts` : 'geen container' });
  }
  const code = checksReport(p, env, 'kern', `Kern zonder n8n en bridge (LibreChat ${stack.librechatVersion()})`, checks);
  if (code !== 0) stack.collectLogs({ envFile: p.envFile, scrub: createScrubber(secretsOf(env)), targetDir: path.join(p.outputDir, 'logboeken') });
  return code;
}

/** Waar de gebruikersronde draait: de wegwerpstack, of een bestaande omgeving uit E2E_BASE_URL. */
function rondeTarget(p, env) {
  const live = (process.env.E2E_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!live) {
    return { live: false, baseUrl: stack.BASE_URL, login: { kind: 'formulier', email: env.DEV_SEED_ADMIN_EMAIL, password: env.DEV_SEED_ADMIN_PASSWORD } };
  }
  if (!/^https?:\/\/[^/]+$/.test(live)) throw new Error('E2E_BASE_URL moet een adres zijn zoals https://govchat.example.nl, zonder pad');
  const storageState = path.resolve(process.env.E2E_STORAGE_STATE || path.join(p.workDir, 'sessie.json'));
  const kind = process.env.E2E_LOGIN
    || (fs.existsSync(storageState) ? 'sessie' : process.env.E2E_ENTRA_EMAIL ? 'entra' : 'formulier');
  if (kind === 'sessie') {
    if (!fs.existsSync(storageState)) throw new Error(`Geen opgeslagen sessie in ${storageState}; maak er een met: node tests/e2e/run.js ronde-inloggen`);
    return { live: true, baseUrl: live, login: { kind }, storageState };
  }
  if (kind === 'entra') {
    if (!process.env.E2E_ENTRA_EMAIL || !process.env.E2E_ENTRA_PASSWORD) throw new Error('Voor E2E_LOGIN=entra zijn E2E_ENTRA_EMAIL en E2E_ENTRA_PASSWORD nodig');
    return { live: true, baseUrl: live, login: { kind, email: process.env.E2E_ENTRA_EMAIL, password: process.env.E2E_ENTRA_PASSWORD } };
  }
  if (kind !== 'formulier') throw new Error('E2E_LOGIN moet formulier, entra of sessie zijn');
  if (!process.env.E2E_USER_EMAIL || !process.env.E2E_USER_PASSWORD) throw new Error('Voor E2E_LOGIN=formulier zijn E2E_USER_EMAIL en E2E_USER_PASSWORD nodig');
  return { live: true, baseUrl: live, login: { kind, email: process.env.E2E_USER_EMAIL, password: process.env.E2E_USER_PASSWORD } };
}

/** Gebruikersronde; zie lib/gebruikersronde.js en docs/gebruikersronde.md. */
async function rondeTest(p, env) {
  const target = rondeTarget(p, env);
  if (!target.live && mode() !== 'stub') {
    console.log('Gebruikersronde overgeslagen: op de wegwerpstack draait die alleen met het nepmodel.');
    return 0;
  }
  const question = process.env.E2E_RONDE_VRAAG === undefined ? 'Wat kun je allemaal voor me doen?' : process.env.E2E_RONDE_VRAAG.trim();
  const { chromium } = ronde.loadPlaywright();
  const checks = await ronde.runGebruikersronde({
    chromium, baseUrl: target.baseUrl, login: target.login, storageState: target.storageState, outputDir: p.outputDir,
    question: question === 'uit' ? '' : question,
    personas: (process.env.E2E_PERSONAS || '').split(',').map((item) => item.trim()).filter(Boolean),
    // LibreChat vervangt de sessie bij het verversen; bewaar de nieuwste, anders is het bestand na één ronde verlopen.
    saveSession: target.login.kind === 'sessie'
      ? (state) => { fs.writeFileSync(target.storageState, JSON.stringify(state), { mode: 0o600 }); fs.chmodSync(target.storageState, 0o600); }
      : null,
  });
  // De naam van een bestaande omgeving hoort niet in een verslag dat als artefact naar buiten kan gaan.
  const where = target.live ? 'op de omgeving uit E2E_BASE_URL' : `op de teststack (LibreChat ${stack.librechatVersion()})`;
  const summary = ronde.markdownReport(`Gebruikersronde ${where}`, checks);
  const secrets = secretsOf(env);
  if (target.live) secrets.E2E_BASE_URL = new URL(target.baseUrl).hostname;
  const leaked = writeOutputs(p.outputDir, { 'gebruikersronde.md': summary, 'gebruikersronde.json': `${JSON.stringify(checks, null, 2)}\n` }, secrets);
  process.stdout.write(`\n${createScrubber(secrets)(summary)}`);
  console.log(`Verslag en schermafbeeldingen: ${p.outputDir}`);
  if (leaked.length) {
    console.error(`Eindcontrole mislukt: geheime waarde gevonden in de uitvoer (${leaked.join(', ')}).`);
    return 3;
  }
  return checks.length && checks.every((item) => item.ok) ? 0 : 1;
}

/**
 * Opent een zichtbare browser op E2E_BASE_URL. Log zelf in (bijvoorbeeld via Entra, met MFA);
 * zodra de chat of het startscherm verschijnt, bewaart dit de sessie voor `run.js ronde`.
 * Het bestand is een inlogsessie: het staat buiten de repository en is alleen voor de eigenaar leesbaar.
 */
async function rondeInloggen(p) {
  const live = (process.env.E2E_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!live) throw new Error('Zet E2E_BASE_URL op het adres van de omgeving, bijvoorbeeld de devserver');
  const file = path.resolve(process.env.E2E_STORAGE_STATE || path.join(p.workDir, 'sessie.json'));
  if (file.startsWith(`${stack.REPO_ROOT}${path.sep}`)) throw new Error('Weigering: de sessie hoort niet in de repository; kies een pad erbuiten');
  stack.privateDir(path.dirname(file));
  const { chromium } = ronde.loadPlaywright();
  const browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext({ baseURL: live, locale: 'nl-NL' });
    const page = await context.newPage();
    await page.goto('/login');
    console.log('Log in het browservenster in. Dit wacht maximaal vijf minuten.');
    await page.waitForURL((url) => url.origin === live && (url.pathname === '/start/' || /^\/c\//.test(url.pathname)), { timeout: 300000 });
    const state = await context.storageState();
    fs.writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    console.log(`Sessie bewaard in ${file}. Draai nu: node tests/e2e/run.js ronde`);
  } finally {
    await browser.close();
  }
  return 0;
}

async function avgTest(p, env) {
  if (mode() !== 'stub') {
    console.log('AVG-test overgeslagen: die draait alleen met het nepmodel.');
    return 0;
  }
  const checks = await runAvg({ baseUrl: stack.BASE_URL, adminUrl: stack.ADMIN_URL, env, stub });
  return checksReport(p, env, 'avg', `AVG-verzoek: export en verwijdering (LibreChat ${stack.librechatVersion()})`, checks);
}

async function main(command) {
  if (command === 'kern') process.env.E2E_STACK = 'kern';
  const p = stack.paths();
  if (command === 'down') {
    stack.down({ envFile: p.envFile, workDir: p.workDir, scrub: String });
    return 0;
  }
  if (!['up', 'rook', 'test', 'browser', 'ronde', 'ronde-inloggen', 'toegankelijkheid', 'avg', 'all', 'kern'].includes(command)) {
    console.error('Gebruik: node tests/e2e/run.js <up|rook|test|browser|ronde|ronde-inloggen|toegankelijkheid|avg|down|all|kern>');
    return 2;
  }
  // Tegen een bestaande omgeving is er geen stack en dus geen envbestand nodig.
  if (command === 'ronde-inloggen' || (command === 'ronde' && process.env.E2E_BASE_URL)) {
    const scrubLive = createScrubber(secretsOf({}));
    try {
      return command === 'ronde' ? await rondeTest(p, {}) : await rondeInloggen(p);
    } catch (error) {
      console.error(scrubLive(`Fout: ${error.message}`));
      return 1;
    }
  }
  const env = ensureEnv(p);
  const scrub = createScrubber(secretsOf(env));
  let code = 0;
  try {
    if (command === 'kern') {
      await stack.up({ envFile: p.envFile, scrub, env, budgetUsd: budgetUsd() });
      code = await kernTest(p, env);
    }
    if (command === 'up' || command === 'all') await stack.up({ envFile: p.envFile, scrub, env, budgetUsd: budgetUsd() });
    if (command === 'rook' || command === 'all') code = Math.max(code, await smoke(p, env));
    if (command === 'test' || command === 'all') code = Math.max(code, await test(p, env));
    if (command === 'browser' || command === 'all') code = Math.max(code, await browserTest(p, env));
    if (command === 'ronde' || command === 'all') code = Math.max(code, await rondeTest(p, env));
    if (command === 'toegankelijkheid' || command === 'all') code = Math.max(code, await accessibilityTest(p, env));
    if (command === 'avg' || command === 'all') code = Math.max(code, await avgTest(p, env));
  } catch (error) {
    console.error(scrub(`Fout: ${error.message}`));
    code = 1;
  } finally {
    if ((command === 'all' || command === 'kern') && process.env.E2E_KEEP_STACK !== 'true') stack.down({ envFile: p.envFile, workDir: p.workDir, scrub });
  }
  return code;
}

if (require.main === module) {
  main(process.argv[2]).then((code) => { process.exitCode = code; });
}

module.exports = { kernTest, loadScenarios, markdown, runWithSourceRetry, secretsOf, writeOutputs };
