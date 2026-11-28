"use strict";
const fs = require("node:fs");

// Configuration applicability only; this is not a provider-health probe or an
// authorization grant for the underlying documents/knowledge articles.
function configuredFeatures({ filename, topdesk = false, image = false }) {
  const result = { image };
  try {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2000000) return result;
    const data = JSON.parse(fs.readFileSync(filename, "utf8")), workflow = Array.isArray(data) ? data[0] : data;
    if (workflow?.active !== true || workflow.isArchived === true || !Array.isArray(workflow.nodes)) return result;
    const connected = id => workflow.nodes.some(node => node.id === id && node.disabled !== true &&
      workflow.connections?.[node.name]?.ai_tool?.some(group => group.some(edge => edge.type === "ai_tool")));
    result.openbesluitvorming = connected("ToolOpenBesluitvormingSearch");
    result.topdesk = topdesk === true && connected("ToolTopdeskKnowledgeSearch");
  } catch { /* invalid/unknown configured source stays hidden */ }
  return result;
}
module.exports = { configuredFeatures };
