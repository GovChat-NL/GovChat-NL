"use strict";
// Runs only inside the disposable n8n container. All credentials are synthetic.
const fs = require("node:fs");
const builder = require("/source/scripts/orchestrator-document-library-workflow");
const policy = require("/source/scripts/n8n-orchestrator-tool-policy");
fs.mkdirSync("/policy", { recursive: true });
fs.writeFileSync("/policy/orchestrator-config.json", JSON.stringify({
  tools: Object.fromEntries(Object.values(policy.TOOL_KEYS).map(key => [key, false])),
  features: { document_library: true }, default_timezone: "Europe/Amsterdam",
}));
const source = JSON.parse(fs.readFileSync("/source/agents/n8n/workflows/algemeen/orchestrator-litellm.json"))[0];
const agent = structuredClone(source.nodes.find(n => n.id === "AIAgentOrchestrator"));
agent.parameters.text = "Summarize the entire named synthetic-housing document: identify with catalog then read_full. For relevant partial evidence retain catalog/search/read. Never treat the ingestion synopsis as the entire text.";
agent.parameters.options.systemMessage = builder.RULE;
agent.parameters.options.enableStreaming = false;
const model = structuredClone(source.nodes.find(n => n.id === "ChatModelOrchestrator"));
model.parameters.options.baseURL = "http://synthetic:8081/v1";
model.parameters.model.value = "gpt-4o-mini";
model.parameters.responsesApiEnabled = false;
model.parameters.options.maxRetries = 0;
model.credentials.openAiApi = { id: "dl-runtime-model", name: "Synthetic runtime model" };
const tool = structuredClone(source.nodes.find(n => n.id === "ToolDocumentLibrary"));
const start = { id: "start", name: "Runtime Webhook", type: "n8n-nodes-base.webhook", typeVersion: 2,
  position: [0, 0], webhookId: "dl-runtime-agent", parameters: { httpMethod: "POST", path: "dl-runtime-agent", responseMode: "lastNode", options: {} } };
const workflow = { id: "dl-runtime-agent", name: "Disposable library runtime agent", active: true,
  nodes: [start, agent, model, tool], connections: {
    [start.name]: { main: [[{ node: agent.name, type: "main", index: 0 }]] },
    [model.name]: { ai_languageModel: [[{ node: agent.name, type: "ai_languageModel", index: 0 }]] },
    [tool.name]: { ai_tool: [[{ node: agent.name, type: "ai_tool", index: 0 }]] },
  }, settings: { executionOrder: "v1", saveDataSuccessExecution: "all", saveDataErrorExecution: "all" } };
// Import the latest checked-in exports, not their builder substitutes.
const retrieval = JSON.parse(fs.readFileSync("/source/agents/n8n/workflows/govchat-document-library.json"))[0];
const ingestion = JSON.parse(fs.readFileSync("/source/agents/n8n/workflows/govchat-document-library-ingestion.json"))[0];
fs.writeFileSync("/tmp/workflows.json", JSON.stringify([workflow, retrieval, ingestion]));
fs.writeFileSync("/tmp/credentials.json", JSON.stringify([{ id: "dl-runtime-model", name: "Synthetic runtime model", type: "openAiApi",
  data: { apiKey: "synthetic-agent-key", url: "http://synthetic:8081/v1" } }]));
