'use strict';
// Instellingen voor Feedback en ideeën (docs/feedback-en-ideeen.md). Voorrang zoals
// overal in het beheerpaneel: waarde uit het paneel → omgevingsvariabele → standaard.
// Voor de browser wordt alleen gepubliceerd wat het formulier nodig heeft; dat bestand
// is zonder inloggen op te vragen.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILENAME = 'feedback-form-settings.json';
const PUBLISHED = 'feedback-form.json';
const MAX_INTRO = 300;
const MAX_TEXT = 2000;
// Stuurtekens en onzichtbare richtingstekens horen niet in een tekst die bij iedereen in beeld komt.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;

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
function intro(value) {
  if (typeof value !== 'string') throw new Error('moet tekst zijn');
  const text = value.trim().replace(/[ \t]+/g, ' ');
  if (text.length > MAX_INTRO) throw new Error(`mag hooguit ${MAX_INTRO} tekens bevatten`);
  if (UNSAFE.test(text)) throw new Error('mag geen regeleinden of stuurtekens bevatten');
  return text;
}

// Eén rij per instelling. `label` en `hint` gebruikt de beheerpagina.
const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'GOVCHAT_FEEDBACK_FORM_ENABLED', fallback: false, parse: boolean, type: 'boolean', label: 'Feedback en ideeën aanzetten', hint: 'Gebruikers zien dan een knop in de chat en een regel in het appmenu waarmee ze een idee, een probleem of een compliment insturen. Staat dit uit, dan is er geen knop en weigert de server nieuwe inzendingen.' },
  { key: 'allowContact', env: 'GOVCHAT_FEEDBACK_FORM_CONTACT', fallback: true, parse: boolean, type: 'boolean', label: 'Gebruikers mogen aangeven dat je contact mag opnemen', hint: 'Het formulier krijgt dan een vakje "Beheerders mogen contact met mij opnemen". Alleen als de gebruiker dat aanvinkt, bewaart GovChat Admin de naam en het e-mailadres bij de inzending. Staat dit uit, dan zijn alle inzendingen zonder naam.' },
  { key: 'retentionDays', env: 'GOVCHAT_FEEDBACK_FORM_RETENTION_DAYS', fallback: 365, parse: integer(30, 1825), type: 'number', min: 30, max: 1825, label: 'Bewaartermijn (dagen)', hint: 'Een inzending wordt zoveel dagen na het insturen vanzelf verwijderd.' },
  { key: 'perUserPerDay', env: 'GOVCHAT_FEEDBACK_FORM_MAX_PER_DAY', fallback: 5, parse: integer(1, 50), type: 'number', min: 1, max: 50, label: 'Inzendingen per gebruiker per dag (hooguit)', hint: 'Voorkomt dat één gebruiker de lijst vult.' },
  { key: 'intro', env: 'GOVCHAT_FEEDBACK_FORM_INTRO', fallback: '', parse: intro, type: 'text', maxLength: MAX_INTRO, label: 'Eigen tekst boven het formulier (optioneel)', hint: 'Bijvoorbeeld waar gebruikers een storing melden. Iedereen kan deze tekst lezen, ook zonder in te loggen; zet er geen vertrouwelijke informatie in.' },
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
    // null haalt de keuze uit het beheerpaneel weg; dan geldt de omgeving of de standaard weer.
    if (value === null) continue;
    try { overrides[key] = row.parse(value); } catch (e) { throw new Error(`${row.label}: ${e.message}`); }
  }
  return overrides;
}
// Wat de browser krijgt: of het formulier aan staat, of het contactvakje erbij hoort,
// de eigen tekst van de beheerder en de lengte van een bericht. Verder niets.
function publicFeedbackForm(values) {
  if (!values || values.enabled !== true) return { version: 1, enabled: false };
  return { version: 1, enabled: true, allowContact: values.allowContact === true, intro: values.intro || '', maxLength: MAX_TEXT };
}

function createFeedbackFormSettings({ dataDir, publishDir, env = process.env }) {
  const directory = path.resolve(dataDir, 'private');
  const filename = path.join(directory, FILENAME);
  const base = fromEnvironment(env);
  function readOverrides() {
    try {
      // O_NOFOLLOW weigert een symbolische link in dezelfde stap als het openen.
      const stored = JSON.parse(fs.readFileSync(filename, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error('Opgeslagen instellingen voor Feedback en ideeën zijn ongeldig of onleesbaar; herstel of reset vereist');
    }
  }
  function load() {
    const overrides = readOverrides();
    return {
      values: { ...base.values, ...overrides },
      sources: { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) },
    };
  }
  const values = () => load().values;
  function describe() {
    const state = load();
    return SCHEMA.map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] }));
  }
  // Wordt elke minuut aangeroepen; schrijft alleen als er iets is veranderd.
  function write(value) {
    const content = `${JSON.stringify(value, null, 2)}\n`;
    try { if (fs.readFileSync(path.join(publishDir, PUBLISHED), 'utf8') === content) return; } catch { /* bestaat nog niet */ }
    fs.mkdirSync(publishDir, { recursive: true });
    const temporary = path.join(publishDir, `.${PUBLISHED}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o644, flag: 'wx' });
      fs.renameSync(temporary, path.join(publishDir, PUBLISHED));
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  // Zijn de opgeslagen instellingen onleesbaar, dan gaat het formulier uit: liever geen
  // knop dan een formulier dat de beheerder niet bedoelde.
  function publish() {
    let value;
    try { value = publicFeedbackForm(values()); }
    catch (error) { write({ version: 1, enabled: false }); throw error; }
    write(value);
    return value;
  }
  function save(input) {
    let overrides;
    // Fouten in de invoer zijn voor de beheerder (400); fouten bij opslaan of publiceren niet.
    try { overrides = validateOverrides(input); } catch (error) { error.status = 400; throw error; }
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, overrides }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
    publish();
    return describe();
  }
  function reset() { fs.rmSync(filename, { force: true }); publish(); return describe(); }
  return { values, describe, save, reset, publish, filename };
}

module.exports = { SCHEMA, FILENAME, PUBLISHED, MAX_INTRO, MAX_TEXT, fromEnvironment, validateOverrides, publicFeedbackForm, createFeedbackFormSettings };
