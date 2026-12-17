'use strict';
// Instellingen voor de pagina Beveiliging. Voorrang zoals overal in het
// beheerpaneel: waarde uit het paneel → omgevingsvariabele → standaard.
// Wat de opbouw van de server raakt (vertrouwde proxy's, het pad naar de
// plaatsdatabase, de poort voor bezoekregels) staat hier bewust niet in: dat
// komt alleen uit de omgeving. Zie docs/beveiliging.md.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeNetworks } = require('./client-address');

const FILENAME = 'security-settings.json';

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
function networks(value) {
  return normalizeNetworks(value);
}

const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'GOVCHAT_SECURITY_OVERVIEW_ENABLED', fallback: true, parse: boolean, type: 'boolean', label: 'Beveiligingsoverzicht tonen', hint: 'Aanmeldingen, controle van de instellingen, gevoelige wijzigingen en actieve sessies. Leest het wijzigingslogboek; slaat zelf geen adressen op.' },
  { key: 'mapEnabled', env: 'GOVCHAT_SECURITY_MAP_ENABLED', fallback: false, parse: boolean, type: 'boolean', label: 'Kaart van aanmeldingen en bezoek bijhouden', hint: 'Zoekt bij elke aanmelding (en, als nginx bezoekregels stuurt, bij elk bezoek) de plaats op in de plaatsdatabase op deze server. Bewaart alleen tellingen per plaats per dag, geen adressen.' },
  { key: 'minGroup', env: 'GOVCHAT_SECURITY_MAP_MIN_GROUP', fallback: 5, parse: integer(2, 100), type: 'number', min: 2, max: 100, label: 'Minimale groepsgrootte op de kaart', hint: 'Een plaats met minder verschillende adressen dan dit aantal tonen we niet als plaats, maar tellen we op bij het land.' },
  { key: 'adminFailureCities', env: 'GOVCHAT_SECURITY_MAP_ADMIN_FAILURE_CITIES', fallback: true, parse: boolean, type: 'boolean', label: 'Plaats van mislukte aanmeldingen op het beheerpaneel altijd tonen', hint: 'Mislukte pogingen op het beheerpaneel komen vrijwel altijd van aanvallers. Zet uit als ook daar de groepsgrootte moet gelden.' },
  { key: 'retentionDays', env: 'GOVCHAT_SECURITY_MAP_RETENTION_DAYS', fallback: 90, parse: integer(7, 365), type: 'number', min: 7, max: 365, label: 'Bewaartermijn van de tellingen (dagen)', hint: 'Oudere tellingen per plaats worden verwijderd.' },
  { key: 'allowedNetworks', env: 'GOVCHAT_ADMIN_ALLOWED_NETWORKS', fallback: [], parse: networks, type: 'networks', label: 'Beheerpaneel alleen bereikbaar vanaf deze netwerken', hint: 'Adressen of netwerken (zoals 192.0.2.0/24), gescheiden door komma\'s. Leeg betekent: overal vandaan. Geldt voor aanmelden en voor bestaande sessies. Het paneel weigert een lijst waar je eigen adres niet in staat.' },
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

function createSecuritySettings({ dataDir, env = process.env }) {
  const directory = path.resolve(dataDir, 'private');
  const filename = path.join(directory, FILENAME);
  const base = fromEnvironment(env);
  let cache = null;
  function readOverrides() {
    try {
      const stored = JSON.parse(fs.readFileSync(filename, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error('Opgeslagen beveiligingsinstellingen zijn ongeldig of onleesbaar; herstel of reset vereist');
    }
  }
  function load() {
    if (cache) return cache;
    const overrides = readOverrides();
    cache = {
      values: { ...base.values, ...overrides },
      sources: { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) },
    };
    return cache;
  }
  function describe(keys = SCHEMA.map(row => row.key)) {
    const state = load();
    return keys.map(key => BY_KEY.get(key)).filter(Boolean).map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] }));
  }
  /** Geeft de waarden terug zoals ze na opslaan zouden zijn, zonder te schrijven. */
  function preview(input) {
    const merged = { ...readOverrides(), ...validateOverrides(input) };
    for (const [key, value] of Object.entries(input || {})) if (value === null) delete merged[key];
    return { ...base.values, ...merged };
  }
  function store(overrides) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, overrides }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); cache = null; }
  }
  function save(input) {
    let overrides;
    try { overrides = { ...readOverrides(), ...validateOverrides(input) }; } catch (error) { error.status = 400; throw error; }
    for (const [key, value] of Object.entries(input || {})) if (value === null) delete overrides[key];
    store(overrides);
    return load().values;
  }
  function reset(keys) {
    const overrides = readOverrides();
    for (const key of keys) delete overrides[key];
    if (!Object.keys(overrides).length) { fs.rmSync(filename, { force: true }); cache = null; return load().values; }
    store(overrides);
    return load().values;
  }
  // Waarden zonder fout als het bestand onleesbaar is: dan gelden de omgeving en de standaard.
  function values() {
    try { return load().values; } catch { return { ...base.values }; }
  }
  return { values, describe, preview, save, reset, filename };
}

module.exports = { SCHEMA, FILENAME, fromEnvironment, validateOverrides, createSecuritySettings };
