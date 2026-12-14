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
  let descriptor;
  try {
    // O_NOFOLLOW refuses a symlink atomically (no separate check-then-read).
    descriptor = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    return validatePublicMetadata(JSON.parse(fs.readFileSync(descriptor, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Publieke modelkeuzemetadata ongeldig of onleesbaar");
    return null;
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

/** Apply labels, descriptions, visibility and default from the admin model choice to the orchestrator specs. */
function applyModels(list, models) {
  if (!models) return list;
  const bySlot = new Map(models.models.map(item => [item.name, item]));
  const show = item => models.enabled ? item.visible : item.name === models.default;
  return list.filter(spec => {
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
  if (config.modelSpecs?.list) {
    const list = applyModels(config.modelSpecs.list, models);
    // One orchestrator spec is "the assistant" and carries its public name. Several
    // orchestrator specs are a model choice (e.g. Luna/Terra/Sol): keep their own labels
    // in the selector.
    const orchestratorSpecs = list.filter(spec => spec.preset?.endpoint === ENDPOINT).length;
    // Either way the assistant answers under its public name (e.g. LAICA), never the model's.
    result.modelSpecs = { ...config.modelSpecs, list: list.map(spec =>
      spec.preset?.endpoint !== ENDPOINT ? spec : orchestratorSpecs === 1 ? { ...spec, label: name } :
        { ...spec, preset: { ...spec.preset, modelLabel: name } }) };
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

module.exports = { readName, readModels, applyModels, overlayAppConfig, overlayEndpoints, installNameOverlay };
