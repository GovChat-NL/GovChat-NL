"use strict";
// Run explicitly inside the pinned n8n image: no SDK replacement or dependency download.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const sdk = require("node:module").createRequire(process.env.GOVCHAT_N8N_SDK_PACKAGE || "/usr/local/lib/node_modules/n8n/node_modules/@n8n/n8n-nodes-langchain/package.json");
const { DynamicStructuredTool } = sdk("@langchain/core/tools");
const { z } = sdk("zod");
const { logWrapper } = sdk("@n8n/ai-utilities");
const policy = require("../../scripts/n8n-orchestrator-tool-policy");
test("installed n8n SDK invoke/call preserve schema, prototype, this and execution-time library policy", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "library-sdk-guard-"));
  const old = process.env.N8N_ORCHESTRATOR_POLICY_FILE;
  process.env.N8N_ORCHESTRATOR_POLICY_FILE = path.join(root, "policy.json");
  t.after(() => { if (old === undefined) delete process.env.N8N_ORCHESTRATOR_POLICY_FILE; else process.env.N8N_ORCHESTRATOR_POLICY_FILE = old; fs.rmSync(root, { recursive: true, force: true }); });
  const config = { tools: Object.fromEntries(Object.values(policy.TOOL_KEYS).map(k => [k, true])), default_timezone: "UTC", features: { document_library: true } };
  const save = () => fs.writeFileSync(process.env.N8N_ORCHESTRATOR_POLICY_FILE, JSON.stringify(config)); save();
  let calls = 0;
  const schema = z.object({ action: z.literal("catalog") });
  const tool = new DynamicStructuredTool({ name: "govchat_document_library_tool", description: "Library", schema, func: async value => { calls++; return JSON.stringify(value); } });
  const prototype = Object.getPrototypeOf(tool);
  const wrapped = logWrapper(tool, {
    getNode: () => ({ name: tool.name, id: "ToolDocumentLibrary" }),
    addInputData: () => ({}), addOutputData: () => {}, logNodeOutput: () => {},
    logAiEvent: () => {}, logger: { debug: () => {} },
  });
  const agentFile = "/usr/local/lib/node_modules/n8n/node_modules/@n8n/n8n-nodes-langchain/dist/nodes/agents/Agent/agents/ToolsAgent/V3/helpers/createAgentSequence.js";
  const source = fs.readFileSync(agentFile, "utf8");
  assert.match(source, /govchatPolicy\.selectTools/);
  const Module = require("node:module");
  const compiled = new Module(agentFile, module); compiled.filename = agentFile;
  compiled.paths = Module._nodeModulePaths(path.dirname(agentFile));
  compiled._compile(source + "\nexports.testGetAllTools = getAllTools;", agentFile);
  const getAllTools = compiled.exports.testGetAllTools;
  const selected = getAllTools({}, [wrapped]);
  const guarded = selected[0]; assert.equal(Object.getPrototypeOf(guarded), prototype); assert.equal(guarded.schema, schema); assert.ok(guarded instanceof DynamicStructuredTool);
  const original = tool._call; assert.equal(getAllTools({ metadata: { tools: [wrapped] } }, [])[0], guarded); assert.equal(getAllTools({}, [guarded])[0], guarded); assert.equal(tool._call, original);
  assert.equal(await guarded.invoke({ action: "catalog" }), '{"action":"catalog"}');
  await assert.rejects(guarded.invoke({ action: "delete" })); assert.equal(calls, 1);
  config.features.document_library = false; save();
  for (const method of ["invoke", "call", "_call"]) await assert.rejects(guarded[method]({ action: "catalog" }), { code: "TOOL_DISABLED" });
  fs.writeFileSync(process.env.N8N_ORCHESTRATOR_POLICY_FILE, "corrupt");
  await assert.rejects(guarded.invoke({ action: "catalog" }), { code: "CONFIG_UNAVAILABLE" });
  assert.equal(calls, 1);
});
