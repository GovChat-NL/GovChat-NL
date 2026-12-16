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
 *   node tests/e2e/run.js avg     AVG-verzoek: export en verwijdering van een testgebruiker
 *   node tests/e2e/run.js down    stack en gegevens verwijderen
 *   node tests/e2e/run.js all     up, rook, test, browser, toegankelijkheid, avg en down achter elkaar
 *
 * Zie tests/e2e/README.md.
 */
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { runAvg } = require('./lib/avg');
const { loadPlaywright, runBrowser } = require('./lib/browser');
const { evaluateTurn, validateScenario } = require('./lib/checks');
const { createClient } = require('./lib/librechat');
const { runSmoke } = require('./lib/rook');
const { createScrubber, findLeaks } = require('./lib/scrub');
const { runAccessibility } = require('./lib/toegankelijkheid');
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

function markdown(report) {
  const lines = [`## End-to-end tests (${report.mode === 'stub' ? 'nepmodel' : 'echt model'})`, '',
    `${report.passed} van ${report.total} scenario's geslaagd.`, '',
    '| Scenario | Uitkomst | Wat het controleert |', '|---|---|---|'];
  for (const scenario of report.scenarios) {
    lines.push(`| ${scenario.id} | ${scenario.ok ? 'geslaagd' : 'MISLUKT'} | ${scenario.beschrijving} |`);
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
    const result = await runScenario(scenario, client, runMode);
    console.log(`${result.ok ? 'geslaagd' : 'MISLUKT '}  ${scenario.id}`);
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

/** Laat het nepmodel een Word-document maken, voor de bestandskaart in de browsertest. */
async function officeConversation(env) {
  const scenario = loadScenarios().find((item) => item.id === 'word-document')
    || JSON.parse(fs.readFileSync(path.join(__dirname, 'scenarios', 'word-document.json'), 'utf8'));
  const client = createClient({ baseUrl: stack.BASE_URL });
  await client.login(env.DEV_SEED_ADMIN_EMAIL, env.DEV_SEED_ADMIN_PASSWORD);
  const result = await runScenario(scenario, client, 'stub');
  if (!result.ok) throw new Error('het nepmodel kon geen Word-document laten maken (zie scenario word-document)');
  return result.conversationId;
}

async function browserTest(p, env) {
  if (mode() !== 'stub') {
    console.log('Browsertest overgeslagen: die draait alleen met het nepmodel.');
    return 0;
  }
  let conversation = null;
  const checks = [];
  try {
    conversation = await officeConversation(env);
  } catch (error) {
    checks.push({ check: 'Word-document laten maken voor de bestandskaart', ok: false, detail: error.message });
  }
  checks.push(...await runBrowser({
    baseUrl: stack.BASE_URL, email: env.DEV_SEED_ADMIN_EMAIL, password: env.DEV_SEED_ADMIN_PASSWORD,
    outputDir: p.outputDir, officeConversation: conversation,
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

async function avgTest(p, env) {
  if (mode() !== 'stub') {
    console.log('AVG-test overgeslagen: die draait alleen met het nepmodel.');
    return 0;
  }
  const checks = await runAvg({ baseUrl: stack.BASE_URL, adminUrl: stack.ADMIN_URL, env, stub });
  return checksReport(p, env, 'avg', `AVG-verzoek: export en verwijdering (LibreChat ${stack.librechatVersion()})`, checks);
}

async function main(command) {
  const p = stack.paths();
  if (command === 'down') {
    stack.down({ envFile: p.envFile, workDir: p.workDir, scrub: String });
    return 0;
  }
  if (!['up', 'rook', 'test', 'browser', 'toegankelijkheid', 'avg', 'all'].includes(command)) {
    console.error('Gebruik: node tests/e2e/run.js <up|rook|test|browser|toegankelijkheid|avg|down|all>');
    return 2;
  }
  const env = ensureEnv(p);
  const scrub = createScrubber(secretsOf(env));
  let code = 0;
  try {
    if (command === 'up' || command === 'all') await stack.up({ envFile: p.envFile, scrub, env, budgetUsd: budgetUsd() });
    if (command === 'rook' || command === 'all') code = Math.max(code, await smoke(p, env));
    if (command === 'test' || command === 'all') code = Math.max(code, await test(p, env));
    if (command === 'browser' || command === 'all') code = Math.max(code, await browserTest(p, env));
    if (command === 'toegankelijkheid' || command === 'all') code = Math.max(code, await accessibilityTest(p, env));
    if (command === 'avg' || command === 'all') code = Math.max(code, await avgTest(p, env));
  } catch (error) {
    console.error(scrub(`Fout: ${error.message}`));
    code = 1;
  } finally {
    if (command === 'all' && process.env.E2E_KEEP_STACK !== 'true') stack.down({ envFile: p.envFile, workDir: p.workDir, scrub });
  }
  return code;
}

if (require.main === module) {
  main(process.argv[2]).then((code) => { process.exitCode = code; });
}

module.exports = { loadScenarios, markdown, secretsOf, writeOutputs };
