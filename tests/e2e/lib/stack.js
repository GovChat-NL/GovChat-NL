'use strict';
/**
 * Start, controleert en verwijdert de wegwerpstack voor de end-to-end tests.
 * Alle uitvoer van Docker gaat eerst door het geheimenfilter.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const PROJECT = 'govchat-e2e';
// Vastgezette versie van de publieke bridge; dezelfde bron als de regressiesuite.
const BRIDGE_REVISION = 'fb7c17f855839b531d214eaaa3bb24c4422b3c08';
const BRIDGE_CONTEXT = `https://github.com/GovChat-NL/n8n-openai-bridge.git#${BRIDGE_REVISION}`;
const SERVICES = ['librechat', 'librechat-proxy', 'librechat-seed-admin', 'n8n-bootstrap',
  'n8n-openai-bridge', 'govchat-overlay-admin', 'govchat-retention', 'anonimiseren', 'e2e-model-stub'];
// LibreChat-versie van de teststack: de standaard uit docker-compose.yml, of v0.8.9 of v0.9.0-rc1 met hun eigen overlay.
const LIBRECHAT_OVERLAYS = {
  standaard: [],
  'v0.8.9': ['docker-compose.librechat-v0.8.9.yml'],
  'v0.9.0-rc1': ['docker-compose.librechat-v0.9.0-rc1.yml'],
};
// De kern (E2E_STACK=kern): zonder profiel, met librechat.kern.yaml. Zie docs/kern-en-profielen.md.
const KERN_CONFIG = './librechat.kern.yaml';
const KERN_MODEL = 'govchat-default';
// Onderdelen die in de kern niet mogen draaien, ook niet als gestopte container.
const NOT_IN_KERN = ['n8n', 'n8n-postgres', 'n8n-runners', 'n8n-bootstrap', 'n8n-log-pruner', 'n8n-openai-bridge',
  'tika', 'qdrant', 'openbesluitvorming-statistics', 'admin-panel', 'govchat-overlay-admin', 'anonimiseren'];
const STUB_URL = `http://127.0.0.1:${process.env.E2E_STUB_PORT || '18080'}`;
const LITELLM_URL = 'http://127.0.0.1:4000';
const BASE_URL = 'http://localhost:3080';
// Het beheerpaneel luistert alleen lokaal; de AVG-test gebruikt het rechtstreeks.
const ADMIN_URL = `http://127.0.0.1:${process.env.GOVCHAT_OVERLAY_ADMIN_PORT || '3002'}`;

function paths() {
  // Niet in de gedeelde tijdelijke map: daar kan een andere gebruiker van de
  // machine vooraf een map of koppeling met deze naam neerzetten.
  const base = process.env.RUNNER_TEMP || process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  const workDir = path.resolve(process.env.E2E_WORK_DIR || path.join(base, 'govchat-e2e'));
  return {
    workDir,
    envFile: path.join(workDir, 'e2e.env'),
    dataRoot: path.join(workDir, 'data'),
    outputDir: path.resolve(process.env.E2E_OUTPUT_DIR || path.join(workDir, 'rapport')),
  };
}

/** Leest een envbestand dat make-env.js heeft geschreven. */
function readEnvFile(file) {
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)='(.*)'$/.exec(line);
    if (match) env[match[1]] = match[2];
  }
  return env;
}

/** Omgeving voor Docker: het echte modelgeheim gaat alleen via het proces mee, nooit via een bestand. */
function isKern() {
  const value = process.env.E2E_STACK || 'volledig';
  if (!['volledig', 'kern'].includes(value)) throw new Error('E2E_STACK moet volledig of kern zijn');
  return value === 'kern';
}

function composeEnv() {
  const env = { ...process.env };
  if (isKern()) {
    // Zoals een beheerder de kern instelt: geen profielen en de kernconfiguratie.
    env.COMPOSE_PROFILES = '';
    env.LIBRECHAT_CONFIG_PATH = KERN_CONFIG;
  }
  if (process.env.E2E_ANTHROPIC_API_KEY) env.E2E_UPSTREAM_API_KEY = process.env.E2E_ANTHROPIC_API_KEY;
  if (!env.N8N_OPENAI_BRIDGE_BUILD_CONTEXT) env.N8N_OPENAI_BRIDGE_BUILD_CONTEXT = BRIDGE_CONTEXT;
  return env;
}

function docker(args, { scrub, timeoutMs = 600000, quiet = false } = {}) {
  const result = spawnSync('docker', args, { cwd: REPO_ROOT, env: composeEnv(), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (!quiet && output.trim()) process.stdout.write(`${(scrub || String)(output).trimEnd()}\n`);
  return { status: result.status === null ? 1 : result.status, output };
}

function librechatVersion() {
  const version = process.env.E2E_LIBRECHAT || 'standaard';
  if (!LIBRECHAT_OVERLAYS[version]) throw new Error(`E2E_LIBRECHAT moet een van ${Object.keys(LIBRECHAT_OVERLAYS).join(', ')} zijn`);
  return version;
}

function composeArgs(envFile) {
  if (isKern()) {
    const files = ['docker-compose.yml', 'docker-compose.override.yml', ...LIBRECHAT_OVERLAYS[librechatVersion()],
      'tests/e2e/docker-compose.e2e.yml'];
    return ['compose', '-p', PROJECT, '--env-file', '.env.example', '--env-file', envFile,
      ...files.flatMap((file) => ['-f', file])];
  }
  const files = ['docker-compose.yml', 'docker-compose.override.yml', ...LIBRECHAT_OVERLAYS[librechatVersion()],
    'docker-compose.anonimiseren.yml', 'tests/e2e/docker-compose.e2e.yml'];
  return ['compose', '-p', PROJECT, '--env-file', '.env.example', '--env-file', envFile,
    ...files.flatMap((file) => ['-f', file]), '--profile', 'admin-overlay'];
}

function inspect(container, format) {
  const result = docker(['inspect', container, '--format', format], { quiet: true });
  return result.status === 0 ? result.output.trim() : '';
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(label, probe, { timeoutMs, intervalMs = 5000 }) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Wachten op ${label} duurde te lang`);
    await sleep(intervalMs);
  }
}

async function httpJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* geen JSON */ }
  return { status: response.status, body };
}

/** Weigert te starten naast een andere GovChat-stack: de containernamen zijn vast. */
function assertNoForeignStack() {
  const owner = inspect('librechat', '{{index .Config.Labels "com.docker.compose.project"}}');
  if (owner && owner !== PROJECT) {
    throw new Error(`Er draait al een GovChat-stack (project "${owner}") op deze machine. Stop die eerst; de teststack gebruikt dezelfde containernamen en poorten.`);
  }
}

/** De services die de kern volgens Compose start; zonder profiel, dus zonder namen op de opdrachtregel. */
function kernServices(envFile) {
  const result = docker([...composeArgs(envFile), 'config', '--services'], { quiet: true });
  if (result.status !== 0) throw new Error('docker compose config is mislukt');
  return result.output.split(/\s+/).filter(Boolean);
}

async function createRunKey(env, budgetUsd, models) {
  console.log('Run-sleutel met budget aanmaken in LiteLLM...');
  const key = await httpJson(`${LITELLM_URL}/key/generate`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.LITELLM_MASTER_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ key: env.LITELLM_API_KEY, max_budget: budgetUsd, models, key_alias: 'e2e-run' }),
  });
  const exists = key.status === 400 && JSON.stringify(key.body || '').includes('already exists');
  if (key.status !== 200 && !exists) throw new Error(`LiteLLM-sleutel aanmaken mislukt (status ${key.status})`);
}

async function waitForLibreChat() {
  console.log('Wachten op LibreChat...');
  await waitFor('LibreChat', async () => {
    try { return (await fetch(`${BASE_URL}/api/config`, { headers: { 'user-agent': 'Mozilla/5.0 e2e' } })).status === 200; } catch { return false; }
  }, { timeoutMs: 300000 });
  await waitFor('het testaccount', () => inspect('librechat-seed-admin', '{{.State.Status}}') === 'exited', { timeoutMs: 180000 });
}

/** Start alleen de kern, precies zoals `docker compose up -d` met COMPOSE_PROFILES leeg. */
async function upKern({ envFile, scrub, env, budgetUsd }) {
  console.log('Images van de kern ophalen...');
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const pulled = docker([...composeArgs(envFile), 'pull', '--quiet', '--ignore-buildable'], { scrub, timeoutMs: 900000 });
    if (pulled.status === 0) break;
    if (attempt === 3) throw new Error('images ophalen is drie keer mislukt');
    console.log(`Ophalen mislukt (poging ${attempt}); over ${attempt * 20} seconden opnieuw.`);
    await sleep(attempt * 20000);
  }
  console.log('Kern starten...');
  const started = docker([...composeArgs(envFile), 'up', '-d', '--quiet-pull'], { scrub, timeoutMs: 1500000 });
  if (started.status !== 0) {
    printStartupLog(envFile, scrub);
    throw new Error('docker compose up is mislukt');
  }
  await createRunKey(env, budgetUsd, [KERN_MODEL]);
  await waitForLibreChat();
}

async function up({ envFile, scrub, env, budgetUsd }) {
  assertNoForeignStack();
  if (isKern()) return upKern({ envFile, scrub, env, budgetUsd });
  // Een registry die even niet antwoordt, mag de run niet laten mislukken: ophalen gaat tot drie keer.
  console.log('Images ophalen...');
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const pulled = docker([...composeArgs(envFile), 'pull', '--quiet', '--ignore-buildable', '--include-deps', ...SERVICES], { scrub, timeoutMs: 900000 });
    if (pulled.status === 0) break;
    if (attempt === 3) throw new Error('images ophalen is drie keer mislukt');
    console.log(`Ophalen mislukt (poging ${attempt}); over ${attempt * 20} seconden opnieuw.`);
    await sleep(attempt * 20000);
  }
  console.log('Stack starten (images bouwen kan enkele minuten duren)...');
  const started = docker([...composeArgs(envFile), 'up', '-d', '--quiet-pull', ...SERVICES], { scrub, timeoutMs: 1500000 });
  if (started.status !== 0) {
    printStartupLog(envFile, scrub);
    throw new Error('docker compose up is mislukt');
  }

  console.log('Wachten tot de workflows zijn geïmporteerd...');
  await waitFor('n8n-bootstrap', () => inspect('librechat-n8n-bootstrap', '{{.State.Status}}') === 'exited', { timeoutMs: 1200000 });
  if (inspect('librechat-n8n-bootstrap', '{{.State.ExitCode}}') !== '0') {
    printBootstrapLog(envFile, scrub);
    throw new Error('n8n-bootstrap is mislukt');
  }

  // n8n laadt gepubliceerde workflows pas na een herstart (zie `make reload-workflows`).
  if (docker([...composeArgs(envFile), 'restart', 'n8n', 'n8n-runners'], { scrub }).status !== 0) throw new Error('n8n herstarten is mislukt');
  await waitFor('n8n', () => inspect('librechat-n8n', '{{.State.Health.Status}}') === 'healthy', { timeoutMs: 300000 });

  await createRunKey(env, budgetUsd, ['e2e-orchestrator']);
  await waitForLibreChat();
}

function down({ envFile, workDir, scrub }) {
  if (fs.existsSync(envFile)) docker([...composeArgs(envFile), 'down', '--volumes', '--remove-orphans'], { scrub, timeoutMs: 300000 });
  // Containers schrijven als andere gebruiker; opruimen gaat daarom via een container.
  if (fs.existsSync(workDir)) {
    docker(['run', '--rm', '-v', `${workDir}:/work`, 'alpine:3.20', 'sh', '-c', 'rm -rf /work/data /work/e2e.env'], { scrub, quiet: true });
  }
}

/** Service, toestand en aantal herstarts van elke container van de teststack. */
function containers() {
  const ids = docker(['ps', '-a', '-q', '--filter', `label=com.docker.compose.project=${PROJECT}`], { quiet: true }).output.split(/\s+/).filter(Boolean);
  if (!ids.length) return [];
  const result = docker(['inspect', ...ids], { quiet: true });
  if (result.status !== 0) throw new Error('docker inspect is mislukt');
  return JSON.parse(result.output).map((item) => ({
    service: item.Config.Labels['com.docker.compose.service'],
    state: item.State,
    restarts: item.RestartCount,
    policy: (item.HostConfig && item.HostConfig.RestartPolicy && item.HostConfig.RestartPolicy.Name) || 'no',
  }));
}

/** Wacht tot geen container meer met een healthcheck aan het opstarten is. */
async function waitHealthy(timeoutMs = 240000) {
  await waitFor('gezonde containers', () => !containers().some((item) => item.state.Health && item.state.Health.Status === 'starting'),
    { timeoutMs }).catch(() => { /* de rooktest meldt welke container niet gezond werd */ });
}

function serviceLogs(envFile, service) {
  return docker([...composeArgs(envFile), 'logs', '--no-color', '--tail', '2000', service], { quiet: true, timeoutMs: 60000 }).output;
}

/**
 * Zet het einde van het bootstraplogboek direct in de joblog, zodat een mislukte
 * import te lezen is zonder het artefact te downloaden. Gefilterd, en nooit bij
 * een run met een echt model: dan gaan er geen containerlogboeken naar buiten.
 */
function printBootstrapLog(envFile, scrub, { realModel = Boolean(process.env.E2E_ANTHROPIC_API_KEY), write = (text) => process.stdout.write(text) } = {}) {
  if (realModel) return false;
  const output = docker([...composeArgs(envFile), 'logs', '--no-color', '--tail', '80', 'n8n-bootstrap'], { quiet: true, timeoutMs: 60000 }).output;
  write(`Laatste regels van n8n-bootstrap:\n${scrub(output).trimEnd()}\n`);
  return true;
}

/**
 * Als de stack niet start, zegt Compose alleen welke container niet gezond werd. Zet
 * het einde van het logboek van LibreChat in de joblog, met dezelfde regels als
 * printBootstrapLog: gefilterd, en nooit bij een run met een echt model.
 */
function printStartupLog(envFile, scrub, { realModel = Boolean(process.env.E2E_ANTHROPIC_API_KEY), write = (text) => process.stdout.write(text) } = {}) {
  if (realModel) return false;
  const output = docker([...composeArgs(envFile), 'logs', '--no-color', '--tail', '120', 'librechat'], { quiet: true, timeoutMs: 60000 }).output;
  write(`Laatste regels van librechat:\n${scrub(output).trimEnd()}\n`);
  return true;
}

/** Containerlogboeken, gefilterd. Alleen bedoeld voor runs met het nepmodel. */
function collectLogs({ envFile, scrub, targetDir }) {
  privateDir(targetDir);
  const services = isKern() ? ['librechat', 'librechat-proxy', 'litellm', 'govchat-retention', 'e2e-model-stub'] : ['librechat', 'librechat-proxy', 'n8n-openai-bridge', 'litellm', 'n8n-bootstrap', 'e2e-model-stub', 'govchat-overlay-admin', 'govchat-retention', 'anonimiseren'];
  for (const service of services) {
    const result = docker([...composeArgs(envFile), 'logs', '--no-color', '--tail', '400', service], { quiet: true, timeoutMs: 60000 });
    fs.writeFileSync(path.join(targetDir, `${service}.log`), scrub(result.output));
  }
}

/** Maakt een map die alleen de eigenaar mag lezen en weigert een koppeling. */
function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error(`Weigering: ${dir} is een koppeling`);
  fs.chmodSync(dir, 0o700);
  return dir;
}

module.exports = { ADMIN_URL, BASE_URL, KERN_MODEL, NOT_IN_KERN, isKern, kernServices, privateDir, BRIDGE_REVISION, LITELLM_URL, PROJECT, REPO_ROOT, SERVICES, STUB_URL,
  collectLogs, composeArgs, printBootstrapLog, printStartupLog, containers, down, httpJson, librechatVersion, paths, readEnvFile, serviceLogs, up, waitFor, waitHealthy };
