'use strict';
// Referentiecodes bij foutmeldingen.
//
// Elk verzoek krijgt in de proxy (nginx) een korte code van tien tekens en
// geeft die mee in de header X-Request-Id. Deze module neemt de code over (of
// maakt er zelf een voor verzoeken die niet via de proxy komen), zet hem in
// elke logregel die tijdens het verzoek wordt geschreven en legt fouten vast in
// een klein register. De helpdesk zoekt een code op in GovChat Admin
// (Foutmeldingen) of met `make referentie CODE=...`.
//
// Het register bevat geen gespreksinhoud, geen gebruikers-id, naam, e-mailadres
// of IP-adres: alleen tijdstip, code, onderdeel, methode, route (met id's
// vervangen door :id), status, foutcode en duur.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const FORMAT = /^[0-9a-f]{10}$/;
const SETTINGS_FILE = 'error-reference-settings.json';
const REGISTER_FILE = 'error-references.jsonl';
const PUBLISHED = 'error-reference.json';
const MAX_ENTRIES = 20000;
const PARTS = Object.freeze(['chat', 'vertaler', 'versimpelaar', 'anonimiseren', 'alt-teksten', 'vergelijken', 'transcriptie', 'beleidskompas', 'start', 'beheer', 'overig']);
const storage = new AsyncLocalStorage();

function newReference() { return crypto.randomBytes(5).toString('hex'); }
// Een code zoals een gebruiker hem doorgeeft: hoofdletters, spaties of streepjes mogen.
function normalizeReference(value) {
  const text = String(value ?? '').trim().toLowerCase().replace(/[\s-]/g, '').replace(/^ref(erentiecode)?:?/, '');
  return FORMAT.test(text) ? text : '';
}
function currentReference() { return storage.getStore()?.reference || ''; }
function runWithReference(reference, fn) { return storage.run({ reference: normalizeReference(reference) || newReference() }, fn); }

// Id's, bestandsnamen en andere vrije delen van een pad worden :id. Alleen
// vaste woorden uit de routes blijven staan, zodat er geen gebruikersgegevens
// in het register komen.
function maskRoute(value) {
  const pathname = String(value || '/').split(/[?#]/)[0] || '/';
  return pathname.split('/').map((segment, index) => {
    if (index === 0 || segment === '') return segment;
    return /^[a-z][a-z-]{0,39}$/.test(segment) ? segment : ':id';
  }).join('/').slice(0, 200);
}
function partOf(route) {
  const match = /^\/api\/(?:admin\/|internal\/)?([a-z-]+)/.exec(route);
  if (match && PARTS.includes(match[1])) return match[1];
  if (/^\/api\/(admin|config)\b/.test(route) || !route.startsWith('/api/')) return 'beheer';
  return 'overig';
}
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
// Een logregel blijft één regel: geen regeleinden of stuurtekens uit een verzoek.
const oneLine = value => String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '');

// Instellingen: omgevingsvariabele als standaard, het beheerpaneel gaat voor.
function boolean(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error('moet true of false zijn');
}
function days(value) {
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(number) || number < 1 || number > 90) throw new Error('moet een heel getal van 1 tot en met 90 zijn');
  return number;
}
const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'GOVCHAT_ERROR_REFERENCE_ENABLED', fallback: true, parse: boolean, type: 'boolean', label: 'Referentiecode tonen bij foutmeldingen', hint: 'Gebruikers zien bij een fout in de chat of in een app een korte code die ze bij een melding kunnen noemen. Uit: de code staat alleen nog in de logregels.' },
  { key: 'retentionDays', env: 'GOVCHAT_ERROR_REFERENCE_RETENTION_DAYS', fallback: 14, parse: days, type: 'number', min: 1, max: 90, label: 'Bewaartermijn van het foutregister (dagen)', hint: 'Hoe lang GovChat Admin een fout met zijn code bewaart. Daarna is de code hier niet meer te vinden; de logregels van de diensten volgen hun eigen bewaartermijn.' },
].map(Object.freeze));
const BY_KEY = new Map(SCHEMA.map(row => [row.key, row]));

function fromEnvironment(env = process.env) {
  const values = {}, sources = {};
  for (const row of SCHEMA) {
    const raw = env[row.env];
    if (raw === undefined || String(raw).trim() === '') { values[row.key] = row.fallback; sources[row.key] = 'default'; continue; }
    try { values[row.key] = row.parse(String(raw).trim()); } catch (e) { throw new Error(`Ongeldige ${row.env}: ${e.message}`); }
    sources[row.key] = 'environment';
  }
  return { values, sources };
}
function validateOverrides(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Instellingen moeten een object zijn');
  const overrides = {};
  for (const [key, value] of Object.entries(input)) {
    const row = BY_KEY.get(key);
    if (!row) throw new Error(`Onbekende instelling: ${key}`);
    if (value === null) continue;
    try { overrides[key] = row.parse(value); } catch (e) { throw new Error(`${row.label}: ${e.message}`); }
  }
  return overrides;
}

function writeAtomic(folder, name, content, mode) {
  fs.mkdirSync(folder, { recursive: true, ...(mode === 0o600 ? { mode: 0o700 } : {}) });
  const temporary = path.join(folder, `.${name}-${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, content, { encoding: 'utf8', mode, flag: 'wx' });
    fs.renameSync(temporary, path.join(folder, name));
  } finally { fs.rmSync(temporary, { force: true }); }
}

function cleanEntry(input, now) {
  const reference = normalizeReference(input.reference);
  if (!reference) throw new Error('Ongeldige referentiecode');
  const route = maskRoute(input.route || '');
  const part = PARTS.includes(input.part) ? input.part : partOf(route);
  const status = Number.isInteger(input.status) && input.status >= 0 && input.status <= 599 ? input.status : null;
  const method = /^[A-Z]{3,7}$/.test(String(input.method || '')) ? input.method : '';
  const code = ERROR_CODE.test(String(input.code || '')) ? input.code : '';
  const durationMs = Number.isFinite(input.durationMs) && input.durationMs >= 0 ? Math.round(Math.min(input.durationMs, 86_400_000)) : null;
  const source = ['server', 'browser', 'taak'].includes(input.source) ? input.source : 'server';
  return { at: new Date(now()).toISOString(), reference, source, part, method, route, status, code, durationMs };
}

function createErrorReferences({ dataDir, publishDir, env = process.env, now = Date.now, logger = console, maxEntries = MAX_ENTRIES, onRecord = () => {} }) {
  const directory = path.resolve(dataDir, 'private');
  const settingsFile = path.join(directory, SETTINGS_FILE);
  const registerFile = path.join(directory, REGISTER_FILE);
  const base = fromEnvironment(env);
  let entries = null;

  function readOverrides() {
    try {
      const stored = JSON.parse(fs.readFileSync(settingsFile, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error('Opgeslagen instellingen voor referentiecodes zijn ongeldig of onleesbaar; herstel of reset vereist');
    }
  }
  function load() {
    const overrides = readOverrides();
    return {
      values: { ...base.values, ...overrides },
      sources: { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) },
    };
  }
  function values() {
    try { return load().values; } catch { return base.values; }
  }
  function publish() {
    let enabled = base.values.enabled;
    try { enabled = load().values.enabled; } catch (error) { logger.error(`[referentiecodes] ${error.message}`); }
    writeAtomic(publishDir, PUBLISHED, `${JSON.stringify({ version: 1, enabled })}\n`, 0o644);
    return { version: 1, enabled };
  }

  // Register: één JSON-regel per fout, alleen leesbaar voor de service.
  function cutoff() { return now() - values().retentionDays * 86_400_000; }
  function readRegister() {
    if (entries) return entries;
    entries = [];
    let text = '';
    try { text = fs.readFileSync(registerFile, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }); }
    catch (error) { if (error.code !== 'ENOENT') logger.error(`[referentiecodes] Register onleesbaar: ${error.code || error.message}`); }
    const oldest = cutoff();
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const entry = JSON.parse(line);
        if (normalizeReference(entry.reference) && Date.parse(entry.at) >= oldest) entries.push(entry);
      } catch { /* een beschadigde regel slaan we over */ }
    }
    if (entries.length > maxEntries) entries = entries.slice(-maxEntries);
    return entries;
  }
  function rewrite() {
    writeAtomic(directory, REGISTER_FILE, entries.map(entry => JSON.stringify(entry)).join('\n') + (entries.length ? '\n' : ''), 0o600);
  }
  function prune() {
    const list = readRegister();
    const oldest = cutoff();
    const kept = list.filter(entry => Date.parse(entry.at) >= oldest).slice(-maxEntries);
    if (kept.length !== list.length) { entries = kept; rewrite(); }
    return list.length - kept.length;
  }
  function record(input) {
    const entry = cleanEntry(input, now);
    const list = readRegister();
    list.push(entry);
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.appendFileSync(registerFile, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
      if (list.length > maxEntries * 1.1) { entries = list.slice(-maxEntries); rewrite(); }
    } catch (error) { logger.error(`[referentiecodes] Kon fout niet vastleggen: ${error.code || error.message}`); }
    try { onRecord(entry); } catch { /* tellen mag het vastleggen nooit breken */ }
    return entry;
  }
  function find(reference) {
    const wanted = normalizeReference(reference);
    if (!wanted) return [];
    return readRegister().filter(entry => entry.reference === wanted);
  }
  function recent(limit = 50) {
    const size = Math.max(1, Math.min(500, Number(limit) || 50));
    return readRegister().slice(-size).reverse();
  }
  /** Alle vastgelegde fouten vanaf een tijdstip (milliseconden), oudste eerst. */
  function since(fromMs) {
    const from = new Date(fromMs).toISOString();
    return readRegister().filter(entry => entry.at >= from);
  }

  // Express-middleware: code overnemen of maken, terugsturen in de header,
  // meegeven aan elke logregel en fouten (status 500 en hoger) vastleggen.
  function middleware(req, res, next) {
    const reference = normalizeReference(req.get?.('x-request-id')) || newReference();
    req.reference = reference;
    res.setHeader('X-Request-Id', reference);
    const started = process.hrtime.bigint();
    const json = res.json.bind(res);
    res.json = body => {
      const code = body && typeof body === 'object' ? (body.error && typeof body.error === 'object' ? body.error.code : body.code) : '';
      if (code) res.locals.errorCode = code;
      return json(body);
    };
    res.on('finish', () => {
      if (res.statusCode < 500) return;
      const route = maskRoute(req.originalUrl || req.url);
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      const entry = record({ reference, source: 'server', method: req.method, route, status: res.statusCode, code: res.locals?.errorCode, durationMs });
      const line = `${entry.method} ${entry.route} ${entry.status}${entry.code ? ` ${entry.code}` : ''} ${entry.durationMs} ms`;
      logger.error(`[ref ${entry.reference}] ${oneLine(line)}`);
    });
    storage.run({ reference }, next);
  }

  // Een taak die later mislukt (vertalen, versimpelen, analyseren) krijgt een
  // eigen code; die gaat mee in de foutstatus die de app toont.
  function recordTaskFailure({ part, code }) {
    const reference = newReference();
    record({ reference, source: 'taak', part, code, route: `/taak/${part}` });
    logger.error(`[ref ${reference}] ${oneLine(`taak ${PARTS.includes(part) ? part : 'overig'} mislukt${ERROR_CODE.test(String(code || '')) ? ` ${code}` : ''}`)}`);
    return reference;
  }

  function describe() {
    const state = load();
    return {
      settings: SCHEMA.map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] })),
    };
  }
  function save(input) {
    let overrides;
    try { overrides = validateOverrides(input); } catch (error) { error.status = 400; throw error; }
    writeAtomic(directory, SETTINGS_FILE, `${JSON.stringify({ version: 1, overrides }, null, 2)}\n`, 0o600);
    publish();
    prune();
    return describe();
  }
  function reset() { fs.rmSync(settingsFile, { force: true }); publish(); prune(); return describe(); }

  return { middleware, record, recordTaskFailure, find, recent, since, prune, publish, describe, save, reset, values, settingsFile, registerFile };
}

// Zet de code van het lopende verzoek voor elke logregel van deze service.
function prefixConsole(target = console) {
  if (target.__govchatReferencePrefix) return;
  for (const level of ['log', 'info', 'warn', 'error']) {
    const original = target[level].bind(target);
    target[level] = (...args) => {
      const reference = currentReference();
      // Een regel die al een code heeft (zoals die van een mislukte taak) houdt die.
      if (!reference || (typeof args[0] === 'string' && /^\[ref [0-9a-f]{10}\]/.test(args[0]))) return original(...args);
      return original(`[ref ${reference}]`, ...args);
    };
  }
  Object.defineProperty(target, '__govchatReferencePrefix', { value: true });
}

module.exports = {
  FORMAT, PARTS, SCHEMA, PUBLISHED, REGISTER_FILE, SETTINGS_FILE,
  newReference, normalizeReference, currentReference, runWithReference, maskRoute, partOf,
  fromEnvironment, validateOverrides, createErrorReferences, prefixConsole,
};
