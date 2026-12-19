'use strict';
// Statuspagina van het beheerpaneel (zie docs/statuspagina.md). Controleert
// alleen of de vaste onderdelen van de stack bereikbaar zijn. De adressen
// komen uit de omgeving van de container, nooit uit een verzoek, en gaan niet
// mee naar de browser.
const fs = require('fs');
const path = require('path');
const { readVersion, versionLabel } = require('./version');

const TIMEOUT_MS = 4000;
const CACHE_MS = 15000;

function origin(value) {
  try {
    const url = new URL(String(value || '').trim());
    return /^https?:$/.test(url.protocol) ? url.origin : '';
  } catch { return ''; }
}

function fullUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return /^https?:$/.test(url.protocol) ? url.href : '';
  } catch { return ''; }
}

/** De vaste lijst met onderdelen. `needed` vertelt de beheerder wat er stilvalt. */
function components(env = process.env) {
  const litellm = String(env.LITELLM_URL || 'http://litellm:4000').trim().replace(/\/+$/, '');
  return [
    { id: 'chat', name: 'Chat (LibreChat)', needed: 'Zonder dit onderdeel kan niemand chatten of inloggen.',
      url: origin(env.LIBRECHAT_INTERNAL_URL || 'http://librechat:3080') && `${origin(env.LIBRECHAT_INTERNAL_URL || 'http://librechat:3080')}/health` },
    { id: 'modellen', name: 'Taalmodellen (LiteLLM)', needed: 'Zonder dit onderdeel komen er geen antwoorden, vertalingen of transcripties.',
      url: fullUrl(litellm) && `${litellm}/health/liveliness` },
    { id: 'workflows', name: 'Assistent en workflows (n8n)', needed: 'Zonder dit onderdeel werken de assistent, de Versimpelaar en het Beleidskompas niet.',
      url: origin(env.BELEIDSKOMPAS_N8N_BASE_URL || 'http://n8n:5678') && `${origin(env.BELEIDSKOMPAS_N8N_BASE_URL || 'http://n8n:5678')}/healthz` },
    { id: 'documenten', name: 'Tekst uit documenten (extractor)', needed: 'Zonder dit onderdeel kunnen de apps geen geüploade documenten lezen.',
      url: origin(env.VERSIMPELAAR_EXTRACTOR_URL || 'http://govchat-upload-extractor:8000/text') && `${origin(env.VERSIMPELAAR_EXTRACTOR_URL || 'http://govchat-upload-extractor:8000/text')}/health` },
    { id: 'tika', name: 'Documentverwerking (Tika)', needed: 'Zonder dit onderdeel worden geüploade bestanden in de chat en nieuwe documenten voor de kennisbank niet verwerkt.',
      url: fullUrl(env.N8N_DOCUMENT_TIKA_URL || 'http://tika:9998/tika') },
    { id: 'kennisbank', name: 'Kennisbank (Qdrant)', needed: 'Zonder dit onderdeel vindt de assistent niets in de kennisbank en in de raadsinformatie.',
      url: origin(env.OBV_QDRANT_URL || 'http://qdrant:6333') && `${origin(env.OBV_QDRANT_URL || 'http://qdrant:6333')}/healthz` },
  ];
}

function failureDetail(error) {
  const code = error?.cause?.code || error?.code || '';
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'Geen antwoord binnen 4 seconden';
  if (code === 'ECONNREFUSED') return 'Verbinding geweigerd; het onderdeel draait waarschijnlijk niet';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Adres niet gevonden; het onderdeel draait niet of heet anders';
  return 'Geen verbinding';
}

async function probe(component, fetchImpl, now) {
  const base = { id: component.id, name: component.name, needed: component.needed };
  if (!component.url) return { ...base, state: 'onbekend', detail: 'Het adres van dit onderdeel is niet geldig ingesteld', ms: null };
  const started = now();
  try {
    const response = await fetchImpl(component.url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: '*/*' } });
    try { await response.body?.cancel(); } catch { /* het antwoord zelf is niet nodig */ }
    const ms = Math.max(0, Math.round(now() - started));
    if (response.status >= 200 && response.status < 300) return { ...base, state: 'ok', detail: 'Bereikbaar', ms };
    return { ...base, state: 'storing', detail: `Antwoordt met foutcode ${response.status}`, ms };
  } catch (error) {
    return { ...base, state: 'storing', detail: failureDetail(error), ms: null };
  }
}

function storageCheck(dataDir) {
  const base = { id: 'opslag', name: 'Opslag van het beheerpaneel', needed: 'Zonder schrijfbare opslag gaan wijzigingen in het beheerpaneel verloren.', ms: null };
  if (!dataDir) return { ...base, state: 'onbekend', detail: 'Geen opslagmap ingesteld' };
  const probeFile = path.join(dataDir, `.status-${process.pid}.tmp`);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(probeFile, 'ok');
    fs.rmSync(probeFile, { force: true });
    return { ...base, state: 'ok', detail: 'Schrijfbaar' };
  } catch {
    try { fs.rmSync(probeFile, { force: true }); } catch { /* niets op te ruimen */ }
    return { ...base, state: 'storing', detail: 'De opslagmap is niet schrijfbaar' };
  }
}

// `make backup` (scripts/backup.py) schrijft na elke geslaagde back-up dit bestand in de
// opslagmap van het beheerpaneel. Zonder bestand gebruikt de server die back-up niet
// en tonen we de regel niet. Zie docs/back-up-en-herstel.md.
const BACKUP_STATUS_FILE = 'backup-status.json';
const BACKUP_MAX_AGE_MS = 48 * 60 * 60 * 1000;

function backupCheck(dataDir, nowMs) {
  if (!dataDir) return null;
  const file = path.join(dataDir, BACKUP_STATUS_FILE);
  if (!fs.existsSync(file)) return null;
  let status = null;
  try { status = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* onleesbaar; zie hieronder */ }
  const base = { id: 'backup', name: 'Back-up', needed: 'Zonder recente back-up kun je na een storing of fout gegevens kwijtraken.', ms: null };
  const made = Date.parse(status?.laatste || '');
  if (!Number.isFinite(made)) return { ...base, state: 'onbekend', detail: 'Het statusbestand van de back-up is onleesbaar' };
  const hours = Math.max(0, Math.floor((nowMs - made) / 3600000));
  const age = hours < 1 ? 'minder dan een uur geleden' : hours < 48 ? `${hours} uur geleden` : `${Math.floor(hours / 24)} dagen geleden`;
  const encrypted = status.versleuteld ? 'versleuteld' : 'niet versleuteld';
  if (nowMs - made > BACKUP_MAX_AGE_MS) return { ...base, state: 'storing', detail: `De laatste back-up is van ${age}; dat is ouder dan twee dagen` };
  return { ...base, state: 'ok', detail: `Laatste back-up ${age} (${encrypted})` };
}

function summarize(items) {
  const down = items.filter(item => item.state === 'storing').length;
  const unknown = items.filter(item => item.state === 'onbekend').length;
  if (down) return { state: 'storing', text: down === 1 ? 'Eén onderdeel is niet bereikbaar' : `${down} onderdelen zijn niet bereikbaar` };
  if (unknown) return { state: 'onbekend', text: 'Niet elk onderdeel kon worden gecontroleerd' };
  // Uitgeweken: alles werkt, maar het gevraagde model had de afgelopen 24 uur een storing of limiet.
  if (items.some(item => item.state === 'uitgeweken')) return { state: 'uitgeweken', text: 'Alle onderdelen zijn bereikbaar; het uitwijkmodel is de afgelopen 24 uur gebruikt' };
  return { state: 'ok', text: 'Alle onderdelen zijn bereikbaar' };
}

function createSystemStatus({ env = process.env, dataDir = '', fetchImpl = fetch, now = () => Date.now(), cacheMs = CACHE_MS, version = readVersion, extraItems = () => [] } = {}) {
  let cached = null, running = null;
  async function run() {
    const items = await Promise.all(components(env).map(component => probe(component, fetchImpl, now)));
    items.push(storageCheck(dataDir));
    const backup = backupCheck(dataDir, now());
    if (backup) items.push(backup);
    // Aanvullende regels, zoals het uitwijkmodel (lib/model-fallbacks.js). Een fout daarin raakt de rest niet.
    try { for (const item of extraItems() || []) if (item) items.push(item); } catch { /* regel overslaan */ }
    const info = version();
    return {
      checkedAt: new Date(now()).toISOString(), summary: summarize(items), components: items,
      version: { label: versionLabel(info), version: info?.version || null, development: Boolean(info?.development) },
    };
  }
  /** Eén controle tegelijk; een verse uitkomst wordt kort hergebruikt. */
  async function check({ fresh = false } = {}) {
    if (!fresh && cached && now() - cached.at < cacheMs) return cached.result;
    if (!running) {
      running = run().then(result => { cached = { at: now(), result }; return result; }).finally(() => { running = null; });
    }
    return running;
  }
  return { check };
}

function registerSystemStatusRoutes(app, { status, requireAdmin, isAuthenticated, sendView }) {
  app.get('/status', requireAdmin, (req, res) => sendView(res, 'status.html', {}));
  app.get('/api/admin/status', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    try { res.json({ ok: true, ...(await status.check({ fresh: req.query.vers === '1' })) }); }
    catch { res.status(503).json({ ok: false, error: { message: 'De status kon niet worden bepaald' } }); }
  });
}

module.exports = { backupCheck, components, createSystemStatus, registerSystemStatusRoutes, summarize, TIMEOUT_MS };
