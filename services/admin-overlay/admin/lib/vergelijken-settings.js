'use strict';
// Settings of the app Vergelijken (documents compared in a was-wordt table).
// Precedence per setting, like the orchestrator name: value saved in the
// admin panel → environment variable → default. Addresses and keys (LiteLLM,
// extractor) are deployment secrets and are read from the environment only;
// they are never stored or shown here.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILENAME = 'vergelijken-settings.json';
const integer = (min, max) => value => {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`moet een geheel getal van ${min} tot ${max} zijn`);
  return n;
};
function boolean(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error('moet true of false zijn');
}
function modelName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(value.trim())) throw new Error('moet een modelnaam uit LiteLLM zijn (letters, cijfers, punt, streepje)');
  return value.trim();
}
// A column heading in the table and the Word export.
function heading(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 40 || /[\x00-\x1f<>]/.test(value)) throw new Error('moet 1 tot 40 tekens zijn, zonder < of >');
  return value.trim();
}

// One row per setting. `group` and `label` are used by the admin page.
const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'VERGELIJKEN_ENABLED', fallback: false, parse: boolean, type: 'boolean', group: 'Algemeen', label: 'Vergelijken is beschikbaar voor gebruikers' },
  { key: 'orchestratorHint', env: 'VERGELIJKEN_ORCHESTRATOR_HINT', fallback: true, parse: boolean, type: 'boolean', group: 'Algemeen', label: 'Laat de orkestrator in de chat naar deze app verwijzen', hint: 'Vraagt iemand in de chat om twee versies van een document te vergelijken of om een was-wordt-tabel, dan wijst de orkestrator op de app Vergelijken, met een link. Werkt alleen als de app aan staat.' },
  { key: 'labelOld', env: 'VERGELIJKEN_LABEL_OLD', fallback: 'Was', parse: heading, type: 'text', group: 'Tabel', label: 'Kop van de kolom met de oude tekst', hint: 'Bijvoorbeeld Was, Huidige tekst of Oude tekst. Staat in de app en in het Word-bestand.' },
  { key: 'labelNew', env: 'VERGELIJKEN_LABEL_NEW', fallback: 'Wordt', parse: heading, type: 'text', group: 'Tabel', label: 'Kop van de kolom met de nieuwe tekst', hint: 'Bijvoorbeeld Wordt, Voorgestelde tekst of Nieuwe tekst.' },
  { key: 'aiEnabled', env: 'VERGELIJKEN_AI_ENABLED', fallback: true, parse: boolean, type: 'boolean', group: 'Toelichting door AI', label: 'Gebruikers kunnen per wijziging een toelichting laten schrijven', hint: 'Het vergelijken zelf gebeurt zonder taalmodel. Staat dit aan, dan kan een gebruiker de gevonden wijzigingen naar het taalmodel laten sturen voor een korte toelichting en een samenvatting. Staat dit uit, dan gaat er geen tekst naar een taalmodel.' },
  { key: 'aiDefault', env: 'VERGELIJKEN_AI_DEFAULT', fallback: false, parse: boolean, type: 'boolean', group: 'Toelichting door AI', label: 'Het vinkje voor de toelichting staat vooraf aan', hint: 'Gebruikers kunnen het vinkje per vergelijking aan- of uitzetten.' },
  { key: 'model', env: 'VERGELIJKEN_MODEL', fallback: 'govchat-default', parse: modelName, type: 'text', group: 'Toelichting door AI', label: 'Model (naam in LiteLLM)', hint: 'De alias uit de LiteLLM-configuratie, niet de naam bij de aanbieder.' },
  { key: 'maxExplainRows', env: 'VERGELIJKEN_MAX_EXPLAIN_ROWS', fallback: 200, parse: integer(1, 1000), type: 'number', min: 1, max: 1000, group: 'Toelichting door AI', label: 'Maximaal aantal wijzigingen met een toelichting', hint: 'Heeft een vergelijking meer wijzigingen, dan krijgen alleen de eerste een toelichting. De app meldt dat.' },
  { key: 'concurrency', env: 'VERGELIJKEN_CONCURRENCY', fallback: 2, parse: integer(1, 8), type: 'number', min: 1, max: 8, group: 'Toelichting door AI', label: 'Toelichtingen tegelijk (alle gebruikers samen)' },
  { key: 'timeoutMs', env: 'VERGELIJKEN_TIMEOUT_MS', fallback: 120000, parse: integer(5000, 600000), type: 'number', min: 5000, max: 600000, group: 'Toelichting door AI', label: 'Wachttijd per modelaanroep (milliseconden)' },
  { key: 'maxChars', env: 'VERGELIJKEN_MAX_CHARS', fallback: 200000, parse: integer(1000, 400000), type: 'number', min: 1000, max: 400000, group: 'Limieten', label: 'Maximale tekstlengte per versie (tekens)', hint: '200000 tekens is ongeveer 60 pagina\'s.' },
  { key: 'maxUploadBytes', env: 'VERGELIJKEN_MAX_UPLOAD_BYTES', fallback: 10485760, parse: integer(1024, 12582912), type: 'number', min: 1024, max: 12582912, group: 'Limieten', label: 'Maximale bestandsgrootte (bytes)', hint: '10485760 bytes is 10 MB. Hooguit 12582912 (12 MB).' },
  { key: 'retentionDays', env: 'VERGELIJKEN_RETENTION_DAYS', fallback: 30, parse: integer(1, 365), type: 'number', min: 1, max: 365, group: 'Bewaren', label: 'Bewaartermijn van vergelijkingen (dagen)', hint: 'Geldt voor nieuwe vergelijkingen. Bestaande vergelijkingen houden hun eigen einddatum.' },
  { key: 'historyLimit', env: 'VERGELIJKEN_HISTORY_LIMIT', fallback: 25, parse: integer(1, 100), type: 'number', min: 1, max: 100, group: 'Bewaren', label: 'Maximaal aantal bewaarde vergelijkingen per gebruiker', hint: 'Bij een nieuwe vergelijking maakt de oudste plaats.' },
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
// The two columns need different headings, or the table cannot be read.
function consistent(values) {
  if (values.labelOld.toLowerCase() === values.labelNew.toLowerCase()) throw new Error('De twee kolommen moeten een verschillende kop hebben');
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

function createVergelijkenSettings({ dataDir, env = process.env }) {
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
      throw new Error('Opgeslagen Vergelijken-instellingen zijn ongeldig of onleesbaar; herstel of reset vereist');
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
    };
  }
  function save(input) {
    const overrides = validateOverrides(input);
    consistent({ ...structuredClone(base.values), ...overrides });
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.vergelijken-settings-${crypto.randomUUID()}.tmp`);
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

module.exports = { SCHEMA, FILENAME, fromEnvironment, validateOverrides, createVergelijkenSettings };
