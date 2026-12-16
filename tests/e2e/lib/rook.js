'use strict';
/**
 * Rooktest van de draaiende stack: draaien alle containers, geeft de proxy
 * de overlaybestanden en app-pagina's, en klaagt geen container over rechten?
 * Vangt fouten die de chatscenario's niet zien, zoals een 403 op overlay.js
 * of een detectieservice die bij het starten crasht.
 */
const fs = require('node:fs');
const path = require('node:path');

// Containers die één keer draaien en daarna klaar zijn.
const ONE_SHOT = new Set(['n8n-bootstrap', 'librechat-seed-admin']);
// Containers waarvan het logboek op rechtenfouten wordt doorzocht.
const LOG_SERVICES = ['librechat', 'librechat-proxy', 'govchat-overlay-admin', 'govchat-retention', 'anonimiseren', 'n8n-openai-bridge'];
const PERMISSION_ERROR = /PermissionError|EACCES|Permission denied|permission denied|\(13: /;
// Pagina's en gepubliceerde bestanden die de browser bij het starten ophaalt.
const PAGES = ['/start/', '/versimpelaar/', '/vertaler/', '/anonimiseren/', '/transcriptie/', '/beleidskompas/',
  '/govchat-overlay/minimal.css', '/govchat-overlay/apps.json', '/govchat-overlay/manual-config.json'];

/** Alle bestanden in overlay/src, als adres onder /govchat-overlay/src/. */
function overlayAssets(repoRoot) {
  const base = path.join(repoRoot, 'overlay', 'src');
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) found.push(`/govchat-overlay/src/${path.relative(base, file).split(path.sep).join('/')}`);
    }
  };
  walk(base);
  return found.sort();
}

/** Beoordeelt de toestand van de containers uit `docker inspect`. */
function judgeContainers(containers) {
  const problems = [];
  for (const item of containers) {
    const service = item.service;
    const state = item.state || {};
    if (ONE_SHOT.has(service)) {
      if (service === 'n8n-bootstrap' && !(state.Status === 'exited' && state.ExitCode === 0)) {
        problems.push(`${service}: ${state.Status} met code ${state.ExitCode}`);
      }
      continue;
    }
    // Een hulpcontainer zonder herstartbeleid (zoals librechat-permissions) mag klaar zijn met code 0.
    if (state.Status === 'exited' && state.ExitCode === 0 && ['no', ''].includes(item.policy || 'no') && !item.restarts) continue;
    if (state.Status !== 'running') problems.push(`${service}: ${state.Status}${state.ExitCode ? ` met code ${state.ExitCode}` : ''}`);
    else if (state.Health && state.Health.Status !== 'healthy') problems.push(`${service}: gezondheid ${state.Health.Status}`);
    if (item.restarts > 0) problems.push(`${service}: ${item.restarts} keer herstart`);
  }
  return problems;
}

/** Regels uit een logboek die op een rechtenfout wijzen. */
function permissionLines(log) {
  return String(log).split('\n').filter((line) => PERMISSION_ERROR.test(line)).slice(0, 5);
}

async function fetchStatus(baseUrl, pathname) {
  try {
    const response = await fetch(`${baseUrl}${pathname}`, { headers: { 'user-agent': 'Mozilla/5.0 e2e-rook' }, redirect: 'manual' });
    await response.arrayBuffer();
    return response.status;
  } catch (error) {
    return `fout: ${error.message}`;
  }
}

/**
 * Draait alle controles. `docker` is een functie die de containers en
 * logboeken levert, zodat dit zonder Docker te testen is.
 */
async function runSmoke({ baseUrl, repoRoot, containers, logs, waitHealthy }) {
  const checks = [];
  if (waitHealthy) await waitHealthy();
  const containerProblems = judgeContainers(await containers());
  checks.push({ check: 'alle containers draaien en zijn gezond', ok: !containerProblems.length, detail: containerProblems.join('; ') });

  const urls = [...overlayAssets(repoRoot), ...PAGES];
  const failed = [];
  for (const url of urls) {
    const status = await fetchStatus(baseUrl, url);
    if (status !== 200) failed.push(`${url} → ${status}`);
  }
  checks.push({ check: `${urls.length} overlaybestanden en app-pagina's geven 200`, ok: !failed.length, detail: failed.slice(0, 15).join('; ') });

  const logProblems = [];
  for (const service of LOG_SERVICES) {
    const lines = permissionLines(await logs(service));
    if (lines.length) logProblems.push(`${service}: ${lines[0].trim().slice(0, 200)}`);
  }
  checks.push({ check: 'geen rechtenfouten in de logboeken', ok: !logProblems.length, detail: logProblems.join('; ') });
  return checks;
}

module.exports = { LOG_SERVICES, ONE_SHOT, PAGES, judgeContainers, overlayAssets, permissionLines, runSmoke };
