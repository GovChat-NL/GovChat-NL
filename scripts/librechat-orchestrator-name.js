"use strict";

const fs = require("node:fs");
const Module = require("node:module");
const { validateMetadata, validateName, DEFAULT_DISPLAY_NAME } = require("./orchestrator-name");
const { validatePublicMetadata } = require("./orchestrator-models");
const ENDPOINT = "govchat-orchestrator";

function readName({ filename = process.env.GOVCHAT_ORCHESTRATOR_NAME_FILE || "/app/govchat-public/orchestrator-name.json", env = process.env } = {}) {
  try {
    if (fs.lstatSync(filename).isSymbolicLink()) throw new Error("Symlink geweigerd");
    return validateMetadata(JSON.parse(fs.readFileSync(filename, "utf8"))).display_name;
  } catch (error) {
    // Optional admin-overlay profile absent: use env/default. Corrupt metadata fails closed.
    if (error.code !== "ENOENT") throw new Error("Publieke orkestratornaammetadata ongeldig of onleesbaar");
    return env.N8N_ORCHESTRATOR_DISPLAY_NAME ? validateName(env.N8N_ORCHESTRATOR_DISPLAY_NAME) : DEFAULT_DISPLAY_NAME;
  }
}

/** Published model choice from GovChat Admin, or null (absent → librechat.yaml as-is). */
function readModels({ filename = process.env.GOVCHAT_ORCHESTRATOR_MODELS_FILE || "/app/govchat-public/orchestrator-models.json" } = {}) {
  try {
    // O_NOFOLLOW refuses a symlink atomically (no separate check-then-read); read-only, never creates.
    const raw = fs.readFileSync(filename, { encoding: "utf8", flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
    return validatePublicMetadata(JSON.parse(raw));
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Publieke modelkeuzemetadata ongeldig of onleesbaar");
    return null;
  }
}

/**
 * Orchestrator specs for every published slot, so the choice also appears when the
 * LibreChat YAML in use has no (or not all) Luna/Terra/Sol specs. YAML specs win.
 */
function ensureModelSpecs(list, models) {
  if (!models) return list;
  const present = new Set(list.filter(spec => spec.preset?.endpoint === ENDPOINT).map(spec => spec.preset?.model));
  const missing = models.models.filter(item => !present.has(item.name)).map(item => ({
    name: item.name, label: item.label, description: item.description, iconURL: "/assets/logo.svg",
    order: models.models.indexOf(item) + 1, preset: { endpoint: ENDPOINT, model: item.name },
  }));
  return [...list, ...missing];
}

/** Apply labels, descriptions, visibility and default from the admin model choice to the orchestrator specs. */
function applyModels(list, models) {
  if (!models) return list;
  const bySlot = new Map(models.models.map(item => [item.name, item]));
  const show = item => models.enabled ? item.visible : item.name === models.default;
  return ensureModelSpecs(list, models).filter(spec => {
    const item = spec.preset?.endpoint === ENDPOINT && bySlot.get(spec.preset?.model);
    return !item || show(item);
  }).map(spec => {
    const item = spec.preset?.endpoint === ENDPOINT && bySlot.get(spec.preset?.model);
    return item ? { ...spec, label: item.label, description: item.description, default: item.name === models.default } : spec;
  });
}

function overlayAppConfig(config, name, models = null) {
  if (!config || typeof config !== "object") return config;
  const result = { ...config };
  if (Array.isArray(config.endpoints?.custom)) {
    result.endpoints = { ...config.endpoints, custom: config.endpoints.custom.map(endpoint =>
      endpoint.name === ENDPOINT ? { ...endpoint, modelDisplayLabel: name } : endpoint) };
  }
  const source = config.modelSpecs?.list || (models ? [] : null);
  if (source) {
    const list = applyModels(source, models);
    // One orchestrator spec is "the assistant" and carries its public name. Several
    // orchestrator specs are a model choice (e.g. Luna/Terra/Sol): keep their own labels
    // in the selector.
    const orchestratorSpecs = list.filter(spec => spec.preset?.endpoint === ENDPOINT).length;
    // Either way the assistant answers under its public name (e.g. LAICA), never the model's.
    result.modelSpecs = { ...config.modelSpecs, ...(models ? { prioritize: true } : {}), list: list.map(spec =>
      spec.preset?.endpoint !== ENDPOINT ? spec : orchestratorSpecs === 1 ? { ...spec, label: name } :
        { ...spec, preset: { ...spec.preset, modelLabel: name } }) };
  }
  if (models) {
    // Published model choice: everything runs through the orchestrator, so the selector
    // shows only these specs, never technical endpoints, "My Agents" or app endpoints.
    result.interfaceConfig = { ...config.interfaceConfig, modelSelect: false };
  }
  return result;
}

function overlayEndpoints(config, name) {
  if (!config?.[ENDPOINT]) return config;
  return { ...config, [ENDPOINT]: { ...config[ENDPOINT], modelDisplayLabel: name } };
}

function installNameOverlay() {
  const original = Module._load;
  const wrapped = new WeakSet();
  const targets = new Map([
    ["/app/api/server/services/Config/app.js", ["getAppConfig", (config, name) => overlayAppConfig(config, name, readModels())]],
    ["/app/api/server/services/Config/getEndpointsConfig.js", ["getEndpointsConfig", overlayEndpoints]],
  ]);
  Module._load = function loadWithName(request, parent, isMain) {
    const exports = original.apply(this, arguments);
    const target = targets.get(Module._resolveFilename(request, parent, isMain));
    if (target && exports && !wrapped.has(exports)) {
      const [key, overlay] = target;
      if (typeof exports[key] !== "function") throw new Error("LibreChat-naamoverlay niet compatibel met configuratie-API");
      const fn = exports[key];
      exports[key] = async function () { return overlay(await fn.apply(this, arguments), readName()); };
      wrapped.add(exports);
    }
    return exports;
  };
}

module.exports = { readName, readModels, ensureModelSpecs, applyModels, overlayAppConfig, overlayEndpoints, installNameOverlay };
