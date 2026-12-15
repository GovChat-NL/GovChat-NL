'use strict';
// Mededeling aan gebruikers: één korte tekst die boven de chat en de apps
// verschijnt, bijvoorbeeld bij onderhoud of een storing. Voorrang per
// instelling, zoals bij de orkestratornaam: waarde uit het beheerpaneel →
// omgevingsvariabele → standaard. De gepubliceerde mededeling is zonder
// inloggen op te vragen en bevat daarom alleen wat gebruikers te zien krijgen.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILENAME = 'announcement-settings.json';
const PUBLISHED = 'announcement.json';
const LEVELS = Object.freeze(['info', 'waarschuwing', 'storing']);
const MAX_TEXT = 400;
// Stuurtekens en onzichtbare richtingstekens horen niet in een tekst die bij iedereen in beeld komt.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;

function boolean(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error('moet true of false zijn');
}
const line = (maximum, { required = false } = {}) => value => {
  if (typeof value !== 'string') throw new Error('moet tekst zijn');
  const text = value.trim().replace(/[ \t]+/g, ' ');
  if (text.length > maximum) throw new Error(`mag hooguit ${maximum} tekens bevatten`);
  if (UNSAFE.test(text)) throw new Error('mag geen regeleinden of stuurtekens bevatten');
  if (required && !text) throw new Error('mag niet leeg zijn');
  return text;
};
function level(value) {
  if (!LEVELS.includes(value)) throw new Error(`moet een van deze waarden zijn: ${LEVELS.join(', ')}`);
  return value;
}
// Een link gaat naar de eigen omgeving (/pad) of naar een https-adres. Andere
// schema's, zoals javascript: of data:, en adressen met inloggegevens worden geweigerd.
function link(value) {
  const text = line(500)(value);
  if (!text) return '';
  if (/^\/(?![/\\])[^\s\\]*$/.test(text)) return text;
  let url;
  try { url = new URL(text); } catch { throw new Error('moet beginnen met https:// of met / voor een pagina in de eigen omgeving'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('moet beginnen met https:// of met / voor een pagina in de eigen omgeving');
  return url.href;
}
// Een moment met tijdzone, bijvoorbeeld 2027-01-15T18:00:00+01:00. Zonder tijdzone
// zou de server de tijd anders lezen dan de beheerder bedoelt.
function moment(value) {
  if (typeof value !== 'string') throw new Error('moet een datum en tijd zijn');
  const text = value.trim();
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(text) || Number.isNaN(Date.parse(text))) {
    throw new Error('moet een datum en tijd met tijdzone zijn, bijvoorbeeld 2027-01-15T18:00:00+01:00');
  }
  return new Date(text).toISOString();
}

// Eén rij per instelling. `label` en `hint` gebruikt de beheerpagina.
const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'GOVCHAT_ANNOUNCEMENT_ENABLED', fallback: false, parse: boolean, type: 'boolean', label: 'Mededeling tonen' },
  { key: 'text', env: 'GOVCHAT_ANNOUNCEMENT_TEXT', fallback: '', parse: line(MAX_TEXT), type: 'text', maxLength: MAX_TEXT, label: 'Tekst van de mededeling', hint: 'Eén of twee korte zinnen. Iedereen kan deze tekst lezen, ook zonder in te loggen; zet er geen vertrouwelijke informatie in.' },
  { key: 'level', env: 'GOVCHAT_ANNOUNCEMENT_LEVEL', fallback: 'info', parse: level, type: 'level', label: 'Soort mededeling', hint: 'Informatie (blauw), waarschuwing (geel, bijvoorbeeld gepland onderhoud) of storing (rood).' },
  { key: 'linkUrl', env: 'GOVCHAT_ANNOUNCEMENT_LINK_URL', fallback: '', parse: link, type: 'url', maxLength: 500, label: 'Link voor meer informatie (optioneel)', hint: 'Een https-adres, of een pagina in de eigen omgeving zoals /start/.' },
  { key: 'linkLabel', env: 'GOVCHAT_ANNOUNCEMENT_LINK_LABEL', fallback: 'Meer informatie', parse: line(60, { required: true }), type: 'text', maxLength: 60, label: 'Tekst van de link' },
  { key: 'startsAt', env: 'GOVCHAT_ANNOUNCEMENT_FROM', fallback: '', parse: moment, type: 'moment', label: 'Tonen vanaf (optioneel)', hint: 'Leeg: direct zichtbaar.' },
  { key: 'endsAt', env: 'GOVCHAT_ANNOUNCEMENT_UNTIL', fallback: '', parse: moment, type: 'moment', label: 'Tonen tot (optioneel)', hint: 'Leeg: zichtbaar tot je de mededeling uitzet. Daarna verdwijnt de mededeling vanzelf.' },
  { key: 'dismissible', env: 'GOVCHAT_ANNOUNCEMENT_DISMISSIBLE', fallback: true, parse: boolean, type: 'boolean', label: 'Gebruikers mogen de mededeling wegklikken', hint: 'Een weggeklikte mededeling komt terug zodra je de tekst of de instellingen wijzigt.' },
].map(Object.freeze));
const BY_KEY = new Map(SCHEMA.map(row => [row.key, row]));

function fromEnvironment(env = process.env) {
  const values = {}, sources = {};
  for (const row of SCHEMA) {
    const raw = env[row.env];
    if (raw === undefined || String(raw).trim() === '') { values[row.key] = row.fallback; sources[row.key] = 'default'; continue; }
    try { values[row.key] = row.parse(String(raw)); } catch (e) { throw new Error(`Ongeldige ${row.env}: ${e.message}`); }
    sources[row.key] = 'environment';
  }
  return { values, sources };
}
// Aan zonder tekst is alleen bij opslaan een fout. Komt die combinatie uit de
// omgeving, dan start het beheerpaneel gewoon en staat de status op 'geen tekst'.
function consistent(values, { requireText = false } = {}) {
  if (requireText && values.enabled && !values.text) throw new Error('Vul een tekst in om de mededeling te tonen');
  if (values.startsAt && values.endsAt && Date.parse(values.endsAt) <= Date.parse(values.startsAt)) throw new Error('Het eindmoment moet na het beginmoment liggen');
  return values;
}
function validateOverrides(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Instellingen moeten een object zijn');
  const overrides = {};
  for (const [key, value] of Object.entries(input)) {
    const row = BY_KEY.get(key);
    if (!row) throw new Error(`Onbekende instelling: ${key}`);
    // null haalt de keuze uit het beheerpaneel weg; dan geldt de omgeving of de standaard weer.
    if (value === null) continue;
    try { overrides[key] = row.parse(value); } catch (e) { throw new Error(`${row.label}: ${e.message}`); }
  }
  return overrides;
}
// Wat de browser krijgt. Staat de mededeling uit of is de eindtijd voorbij, dan
// bevat het bestand geen tekst meer. `id` verandert bij elke inhoudelijke
// wijziging, zodat een weggeklikte mededeling dan opnieuw verschijnt.
function publicAnnouncement(values, now = Date.now()) {
  if (!values.enabled || !values.text || (values.endsAt && Date.parse(values.endsAt) <= now)) return { version: 1, enabled: false };
  const content = {
    text: values.text, level: values.level,
    link: values.linkUrl ? { url: values.linkUrl, label: values.linkLabel } : null,
    startsAt: values.startsAt || null, endsAt: values.endsAt || null, dismissible: values.dismissible,
  };
  const id = crypto.createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16);
  return { version: 1, enabled: true, id, ...content };
}
function status(values, now = Date.now()) {
  if (!values.enabled) return 'uit';
  if (!values.text) return 'geen tekst';
  if (values.endsAt && Date.parse(values.endsAt) <= now) return 'verlopen';
  if (values.startsAt && Date.parse(values.startsAt) > now) return 'gepland';
  return 'zichtbaar';
}

function createAnnouncementSettings({ dataDir, publishDir, env = process.env, now = Date.now }) {
  const directory = path.resolve(dataDir, 'private');
  const filename = path.join(directory, FILENAME);
  const base = fromEnvironment(env);
  consistent(base.values);
  function readOverrides() {
    try {
      // O_NOFOLLOW weigert een symbolische link in dezelfde stap als het openen.
      const stored = JSON.parse(fs.readFileSync(filename, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error('Opgeslagen mededeling is ongeldig of onleesbaar; herstel of reset vereist');
    }
  }
  function load() {
    const overrides = readOverrides();
    const values = consistent({ ...base.values, ...overrides });
    const sources = { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) };
    return { values, sources };
  }
  function describe() {
    const state = load();
    return {
      settings: SCHEMA.map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] })),
      levels: LEVELS, status: status(state.values, now()), published: publicAnnouncement(state.values, now()),
    };
  }
  function writeAtomic(folder, name, value, mode) {
    fs.mkdirSync(folder, { recursive: true, ...(mode === 0o600 ? { mode: 0o700 } : {}) });
    const temporary = path.join(folder, `.${name}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode, flag: 'wx' });
      fs.renameSync(temporary, path.join(folder, name));
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  // Schrijft de mededeling voor de browser. Mislukt het lezen van de opgeslagen
  // keuze, dan wordt een lege mededeling gepubliceerd: liever niets tonen dan een
  // verouderde storingstekst laten staan.
  function publish() {
    let announcement;
    try { announcement = publicAnnouncement(load().values, now()); }
    catch (error) { writeAtomic(publishDir, PUBLISHED, { version: 1, enabled: false }, 0o644); throw error; }
    writeAtomic(publishDir, PUBLISHED, announcement, 0o644);
    return announcement;
  }
  function save(input) {
    let overrides;
    // Fouten in de invoer zijn voor de beheerder (400); fouten bij opslaan of publiceren niet.
    try { overrides = validateOverrides(input); consistent({ ...base.values, ...overrides }, { requireText: true }); }
    catch (error) { error.status = 400; throw error; }
    writeAtomic(directory, FILENAME, { version: 1, overrides }, 0o600);
    publish();
    return describe();
  }
  function reset() { fs.rmSync(filename, { force: true }); publish(); return describe(); }
  return { describe, save, reset, publish, filename };
}

module.exports = { SCHEMA, LEVELS, FILENAME, PUBLISHED, MAX_TEXT, fromEnvironment, validateOverrides, publicAnnouncement, status, createAnnouncementSettings };
