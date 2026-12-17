"use strict";
// Tijdelijke opslag van tabellen (datasets) per gebruiker. Een tool zet een tabel
// hier neer en geeft het model alleen een verwijzing (dataset_id), de kolommen en
// een paar voorbeeldrijen. Andere tools lezen de volledige tabel hier weer uit,
// zodat het model de cijfers niet hoeft over te typen. Instellingen: standaard uit
// de omgeving, een keuze van de beheerder gaat voor.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { atomicWriteJSON } = require("./orchestrator-config");

const TTL_HOURS = Object.freeze({ min: 1, max: 168, default: 24, env: "GOVCHAT_DATASETS_TTL_HOURS" });
const MAX_ROWS = Object.freeze({ min: 100, max: 20000, default: 5000, env: "GOVCHAT_DATASETS_MAX_ROWS" });
const ENABLED_ENV = "GOVCHAT_DATASETS_ENABLED";
const LIMITS = Object.freeze({ columns: 30, name: 80, unit: 40, title: 200, cell: 500, source: 300, bytes: 8 * 1024 * 1024, perUser: 50, preview: 5 });
const COLUMN_TYPES = Object.freeze(["tekst", "getal"]);
const SOURCE_FIELDS = Object.freeze(["titel", "url", "tabel_id", "gewijzigd", "licentie"]);
const USER_ID = /^[A-Za-z0-9_-]{8,64}$/;
const DATASET_ID = /^ds_[a-f0-9]{20}$/;
const CONFIG_FILE = "dataset-config.json";

class DatasetError extends Error {
  constructor(code, message, status = 400, details) { super(message); this.code = code; this.status = status; this.details = details; }
}
const invalid = (message) => new DatasetError("INVALID_INPUT", message);
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// Stuurtekens horen niet in een tabel; een regeleinde wordt een spatie.
const clean = (value) => String(value).replace(/[\r\n\t]+/g, " ").replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, "").trim();

function integerSetting(env, spec) {
  const raw = env[spec.env];
  if (raw === undefined || raw === "") return { value: spec.default, source: "default" };
  if (!/^\d{1,6}$/.test(raw) || Number(raw) < spec.min || Number(raw) > spec.max) {
    throw new Error(`${spec.env} moet een geheel getal van ${spec.min} tot ${spec.max} zijn`);
  }
  return { value: Number(raw), source: "env" };
}

function environmentDefaults(env = process.env) {
  const enabled = env[ENABLED_ENV];
  if (enabled !== undefined && enabled !== "" && enabled !== "true" && enabled !== "false") throw new Error(`${ENABLED_ENV} moet true of false zijn`);
  const ttl = integerSetting(env, TTL_HOURS);
  const rows = integerSetting(env, MAX_ROWS);
  return {
    values: { enabled: enabled === undefined || enabled === "" ? true : enabled === "true", ttl_hours: ttl.value, max_rows: rows.value },
    sources: { enabled: enabled ? "env" : "default", ttl_hours: ttl.source, max_rows: rows.source },
  };
}

// De opgeslagen keuze bevat alleen wat een beheerder heeft ingesteld; de rest volgt de omgeving.
function validateOverride(input) {
  if (!isObject(input)) throw invalid("Instellingen moeten een object zijn");
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "enabled" && typeof value === "boolean") result.enabled = value;
    else if (key === "ttl_hours" && Number.isSafeInteger(value) && value >= TTL_HOURS.min && value <= TTL_HOURS.max) result.ttl_hours = value;
    else if (key === "max_rows" && Number.isSafeInteger(value) && value >= MAX_ROWS.min && value <= MAX_ROWS.max) result.max_rows = value;
    else if (key === "ttl_hours") throw invalid(`Bewaartermijn moet een geheel aantal uren van ${TTL_HOURS.min} tot ${TTL_HOURS.max} zijn`);
    else if (key === "max_rows") throw invalid(`Het maximum aantal rijen moet een geheel getal van ${MAX_ROWS.min} tot ${MAX_ROWS.max} zijn`);
    else throw invalid(`Ongeldige instelling: ${String(key).slice(0, 40)}`);
  }
  return result;
}

function text(value, label, max, { optional = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (optional) return undefined;
    throw invalid(`${label} is verplicht`);
  }
  if (typeof value !== "string" && typeof value !== "number") throw invalid(`${label} moet tekst zijn`);
  const result = clean(value);
  if (!result) { if (optional) return undefined; throw invalid(`${label} is verplicht`); }
  if (result.length > max) throw invalid(`${label} is langer dan ${max} tekens`);
  return result;
}

function validateSource(input) {
  if (input === undefined || input === null || input === "") return undefined;
  if (typeof input === "string") return { titel: text(input, "bron", LIMITS.source) };
  if (!isObject(input)) throw invalid("bron moet tekst of een object zijn");
  const result = {};
  for (const field of SOURCE_FIELDS) {
    const value = text(input[field], `bron.${field}`, LIMITS.source, { optional: true });
    if (value !== undefined) result[field] = value;
  }
  // Alleen een gewone weblink mag als bron worden getoond.
  if (result.url && !/^https?:\/\/[^\s<>"]+$/i.test(result.url)) delete result.url;
  return Object.keys(result).length ? result : undefined;
}

/** Controleert en normaliseert een tabel. Een kolom zonder type krijgt het type van zijn waarden. */
function validateTable(input, maxRows = MAX_ROWS.default) {
  if (!isObject(input)) throw invalid("De dataset moet een JSON-object zijn");
  const titel = text(input.titel, "titel", LIMITS.title);
  if (!Array.isArray(input.kolommen) || !input.kolommen.length) throw invalid("kolommen moet een lijst met minstens één kolom zijn");
  if (input.kolommen.length > LIMITS.columns) throw invalid(`Maximaal ${LIMITS.columns} kolommen`);
  const kolommen = input.kolommen.map((column, index) => {
    const source = typeof column === "string" ? { naam: column } : column;
    if (!isObject(source)) throw invalid(`kolommen[${index}] moet een naam of een object zijn`);
    const result = { naam: text(source.naam, `kolommen[${index}].naam`, LIMITS.name) };
    if (source.type !== undefined && source.type !== null && source.type !== "") {
      if (!COLUMN_TYPES.includes(source.type)) throw invalid(`kolommen[${index}].type moet tekst of getal zijn`);
      result.type = source.type;
    }
    const unit = text(source.eenheid, `kolommen[${index}].eenheid`, LIMITS.unit, { optional: true });
    if (unit !== undefined) result.eenheid = unit;
    return result;
  });
  const names = kolommen.map((column) => column.naam.toLowerCase());
  if (new Set(names).size !== names.length) throw invalid("kolommen bevat dubbele namen");
  if (!Array.isArray(input.rijen) || !input.rijen.length) throw invalid("rijen moet een lijst met minstens één rij zijn");
  if (input.rijen.length > maxRows) {
    throw new DatasetError("TOO_MANY_ROWS", `Een dataset heeft maximaal ${maxRows} rijen. Beperk de selectie, bijvoorbeeld tot minder perioden of regio's.`, 413);
  }
  const numeric = kolommen.map(() => true);
  const rijen = input.rijen.map((row, r) => {
    if (!Array.isArray(row) || row.length !== kolommen.length) throw invalid(`rijen[${r}] moet een lijst met ${kolommen.length} waarden zijn`);
    return row.map((value, c) => {
      if (value === null || value === undefined || value === "") return null;
      if (typeof value === "number") {
        if (!Number.isFinite(value)) throw invalid(`rijen[${r}][${c}] is geen geldig getal`);
        if (kolommen[c].type === "tekst") return String(value);
        return value;
      }
      if (typeof value === "boolean") { numeric[c] = false; return value ? "ja" : "nee"; }
      if (typeof value !== "string") throw invalid(`rijen[${r}][${c}] moet tekst, een getal of leeg zijn`);
      const cell = clean(value);
      if (cell.length > LIMITS.cell) throw invalid(`rijen[${r}][${c}] is langer dan ${LIMITS.cell} tekens`);
      if (kolommen[c].type === "getal") {
        // Een getal dat als tekst is aangeleverd wordt alleen omgezet als dat ondubbelzinnig is.
        if (/^-?\d+(\.\d+)?$/.test(cell) && !/^-?0\d/.test(cell)) return Number(cell);
        throw invalid(`rijen[${r}][${c}] hoort een getal te zijn in kolom "${kolommen[c].naam}"`);
      }
      numeric[c] = false;
      return cell || null;
    });
  });
  kolommen.forEach((column, c) => { if (!column.type) column.type = numeric[c] && rijen.some((row) => row[c] !== null) ? "getal" : "tekst"; });
  // Een afgeleide tekstkolom bevat geen losse getallen meer.
  kolommen.forEach((column, c) => { if (column.type === "tekst") for (const row of rijen) if (typeof row[c] === "number") row[c] = String(row[c]); });
  const result = { titel, kolommen, rijen };
  const bron = validateSource(input.bron);
  if (bron) result.bron = bron;
  return result;
}

/** Wat het model van een dataset te zien krijgt: de verwijzing, de vorm en een paar rijen. */
function describe(dataset, previewRows = LIMITS.preview) {
  return {
    dataset_id: dataset.id, titel: dataset.titel, kolommen: dataset.kolommen, aantal_rijen: dataset.rijen.length,
    ...(dataset.bron ? { bron: dataset.bron } : {}),
    voorbeeld: dataset.rijen.slice(0, previewRows),
    verloopt: new Date(dataset.expires_at).toISOString(),
  };
}

function createDatasetStore({ dataDir, publishDir, env = process.env, now = () => Date.now() }) {
  const root = path.join(dataDir, "datasets");

  function readOverride() {
    const file = path.join(dataDir, CONFIG_FILE);
    if (!fs.existsSync(file)) return {};
    return validateOverride(JSON.parse(fs.readFileSync(file, "utf8")));
  }
  function settings() {
    const defaults = environmentDefaults(env);
    const override = readOverride();
    const values = { ...defaults.values, ...override };
    return { ...values, sources: Object.fromEntries(Object.keys(values).map((key) => [key, override[key] === undefined ? defaults.sources[key] : "admin"])) };
  }
  // n8n leest dit om te bepalen of de tool wordt aangeboden. Er staat niets vertrouwelijks in.
  function publish() {
    const current = settings();
    atomicWriteJSON(publishDir, CONFIG_FILE, { schemaVersion: 1, enabled: current.enabled });
    return current;
  }
  function saveSettings(input) {
    atomicWriteJSON(dataDir, CONFIG_FILE, { ...readOverride(), ...validateOverride(input) });
    return publish();
  }
  function resetSettings() {
    fs.rmSync(path.join(dataDir, CONFIG_FILE), { force: true });
    return publish();
  }

  function userDir(userId) {
    if (typeof userId !== "string" || !USER_ID.test(userId)) throw new DatasetError("USER_REQUIRED", "Gebruikerscontext ontbreekt");
    return path.join(root, userId);
  }
  function load(file) {
    try {
      const dataset = JSON.parse(fs.readFileSync(file, "utf8"));
      return dataset && DATASET_ID.test(dataset.id) && Number.isFinite(dataset.expires_at) ? dataset : null;
    } catch { return null; }
  }
  // Verlopen en onleesbare bestanden van één gebruiker gaan weg; de rest komt terug, nieuwste eerst.
  function sweepUser(dir) {
    if (!fs.existsSync(dir)) return [];
    const kept = [];
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      const dataset = name.endsWith(".json") ? load(file) : null;
      if (!dataset || dataset.expires_at <= now()) fs.rmSync(file, { force: true });
      else kept.push({ file, dataset });
    }
    return kept.sort((a, b) => b.dataset.created_at - a.dataset.created_at);
  }

  function save(userId, table) {
    const current = settings();
    const dir = userDir(userId);
    const validated = validateTable(table, current.max_rows);
    const created = now();
    const dataset = { id: `ds_${crypto.randomBytes(10).toString("hex")}`, ...validated, created_at: created, expires_at: created + current.ttl_hours * 3600_000 };
    const serialized = JSON.stringify(dataset);
    if (Buffer.byteLength(serialized, "utf8") > LIMITS.bytes) throw new DatasetError("TOO_LARGE", "De dataset is te groot om op te slaan. Beperk de selectie.", 413);
    // De oudste datasets maken plaats als een gebruiker over het maximum gaat.
    for (const old of sweepUser(dir).slice(LIMITS.perUser - 1)) fs.rmSync(old.file, { force: true });
    // Alleen de dienst zelf mag de bestanden lezen; schrijven gaat via een tijdelijk bestand.
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, `${dataset.id}.json`);
    const temporary = `${target}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, serialized, { encoding: "utf8", mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    return dataset;
  }
  function read(userId, id) {
    const dir = userDir(userId);
    const missing = new DatasetError("DATASET_NOT_FOUND", "Deze dataset bestaat niet (meer) of is van een andere gebruiker. Haal de gegevens opnieuw op.", 404);
    if (typeof id !== "string" || !DATASET_ID.test(id)) throw missing;
    const file = path.join(dir, `${id}.json`);
    const dataset = fs.existsSync(file) ? load(file) : null;
    if (!dataset || dataset.id !== id) throw missing;
    if (dataset.expires_at <= now()) { fs.rmSync(file, { force: true }); throw missing; }
    return dataset;
  }
  const list = (userId) => sweepUser(userDir(userId)).map((entry) => entry.dataset);
  function cleanup() {
    if (!fs.existsSync(root)) return;
    for (const name of fs.readdirSync(root)) {
      const dir = path.join(root, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      if (!sweepUser(dir).length) fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // AVG-verzoeken (docs/avg-verzoeken.md): tellen, exporteren en verwijderen per gebruiker.
  const validUser = (userId) => typeof userId === "string" && USER_ID.test(userId);
  function privacyCount(userId) { return validUser(userId) ? sweepUser(userDir(userId)).length : 0; }
  function privacyExport(userId) {
    if (!validUser(userId)) return [];
    return sweepUser(userDir(userId)).map(({ dataset }) => ({ name: `${dataset.id}.json`, data: JSON.stringify(dataset, null, 2) }));
  }
  function privacyRemove(userId) {
    if (!validUser(userId)) return 0;
    const count = sweepUser(userDir(userId)).length;
    fs.rmSync(userDir(userId), { recursive: true, force: true });
    return count;
  }

  return { settings, publish, saveSettings, resetSettings, save, read, list, cleanup, privacyCount, privacyExport, privacyRemove };
}

module.exports = { DatasetError, TTL_HOURS, MAX_ROWS, ENABLED_ENV, LIMITS, COLUMN_TYPES, CONFIG_FILE, DATASET_ID, environmentDefaults, validateOverride, validateTable, describe, createDatasetStore };
