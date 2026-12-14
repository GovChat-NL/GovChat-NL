"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { selectTools, guardTool } = require("../../scripts/n8n-orchestrator-tool-policy");
const marker = "[GOVCHAT_TOPDESK_AVAILABLE] ";
const topdesk = () => ({ name: "topdesk_knowledge_search_tool", description: marker + "Default TOPdesk" });
const manual = () => ({ name: "govchat_manual_tool", description: "Default manual", _call: async () => "source" });

function manualPolicy(t, enabled = true) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tool-description-"));
  const filename = path.join(directory, "manual.json");
  const old = process.env.N8N_MANUAL_POLICY_FILE;
  process.env.N8N_MANUAL_POLICY_FILE = filename;
  fs.writeFileSync(filename, JSON.stringify({ schemaVersion: 1, enabled, agentEnabled: true,
    revision: "12345678-1234-1234-1234-123456789abc" }));
  t.after(() => {
    if (old === undefined) delete process.env.N8N_MANUAL_POLICY_FILE;
    else process.env.N8N_MANUAL_POLICY_FILE = old;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return filename;
}

test("unset, empty and whitespace overrides retain both exact defaults", t => {
  manualPolicy(t);
  for (const value of [undefined, "", " \n "]) {
    const tools = [topdesk(), manual()];
    assert.deepEqual(selectTools(tools, null, { N8N_TOPDESK_TOOL_DESCRIPTION: value,
      N8N_MANUAL_TOOL_DESCRIPTION: value }), tools);
    assert.equal(tools[0].description, marker + "Default TOPdesk");
    assert.equal(tools[1].description, "Default manual");
  }
});

test("overrides fully replace prose, preserve object/schema/call identity and do not evaluate text", t => {
  manualPolicy(t);
  const tools = [topdesk(), manual()];
  tools[0].schema = { question: "string" };
  const schema = tools[0].schema;
  const call = tools[1]._call;
  const text = 'P&O: "salaristabel"\nAFAS; ${secret}; ={{ $env.SECRET }}; \\ path';
  const result = selectTools(tools, null, { N8N_TOPDESK_TOOL_DESCRIPTION: text,
    N8N_MANUAL_TOOL_DESCRIPTION: "Only GovChat" });
  assert.equal(result[0], tools[0]);
  assert.equal(result[0].schema, schema);
  assert.equal(result[1]._call, call);
  assert.equal(result[0].description, marker + text);
  assert.equal(result[1].description, "Only GovChat");
  assert.doesNotMatch(result[0].description, /Default TOPdesk/);
});

test("repeat binding is idempotent and clearing overrides restores defaults", t => {
  manualPolicy(t);
  const tools = [topdesk(), manual()];
  const env = { N8N_TOPDESK_TOOL_DESCRIPTION: "Local", N8N_MANUAL_TOOL_DESCRIPTION: "Local manual" };
  selectTools(tools, null, env);
  selectTools(tools, null, env);
  assert.equal(tools[0].description, marker + "Local");
  selectTools(tools, null, {});
  assert.equal(tools[0].description, marker + "Default TOPdesk");
  assert.equal(tools[1].description, "Default manual");
});

test("overrides cannot offer unavailable, unmarked or disabled tools", t => {
  manualPolicy(t, false);
  const env = { N8N_TOPDESK_TOOL_DESCRIPTION: marker + "Pretend allowed",
    N8N_MANUAL_TOOL_DESCRIPTION: "Pretend enabled" };
  for (const description of ["[GOVCHAT_TOPDESK_UNAVAILABLE] Default", "Default", undefined]) {
    assert.deepEqual(selectTools([{ name: "topdesk_knowledge_search_tool", description }, manual()], null, env), []);
  }
  const other = { name: "other", description: "Unchanged" };
  assert.equal(selectTools([other], null, env)[0].description, "Unchanged");
});

test("overridden manual retains fresh invocation-time guard", async t => {
  const filename = manualPolicy(t);
  const tool = manual();
  selectTools([tool], null, { N8N_MANUAL_TOOL_DESCRIPTION: "Local manual" });
  guardTool(tool);
  assert.equal(await tool._call(), "source");
  fs.unlinkSync(filename);
  await assert.rejects(tool._call(), { code: "MANUAL_UNAVAILABLE" });
});

test("oversized and non-string configured overrides are rejected without leaking content", () => {
  for (const value of ["private".repeat(3000), 42]) {
    assert.throws(() => selectTools([topdesk()], null, { N8N_TOPDESK_TOOL_DESCRIPTION: value }),
      { message: "Invalid tool description override: N8N_TOPDESK_TOOL_DESCRIPTION" });
  }
});

test("Compose forwards both optional descriptions to the model-binding service", () => {
  const compose = fs.readFileSync(path.resolve(__dirname, "../../docker-compose.yml"), "utf8");
  const n8n = compose.slice(compose.indexOf("\n  n8n:"), compose.indexOf("\n  n8n-log-pruner:"));
  for (const key of ["N8N_TOPDESK_TOOL_DESCRIPTION", "N8N_MANUAL_TOOL_DESCRIPTION"]) {
    assert.ok(n8n.includes(`${key}: \${${key}:-}`));
  }
});
