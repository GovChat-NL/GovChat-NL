"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { workflowFunctionSource } = require("./workflow-function-source");
const { loadProjectContext } = require("./n8n-project-context");

const NAME = "Load Project Context";
const ID = "LoadProjectContext";
const FIELD = "govchat_project_prompt";
const LIBRECHAT_FIELD = "govchat_librechat_prompt";

/**
 * Inserts the project context loader before document extraction and appends its
 * output to the orchestrator system message. Idempotent. The node is inert for
 * turns without a project grant, which is every turn on the default v0.8.8 stack.
 */
function applyProjectContext(workflow) {
  const documents = workflow.nodes.find((node) => node.id === "ExtractDocumentContext");
  const agent = workflow.nodes.find((node) => node.id === "AIAgentOrchestrator");
  if (!documents) throw new Error("ExtractDocumentContext node not found");
  if (!agent) throw new Error("AIAgentOrchestrator node not found");

  const node = {
    id: ID, name: NAME, type: "n8n-nodes-base.code", typeVersion: 2,
    position: [documents.position[0] - 220, documents.position[1]],
    parameters: { jsCode: `return await (${workflowFunctionSource(loadProjectContext)})($json, $env);` },
  };
  const index = workflow.nodes.findIndex((item) => item.id === ID);
  if (index < 0) workflow.nodes.push(node); else workflow.nodes[index] = node;

  workflow.connections ||= {};
  for (const [source, outputs] of Object.entries(workflow.connections)) {
    if (source === NAME) continue;
    for (const branch of outputs.main || []) {
      for (const edge of branch) if (edge.node === documents.name) edge.node = NAME;
    }
  }
  workflow.connections[NAME] = { main: [[{ node: documents.name, type: "main", index: 0 }]] };

  const options = agent.parameters.options ||= {};
  const message = String(options.systemMessage || "");
  const field = (name) => `(typeof $json.${name} === 'string' ? $json.${name} : '')`;
  const rule = `${field(LIBRECHAT_FIELD)} + ${field(FIELD)}`;
  if (message.includes(field(FIELD)) && !message.includes(LIBRECHAT_FIELD)) {
    // Upgrade the earlier project-only wrapper in place.
    options.systemMessage = message.replace(`const rule = ${field(FIELD)};`, `const rule = ${rule};`);
  } else if (!message.includes(FIELD)) {
    options.systemMessage = message.startsWith("={{")
      ? `={{ (() => { const message = (${message.slice(3, -2).trim()}); const marker = message.match(/\\n\\[govchat-stream-id:[^\\]]+\\]$/); const rule = ${rule}; return marker ? message.slice(0, -marker[0].length) + rule + marker[0] : message + rule; })() }}`
      : `={{ ${JSON.stringify(message)} + ${rule} }}`;
  }
  // The internal (MCP) agent derives its parameters from the external agent.
  // Required lazily: internal-orchestrator-workflow also applies this module.
  return require("./internal-orchestrator-workflow").syncAgents(workflow);
}

if (require.main === module) {
  const filename = path.resolve(__dirname, "../agents/n8n/workflows/algemeen/orchestrator-litellm.json");
  const data = JSON.parse(fs.readFileSync(filename, "utf8"));
  applyProjectContext(Array.isArray(data) ? data[0] : data);
  fs.writeFileSync(filename, JSON.stringify(data, null, 2) + "\n");
}
module.exports = { applyProjectContext, NAME, ID, FIELD, LIBRECHAT_FIELD };
