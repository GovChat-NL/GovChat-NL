"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const policy = require("../scripts/n8n-orchestrator-tool-policy");
test("production agent selection guards library invocation after disable and preserves prototype/schema without stacking wrappers", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "library-invocation-"));
  const old = process.env.N8N_ORCHESTRATOR_POLICY_FILE;
  process.env.N8N_ORCHESTRATOR_POLICY_FILE = path.join(root, "policy.json");
  t.after(() => { if (old === undefined) delete process.env.N8N_ORCHESTRATOR_POLICY_FILE; else process.env.N8N_ORCHESTRATOR_POLICY_FILE = old; fs.rmSync(root, { recursive: true, force: true }); });
  const config = { tools: Object.fromEntries(Object.values(policy.TOOL_KEYS).map(k => [k, true])), default_timezone: "UTC", features: { document_library: true } };
  const save = () => fs.writeFileSync(process.env.N8N_ORCHESTRATOR_POLICY_FILE, JSON.stringify(config)); save();
  let calls = 0;
  class SDKTool {
    constructor() { this.name = "govchat_document_library_tool"; this.schema = { parse: value => value }; }
    async _call(value) { assert.equal(this.name, "govchat_document_library_tool"); calls++; return value; }
    invoke(value) { return this._call(this.schema.parse(value)); }
  }
  const tool = new SDKTool(), schema = tool.schema;
  const source = fs.readFileSync(path.resolve(__dirname, "../scripts/n8n-createAgentSequence.patched.js"), "utf8");
  const getAllTools = new Function("govchatPolicy", source.slice(source.indexOf("function getAllTools(")) + "; return getAllTools;")(policy);
  const selected = getAllTools({ metadata: { tools: [tool] } }, []);
  const guarded = selected[0]; assert.ok(guarded instanceof SDKTool); assert.equal(guarded.schema, schema);
  assert.equal(await guarded.invoke("approved"), "approved");
  const method = guarded._call; assert.equal(getAllTools({}, [tool])[0], guarded); assert.equal(getAllTools({}, [guarded])[0], guarded); assert.equal(guarded._call, method);
  config.features.document_library = false; save();
  await assert.rejects(guarded.invoke("denied"), { code: "TOOL_DISABLED" });
  fs.writeFileSync(process.env.N8N_ORCHESTRATOR_POLICY_FILE, "corrupt");
  await assert.rejects(guarded.invoke("denied"), { code: "CONFIG_UNAVAILABLE" });
  assert.equal(calls, 1);
});
