"use strict";

// Instellingen van de externe koppelingen. Omgevingsvariabelen geven de standaard; een waarde die in
// GovChat Admin → Orchestrator is opgeslagen, gaat voor. API-sleutels en bronadressen staan hier bewust
// niet bij: die komen alleen uit de omgeving. Zie docs/externe-koppelingen.md.

const SPEC = Object.freeze({
  rechtspraak: {
    label: "Rechtspraak",
    fields: {
      max_results: { type: "integer", min: 1, max: 25, default: 10, env: "RECHTSPRAAK_MAX_RESULTS" },
      default_months: { type: "integer", min: 1, max: 120, default: 24, env: "RECHTSPRAAK_DEFAULT_MONTHS" },
      max_text_chars: { type: "integer", min: 1000, max: 40000, default: 8000, env: "RECHTSPRAAK_MAX_TEXT_CHARS" },
    },
  },
  kvk: {
    label: "KVK",
    fields: {
      max_results: { type: "integer", min: 1, max: 25, default: 10, env: "KVK_MAX_RESULTS" },
    },
  },
  ruimtelijke_plannen: {
    label: "Ruimtelijke plannen",
    fields: {
      max_results: { type: "integer", min: 1, max: 25, default: 10, env: "RUIMTELIJKE_PLANNEN_MAX_RESULTS" },
      address_lookup: { type: "boolean", default: true, env: "RUIMTELIJKE_PLANNEN_ADDRESS_LOOKUP" },
    },
  },
  knmi: {
    label: "KNMI",
    fields: {
      default_station: { type: "string", pattern: /^[\p{L}\p{N} .'()-]{0,60}$/u, default: "", env: "KNMI_DEFAULT_STATION",
        hint: "een stationsnaam zoals Maastricht of De Bilt" },
      max_years: { type: "integer", min: 1, max: 40, default: 30, env: "KNMI_MAX_YEARS" },
    },
  },
  erfgoed: {
    label: "Erfgoed",
    fields: {
      max_results: { type: "integer", min: 1, max: 50, default: 20, env: "ERFGOED_MAX_RESULTS" },
      address_lookup: { type: "boolean", default: true, env: "ERFGOED_ADDRESS_LOOKUP" },
    },
  },
  ted: {
    label: "TED",
    fields: {
      max_results: { type: "integer", min: 1, max: 25, default: 10, env: "TED_MAX_RESULTS" },
      default_country: { type: "string", pattern: /^([A-Za-z]{3})?$/, default: "", env: "TED_DEFAULT_COUNTRY", upper: true,
        hint: "leeg of een landcode van drie letters, zoals NLD" },
    },
  },
});
const SOURCES = Object.freeze(Object.keys(SPEC));

function validateSource(source, input = {}, defaults) {
  const spec = SPEC[source];
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(`${spec.label} settings must be an object`);
  for (const key of Object.keys(input)) if (!Object.hasOwn(spec.fields, key)) throw new Error(`Unknown ${spec.label} setting: ${key}`);
  const result = {};
  for (const [key, field] of Object.entries(spec.fields)) {
    const value = Object.hasOwn(input, key) ? input[key] : defaults?.[key] ?? field.default;
    if (field.type === "integer") {
      if (!Number.isSafeInteger(value) || value < field.min || value > field.max) throw new Error(`${spec.label} ${key} must be an integer from ${field.min} to ${field.max}`);
      result[key] = value;
    } else if (field.type === "boolean") {
      if (typeof value !== "boolean") throw new Error(`${spec.label} ${key} must be boolean`);
      result[key] = value;
    } else {
      if (typeof value !== "string" || !field.pattern.test(value.trim())) throw new Error(`${spec.label} ${key} must be ${field.hint}`);
      result[key] = field.upper ? value.trim().toUpperCase() : value.trim();
    }
  }
  return result;
}

// Alle koppelingen tegelijk; ontbrekende bronnen en velden erven de standaard.
function validateKoppelingen(input = {}, defaults) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Koppelingen must be an object");
  for (const key of Object.keys(input)) if (!SOURCES.includes(key)) throw new Error(`Unknown koppeling: ${key}`);
  return Object.fromEntries(SOURCES.map((source) => [source, validateSource(source, input[source] === undefined ? {} : input[source], defaults?.[source])]));
}

function koppelingenEnvironment(env = process.env) {
  const input = {};
  for (const [source, spec] of Object.entries(SPEC)) {
    input[source] = {};
    for (const [key, field] of Object.entries(spec.fields)) {
      const raw = env[field.env];
      if (raw === undefined || raw === "") continue;
      if (field.type === "integer") input[source][key] = Number(String(raw).trim());
      else if (field.type === "boolean") {
        if (raw !== "true" && raw !== "false") throw new Error(`Invalid boolean default for ${field.env}`);
        input[source][key] = raw === "true";
      } else input[source][key] = String(raw);
    }
  }
  return validateKoppelingen(input);
}

function mergeKoppelingen(base = {}, input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Koppelingen must be an object");
  const result = { ...base };
  for (const [source, value] of Object.entries(input)) {
    if (!SOURCES.includes(source)) throw new Error(`Unknown koppeling: ${source}`);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${SPEC[source].label} settings must be an object`);
    result[source] = { ...(base[source] || {}), ...value };
  }
  return result;
}

module.exports = { KOPPELINGEN_SPEC: SPEC, KOPPELINGEN: SOURCES, validateKoppelingen, koppelingenEnvironment, mergeKoppelingen };
