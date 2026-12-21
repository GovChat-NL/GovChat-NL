"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const TOOL_NAMES = Object.freeze(["calculator", "nos_news", "l1_news", "holidays", "time", "chart", "diagram", "wetten", "pdok", "bekendmakingen", "omgevingsloket", "cbs_statline", "rechtspraak", "kvk", "ruimtelijke_plannen", "knmi", "erfgoed", "ted", "lokale_regelgeving", "overheidsorganisaties", "algoritmeregister", "rdw"]);
// Nieuwe functionaliteiten staan na installatie uit (CONTRIBUTING.md, eis 4); aanzetten is een bewuste keuze.
const TOOLS_DEFAULT_OFF = Object.freeze(["wetten", "pdok", "bekendmakingen", "omgevingsloket", "cbs_statline", "rechtspraak", "kvk", "ruimtelijke_plannen", "knmi", "erfgoed", "ted", "lokale_regelgeving", "overheidsorganisaties", "algoritmeregister", "rdw"]);
const OMGEVINGSLOKET_MAX_RESULTS = Object.freeze({ min: 5, max: 50, default: 15 });

// Omgevingsloket: omgevingsvariabelen geven de standaard, het beheerpaneel wint. De API-sleutel staat hier
// bewust niet bij: die komt alleen uit de omgeving (OMGEVINGSLOKET_API_KEY).
function validateOmgevingsloket(input = {}, defaults) {
  object(input, "Omgevingsloket");
  const allowed = ["default_authority", "max_results", "include_legacy_plans", "address_lookup"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) throw new Error(`Unknown Omgevingsloket setting: ${key}`);
  const value = (key, fallback) => Object.hasOwn(input, key) ? input[key] : defaults?.[key] ?? fallback;
  const authority = value("default_authority", "");
  if (typeof authority !== "string" || (authority.trim() && !/^[A-Za-z]{2,4}\d{2,5}$/.test(authority.trim()))) {
    throw new Error("Omgevingsloket default_authority must be empty or an organisation code such as pv31, gm0935 or ws0665");
  }
  const maxResults = value("max_results", OMGEVINGSLOKET_MAX_RESULTS.default);
  if (!Number.isSafeInteger(maxResults) || maxResults < OMGEVINGSLOKET_MAX_RESULTS.min || maxResults > OMGEVINGSLOKET_MAX_RESULTS.max) {
    throw new Error(`Omgevingsloket max_results must be an integer from ${OMGEVINGSLOKET_MAX_RESULTS.min} to ${OMGEVINGSLOKET_MAX_RESULTS.max}`);
  }
  const legacy = value("include_legacy_plans", true);
  if (typeof legacy !== "boolean") throw new Error("Omgevingsloket include_legacy_plans must be boolean");
  const addressLookup = value("address_lookup", true);
  if (typeof addressLookup !== "boolean") throw new Error("Omgevingsloket address_lookup must be boolean");
  return { default_authority: authority.trim().toLowerCase(), max_results: maxResults, include_legacy_plans: legacy, address_lookup: addressLookup };
}

function omgevingsloketEnvironment(env) {
  const input = {};
  const set = (name) => env[name] !== undefined && env[name] !== "";
  const boolean = (name) => {
    if (env[name] !== "true" && env[name] !== "false") throw new Error(`Invalid boolean default for ${name}`);
    return env[name] === "true";
  };
  if (set("OMGEVINGSLOKET_DEFAULT_AUTHORITY")) input.default_authority = String(env.OMGEVINGSLOKET_DEFAULT_AUTHORITY);
  if (set("OMGEVINGSLOKET_MAX_RESULTS")) input.max_results = Number(env.OMGEVINGSLOKET_MAX_RESULTS);
  if (set("OMGEVINGSLOKET_INCLUDE_LEGACY_PLANS")) input.include_legacy_plans = boolean("OMGEVINGSLOKET_INCLUDE_LEGACY_PLANS");
  if (set("OMGEVINGSLOKET_ADDRESS_LOOKUP")) input.address_lookup = boolean("OMGEVINGSLOKET_ADDRESS_LOOKUP");
  return validateOmgevingsloket(input);
}

const CBS_STATLINE_LANGUAGES = Object.freeze(["nl", "en"]);
const CBS_STATLINE_MAX_ROWS = Object.freeze({ min: 10, max: 1000, default: 200 });

// CBS StatLine: omgevingsvariabelen geven de standaard, het beheerpaneel wint.
function validateCbsStatline(input = {}, defaults) {
  object(input, "CBS StatLine");
  const allowed = ["default_region", "languages", "sync_time", "max_rows", "semantic_search"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) throw new Error(`Unknown CBS StatLine setting: ${key}`);
  const value = (key, fallback) => Object.hasOwn(input, key) ? input[key] : defaults?.[key] ?? fallback;
  const region = value("default_region", "");
  if (typeof region !== "string" || (region.trim() && !/^[A-Za-z]{2}[0-9A-Za-z]{2,8}$/.test(region.trim()))) {
    throw new Error("CBS StatLine default_region must be empty or a CBS region code such as PV31 or GM0935");
  }
  const languages = value("languages", ["nl"]);
  if (!Array.isArray(languages) || !languages.length || languages.some((language) => !CBS_STATLINE_LANGUAGES.includes(language))) {
    throw new Error("CBS StatLine languages must be a non-empty list of nl and en");
  }
  const syncTime = value("sync_time", "03:00");
  if (typeof syncTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(syncTime)) throw new Error("CBS StatLine sync_time must be HH:MM");
  const maxRows = value("max_rows", CBS_STATLINE_MAX_ROWS.default);
  if (!Number.isSafeInteger(maxRows) || maxRows < CBS_STATLINE_MAX_ROWS.min || maxRows > CBS_STATLINE_MAX_ROWS.max) {
    throw new Error(`CBS StatLine max_rows must be an integer from ${CBS_STATLINE_MAX_ROWS.min} to ${CBS_STATLINE_MAX_ROWS.max}`);
  }
  const semantic = value("semantic_search", true);
  if (typeof semantic !== "boolean") throw new Error("CBS StatLine semantic_search must be boolean");
  return { default_region: region.trim().toUpperCase(), languages: CBS_STATLINE_LANGUAGES.filter((language) => languages.includes(language)),
    sync_time: syncTime, max_rows: maxRows, semantic_search: semantic };
}

function cbsStatlineEnvironment(env) {
  const input = {};
  const set = (name) => env[name] !== undefined && env[name] !== "";
  if (set("CBS_STATLINE_DEFAULT_REGION")) input.default_region = String(env.CBS_STATLINE_DEFAULT_REGION);
  if (set("CBS_STATLINE_LANGUAGES")) input.languages = String(env.CBS_STATLINE_LANGUAGES).split(",").map((language) => language.trim().toLowerCase()).filter(Boolean);
  if (set("CBS_STATLINE_SYNC_TIME")) input.sync_time = String(env.CBS_STATLINE_SYNC_TIME).trim();
  if (set("CBS_STATLINE_MAX_ROWS")) input.max_rows = Number(env.CBS_STATLINE_MAX_ROWS);
  if (set("CBS_STATLINE_SEMANTIC_SEARCH")) {
    if (env.CBS_STATLINE_SEMANTIC_SEARCH !== "true" && env.CBS_STATLINE_SEMANTIC_SEARCH !== "false") throw new Error("Invalid boolean default for CBS_STATLINE_SEMANTIC_SEARCH");
    input.semantic_search = env.CBS_STATLINE_SEMANTIC_SEARCH === "true";
  }
  return validateCbsStatline(input);
}
const { FEATURE_DEFAULTS } = require("./manual-features");
const { validateBekendmakingen, bekendmakingenDefaults } = require("./utility-bekendmakingen");
const { validateLokaleRegelgeving, lokaleRegelgevingDefaults } = require("./lokale-regelgeving-settings");
const { validateKoppelingen, koppelingenEnvironment, mergeKoppelingen } = require("./koppelingen-config");
function validateFeatures(input = {}) {
  object(input, "Features");
  const result = { ...FEATURE_DEFAULTS };
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(FEATURE_DEFAULTS, key)) throw new Error(`Unknown feature: ${key}`);
    if (typeof value !== "boolean") throw new Error(`Feature ${key} must be boolean`);
    result[key] = value;
  }
  return result;
}
const DOCUMENT_LIMITS = Object.freeze({
  max_bytes: { env: "N8N_DOCUMENT_MAX_BYTES", default: 10485760, max: 20971520 },
  max_chars: { env: "N8N_DOCUMENT_MAX_CHARS", default: 1000000, max: 4000000 },
  max_count: { env: "N8N_DOCUMENT_MAX_COUNT", default: 10, max: 50 },
  timeout_ms: { env: "N8N_DOCUMENT_TIMEOUT_MS", default: 60000, max: 120000 },
});

// Maximum aantal modelrondes van de orkestrator per chatbericht (n8n AI Agent maxIterations).
// De laatste ronde is het eindantwoord; er blijven dus max_steps - 1 toolrondes over.
const MAX_STEPS = Object.freeze({ env: "N8N_ORCHESTRATOR_MAX_STEPS", default: 12, min: 2, max: 30 });

function validateMaxSteps(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < MAX_STEPS.min || value > MAX_STEPS.max) {
    throw new Error(`max_steps must be an integer from ${MAX_STEPS.min} to ${MAX_STEPS.max}`);
  }
  return value;
}

function validateDocumentLimits(input = {}, defaults) {
  object(input, "Document limits");
  const result = {};
  for (const key of Object.keys(input)) if (!Object.hasOwn(DOCUMENT_LIMITS, key)) throw new Error(`Unknown document limit: ${key}`);
  for (const [key, spec] of Object.entries(DOCUMENT_LIMITS)) {
    const value = Object.hasOwn(input, key) ? input[key] : defaults?.[key] ?? spec.default;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > spec.max) {
      throw new Error(`Document ${key} must be an integer from 1 to ${spec.max}`);
    }
    result[key] = value;
  }
  return result;
}

function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value;
}

function validateTimezone(value) {
  if (typeof value !== "string" || !value || value.length > 100 || /^[+-]/.test(value)) {
    throw new Error("Invalid IANA timezone");
  }
  try { new Intl.DateTimeFormat("nl-NL", { timeZone: value }).format(); }
  catch { throw new Error("Invalid IANA timezone"); }
  return value;
}

function environmentDefaults(env = process.env) {
  const tools = {};
  for (const tool of TOOL_NAMES) {
    const raw = env[`N8N_ORCHESTRATOR_ENABLE_${tool.toUpperCase()}`];
    if (raw !== undefined && raw !== "true" && raw !== "false") throw new Error(`Invalid boolean default for ${tool}`);
    tools[tool] = raw === undefined ? !TOOLS_DEFAULT_OFF.includes(tool) : raw === "true";
  }
  const index = env.N8N_ORCHESTRATOR_ENABLE_WETTEN_INDEX;
  if (index !== undefined && index !== "true" && index !== "false") throw new Error("Invalid boolean default for wetten_index");
  return {
    image_data_url_max_chars: Math.max(50000, parseInt(env.N8N_ORCHESTRATOR_IMAGE_DATA_URL_MAX_CHARS, 10) || 450000),
    image_max_resolution_px: Math.max(512, parseInt(env.N8N_ORCHESTRATOR_IMAGE_MAX_RESOLUTION_PX, 10) || 1568),
    tools,
    // Zoeken op betekenis in de wettenindex (actie discover van de wettentool); staat standaard uit.
    wetten_index: index === "true",
    features: { ...FEATURE_DEFAULTS },
    default_timezone: validateTimezone(env.N8N_ORCHESTRATOR_DEFAULT_TIMEZONE ?? "Europe/Amsterdam"),
    omgevingsloket: omgevingsloketEnvironment(env),
    max_steps: validateMaxSteps(env[MAX_STEPS.env] === undefined || String(env[MAX_STEPS.env]).trim() === ""
      ? MAX_STEPS.default : Number(String(env[MAX_STEPS.env]).trim())),
    cbs_statline: cbsStatlineEnvironment(env),
    documents: validateDocumentLimits(Object.fromEntries(Object.entries(DOCUMENT_LIMITS).map(([key, spec]) =>
      [key, env[spec.env] === undefined || env[spec.env] === "" ? spec.default : Number(env[spec.env])]))),
    bekendmakingen: bekendmakingenDefaults(env),
    lokale_regelgeving: lokaleRegelgevingDefaults(env),
    // Externe koppelingen (Rechtspraak, KVK, Ruimtelijke plannen, KNMI, Erfgoed, TED); het beheerpaneel wint.
    koppelingen: koppelingenEnvironment(env),
  };
}

// Missing legacy fields inherit environment defaults. Invalid stored policy does not enable tools.
function normalizeConfig(stored = {}, defaults = environmentDefaults()) {
  object(stored, "Config");
  const result = { ...defaults, tools: { ...defaults.tools },
    features: validateFeatures(stored.features === undefined ? {} : stored.features),
    documents: validateDocumentLimits(stored.documents === undefined ? {} : stored.documents, defaults.documents),
    omgevingsloket: validateOmgevingsloket(stored.omgevingsloket === undefined ? {} : stored.omgevingsloket, defaults.omgevingsloket),
    // Ontbrekende velden erven de omgevingsstandaard; een opgeslagen waarde uit het beheerpaneel wint.
    bekendmakingen: validateBekendmakingen(stored.bekendmakingen === undefined ? {} : stored.bekendmakingen, defaults.bekendmakingen),
    lokale_regelgeving: validateLokaleRegelgeving(stored.lokale_regelgeving === undefined ? {} : stored.lokale_regelgeving, defaults.lokale_regelgeving),
    cbs_statline: validateCbsStatline(stored.cbs_statline === undefined ? {} : stored.cbs_statline, defaults.cbs_statline),
    koppelingen: validateKoppelingen(stored.koppelingen === undefined ? {} : stored.koppelingen, defaults.koppelingen) };
  for (const [key, minimum] of [["image_data_url_max_chars", 50000], ["image_max_resolution_px", 512]]) {
    if (stored[key] !== undefined) result[key] = Math.max(minimum, parseInt(String(stored[key]), 10) || defaults[key]);
  }
  if (stored.tools !== undefined) {
    object(stored.tools, "Tools");
    for (const [key, value] of Object.entries(stored.tools)) {
      if (!TOOL_NAMES.includes(key)) throw new Error(`Unknown tool: ${key}`);
      if (typeof value !== "boolean") throw new Error(`Tool ${key} must be boolean`);
      result.tools[key] = value;
    }
  }
  if (stored.default_timezone !== undefined) result.default_timezone = validateTimezone(stored.default_timezone);
  if (stored.max_steps !== undefined) result.max_steps = validateMaxSteps(stored.max_steps);
  if (stored.wetten_index !== undefined) {
    if (typeof stored.wetten_index !== "boolean") throw new Error("wetten_index must be boolean");
    result.wetten_index = stored.wetten_index;
  }
  return result;
}

function mergeConfig(input, current, defaults = environmentDefaults()) {
  object(input, "Config");
  const allowed = ["tools", "features", "default_timezone", "image_data_url_max_chars", "image_max_resolution_px", "documents", "max_steps", "wetten_index", "bekendmakingen", "omgevingsloket", "cbs_statline", "koppelingen", "lokale_regelgeving"];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) throw new Error(`Unknown config field: ${key}`);
  const base = normalizeConfig(current, defaults);
  if (input.tools !== undefined) object(input.tools, "Tools");
  if (input.documents !== undefined) object(input.documents, "Document limits");
  if (input.omgevingsloket !== undefined) object(input.omgevingsloket, "Omgevingsloket");
  if (input.features !== undefined) object(input.features, "Features");
  if (input.cbs_statline !== undefined) object(input.cbs_statline, "CBS StatLine");
  if (input.bekendmakingen !== undefined) object(input.bekendmakingen, "Bekendmakingen settings");
  if (input.lokale_regelgeving !== undefined) object(input.lokale_regelgeving, "Lokale regelgeving settings");
  return normalizeConfig({ ...base, ...input, tools: { ...base.tools, ...(input.tools || {}) },
    features: { ...base.features, ...(input.features || {}) },
    documents: { ...base.documents, ...(input.documents || {}) },
    omgevingsloket: { ...base.omgevingsloket, ...(input.omgevingsloket || {}) },
    bekendmakingen: { ...base.bekendmakingen, ...(input.bekendmakingen || {}) },
    lokale_regelgeving: { ...base.lokale_regelgeving, ...(input.lokale_regelgeving || {}) },
    cbs_statline: { ...base.cbs_statline, ...(input.cbs_statline || {}) },
    koppelingen: mergeKoppelingen(base.koppelingen, input.koppelingen === undefined ? {} : input.koppelingen) }, defaults);
}

function atomicWriteJSON(directory, filename, value) {
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, filename);
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o644, flag: "wx" });
    fs.renameSync(temporary, target);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

module.exports = { TOOL_NAMES, TOOLS_DEFAULT_OFF, OMGEVINGSLOKET_MAX_RESULTS, validateOmgevingsloket, CBS_STATLINE_MAX_ROWS, validateCbsStatline, DOCUMENT_LIMITS, MAX_STEPS, validateMaxSteps, validateDocumentLimits, validateTimezone, environmentDefaults, normalizeConfig, mergeConfig, atomicWriteJSON };
