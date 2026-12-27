'use strict';
// Metrics in het Prometheus-formaat voor de eigen monitoring van de organisatie (#306).
//
// Wat er gemeten wordt: aantallen verzoeken en antwoordtijden per onderdeel
// (chat, vertaler, versimpelaar, ...), fouten per onderdeel en bron, mislukte
// taken per foutcode, en de gezondheid van het proces. Paden worden ingedeeld
// in een vast onderdeel; er komen geen paden, id's, namen, e-mailadressen,
// referentiecodes of gespreksinhoud in een metric.
//
// Standaard uit. Aan met GOVCHAT_METRICS_ENABLED of in het beheerpaneel (Status);
// opvragen kan alleen met de sleutel uit GOVCHAT_METRICS_TOKEN (alleen via de omgeving).
// Zie docs/monitoring.md.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { maskRoute, partOf } = require('./error-references');

const SETTINGS_FILE = 'metrics-settings.json';
const BUCKETS = Object.freeze([0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120]);
const PARTS = Object.freeze(['chat', 'vertaler', 'versimpelaar', 'anonimiseren', 'alt-teksten', 'vergelijken', 'transcriptie', 'beleidskompas', 'start', 'beheer', 'overig']);
const METHODS = Object.freeze(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const SOURCES = Object.freeze(['server', 'browser', 'taak']);
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_CODES = 200; // begrenst het aantal reeksen als er onverwacht veel foutcodes zijn

function boolean(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error('moet true of false zijn');
}
const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'GOVCHAT_METRICS_ENABLED', fallback: false, parse: boolean, type: 'boolean', label: 'Metrics voor de eigen monitoring aanbieden', hint: 'GovChat Admin biedt dan op /metrics cijfers aan in het Prometheus-formaat: verzoeken, antwoordtijden en fouten per onderdeel. Zonder gespreksinhoud of persoonsgegevens. Opvragen kan alleen met de sleutel uit GOVCHAT_METRICS_TOKEN.' },
].map(Object.freeze));

function fromEnvironment(env) {
  const values = {}, sources = {};
  for (const row of SCHEMA) {
    const raw = env[row.env];
    if (raw === undefined || String(raw).trim() === '') { values[row.key] = row.fallback; sources[row.key] = 'default'; continue; }
    try { values[row.key] = row.parse(String(raw).trim()); } catch (e) { throw new Error(`Ongeldige ${row.env}: ${e.message}`); }
    sources[row.key] = 'environment';
  }
  return { values, sources };
}

const escapeLabel = value => String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const labels = object => {
  const entries = Object.entries(object);
  return entries.length ? `{${entries.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',')}}` : '';
};
const statusClass = status => `${Math.floor(Number(status) / 100) || 0}xx`;
const oneOf = (list, value, fallback) => (list.includes(value) ? value : fallback);

function createMetrics({ dataDir, env = process.env, version = () => '', now = Date.now } = {}) {
  const directory = path.resolve(dataDir, 'private');
  const settingsFile = path.join(directory, SETTINGS_FILE);
  const base = fromEnvironment(env);
  const token = String(env.GOVCHAT_METRICS_TOKEN || '').trim();
  const started = now();
  const requests = new Map(); // part|method|class → aantal
  const durations = new Map(); // part → { buckets[], sum, count }
  const errors = new Map(); // source|part → aantal
  const taskFailures = new Map(); // part|code → aantal
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();

  function readOverrides() {
    try {
      const stored = JSON.parse(fs.readFileSync(settingsFile, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1 || typeof stored.overrides !== 'object') throw new Error('version');
      const overrides = {};
      for (const row of SCHEMA) if (row.key in stored.overrides) overrides[row.key] = row.parse(stored.overrides[row.key]);
      return overrides;
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      return {}; // een beschadigd bestand zet metrics niet onverwacht aan; de omgeving geldt
    }
  }
  function load() {
    const overrides = readOverrides();
    return { values: { ...base.values, ...overrides }, sources: { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) } };
  }
  const values = () => load().values;
  function describe() {
    const state = load();
    return { tokenConfigured: Boolean(token), settings: SCHEMA.map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] })) };
  }
  function save(input) {
    const overrides = {};
    for (const [key, value] of Object.entries(input || {})) {
      const row = SCHEMA.find(item => item.key === key);
      if (!row) { const error = new Error(`Onbekende instelling: ${key}`); error.status = 400; throw error; }
      if (value === null) continue;
      try { overrides[key] = row.parse(value); } catch (e) { const error = new Error(`${row.label}: ${e.message}`); error.status = 400; throw error; }
    }
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${SETTINGS_FILE}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, overrides }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, settingsFile);
    } finally { fs.rmSync(temporary, { force: true }); }
    return describe();
  }
  function reset() { fs.rmSync(settingsFile, { force: true }); return describe(); }

  const bump = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);

  function observeRequest({ method, url, status, seconds }) {
    const part = oneOf(PARTS, partOf(maskRoute(url)), 'overig');
    bump(requests, `${part}|${oneOf(METHODS, String(method).toUpperCase(), 'OTHER')}|${statusClass(status)}`);
    const entry = durations.get(part) || { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
    BUCKETS.forEach((limit, index) => { if (seconds <= limit) entry.buckets[index]++; });
    entry.sum += seconds; entry.count++;
    durations.set(part, entry);
  }
  // Express-middleware: meet elk verzoek, behalve het opvragen van de metrics zelf.
  function middleware(req, res, next) {
    if (req.path === '/metrics') return next();
    const begin = process.hrtime.bigint();
    res.on('finish', () => observeRequest({ method: req.method, url: req.originalUrl || req.url, status: res.statusCode, seconds: Number(process.hrtime.bigint() - begin) / 1e9 }));
    next();
  }
  // Elke fout die in het foutregister komt (zie error-references.js).
  function observeError(entry) {
    bump(errors, `${oneOf(SOURCES, entry?.source, 'server')}|${oneOf(PARTS, entry?.part, 'overig')}`);
    if (entry?.source === 'taak') {
      let code = CODE.test(String(entry.code || '')) ? entry.code : 'ONBEKEND';
      if (!taskFailures.has(`${oneOf(PARTS, entry.part, 'overig')}|${code}`) && taskFailures.size >= MAX_CODES) code = 'OVERIG';
      bump(taskFailures, `${oneOf(PARTS, entry.part, 'overig')}|${code}`);
    }
  }

  function render() {
    const lines = [];
    const family = (name, type, help) => lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
    family('govchat_admin_build_info', 'gauge', 'Versie van GovChat-NL; de waarde is altijd 1.');
    lines.push(`govchat_admin_build_info${labels({ version: version() || 'onbekend' })} 1`);
    family('govchat_admin_start_time_seconds', 'gauge', 'Starttijd van GovChat Admin (Unix-tijd).');
    lines.push(`govchat_admin_start_time_seconds ${Math.floor(started / 1000)}`);
    family('govchat_http_requests_total', 'counter', 'Verzoeken aan GovChat Admin en de apps, per onderdeel, methode en statusklasse.');
    for (const [key, count] of [...requests].sort()) {
      const [part, method, status] = key.split('|');
      lines.push(`govchat_http_requests_total${labels({ part, method, status })} ${count}`);
    }
    family('govchat_http_request_duration_seconds', 'histogram', 'Antwoordtijd per onderdeel in seconden.');
    for (const [part, entry] of [...durations].sort()) {
      BUCKETS.forEach((limit, index) => lines.push(`govchat_http_request_duration_seconds_bucket${labels({ part, le: String(limit) })} ${entry.buckets[index]}`));
      lines.push(`govchat_http_request_duration_seconds_bucket${labels({ part, le: '+Inf' })} ${entry.count}`);
      lines.push(`govchat_http_request_duration_seconds_sum${labels({ part })} ${Number(entry.sum.toFixed(6))}`);
      lines.push(`govchat_http_request_duration_seconds_count${labels({ part })} ${entry.count}`);
    }
    family('govchat_errors_total', 'counter', 'Fouten met een referentiecode, per bron (server, browser, taak) en onderdeel.');
    for (const [key, count] of [...errors].sort()) {
      const [source, part] = key.split('|');
      lines.push(`govchat_errors_total${labels({ source, part })} ${count}`);
    }
    family('govchat_task_failures_total', 'counter', 'Mislukte taken van de apps (vertalen, versimpelen, anonimiseren), per onderdeel en foutcode.');
    for (const [key, count] of [...taskFailures].sort()) {
      const [part, code] = key.split('|');
      lines.push(`govchat_task_failures_total${labels({ part, code })} ${count}`);
    }
    const memory = process.memoryUsage();
    family('govchat_admin_resident_memory_bytes', 'gauge', 'Geheugengebruik van GovChat Admin.');
    lines.push(`govchat_admin_resident_memory_bytes ${memory.rss}`);
    family('govchat_admin_heap_used_bytes', 'gauge', 'Gebruikte heap van Node.js.');
    lines.push(`govchat_admin_heap_used_bytes ${memory.heapUsed}`);
    family('govchat_admin_event_loop_delay_seconds', 'gauge', 'Vertraging van de event loop (p99) sinds de vorige opvraging.');
    lines.push(`govchat_admin_event_loop_delay_seconds ${Number((loop.percentile(99) / 1e9).toFixed(6))}`);
    loop.reset();
    return `${lines.join('\n')}\n`;
  }

  // Sleutel vergelijken in vaste tijd.
  function authorized(header) {
    const match = /^Bearer\s+(.+)$/i.exec(String(header || ''));
    if (!token || !match) return false;
    const given = crypto.createHash('sha256').update(match[1].trim()).digest();
    return crypto.timingSafeEqual(given, crypto.createHash('sha256').update(token).digest());
  }

  return { middleware, observeRequest, observeError, render, authorized, values, describe, save, reset, tokenConfigured: Boolean(token), settingsFile, stop: () => loop.disable() };
}

function sameOrigin(req) {
  const origin = req.get('origin'), site = req.get('sec-fetch-site');
  let allowed = !origin;
  if (origin) { try { allowed = new URL(origin).host === req.get('host'); } catch { allowed = false; } }
  return allowed && (!site || ['same-origin', 'none'].includes(site));
}

function registerMetricsRoutes(app, { metrics, isAuthenticated }) {
  app.get('/metrics', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!metrics.values().enabled) return res.status(404).type('text/plain').send('Niet gevonden\n');
    if (!metrics.tokenConfigured) return res.status(503).type('text/plain').send('GOVCHAT_METRICS_TOKEN ontbreekt\n');
    if (!metrics.authorized(req.get('authorization'))) { res.set('WWW-Authenticate', 'Bearer'); return res.status(401).type('text/plain').send('Sleutel vereist\n'); }
    res.type('text/plain; version=0.0.4; charset=utf-8').send(metrics.render());
  });
  const api = '/api/admin/metrics/settings';
  app.use(api, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: 'Beheerderssessie vereist' } });
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { message: 'Cross-site verzoek geweigerd' } });
      if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ ok: false, error: { message: 'JSON vereist' } });
    }
    next();
  });
  app.get(api, (req, res) => res.json({ ok: true, ...metrics.describe() }));
  app.put(api, (req, res) => {
    try { res.json({ ok: true, ...metrics.save(req.body?.overrides) }); }
    catch (e) { res.status(e.status === 400 ? 400 : 503).json({ ok: false, error: { message: e.status === 400 ? e.message : 'De instelling kon niet worden opgeslagen' } }); }
  });
  app.delete(api, (req, res) => {
    try { res.json({ ok: true, ...metrics.reset() }); } catch { res.status(503).json({ ok: false, error: { message: 'De instelling kon niet worden teruggezet' } }); }
  });
}

module.exports = { createMetrics, registerMetricsRoutes, SCHEMA, BUCKETS, fromEnvironment };
