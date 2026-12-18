#!/usr/bin/env node
'use strict';
/**
 * Ketentest voor de demo (docs/demo.md): doet wat een nieuwsgierige bezoeker doet.
 *
 *   1. `scripts/demo.sh start` op een machine met alleen Docker, zonder .env en zonder sleutels;
 *   2. inloggen met het verzonnen account en een vraag stellen;
 *   3. controleren dat het antwoord van het nepmodel komt en dat alleen de kern plus het nepmodel draait;
 *   4. stoppen en opnieuw starten: het account en het gesprek blijven bestaan;
 *   5. `scripts/demo.sh wissen`: niets blijft achter.
 *
 * Gebruik: node tests/e2e/demo.js   (DEMO_MAP bepaalt de werkmap; standaard in RUNNER_TEMP of ~/.cache)
 * Het verslag komt in $DEMO_MAP-rapport/demo.md.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createClient } = require('./lib/librechat');
const { createScrubber } = require('./lib/scrub');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PROJECT = 'govchat-demo';
const BASE_URL = `http://localhost:${process.env.DEMO_POORT || '3080'}`;
// De kern plus het nepmodel; zie tests/test_kern_en_profielen.py voor de kern zelf.
const EXPECTED = ['librechat', 'librechat-proxy', 'librechat-permissions', 'librechat-seed-admin', 'mongodb', 'redis',
  'meilisearch', 'litellm', 'litellm-postgres', 'govchat-retention', 'demo-model'];
const RUNNING = ['librechat', 'librechat-proxy', 'mongodb', 'litellm', 'demo-model'];

function demoMap() {
  const base = process.env.RUNNER_TEMP || process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.resolve(process.env.DEMO_MAP || path.join(base, 'govchat-demo-test'));
}

function readEnvFile(file) {
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)='(.*)'$/.exec(line);
    if (match) env[match[1]] = match[2];
  }
  return env;
}

/** Draait een opdracht; de uitvoer gaat pas na het geheimenfilter naar de log (het script toont het wachtwoord). */
function run(command, args, env = {}) {
  const result = spawnSync(command, args, { cwd: REPO_ROOT, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 1800000, maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  return { status: result.status === null ? 1 : result.status, output };
}

function show(output, scrub) {
  if (output.trim()) process.stdout.write(`${scrub(output).trimEnd()}\n`);
}

function containers() {
  const listed = spawnSync('docker', ['ps', '-a', '-q', '--filter', `label=com.docker.compose.project=${PROJECT}`], { encoding: 'utf8' });
  const ids = (listed.stdout || '').split(/\s+/).filter(Boolean);
  if (!ids.length) return [];
  const result = spawnSync('docker', ['inspect', ...ids], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(result.stdout).map((item) => ({
    service: item.Config.Labels['com.docker.compose.service'],
    state: item.State,
    restarts: item.RestartCount,
    ports: item.HostConfig.PortBindings || {},
  }));
}

/**
 * Kijkt zoals een bezoeker: inloggen via het formulier en het gesprek in de browser openen.
 * Alleen als Playwright is geïnstalleerd (npm ci --prefix tests/e2e); anders overgeslagen.
 * De schermafbeeldingen tonen alleen verzonnen gegevens.
 */
async function browserCheck({ password, conversationId, outDir, check }) {
  let playwright;
  try {
    playwright = require('playwright');
  } catch {
    console.log('Playwright ontbreekt; de browsercontrole wordt overgeslagen.');
    return;
  }
  const shots = path.join(outDir, 'schermafbeeldingen');
  fs.mkdirSync(shots, { recursive: true });
  const browser = await playwright.chromium.launch();
  try {
    for (const view of [{ name: 'laptop', viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
      { name: 'telefoon', ...playwright.devices['iPhone 13'] }]) {
      const context = await browser.newContext({ ...view, baseURL: BASE_URL });
      const page = await context.newPage();
      try {
        await page.goto('/login', { waitUntil: 'domcontentloaded' });
        await page.locator('input[name="email"], #email').first().fill('demo@example.test');
        await page.locator('input[name="password"], #password').first().fill(password);
        await page.screenshot({ path: path.join(shots, `1-inloggen-${view.name}.png`) });
        await page.locator('button[type="submit"]').first().click();
        // Na het inloggen stuurt GovChat door naar het startscherm; pas daarna het gesprek openen.
        await page.waitForURL((url) => url.pathname.startsWith('/start') || url.pathname.startsWith('/c/'), { timeout: 30000 });
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.goto(`/c/${conversationId}`, { waitUntil: 'domcontentloaded' });
        await page.getByText('Samenvatting van het memo').first().waitFor({ state: 'visible', timeout: 60000 });
        await page.waitForTimeout(1000);
        await page.screenshot({ path: path.join(shots, `2-gesprek-${view.name}.png`) });
        // TIJDELIJK: schermafbeelding in de log, om hem buiten CI te kunnen bekijken.
        console.log(`SCHERMAFBEELDING ${view.name} ${(await page.screenshot({ type: 'jpeg', quality: 60 })).toString('base64')}`);
        check(`browser (${view.name}): inloggen en het gesprek zien`, true);
        // LibreChat toont de voettekst niet op een smal scherm; daar zegt elk antwoord het al.
        if (view.name === 'laptop') {
          const footer = await page.getByText('Niet voor productie').first().isVisible().catch(() => false);
          check('browser (laptop): de melding "niet voor productie" is zichtbaar', footer);
        }
      } catch (error) {
        await page.screenshot({ path: path.join(shots, `mislukt-${view.name}.png`) }).catch(() => {});
        check(`browser (${view.name}): inloggen en het gesprek zien`, false, error.message.split('\n')[0]);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

async function main() {
  const map = demoMap();
  const env = { DEMO_MAP: map };
  const checks = [];
  const check = (name, ok, detail = '') => {
    checks.push({ check: name, ok: Boolean(ok), detail });
    console.log(`${ok ? 'OK  ' : 'FOUT'} ${name}${!ok && detail ? ` (${detail})` : ''}`);
  };
  let scrub = String;
  const started = Date.now();

  check('.env ontbreekt in de checkout (de demo heeft hem niet nodig)', !fs.existsSync(path.join(REPO_ROOT, '.env')));
  const first = run('bash', ['scripts/demo.sh', 'start'], env);
  const geheimen = path.join(map, 'geheimen.env');
  if (fs.existsSync(geheimen)) {
    const secrets = readEnvFile(geheimen);
    scrub = createScrubber(Object.fromEntries(Object.entries(secrets).filter(([name]) => name !== 'MONGO_ROOT_USER')));
  } else {
    scrub = () => '[uitvoer weggelaten: geen geheimenbestand om op te filteren]';
  }
  show(first.output, scrub);
  check('make demo start zonder fouten', first.status === 0, `exitcode ${first.status}`);
  check(`klaar binnen tien minuten (${Math.round((Date.now() - started) / 1000)} s)`, Date.now() - started < 600000);
  check('geheimen alleen leesbaar voor de eigenaar', fs.existsSync(geheimen) && (fs.statSync(geheimen).mode & 0o077) === 0);
  check('het script toont waar je inlogt', /http:\/\/localhost:\d+/.test(first.output) && first.output.includes('demo@example.test'));

  let conversationId = null;
  if (first.status === 0) {
    const secrets = readEnvFile(geheimen);
    try {
      const client = createClient({ baseUrl: BASE_URL, endpoint: 'govchat' });
      await client.login('demo@example.test', secrets.DEV_SEED_ADMIN_PASSWORD);
      check('inloggen met het demo-account', true);
      const result = await client.chat({ text: 'Kun je dit memo samenvatten?', model: 'govchat-default' });
      conversationId = result.conversationId;
      check('antwoord compleet, zonder fout', result.completed && result.errors.length === 0, result.errors.join('; '));
      check('antwoord is het voorbeeldantwoord voor samenvatten', /Samenvatting van het memo/.test(result.text), result.text.slice(0, 120));
      check('antwoord zegt dat het een demo is', /Er draait geen echt taalmodel/.test(result.text));
      if (conversationId) {
        await browserCheck({ password: secrets.DEV_SEED_ADMIN_PASSWORD, conversationId, outDir: `${map}-rapport`, check });
      }
    } catch (error) {
      check('vraag gesteld aan de demo', false, scrub(error.message));
    }

    const present = containers();
    const services = new Set(present.map((item) => item.service));
    const extra = [...services].filter((name) => !EXPECTED.includes(name));
    check('alleen de kern en het nepmodel hebben een container', extra.length === 0, extra.join(', '));
    for (const name of RUNNING) {
      const container = present.find((item) => item.service === name);
      check(`draait: ${name}`, container && container.state.Running && container.restarts === 0,
        container ? `status ${container.state.Status}, ${container.restarts} herstarts` : 'geen container');
    }
    const open = present.flatMap((item) => Object.values(item.ports).flat().filter(Boolean)
      .filter((binding) => binding.HostIp !== '127.0.0.1').map((binding) => `${item.service}:${binding.HostPort}`));
    check('alle poorten alleen op 127.0.0.1', open.length === 0, open.join(', '));
  }

  // Stoppen en opnieuw starten: het account en het gesprek blijven.
  const stopped = run('bash', ['scripts/demo.sh', 'stop'], env);
  show(stopped.output, scrub);
  check('make demo-stop', stopped.status === 0);
  const again = run('bash', ['scripts/demo.sh', 'start'], env);
  show(again.output, scrub);
  check('opnieuw starten na stoppen', again.status === 0);
  if (again.status === 0 && conversationId) {
    try {
      const client = createClient({ baseUrl: BASE_URL, endpoint: 'govchat' });
      await client.login('demo@example.test', readEnvFile(geheimen).DEV_SEED_ADMIN_PASSWORD);
      const result = await client.chat({ text: 'Hallo, wat kun je?', model: 'govchat-default', conversationId });
      check('vervolgvraag na herstart in hetzelfde gesprek', result.completed && /Welkom bij de demo/.test(result.text), result.text.slice(0, 120));
    } catch (error) {
      check('vervolgvraag na herstart', false, scrub(error.message));
    }
  }

  const wiped = run('bash', ['scripts/demo.sh', 'wissen'], env);
  show(wiped.output, scrub);
  check('make demo-wissen', wiped.status === 0);
  check('de demomap is weg', !fs.existsSync(map));
  check('er zijn geen containers van de demo meer', containers().length === 0);

  const failed = checks.filter((item) => !item.ok);
  const report = ['# Demo zonder sleutels', '', '| Controle | Uitkomst |', '| --- | --- |',
    ...checks.map((item) => `| ${item.check} | ${item.ok ? 'goed' : `**fout**${item.detail ? `: ${String(item.detail).replace(/\|/g, '/')}` : ''}`} |`),
    '', failed.length ? `${failed.length} van ${checks.length} controles mislukt.` : `Alle ${checks.length} controles geslaagd.`, ''].join('\n');
  const outDir = `${map}-rapport`;
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'demo.md'), scrub(report));
  return failed.length ? 1 : 0;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (error) => { console.error(`Fout: ${error.message}`); process.exitCode = 1; });
}

module.exports = { EXPECTED, demoMap, readEnvFile };
