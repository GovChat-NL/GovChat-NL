"use strict";

// Model choice for the orchestrator (Luna / Terra / Sol).
// Precedence per field: admin override → environment → GovChat default.
// The three slot names are fixed: LibreChat modelSpecs and the bridge routes
// (bridge/models.json, ?model=<slot>) refer to them.
// Public metadata (labels, descriptions, visibility) is published for LibreChat;
// the LiteLLM model names stay private and are served to n8n only.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SLOTS = Object.freeze(["luna", "terra", "sol"]);
const PUBLIC_FILENAME = "orchestrator-models.json";
const PRIVATE_FILENAME = "orchestrator-models.json";
const DEFAULTS = Object.freeze({
  enabled: true,
  default: "luna",
  models: Object.freeze({
    luna: Object.freeze({ label: "Luna", description: "Snel en zuinig. Geschikt voor de meeste vragen.", litellm_model: "gpt-5.4", visible: true }),
    terra: Object.freeze({ label: "Terra", description: "Gebalanceerd. Voor langere teksten en meer samenhang.", litellm_model: "gpt-6.1-terra", visible: true }),
    sol: Object.freeze({ label: "Sol", description: "Het krachtigst. Voor complexe analyses; iets trager.", litellm_model: "gpt-6.2-sol", visible: true }),
  }),
});
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>]/u;
const PUBLIC_ITEM_KEYS = "description,label,name,visible";
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

function text(value, field, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max || UNSAFE_TEXT.test(value)) {
    throw new Error(`${field} moet niet-lege platte tekst zijn, maximaal ${max} tekens`);
  }
  return value.trim();
}
function modelId(value, field) {
  if (typeof value !== "string" || !MODEL_ID.test(value.trim())) {
    throw new Error(`${field} moet een LiteLLM-modelnaam zijn (letters, cijfers, . _ : / -; maximaal 128 tekens)`);
  }
  return value.trim();
}
function bool(value, field) {
  if (typeof value !== "boolean") throw new Error(`${field} moet true of false zijn`);
  return value;
}
function envBool(env, key, fallback) {
  const raw = env[key];
  if (raw === undefined || raw === "") return fallback;
  if (raw !== "true" && raw !== "false") throw new Error(`${key} moet true of false zijn`);
  return raw === "true";
}

/** Environment defaults on top of the GovChat defaults. Invalid environment values fail closed. */
function environmentDefaults(env = process.env) {
  const models = {};
  for (const slot of SLOTS) {
    const upper = slot.toUpperCase();
    const base = DEFAULTS.models[slot];
    models[slot] = {
      label: text(fromEnv(`GOVCHAT_MODEL_${upper}_LABEL`) ?? base.label, `GOVCHAT_MODEL_${upper}_LABEL`, 40),
      description: text(fromEnv(`GOVCHAT_MODEL_${upper}_DESCRIPTION`) ?? base.description, `GOVCHAT_MODEL_${upper}_DESCRIPTION`, 200),
      litellm_model: modelId(fromEnv(`N8N_ORCHESTRATOR_MODEL_${upper}`) ?? base.litellm_model, `N8N_ORCHESTRATOR_MODEL_${upper}`),
      visible: envBool(env, `GOVCHAT_MODEL_${upper}_VISIBLE`, base.visible),
    };
  }
  const config = {
    enabled: envBool(env, "GOVCHAT_MODEL_CHOICE_ENABLED", DEFAULTS.enabled),
    default: fromEnv("GOVCHAT_MODEL_DEFAULT") ?? DEFAULTS.default,
    models,
  };
  return validateConfig(config, "Omgevingsconfiguratie");
  function fromEnv(key) { return env[key] === undefined || env[key] === "" ? undefined : env[key]; }
}

/** Complete config: enabled, default slot and all three slots. */
function validateConfig(value, label = "Modelkeuze") {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} moet een object zijn`);
  const keys = Object.keys(value).sort().join();
  if (keys !== "default,enabled,models") throw new Error(`${label}: alleen enabled, default en models toegestaan`);
  if (!value.models || typeof value.models !== "object" || Array.isArray(value.models) ||
      Object.keys(value.models).sort().join() !== [...SLOTS].sort().join()) {
    throw new Error(`${label}: models moet precies ${SLOTS.join(", ")} bevatten`);
  }
  const models = {};
  for (const slot of SLOTS) {
    const item = value.models[slot];
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        Object.keys(item).sort().join() !== "description,label,litellm_model,visible") {
      throw new Error(`${label}: ${slot} moet label, description, litellm_model en visible bevatten`);
    }
    models[slot] = {
      label: text(item.label, `${slot}.label`, 40),
      description: text(item.description, `${slot}.description`, 200),
      litellm_model: modelId(item.litellm_model, `${slot}.litellm_model`),
      visible: bool(item.visible, `${slot}.visible`),
    };
  }
  if (!SLOTS.includes(value.default)) throw new Error(`${label}: default moet ${SLOTS.join(", ")} zijn`);
  if (!models[value.default].visible) throw new Error(`${label}: de standaardkeuze moet zichtbaar zijn`);
  return { enabled: bool(value.enabled, "enabled"), default: value.default, models };
}

/** Only what LibreChat may show. Never LiteLLM model names. */
function publicMetadata(config) {
  return {
    version: 1,
    enabled: config.enabled,
    default: config.default,
    models: SLOTS.map(name => ({ name, label: config.models[name].label,
      description: config.models[name].description, visible: config.models[name].visible })),
  };
}

function validatePublicMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== 1 ||
      Object.keys(value).sort().join() !== "default,enabled,models,version" || !Array.isArray(value.models) ||
      value.models.map(item => item?.name).join() !== SLOTS.join()) {
    throw new Error("Ongeldige publieke modelkeuzemetadata");
  }
  const config = validateConfig({ enabled: value.enabled, default: value.default, models: Object.fromEntries(value.models.map(item => {
    if (Object.keys(item).sort().join() !== PUBLIC_ITEM_KEYS) throw new Error("Ongeldige publieke modelkeuzemetadata");
    return [item.name, { label: item.label, description: item.description, visible: item.visible, litellm_model: "public" }];
  })) }, "Publieke modelkeuze");
  return publicMetadata(config);
}

/** The LiteLLM model n8n should use for a requested slot. Unknown, hidden or disabled → default slot. */
function resolveModel(config, requested) {
  const slot = String(requested || "").trim().toLowerCase();
  const chosen = config.enabled && SLOTS.includes(slot) && config.models[slot].visible ? slot : config.default;
  return { slot: chosen, litellm_model: config.models[chosen].litellm_model };
}

function createModelStore({ dataDir, publishDir, env = process.env }) {
  const directory = path.resolve(dataDir, "private");
  const publicDirectory = path.resolve(publishDir);
  if (directory === publicDirectory || directory.startsWith(publicDirectory + path.sep)) throw new Error("Overrideopslag mag niet publiek zijn");
  const filename = path.join(directory, PRIVATE_FILENAME);
  const publicFilename = path.join(publicDirectory, PUBLIC_FILENAME);
  function rejectSymlinks() {
    for (const target of [directory, filename, publicDirectory, publicFilename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Modelkeuzeopslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function atomicWrite(target, value, mode) {
    const temporary = path.join(path.dirname(target), `.models-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function read() {
    rejectSymlinks();
    const defaults = environmentDefaults(env);
    let config = defaults;
    let source = "environment";
    try {
      const stored = JSON.parse(fs.readFileSync(filename, "utf8"));
      if (!stored || stored.version !== 1 || Object.keys(stored).sort().join() !== "config,version") throw new Error();
      config = validateConfig(stored.config);
      source = "admin";
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error("Modelkeuze-override ongeldig of onleesbaar; herstel of reset vereist");
    }
    fs.mkdirSync(publicDirectory, { recursive: true });
    const metadata = publicMetadata(config);
    const serialized = JSON.stringify(metadata);
    let previous;
    try { previous = fs.readFileSync(publicFilename, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (previous !== serialized) atomicWrite(publicFilename, metadata, 0o644);
    return { ...config, source, defaults };
  }
  function save(value) {
    const config = validateConfig(value);
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    atomicWrite(filename, { version: 1, config }, 0o600);
    return read();
  }
  function reset() {
    environmentDefaults(env);
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    return read();
  }
  return { read, save, reset, filename, publicFilename };
}

module.exports = { SLOTS, DEFAULTS, PUBLIC_FILENAME, environmentDefaults, validateConfig, publicMetadata,
  validatePublicMetadata, resolveModel, createModelStore };
