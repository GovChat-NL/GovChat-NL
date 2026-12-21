"use strict";

// Keuze "Auto" in de modelkiezer: per vraag kiest GovChat het lichtste model dat
// bij de vraag past (docs/orchestrator-model-choice.md).
//
// - Instellingen: beheerpaneel → omgevingsvariabelen → standaard (uit). De
//   voorrang geldt voor het hele blok, net als bij de modelkeuze zelf.
// - De indeling is een vaste, controleerbare set regels op kenmerken van het
//   gesprek (lengte, bijlagen, aantal beurten, signaalwoorden). n8n berekent
//   die kenmerken (auto-model-signals.js) en stuurt alleen getallen mee; de
//   tekst van het gesprek komt hier niet.
// - Binnen een gesprek schaalt Auto alleen op: een eerdere zware vraag blijft
//   meetellen, dus het model wisselt niet terug naar een lichter model.
// - Op schijf staan alleen tellingen per dag: hoe vaak Auto welk model koos.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { SLOTS } = require("./orchestrator-models");
const { dayKey } = require("./app-usage");

const AUTO = "auto";
const PRIVATE_FILENAME = "orchestrator-auto.json";
const PUBLIC_FILENAME = "orchestrator-auto.json";
const COUNTS_FILENAME = "orchestrator-auto-counts.json";
const DAY = 86_400_000;
const DEFAULTS = Object.freeze({
  enabled: false,
  default: false,
  label: "Auto",
  description: "Kiest per vraag het model dat past: licht voor korte vragen, zwaarder voor analyses.",
  models: SLOTS,
});
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>]/u;
const LEVELS = Object.freeze(["licht", "midden", "zwaar"]);
// Vaste grenzen van de indeling. Zie de tabel in docs/orchestrator-model-choice.md.
const RULES = Object.freeze({
  heavyChars: 6000,        // één bericht van de gebruiker van minstens zoveel tekens
  heavyTotalChars: 40000,  // het hele gesprek is minstens zo lang
  heavyAttachments: 2,     // minstens zoveel bijlagen in het gesprek
  mediumChars: 600,        // de laatste vraag is minstens zo lang
  mediumTurns: 8,          // minstens zoveel vragen in het gesprek
});

function text(value, field, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max || UNSAFE_TEXT.test(value)) {
    throw new Error(`${field} moet niet-lege platte tekst zijn, maximaal ${max} tekens`);
  }
  return value.trim();
}
function bool(value, field) {
  if (typeof value !== "boolean") throw new Error(`${field} moet true of false zijn`);
  return value;
}

function validateSettings(value, label = "Auto") {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} moet een object zijn`);
  if (Object.keys(value).sort().join() !== "default,description,enabled,label,models") {
    throw new Error(`${label}: alleen enabled, default, label, description en models toegestaan`);
  }
  if (!Array.isArray(value.models) || !value.models.length || value.models.some(slot => !SLOTS.includes(slot)) ||
      new Set(value.models).size !== value.models.length) {
    throw new Error(`${label}: models moet een of meer van ${SLOTS.join(", ")} bevatten, elk één keer`);
  }
  const enabled = bool(value.enabled, "enabled");
  const isDefault = bool(value.default, "default");
  if (isDefault && !enabled) throw new Error(`${label}: Auto kan alleen de standaardkeuze zijn als Auto aan staat`);
  return {
    enabled, default: isDefault, label: text(value.label, "label", 40), description: text(value.description, "description", 200),
    // Altijd van licht naar zwaar, ongeacht de volgorde waarin ze zijn opgegeven.
    models: SLOTS.filter(slot => value.models.includes(slot)),
  };
}

function environmentDefaults(env = process.env) {
  const from = key => (env[key] === undefined || env[key] === "" ? undefined : env[key]);
  const flag = (key, fallback) => {
    const raw = from(key);
    if (raw === undefined) return fallback;
    if (raw !== "true" && raw !== "false") throw new Error(`${key} moet true of false zijn`);
    return raw === "true";
  };
  const models = from("GOVCHAT_MODEL_AUTO_MODELS");
  return validateSettings({
    enabled: flag("GOVCHAT_MODEL_AUTO_ENABLED", DEFAULTS.enabled),
    default: flag("GOVCHAT_MODEL_AUTO_DEFAULT", DEFAULTS.default),
    label: from("GOVCHAT_MODEL_AUTO_LABEL") ?? DEFAULTS.label,
    description: from("GOVCHAT_MODEL_AUTO_DESCRIPTION") ?? DEFAULTS.description,
    models: models === undefined ? [...DEFAULTS.models] : models.split(",").map(item => item.trim().toLowerCase()).filter(Boolean),
  }, "Omgevingsconfiguratie Auto");
}

/** Wat LibreChat mag tonen. Staat Auto uit, dan alleen dat. */
function publicMetadata(settings) {
  if (!settings.enabled) return { version: 1, enabled: false };
  return { version: 1, enabled: true, default: settings.default, label: settings.label, description: settings.description };
}
function validatePublicMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== 1) throw new Error("Ongeldige publieke Auto-metadata");
  if (value.enabled === false && Object.keys(value).sort().join() === "enabled,version") return { version: 1, enabled: false };
  if (value.enabled !== true || Object.keys(value).sort().join() !== "default,description,enabled,label,version") throw new Error("Ongeldige publieke Auto-metadata");
  return { version: 1, enabled: true, default: bool(value.default, "default"), label: text(value.label, "label", 40), description: text(value.description, "description", 200) };
}

// --- Indeling ---

const count = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.min(Math.floor(Number(value)), 100_000_000) : 0);
const flag = value => value === true || value === "true" || value === "1" || value === 1;

/** Maakt van wat n8n meestuurt (query of object) een veilig stel getallen. Onbekende velden vallen weg. */
function normalizeSignals(input) {
  const source = input && typeof input === "object" ? input : {};
  return {
    turns: count(source.turns), chars: count(source.chars), maxChars: count(source.maxChars), totalChars: count(source.totalChars),
    attachments: count(source.attachments), images: count(source.images), heavy: count(source.heavy), medium: count(source.medium),
    lastHeavy: flag(source.lastHeavy), lastMedium: flag(source.lastMedium),
  };
}

/** Niveau 0 (licht), 1 (midden) of 2 (zwaar), met de regel die de doorslag gaf. */
function classify(input) {
  const s = normalizeSignals(input);
  if (s.heavy > 0) return { level: 2, reason: s.lastHeavy ? "vraag om analyse of afweging" : "eerder in dit gesprek een analyse gevraagd" };
  if (s.maxChars >= RULES.heavyChars) return { level: 2, reason: "lange tekst in een bericht" };
  if (s.attachments >= RULES.heavyAttachments) return { level: 2, reason: "meerdere bijlagen" };
  if (s.totalChars >= RULES.heavyTotalChars) return { level: 2, reason: "lang gesprek" };
  if (s.medium > 0) return { level: 1, reason: s.lastMedium ? "vraag om tekst te schrijven of te bewerken" : "eerder in dit gesprek tekst geschreven of bewerkt" };
  if (s.chars >= RULES.mediumChars) return { level: 1, reason: "langere vraag" };
  if (s.attachments > 0 || s.images > 0) return { level: 1, reason: "bijlage of afbeelding" };
  if (s.turns >= RULES.mediumTurns) return { level: 1, reason: "gesprek met veel vragen" };
  return { level: 0, reason: "korte, eenvoudige vraag" };
}

/**
 * Het model voor een verzoek met keuze Auto. Alleen zichtbare modellen die de
 * beheerder voor Auto toestaat; blijft er geen over, dan de standaardkeuze.
 */
function chooseSlot(config, settings, signals) {
  const allowed = settings.models.filter(slot => config.models[slot]?.visible);
  const { level, reason } = classify(signals);
  if (!allowed.length) return { slot: config.default, level, reason: "geen toegestaan model zichtbaar; standaardkeuze" };
  return { slot: allowed[Math.floor(level * (allowed.length - 1) / 2)], level, reason };
}

// --- Opslag ---

function createAutoModelStore({ dataDir, publishDir, env = process.env, now = () => Date.now(), saveDelayMs = 30_000, logger = console }) {
  const directory = path.resolve(dataDir, "private");
  const publicDirectory = path.resolve(publishDir);
  if (directory === publicDirectory || directory.startsWith(publicDirectory + path.sep)) throw new Error("Overrideopslag mag niet publiek zijn");
  const filename = path.join(directory, PRIVATE_FILENAME);
  const publicFilename = path.join(publicDirectory, PUBLIC_FILENAME);
  const countsFilename = path.join(directory, COUNTS_FILENAME);
  let counts = null, timer = null;

  function rejectSymlinks() {
    for (const target of [directory, filename, publicDirectory, publicFilename, countsFilename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Auto-opslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function atomicWrite(target, value, mode) {
    const temporary = path.join(path.dirname(target), `.auto-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function read() {
    rejectSymlinks();
    const defaults = environmentDefaults(env);
    let settings = defaults, source = "environment";
    try {
      const stored = JSON.parse(fs.readFileSync(filename, "utf8"));
      if (!stored || stored.version !== 1 || Object.keys(stored).sort().join() !== "settings,version") throw new Error();
      settings = validateSettings(stored.settings);
      source = "admin";
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error("Auto-override ongeldig of onleesbaar; herstel of reset vereist");
    }
    fs.mkdirSync(publicDirectory, { recursive: true });
    const serialized = JSON.stringify(publicMetadata(settings));
    let previous;
    try { previous = fs.readFileSync(publicFilename, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (previous !== serialized) atomicWrite(publicFilename, publicMetadata(settings), 0o644);
    return { ...settings, source, defaults };
  }
  function save(value) {
    const settings = validateSettings(value);
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    atomicWrite(filename, { version: 1, settings }, 0o600);
    return read();
  }
  function reset() {
    environmentDefaults(env);
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    return read();
  }

  function loadCounts() {
    if (counts) return counts;
    try {
      const stored = JSON.parse(fs.readFileSync(countsFilename, { encoding: "utf8", flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (stored?.version === 1 && stored.days && typeof stored.days === "object") { counts = stored; return counts; }
    } catch { /* nieuw of onleesbaar */ }
    counts = { version: 1, days: {} };
    return counts;
  }
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!counts) return;
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      atomicWrite(countsFilename, counts, 0o600);
    } catch (error) { logger.error?.(`[auto] Kon tellingen niet bewaren: ${error.code || error.message}`); }
  }
  /** Telt één keuze van Auto. Alleen de dag, het gekozen model en het niveau. */
  function record({ slot, level }) {
    if (!SLOTS.includes(slot) || ![0, 1, 2].includes(level)) return;
    const days = loadCounts().days;
    const cell = (days[dayKey(now())] ||= { slots: {}, levels: [0, 0, 0] });
    cell.slots[slot] = (cell.slots[slot] || 0) + 1;
    cell.levels[level] += 1;
    const cutoff = dayKey(now() - 400 * DAY);
    for (const day of Object.keys(days)) if (day < cutoff) delete days[day];
    if (!timer) { timer = setTimeout(flush, saveDelayMs); timer.unref?.(); }
  }
  /** Hoe vaak Auto welk model koos in de laatste `days` dagen. */
  function summary({ days = 30 } = {}) {
    const all = loadCounts().days;
    const slots = Object.fromEntries(SLOTS.map(slot => [slot, 0]));
    const levels = [0, 0, 0];
    for (let index = 0; index < days; index++) {
      const cell = all[dayKey(now() - index * DAY)];
      if (!cell) continue;
      for (const slot of SLOTS) slots[slot] += cell.slots?.[slot] || 0;
      cell.levels?.forEach((value, level) => { if (level < 3) levels[level] += value || 0; });
    }
    return { days, total: Object.values(slots).reduce((sum, value) => sum + value, 0), slots, levels: LEVELS.map((name, level) => ({ name, count: levels[level] })) };
  }
  return { read, save, reset, record, summary, flush, filename, publicFilename, countsFilename };
}

// Welk model Auto voor het laatste antwoord in een gesprek koos, zodat de chat dat onder het
// antwoord kan tonen. Alleen in het geheugen en kort: het gespreksnummer van LibreChat, de
// keuze en het tijdstip. Geen gebruiker, geen tekst, niets op schijf.
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function createAutoChoiceMemory({ now = () => Date.now(), ttlMs = 12 * 3_600_000, max = 5000 } = {}) {
  const choices = new Map();
  function remember(chat, slot) {
    if (typeof chat !== "string" || !CHAT_ID.test(chat) || !SLOTS.includes(slot)) return false;
    const key = chat.toLowerCase();
    choices.delete(key);
    choices.set(key, { slot, at: now() });
    // Oudste eerst: een Map onthoudt de volgorde van invoegen.
    for (const [id, entry] of choices) {
      if (choices.size <= max && now() - entry.at <= ttlMs) break;
      choices.delete(id);
    }
    return true;
  }
  function get(chat) {
    if (typeof chat !== "string" || !CHAT_ID.test(chat)) return null;
    const entry = choices.get(chat.toLowerCase());
    if (!entry) return null;
    if (now() - entry.at > ttlMs) { choices.delete(chat.toLowerCase()); return null; }
    return { ...entry };
  }
  return { remember, get, size: () => choices.size };
}

module.exports = { AUTO, CHAT_ID, createAutoChoiceMemory, DEFAULTS, RULES, LEVELS, PUBLIC_FILENAME, PRIVATE_FILENAME, COUNTS_FILENAME, validateSettings, environmentDefaults,
  publicMetadata, validatePublicMetadata, normalizeSignals, classify, chooseSlot, createAutoModelStore };
