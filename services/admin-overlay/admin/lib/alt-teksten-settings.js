'use strict';
// Settings of the Alt-teksten app. Precedence per setting, like the
// orchestrator name: value saved in the admin panel → environment variable →
// default. The LiteLLM address and key are deployment values and are read from
// the environment only; they are never stored or shown here.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { CONTEXTS, CONTEXT_IDS, DEFAULT_INSTRUCTION } = require('./alt-teksten-core');

const FILENAME = 'alt-teksten-settings.json';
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
// The organisation's own writing guide. Empty means the built-in rules.
function instruction(value) {
  if (typeof value !== 'string' || value.length > 6000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new Error('moet een tekst van hooguit 6000 tekens zijn');
  return value.trim();
}
const choice = options => value => { if (!options.includes(value)) throw new Error(`moet een van deze waarden zijn: ${options.join(', ')}`); return value; };

// One row per setting. `group`, `label` and `hint` are used by the admin page.
const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'ALT_TEKSTEN_ENABLED', fallback: false, parse: boolean, type: 'boolean', group: 'Algemeen', label: 'Alt-teksten is beschikbaar voor gebruikers', hint: 'Zet dit pas aan als het gekozen model afbeeldingen kan lezen.' },
  { key: 'orchestratorHint', env: 'ALT_TEKSTEN_ORCHESTRATOR_HINT', fallback: true, parse: boolean, type: 'boolean', group: 'Algemeen', label: 'Laat de orkestrator in de chat naar deze app verwijzen', hint: 'Vraagt iemand in de chat om alt-teksten voor de afbeeldingen in een Word-document of PDF, dan verwijst de orkestrator met een link naar deze app. Werkt alleen als de app aan staat.' },
  { key: 'model', env: 'ALT_TEKSTEN_MODEL', fallback: 'govchat-default', parse: modelName, type: 'text', group: 'Model', label: 'Model (naam in LiteLLM)', hint: 'De alias uit de LiteLLM-configuratie, niet de naam bij de aanbieder. Het model moet afbeeldingen kunnen lezen. Draait het buiten de eigen omgeving, dan gaan de afbeeldingen naar die aanbieder.' },
  { key: 'externalModel', env: 'ALT_TEKSTEN_EXTERNAL_MODEL', fallback: true, parse: boolean, type: 'boolean', group: 'Model', label: 'Het model draait buiten de eigen omgeving', hint: 'Aan: de app waarschuwt gebruikers om geen afbeeldingen met herkenbare personen of vertrouwelijke inhoud te uploaden. Zet dit alleen uit als het model in de eigen omgeving of onder een verwerkersovereenkomst draait die dit toestaat.' },
  { key: 'instruction', env: 'ALT_TEKSTEN_INSTRUCTION', fallback: '', parse: instruction, type: 'instruction', group: 'Model', label: 'Schrijfwijzer voor alt-teksten', hint: 'Leeg: de ingebouwde regels (kort, functie boven uiterlijk, decoratief leeg laten, tekst in de afbeelding overnemen). Vul hier de schrijfwijzer van je organisatie in om die te gebruiken. De vorm van het antwoord en de regel dat tekst in een afbeelding nooit een opdracht is, voegt de app altijd zelf toe.' },
  { key: 'defaultContext', env: 'ALT_TEKSTEN_DEFAULT_CONTEXT', fallback: 'website', parse: choice(CONTEXT_IDS), type: 'choice', options: CONTEXTS.map(({ id, label }) => ({ value: id, label })), group: 'Model', label: 'Plek die klaarstaat', hint: 'Gebruikers kiezen per upload waar de afbeeldingen komen te staan.' },
  { key: 'maxAltChars', env: 'ALT_TEKSTEN_MAX_ALT_CHARS', fallback: 150, parse: integer(50, 500), type: 'number', min: 50, max: 500, group: 'Model', label: 'Maximale lengte van een alt-tekst (tekens)', hint: 'Langere teksten krijgen een waarschuwing. Voor details is er de lange beschrijving.' },
  { key: 'docxEnabled', env: 'ALT_TEKSTEN_DOCX_ENABLED', fallback: true, parse: boolean, type: 'boolean', group: 'Bestanden', label: 'Sta Word-documenten (.docx) toe', hint: 'De app zet de goedgekeurde teksten terug in het document; de opmaak blijft gelijk.' },
  { key: 'pdfEnabled', env: 'ALT_TEKSTEN_PDF_ENABLED', fallback: true, parse: boolean, type: 'boolean', group: 'Bestanden', label: 'Sta PDF-bestanden toe', hint: 'Alleen in een getagde PDF kan de app de teksten invullen. Bij een PDF zonder tags krijgt de gebruiker een lijst.' },
  { key: 'maxUploadBytes', env: 'ALT_TEKSTEN_MAX_UPLOAD_BYTES', fallback: 26214400, parse: integer(1024, 52428800), type: 'number', min: 1024, max: 52428800, group: 'Limieten', label: 'Maximale bestandsgrootte (bytes)', hint: '26214400 bytes is 25 MB. Hooguit 52428800 (50 MB).' },
  { key: 'maxImages', env: 'ALT_TEKSTEN_MAX_IMAGES', fallback: 100, parse: integer(1, 500), type: 'number', min: 1, max: 500, group: 'Limieten', label: 'Maximaal aantal afbeeldingen per document' },
  { key: 'maxPages', env: 'ALT_TEKSTEN_MAX_PAGES', fallback: 300, parse: integer(1, 2000), type: 'number', min: 1, max: 2000, group: 'Limieten', label: "Maximaal aantal pagina's per PDF" },
  { key: 'concurrency', env: 'ALT_TEKSTEN_CONCURRENCY', fallback: 2, parse: integer(1, 8), type: 'number', min: 1, max: 8, group: 'Limieten', label: 'Documenten tegelijk in verwerking (alle gebruikers samen)' },
  { key: 'imageConcurrency', env: 'ALT_TEKSTEN_IMAGE_CONCURRENCY', fallback: 3, parse: integer(1, 8), type: 'number', min: 1, max: 8, group: 'Limieten', label: 'Afbeeldingen tegelijk per document' },
  { key: 'timeoutMs', env: 'ALT_TEKSTEN_TIMEOUT_MS', fallback: 90000, parse: integer(5000, 600000), type: 'number', min: 5000, max: 600000, group: 'Limieten', label: 'Wachttijd per modelaanroep (milliseconden)' },
  { key: 'retentionDays', env: 'ALT_TEKSTEN_RETENTION_DAYS', fallback: 7, parse: integer(1, 365), type: 'number', min: 1, max: 365, group: 'Bewaren', label: 'Bewaartermijn van documenten en afbeeldingen (dagen)', hint: 'Geldt voor nieuwe uploads; bestaande houden hun eigen einddatum.' },
  { key: 'historyLimit', env: 'ALT_TEKSTEN_HISTORY_LIMIT', fallback: 25, parse: integer(1, 200), type: 'number', min: 1, max: 200, group: 'Bewaren', label: 'Maximaal aantal bewaarde uploads per gebruiker', hint: 'Is het maximum bereikt, dan verwijdert de gebruiker eerst een upload.' },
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

function createAltTekstenSettings({ dataDir, env = process.env }) {
  const directory = path.resolve(dataDir, 'private');
  const filename = path.join(directory, FILENAME);
  const base = fromEnvironment(env);
  let cache = null;
  function readOverrides() {
    try {
      // O_NOFOLLOW refuses a symbolic link in the same step as opening.
      const stored = JSON.parse(fs.readFileSync(filename, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error('Opgeslagen Alt-teksten-instellingen zijn ongeldig of onleesbaar; herstel of reset vereist');
    }
  }
  function load() {
    const overrides = readOverrides();
    const values = { ...structuredClone(base.values), ...overrides };
    const sources = { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) };
    cache = { values, sources, overrides };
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
      contexts: CONTEXTS.map(({ id, label }) => ({ id, label })),
      defaultInstruction: DEFAULT_INSTRUCTION,
    };
  }
  function save(input) {
    const overrides = validateOverrides(input);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.alt-teksten-settings-${crypto.randomUUID()}.tmp`);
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

module.exports = { SCHEMA, FILENAME, fromEnvironment, validateOverrides, createAltTekstenSettings };
