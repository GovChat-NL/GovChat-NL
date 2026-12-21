"use strict";

// Shared by the agent binding overlay and the unmodified n8n calculator implementation.
// Never derive enabled-state from an LLM argument or request body.
const fs = require("node:fs");
const TOOL_KEYS = Object.freeze({
  govchat_calculator_tool: "calculator",
  govchat_nos_news_tool: "nos_news",
  govchat_l1_news_tool: "l1_news",
  govchat_holidays_tool: "holidays",
  govchat_time_tool: "time",
  govchat_chart_tool: "chart",
  govchat_diagram_tool: "diagram",
  govchat_wetten_tool: "wetten",
  govchat_pdok_tool: "pdok",
  govchat_bekendmakingen_tool: "bekendmakingen",
  govchat_omgevingsloket_tool: "omgevingsloket",
  govchat_cbs_statline_tool: "cbs_statline",
  govchat_rechtspraak_tool: "rechtspraak",
  govchat_kvk_tool: "kvk",
  govchat_ruimtelijke_plannen_tool: "ruimtelijke_plannen",
  govchat_knmi_tool: "knmi",
  govchat_erfgoed_tool: "erfgoed",
  govchat_ted_tool: "ted",
  govchat_lokale_regelgeving_tool: "lokale_regelgeving",
  govchat_overheidsorganisaties_tool: "overheidsorganisaties",
  govchat_algoritmeregister_tool: "algoritmeregister",
  govchat_rdw_tool: "rdw",
});
// Later toegevoegde tools: een oudere gepubliceerde policy zonder dit veld blijft geldig
// voor de andere tools; de ontbrekende tool zelf staat dan uit.
const OPTIONAL_KEYS = Object.freeze(["chart", "diagram", "wetten", "pdok", "bekendmakingen", "omgevingsloket", "cbs_statline", "rechtspraak", "kvk", "ruimtelijke_plannen", "knmi", "erfgoed", "ted", "lokale_regelgeving", "overheidsorganisaties", "algoritmeregister", "rdw"]);
// Office document tools have their own published policy, so an older orchestrator
// policy file without them stays valid.
const OFFICE_TOOL_TYPES = Object.freeze({
  govchat_word_document_tool: "word",
  govchat_powerpoint_tool: "powerpoint",
  govchat_excel_tool: "excel",
});
// The dataset tool has its own published policy as well.
const DATASET_TOOL = "govchat_dataset_tool";
const DESCRIPTION_OVERRIDES = Object.freeze({
  topdesk_knowledge_search_tool: "N8N_TOPDESK_TOOL_DESCRIPTION",
  govchat_manual_tool: "N8N_MANUAL_TOOL_DESCRIPTION",
});
const defaultDescriptions = new WeakMap();
const guardedLibraryTools = new WeakMap();
// Same legacy-compatible tri-state contract as Admin manual-features. This overlay
// runs inside n8n without Admin dependencies; parity is regression-tested.
function resolveFeatureState(policy, key) {
  if (key !== "document_library" || !policy || typeof policy !== "object" || Array.isArray(policy)) return "unknown";
  if (policy.features === undefined) return "disabled";
  if (!policy.features || typeof policy.features !== "object" || Array.isArray(policy.features)) return "unknown";
  const value = policy.features[key];
  return value === undefined || value === false ? "disabled" : value === true ? "available" : "unknown";
}

function overrideToolDescription(tool, env = process.env) {
  const key = DESCRIPTION_OVERRIDES[tool.name];
  if (!key) return tool;
  if (!defaultDescriptions.has(tool)) defaultDescriptions.set(tool, tool.description);
  const original = defaultDescriptions.get(tool);
  const configured = env[key];
  if (configured !== undefined && (typeof configured !== "string" || configured.length > 16000)) {
    throw new Error(`Invalid tool description override: ${key}`);
  }
  const override = configured?.trim();
  // TOPdesk's prefix is a server-owned authorization marker, not editable prose.
  // Selection happens before this function, so an override cannot enable a tool.
  const marker = tool.name === "topdesk_knowledge_search_tool"
    ? String(original).match(/^\[GOVCHAT_TOPDESK_(?:AVAILABLE|UNAVAILABLE)\] /)?.[0] || ""
    : "";
  tool.description = override ? marker + override : original;
  return tool;
}

// Reads a small JSON policy file through one descriptor, so the size check and the
// read see the same file. With noFollow a symbolic link is refused (O_NOFOLLOW).
function readSmallJSON(filename, maxBytes, { noFollow = false } = {}) {
  let descriptor;
  try {
    descriptor = fs.openSync(filename, fs.constants.O_RDONLY | (noFollow ? fs.constants.O_NOFOLLOW : 0));
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return JSON.parse(fs.readFileSync(descriptor, "utf8"));
  } catch { return null; }
  finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
}

function readManualPolicy(filename = process.env.N8N_MANUAL_POLICY_FILE || "/govchat-config/manual-config.json") {
  try {
    const policy = readSmallJSON(filename, 1024, { noFollow: true });
    if (!policy) return false;
    return policy.schemaVersion === 1 && policy.enabled === true && policy.agentEnabled === true && typeof policy.revision === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(policy.revision);
  } catch { return false; }
}

function readOfficePolicy(filename = process.env.N8N_OFFICE_POLICY_FILE || "/govchat-config/office-config.json") {
  let descriptor;
  try {
    // One descriptor for the size check and the read, so the file cannot change in between.
    descriptor = fs.openSync(filename, "r");
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > 4096) return null;
    const policy = JSON.parse(fs.readFileSync(descriptor, "utf8"));
    return policy && policy.schemaVersion === 1 ? policy : null;
  } catch { return null; }
  finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
}
// Missing, unreadable or incomplete policy means the tool is not offered.
function officeToolEnabled(name, policy = readOfficePolicy()) {
  return policy?.[OFFICE_TOOL_TYPES[name]]?.enabled === true;
}

function readDatasetPolicy(filename = process.env.N8N_DATASET_POLICY_FILE || "/govchat-config/dataset-config.json") {
  let descriptor;
  try {
    descriptor = fs.openSync(filename, "r");
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > 1024) return null;
    const policy = JSON.parse(fs.readFileSync(descriptor, "utf8"));
    return policy && policy.schemaVersion === 1 ? policy : null;
  } catch { return null; }
  finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
}
// Missing, unreadable or incomplete policy means the tool is not offered.
function datasetToolEnabled(policy = readDatasetPolicy()) {
  return policy?.enabled === true;
}

function readPolicy(filename = process.env.N8N_ORCHESTRATOR_POLICY_FILE || "/govchat-config/orchestrator-config.json") {
  try {
    const config = readSmallJSON(filename, 16384);
    if (!config || !config.tools || Array.isArray(config.tools) ||
        Object.values(TOOL_KEYS).some((key) => typeof config.tools[key] !== "boolean" &&
          !(OPTIONAL_KEYS.includes(key) && config.tools[key] === undefined)) ||
        typeof config.default_timezone !== "string") return null;
    return config;
  } catch {
    return null;
  }
}

function imageToolEnabled(env = process.env) {
  return String(env.N8N_ENABLE_IMAGE_TOOL || "").trim().toLowerCase() === "true";
}

function selectTools(tools, policy = readPolicy(), env = process.env) {
  return tools.filter((tool) => {
    if (tool.name === "govchat_manual_tool") return readManualPolicy();
    // Staat afbeeldingen maken uit, dan ziet het model de tool niet. Anders kiest het
    // de tool voor elke beeldachtige vraag, ook over documenten, en antwoordt het alleen
    // met de melding dat afbeeldingen uitgeschakeld zijn.
    if (tool.name === "image_generation_tool") return imageToolEnabled(env);
    if (tool.name === "govchat_document_library_tool") return resolveFeatureState(policy, "document_library") === "available";
    if (Object.hasOwn(OFFICE_TOOL_TYPES, tool.name)) return officeToolEnabled(tool.name);
    if (tool.name === DATASET_TOOL) return datasetToolEnabled();
    if (tool.name === "mcp_hub") {
      return typeof tool.description === "string" && tool.description.startsWith("[GOVCHAT_MCP_AVAILABLE] ");
    }
    if (tool.name === "topdesk_knowledge_search_tool") {
      return typeof tool.description === "string" && tool.description.startsWith("[GOVCHAT_TOPDESK_AVAILABLE] ");
    }
    return !Object.hasOwn(TOOL_KEYS, tool.name) || policy?.tools?.[TOOL_KEYS[tool.name]] === true;
  }).map((tool) => {
    // Do not reconstruct SDK tools or mutate n8n logWrapper's dynamic _call.
    const selected = tool.name === "govchat_document_library_tool" && typeof tool._call === "function" ? guardTool(tool) : tool;
    return overrideToolDescription(selected, env);
  });
}

function guardTool(tool) {
  if (tool.name === "govchat_document_library_tool") {
    if (guardedLibraryTools.has(tool)) return guardedLibraryTools.get(tool);
    const methods = new Map();
    // n8n logWrapper resolves target._call dynamically. Reassigning that method
    // on its proxy would recurse. Guard public SDK entrypoints outside it, while
    // retaining prototype/schema/fields and the original receiver for execution.
    const guarded = new Proxy(tool, {
      get(target, key, receiver) {
        if (!["invoke", "call", "_call"].includes(key)) return Reflect.get(target, key, receiver);
        if (methods.has(key)) return methods.get(key);
        const original = Reflect.get(target, key, target);
        if (typeof original !== "function") return original;
        const method = async function (...args) {
          const state = resolveFeatureState(readPolicy(), "document_library");
          if (state !== "available") {
            const error = new Error("GovChat document library is disabled or unavailable");
            error.code = state === "disabled" ? "TOOL_DISABLED" : "CONFIG_UNAVAILABLE";
            throw error;
          }
          return original.apply(target, args);
        };
        methods.set(key, method);
        return method;
      },
    });
    guardedLibraryTools.set(tool, guarded);
    guardedLibraryTools.set(guarded, guarded);
    return guarded;
  }
  if (tool.name === "govchat_manual_tool") {
    const original = tool._call;
    tool._call = async function (...args) {
      if (!readManualPolicy()) {
        const error = new Error("GovChat manual is disabled or unavailable"); error.code = "MANUAL_UNAVAILABLE"; throw error;
      }
      return original.apply(this, args);
    };
    return tool;
  }
  if (!Object.hasOwn(TOOL_KEYS, tool.name)) return tool;
  const original = tool._call;
  // Patch before n8n's logWrapper builds its proxy. Covers invoke(), call() and
  // the engine's separately supplied calculator, not just model-visible tools.
  tool._call = async function (...args) {
    const policy = readPolicy();
    if (!policy || policy.tools[TOOL_KEYS[tool.name]] !== true) {
      const error = new Error(policy ? "GovChat utility tool is disabled" : "GovChat utility tool policy is unavailable");
      error.code = policy ? "TOOL_DISABLED" : "CONFIG_UNAVAILABLE";
      throw error;
    }
    return original.apply(this, args);
  };
  return tool;
}

module.exports = { TOOL_KEYS, OFFICE_TOOL_TYPES, DATASET_TOOL, imageToolEnabled, readOfficePolicy, officeToolEnabled, readDatasetPolicy, datasetToolEnabled, DESCRIPTION_OVERRIDES, resolveFeatureState, readPolicy, readManualPolicy, selectTools, guardTool };
