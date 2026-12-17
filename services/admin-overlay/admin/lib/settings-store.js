'use strict';
// Gedeelde opslag voor instellingen met een vast schema. Voorrang zoals overal
// in het beheerpaneel: waarde uit het paneel → omgevingsvariabele → standaard.
// Het paneel bewaart alleen afwijkingen, in ${DATA_DIR}/private/<bestand>
// (versie 1, rechten 0600).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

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
const choice = (options) => value => {
  const text = String(value).trim();
  if (!options.includes(text)) throw new Error(`moet een van deze zijn: ${options.join(', ')}`);
  return text;
};

function fromEnvironment(schema, env = process.env) {
  const values = {}, sources = {};
  for (const row of schema) {
    const raw = env[row.env];
    if (raw === undefined || String(raw).trim() === '') { values[row.key] = row.fallback; sources[row.key] = 'default'; continue; }
    try { values[row.key] = row.parse(String(raw).trim()); } catch (e) { throw new Error(`Ongeldige ${row.env}: ${e.message}`); }
    sources[row.key] = 'environment';
  }
  return { values, sources };
}

function validateOverrides(schema, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Instellingen moeten een object zijn');
  const byKey = new Map(schema.map(row => [row.key, row]));
  const overrides = {};
  for (const [key, value] of Object.entries(input)) {
    const row = byKey.get(key);
    if (!row) throw new Error(`Onbekende instelling: ${key}`);
    if (value === null) continue;
    try { overrides[key] = row.parse(value); } catch (e) { throw new Error(`${row.label}: ${e.message}`); }
  }
  return overrides;
}

function createSettingsStore({ schema, dataDir, filename, env = process.env, unreadable = 'Opgeslagen instellingen zijn ongeldig of onleesbaar; herstel of reset vereist' }) {
  const byKey = new Map(schema.map(row => [row.key, row]));
  const directory = path.resolve(dataDir, 'private');
  const file = path.join(directory, filename);
  const base = fromEnvironment(schema, env);
  let cache = null;
  function readOverrides() {
    try {
      const stored = JSON.parse(fs.readFileSync(file, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(schema, stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error(unreadable);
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
  function describe(keys = schema.map(row => row.key)) {
    const state = load();
    return keys.map(key => byKey.get(key)).filter(Boolean).map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] }));
  }
  /** Geeft de waarden terug zoals ze na opslaan zouden zijn, zonder te schrijven. */
  function preview(input) {
    const merged = { ...readOverrides(), ...validateOverrides(schema, input) };
    for (const [key, value] of Object.entries(input || {})) if (value === null) delete merged[key];
    return { ...base.values, ...merged };
  }
  function store(overrides) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${filename}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, overrides }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, file);
    } finally { fs.rmSync(temporary, { force: true }); cache = null; }
  }
  function save(input) {
    let overrides;
    try { overrides = { ...readOverrides(), ...validateOverrides(schema, input) }; } catch (error) { error.status = 400; throw error; }
    for (const [key, value] of Object.entries(input || {})) if (value === null) delete overrides[key];
    store(overrides);
    return load().values;
  }
  function reset(keys = schema.map(row => row.key)) {
    const overrides = readOverrides();
    for (const key of keys) delete overrides[key];
    if (!Object.keys(overrides).length) { fs.rmSync(file, { force: true }); cache = null; return load().values; }
    store(overrides);
    return load().values;
  }
  // Waarden zonder fout als het bestand onleesbaar is: dan gelden de omgeving en de standaard.
  function values() {
    try { return load().values; } catch { return { ...base.values }; }
  }
  return { values, describe, preview, save, reset, filename: file };
}

module.exports = { boolean, integer, choice, fromEnvironment, validateOverrides, createSettingsStore };
