"use strict";
const fs = require("node:fs");

const FEATURE_DEFAULTS = Object.freeze({ document_library: false });
// An absent legacy feature toggle is disabled; malformed/missing policy is unknown.
// This is configuration state, never a user/document authorization grant.
function resolveFeatureState(policy, key) {
  if (!Object.hasOwn(FEATURE_DEFAULTS, key) || !policy || typeof policy !== "object" || Array.isArray(policy)) return "unknown";
  if (policy.features === undefined) return "disabled";
  if (!policy.features || typeof policy.features !== "object" || Array.isArray(policy.features)) return "unknown";
  const value = policy.features[key];
  return value === undefined || value === false ? "disabled" : value === true ? "available" : "unknown";
}

// Configuration applicability only; this is not a provider-health probe or an
// authorization grant for the underlying documents/knowledge articles.
function configuredFeatures({ filename, topdesk, image, transcript, policy = {} } = {}) {
  const { CATALOG } = require("./manual-tools");
  const result = { transcript: transcript === true, image: false, toolAvailability: Object.fromEntries(CATALOG.filter(tool => tool.nodeId).map(tool => [tool.key, "unknown"])) };
  if (image === false) result.toolAvailability.image = "disabled";
  if (topdesk === false) result.toolAvailability.topdesk = "disabled";
  const libraryState = resolveFeatureState(policy, "document_library");
  result.document_library = false;
  result.toolAvailability.document_library = libraryState === "available" ? "unknown" : libraryState;
  try {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2000000) return result;
    const text = fs.readFileSync(filename, "utf8");
    if (Buffer.byteLength(text) > 2000000) return result;
    const data = JSON.parse(text), workflow = Array.isArray(data) && data.length === 1 ? data[0] : Array.isArray(data) ? null : data;
    const object = value => value && typeof value === "object" && !Array.isArray(value);
    if (!object(workflow) || typeof workflow.active !== "boolean" || (workflow.isArchived !== undefined && typeof workflow.isArchived !== "boolean") || !Array.isArray(workflow.nodes) || !object(workflow.connections)) return result;
    if (workflow.nodes.some(node => !object(node) || typeof node.id !== "string" || typeof node.name !== "string" || (node.disabled !== undefined && typeof node.disabled !== "boolean")) || new Set(workflow.nodes.map(node => node.id)).size !== workflow.nodes.length || new Set(workflow.nodes.map(node => node.name)).size !== workflow.nodes.length) return result;
    const agents = workflow.nodes.filter(node => ["AIAgentOrchestrator", "AIAgentAuthorizedMcp", "AIAgentInternal"].includes(node.id) && node.disabled !== true);
    const active = workflow.active && workflow.isArchived !== true;
    for (const tool of CATALOG.filter(tool => tool.nodeId)) {
      const node = workflow.nodes.find(node => node.id === tool.nodeId);
      let state = "disabled";
      if (tool.key === "document_library" && libraryState !== "available") continue;
      if (active && node && node.disabled !== true) {
        const groups = workflow.connections[node.name]?.ai_tool;
        if (groups !== undefined && (!Array.isArray(groups) || groups.some(group => !Array.isArray(group) || group.some(edge => !object(edge) || edge.type !== "ai_tool" || typeof edge.node !== "string")))) state = "unknown";
        else state = groups?.some(group => group.some(edge => agents.some(agent => agent.name === edge.node))) ? "available" : "disabled";
        if (tool.key === "document_library" && (node.type !== "@n8n/n8n-nodes-langchain.toolWorkflow" || node.parameters?.source !== "database" || node.parameters?.workflowId?.value !== "govchat-document-library")) state = "disabled";
      }
      const optIn = tool.key === "image" ? image : tool.key === "topdesk" ? topdesk : true;
      result.toolAvailability[tool.key] = optIn === false ? "disabled" : state === "available" && optIn !== true ? "unknown" : state;
    }
    result.image = result.toolAvailability.image === "available";
    result.openbesluitvorming = result.toolAvailability.openbesluitvorming === "available";
    result.topdesk = result.toolAvailability.topdesk === "available";
    result.document_library = result.toolAvailability.document_library === "available";
  } catch { /* invalid/unknown configured source stays hidden */ }
  return result;
}
module.exports = { FEATURE_DEFAULTS, resolveFeatureState, configuredFeatures };
