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
});
const DESCRIPTION_OVERRIDES = Object.freeze({
  topdesk_knowledge_search_tool: "N8N_TOPDESK_TOOL_DESCRIPTION",
  govchat_manual_tool: "N8N_MANUAL_TOOL_DESCRIPTION",
});
const defaultDescriptions = new WeakMap();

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

function readManualPolicy(filename = process.env.N8N_MANUAL_POLICY_FILE || "/govchat-config/manual-config.json") {
  try {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.size > 1024) return false;
    const policy = JSON.parse(fs.readFileSync(filename, "utf8"));
    return policy.schemaVersion === 1 && policy.enabled === true && policy.agentEnabled === true && typeof policy.revision === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(policy.revision);
  } catch { return false; }
}

function readPolicy(filename = process.env.N8N_ORCHESTRATOR_POLICY_FILE || "/govchat-config/orchestrator-config.json") {
  try {
    const stat = fs.statSync(filename);
    if (!stat.isFile() || stat.size > 16384) return null;
    const config = JSON.parse(fs.readFileSync(filename, "utf8"));
    if (!config || !config.tools || Array.isArray(config.tools) ||
        Object.values(TOOL_KEYS).some((key) => typeof config.tools[key] !== "boolean") ||
        typeof config.default_timezone !== "string") return null;
    return config;
  } catch {
    return null;
  }
}

function selectTools(tools, policy = readPolicy(), env = process.env) {
  return tools.filter((tool) => {
    if (tool.name === "govchat_manual_tool") return readManualPolicy();
    if (tool.name === "mcp_hub") {
      return typeof tool.description === "string" && tool.description.startsWith("[GOVCHAT_MCP_AVAILABLE] ");
    }
    if (tool.name === "topdesk_knowledge_search_tool") {
      return typeof tool.description === "string" && tool.description.startsWith("[GOVCHAT_TOPDESK_AVAILABLE] ");
    }
    return !Object.hasOwn(TOOL_KEYS, tool.name) || policy?.tools?.[TOOL_KEYS[tool.name]] === true;
  }).map((tool) => overrideToolDescription(tool, env));
}

function guardTool(tool) {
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

module.exports = { TOOL_KEYS, DESCRIPTION_OVERRIDES, readPolicy, readManualPolicy, selectTools, guardTool };
