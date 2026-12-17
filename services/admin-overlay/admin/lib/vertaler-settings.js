'use strict';
// Settings of the Vertaler. Precedence per setting, like the orchestrator
// name: value saved in the admin panel → environment variable → default.
// Addresses and keys (LiteLLM, extractor) are deployment secrets and are read
// from the environment only; they are never stored or shown here.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { LANGUAGES, TONES, language } = require('./vertaler-languages');

const FILENAME = 'vertaler-settings.json';
const integer = (min, max) => value => {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`moet een geheel getal van ${min} tot ${max} zijn`);
  return n;
};
function languageList(value) {
  const list = typeof value === 'string' ? value.split(',').map(code => code.trim()).filter(Boolean) : value;
  if (!Array.isArray(list) || list.length < 2 || list.some(code => typeof code !== 'string' || !language(code))) throw new Error('moet minstens twee taalcodes uit de lijst bevatten, bijvoorbeeld nl,en,de');
  // Catalogue order, so the list looks the same wherever it was configured.
  return LANGUAGES.map(item => item.code).filter(code => list.includes(code));
}
function terms(value) {
  let list = value;
  if (typeof value === 'string') { try { list = JSON.parse(value); } catch { throw new Error('moet een JSON-lijst met woorden zijn, bijvoorbeeld ["Provinciale Staten"]'); } }
  if (!Array.isArray(list) || list.length > 100 || list.some(term => typeof term !== 'string' || !term.trim() || term.length > 120 || /[\x00-\x1f]/.test(term))) throw new Error('mag maximaal 100 woorden van 120 tekens bevatten');
  return [...new Set(list.map(term => term.trim()))];
}
function boolean(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error('moet true of false zijn');
}
function modelName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(value.trim())) throw new Error('moet een modelnaam uit LiteLLM zijn (letters, cijfers, punt, streepje)');
  return value.trim();
}
const choice = options => value => { if (!options.includes(value)) throw new Error(`moet een van deze waarden zijn: ${options.join(', ')}`); return value; };

// One row per setting. `group` and `label` are used by the admin page.
const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'VERTALER_ENABLED', fallback: true, parse: boolean, type: 'boolean', group: 'Algemeen', label: 'Vertaler is beschikbaar voor gebruikers' },
  { key: 'orchestratorHint', env: 'VERTALER_ORCHESTRATOR_HINT', fallback: true, parse: boolean, type: 'boolean', group: 'Algemeen', label: 'Laat de orkestrator in de chat naar deze app verwijzen', hint: 'Vraagt iemand in de chat om een heel document of een lange tekst te vertalen, dan wijst de orkestrator op de Vertaler, met een link. Korte teksten vertaalt de orkestrator zelf. Werkt alleen als de Vertaler aan staat.' },
  { key: 'languages', env: 'VERTALER_LANGUAGES', fallback: ['nl', 'en', 'de', 'fr', 'es', 'it', 'pl', 'tr', 'ar', 'uk'], parse: languageList, type: 'languages', group: 'Talen', label: 'Talen die gebruikers kunnen kiezen', hint: 'Gebruikers kiezen hieruit de brontaal en de doeltaal. Kies er minstens twee.' },
  { key: 'defaultTargetLanguage', env: 'VERTALER_DEFAULT_TARGET_LANGUAGE', fallback: 'en', parse: value => { if (typeof value !== 'string' || !language(value.trim())) throw new Error('moet een taalcode uit de lijst zijn'); return value.trim(); }, type: 'language', group: 'Talen', label: 'Doeltaal die klaarstaat' },
  { key: 'defaultTone', env: 'VERTALER_DEFAULT_TONE', fallback: 'neutraal', parse: choice(TONES), type: 'tone', group: 'Talen', label: 'Aanspreekvorm die klaarstaat', hint: 'Gebruikers kunnen dit per vertaling aanpassen.' },
  { key: 'defaultPreservedWords', env: 'VERTALER_DEFAULT_PRESERVED_WORDS', fallback: [], parse: terms, type: 'terms', group: 'Talen', label: 'Woorden die standaard onvertaald blijven', hint: 'Bijvoorbeeld namen van regelingen of afdelingen. Gebruikers kunnen de lijst per vertaling aanpassen.' },
  { key: 'model', env: 'VERTALER_MODEL', fallback: 'govchat-default', parse: modelName, type: 'text', group: 'Model en verwerking', label: 'Model (naam in LiteLLM)', hint: 'De alias uit de LiteLLM-configuratie, niet de naam bij de aanbieder.' },
  { key: 'maxChars', env: 'VERTALER_MAX_CHARS', fallback: 100000, parse: integer(100, 200000), type: 'number', min: 100, max: 200000, group: 'Model en verwerking', label: 'Maximale tekstlengte (tekens)' },
  { key: 'chunkChars', env: 'VERTALER_CHUNK_CHARS', fallback: 4000, parse: integer(500, 8000), type: 'number', min: 500, max: 8000, group: 'Model en verwerking', label: 'Grootte van een tekstdeel (tekens)', hint: 'Een lange tekst wordt in delen van deze grootte vertaald.' },
  { key: 'maxUploadBytes', env: 'VERTALER_MAX_UPLOAD_BYTES', fallback: 10485760, parse: integer(1024, 12582912), type: 'number', min: 1024, max: 12582912, group: 'Model en verwerking', label: 'Maximale bestandsgrootte (bytes)', hint: '10485760 bytes is 10 MB. Hooguit 12582912 (12 MB).' },
  { key: 'concurrency', env: 'VERTALER_CONCURRENCY', fallback: 2, parse: integer(1, 8), type: 'number', min: 1, max: 8, group: 'Model en verwerking', label: 'Vertalingen tegelijk (alle gebruikers samen)' },
  { key: 'chunkConcurrency', env: 'VERTALER_CHUNK_CONCURRENCY', fallback: 4, parse: integer(1, 8), type: 'number', min: 1, max: 8, group: 'Model en verwerking', label: 'Tekstdelen tegelijk per vertaling' },
  { key: 'timeoutMs', env: 'VERTALER_TIMEOUT_MS', fallback: 120000, parse: integer(5000, 600000), type: 'number', min: 5000, max: 600000, group: 'Model en verwerking', label: 'Wachttijd per modelaanroep (milliseconden)' },
  { key: 'retentionDays', env: 'VERTALER_RETENTION_DAYS', fallback: 30, parse: integer(1, 365), type: 'number', min: 1, max: 365, group: 'Bewaren', label: 'Bewaartermijn van vertalingen (dagen)', hint: 'Geldt voor nieuwe vertalingen. Bestaande vertalingen houden hun eigen einddatum.' },
  { key: 'historyLimit', env: 'VERTALER_HISTORY_LIMIT', fallback: 50, parse: integer(1, 100), type: 'number', min: 1, max: 100, group: 'Bewaren', label: 'Maximaal aantal bewaarde vertalingen per gebruiker', hint: 'Bij een nieuwe vertaling maakt de oudste plaats.' },
].map(Object.freeze));
const BY_KEY = new Map(SCHEMA.map(row => [row.key, row]));

function fromEnvironment(env = process.env) {
  const values = {}, sources = {};
  for (const row of SCHEMA) {
    const raw = env[row.env];
    if (raw === undefined || String(raw).trim() === '') { values[row.key] = structuredClone(row.fallback); sources[row.key] = 'default'; continue; }
    try { values[row.key] = row.parse(String(raw).trim()); } catch (e) { throw new Error(`Ongeldige ${row.env}: ${e.message}`); }
    sources[row.key] = 'environment';
  }
  return { values, sources };
}
// The default target language must be one of the offered languages.
function consistent(values) {
  if (!values.languages.includes(values.defaultTargetLanguage)) throw new Error('De doeltaal die klaarstaat moet een van de aangeboden talen zijn');
  return values;
}
function validateOverrides(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Instellingen moeten een object zijn');
  const overrides = {};
  for (const [key, value] of Object.entries(input)) {
    const row = BY_KEY.get(key);
    if (!row) throw new Error(`Onbekende instelling: ${key}`);
    // null removes the override, so the environment or the default applies again.
    if (value === null) continue;
    try { overrides[key] = row.parse(value); } catch (e) { throw new Error(`${row.label}: ${e.message}`); }
  }
  return overrides;
}

function createVertalerSettings({ dataDir, env = process.env }) {
  const directory = path.resolve(dataDir, 'private');
  const filename = path.join(directory, FILENAME);
  const base = fromEnvironment(env);
  consistent(base.values);
  let cache = null;
  function readOverrides() {
    try {
      // O_NOFOLLOW refuses a symbolic link in the same step as opening, so the
      // file cannot be swapped between a check and the read.
      const stored = JSON.parse(fs.readFileSync(filename, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error('Opgeslagen Vertaler-instellingen zijn ongeldig of onleesbaar; herstel of reset vereist');
    }
  }
  function load() {
    const overrides = readOverrides();
    const values = { ...structuredClone(base.values), ...overrides };
    const sources = { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) };
    cache = { values: consistent(values), sources, overrides };
    return cache;
  }
  // Effective values. A broken override file never takes the app down: the
  // environment values apply and the admin page reports the problem.
  function current() {
    if (cache) return cache.values;
    try { return load().values; } catch { return base.values; }
  }
  function describe() {
    const state = load();
    return {
      settings: SCHEMA.map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] })),
      languages: LANGUAGES.map(({ code, name }) => ({ code, name })),
      tones: TONES,
    };
  }
  function save(input) {
    const overrides = validateOverrides(input);
    consistent({ ...structuredClone(base.values), ...overrides });
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.vertaler-settings-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, overrides }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
    cache = null;
    return describe();
  }
  function reset() { fs.rmSync(filename, { force: true }); cache = null; return describe(); }
  return { current, describe, save, reset, filename };
}

module.exports = { SCHEMA, FILENAME, fromEnvironment, validateOverrides, createVertalerSettings };
