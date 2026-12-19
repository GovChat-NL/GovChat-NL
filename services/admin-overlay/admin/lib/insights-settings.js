'use strict';
// Instellingen voor de overzichten onder Inzicht. Voorrang zoals overal in het
// beheerpaneel: waarde uit het paneel → omgevingsvariabele → standaard.
// Het adres van de database staat hier bewust niet in: dat komt alleen uit de omgeving.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILENAME = 'insights-settings.json';

function boolean(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error('moet true of false zijn');
}
const integer = (min, max) => value => {
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`moet een heel getal van ${min} tot en met ${max} zijn`);
  return number;
};

const SCHEMA = Object.freeze([
  { key: 'feedbackEnabled', env: 'GOVCHAT_FEEDBACK_INSIGHTS_ENABLED', fallback: true, parse: boolean, type: 'boolean', label: 'Overzicht van waarderingen tonen', hint: 'Tellingen van duim omhoog en duim omlaag per week, per model, app en hulpmiddel. Zonder gespreksinhoud.' },
  { key: 'minGroup', env: 'GOVCHAT_INSIGHTS_MIN_GROUP', fallback: 5, parse: integer(2, 100), type: 'number', min: 2, max: 100, label: 'Minimale groepsgrootte', hint: 'Een week, maand of onderdeel met minder verschillende gebruikers dan dit aantal wordt niet getoond, zodat je niet kunt herleiden wie wat deed.' },
  { key: 'weeks', env: 'GOVCHAT_FEEDBACK_INSIGHTS_WEEKS', fallback: 12, parse: integer(4, 52), type: 'number', min: 4, max: 52, label: 'Aantal weken in het overzicht', hint: 'Hoe ver het overzicht terugkijkt.' },
  { key: 'suggestionsEnabled', env: 'GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED', fallback: false, parse: boolean, type: 'boolean', label: 'Feedback voorstellen als een antwoord niet goed ging', hint: 'Merkt de chat dat een antwoord niet goed ging (de gebruiker verbetert de assistent, stelt dezelfde vraag opnieuw of reageert geïrriteerd), dan verschijnt onder dat antwoord een voorgestelde duim omlaag met toelichting. Er wordt pas iets verzonden als de gebruiker op Verzenden klikt.' },
  { key: 'suggestionsPerConversation', env: 'GOVCHAT_FEEDBACK_SUGGESTIONS_MAX', fallback: 1, parse: integer(1, 5), type: 'number', min: 1, max: 5, label: 'Voorstellen per gesprek (hooguit)', hint: 'Hoe vaak een gebruiker in één gesprek een voorgestelde feedback kan zien. Na wegklikken komt er in dat gesprek geen nieuwe.' },
  { key: 'usageEnabled', env: 'GOVCHAT_USAGE_INSIGHTS_ENABLED', fallback: true, parse: boolean, type: 'boolean', label: 'Overzicht van gebruik en kosten tonen', hint: 'Actieve gebruikers, gesprekken, gebruik per app en hulpmiddel, en tokens en geschatte kosten per model, per maand. Zonder gespreksinhoud.' },
  { key: 'usageMonths', env: 'GOVCHAT_USAGE_INSIGHTS_MONTHS', fallback: 12, parse: integer(1, 36), type: 'number', min: 1, max: 36, label: 'Aantal maanden in het overzicht', hint: 'Hoe ver het overzicht van gebruik terugkijkt.' },
  { key: 'slowFactor', env: 'GOVCHAT_USAGE_SLOW_FACTOR', fallback: 150, parse: integer(110, 1000), type: 'number', min: 110, max: 1000, label: 'Waarschuwen als een model trager wordt (procent)', hint: 'Een waarschuwing als de mediane responstijd van een model deze week zoveel procent is van die in de vier weken ervoor. 150 betekent anderhalf keer zo traag.' },
  { key: 'targetUsers', env: 'GOVCHAT_USAGE_TARGET_USERS', fallback: 0, parse: integer(0, 1000000), type: 'number', min: 0, max: 1000000, label: 'Aantal medewerkers met toegang', hint: 'Voor het percentage adoptie: actieve gebruikers deze maand ten opzichte van dit aantal. 0 toont geen percentage.' },
  { key: 'monthlyBudget', env: 'GOVCHAT_USAGE_MONTHLY_BUDGET', fallback: 0, parse: integer(0, 10000000), type: 'number', min: 0, max: 10000000, label: 'Maandbudget voor de taalmodellen (dollar)', hint: 'Toont hoeveel van het budget op is en de verwachting voor de hele maand, en geeft een signaal op de pagina Signalering als het budget wordt overschreden. Werkt alleen met de kostensleutel van LiteLLM. 0 zet dit uit.' },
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

function createInsightsSettings({ dataDir, env = process.env }) {
  const directory = path.resolve(dataDir, 'private');
  const filename = path.join(directory, FILENAME);
  const base = fromEnvironment(env);
  function readOverrides() {
    try {
      const stored = JSON.parse(fs.readFileSync(filename, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error('Opgeslagen instellingen voor Inzicht zijn ongeldig of onleesbaar; herstel of reset vereist');
    }
  }
  function load() {
    const overrides = readOverrides();
    return {
      values: { ...base.values, ...overrides },
      sources: { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) },
    };
  }
  function describe(keys = SCHEMA.map(row => row.key)) {
    const state = load();
    return keys.map(key => BY_KEY.get(key)).filter(Boolean).map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] }));
  }
  function save(input) {
    let overrides;
    try { overrides = { ...readOverrides(), ...validateOverrides(input) }; } catch (error) { error.status = 400; throw error; }
    for (const [key, value] of Object.entries(input || {})) if (value === null) delete overrides[key];
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, overrides }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
    return load().values;
  }
  function reset(keys) {
    const overrides = readOverrides();
    for (const key of keys) delete overrides[key];
    if (!Object.keys(overrides).length) { fs.rmSync(filename, { force: true }); return load().values; }
    return save(overrides);
  }
  return { values: () => load().values, describe, save, reset, filename };
}

module.exports = { SCHEMA, FILENAME, fromEnvironment, validateOverrides, createInsightsSettings };
