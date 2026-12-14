"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const builder = require("../../scripts/orchestrator-manual-workflow"), policy = require("../../scripts/n8n-orchestrator-tool-policy");
test("published prompts point to the real manual entrypoints and distinguish lookup failures", () => {
  const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, "../../agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"))[0];
  const agents = workflow.nodes.filter(n => ["AIAgentOrchestrator", "AIAgentAuthorizedMcp", "AIAgentInternal"].includes(n.id));
  assert.ok(agents.length >= 2);
  for (const agent of agents) {
    const expression = agent.parameters.options.systemMessage;
    const output = new Function("$json", "return " + expression.slice(3, -2))({
      orchestratorPrompt: "Organisatiebeleid blijft behouden", body: { streamId: "12345678-1234-4234-8234-123456789abc" },
    });
    assert.match(output, /knop ‘Handleiding’ naast de footertekst onder het chatinvoerveld/);
    assert.match(output, /Op mobiel staat de handleidingknop rechtsonder/);
    assert.match(output, /Verwijs niet naar een vraagteken/);
    assert.match(output, /geen resultaat.*niet dat de hele handleiding onbeschikbaar is/);
    assert.match(output, /gewijzigde revisie.*actuele inhoudsopgave/);
    assert.match(output, /tool.*onbereikbaar.*niet.*browserhandleiding.*onbeschikbaar/);
    assert.doesNotMatch(output, /Bij disabled, unavailable, geen resultaat of gewijzigde revisie/);
    assert.ok(output.startsWith("Organisatiebeleid blijft behouden"));
    assert.ok(output.endsWith("\n[govchat-stream-id:12345678-1234-4234-8234-123456789abc]"));
  }
  const description = workflow.nodes.find(n => n.id === "ToolManual").parameters.toolDescription;
  assert.match(description, /naast de footertekst onder het chatinvoerveld/);
  // Pin the wording to the native UI contract, not to a guessed help icon.
  const patch = fs.readFileSync(path.join(__dirname, "../../scripts/patch-manual-native.js"), "utf8");
  assert.match(patch, /data-govchat-manual-footer="native"/);
  assert.match(patch, /data-govchat-manual-slot="desktop"/);
  assert.match(patch, /bottom-0 right-0.*data-govchat-manual-slot="mobile"/);
});
test("manual guidance upgrades every previous prompt in place without duplicate rules", () => {
  for (const previous of [builder.LEGACY_RULE, builder.PREVIOUS_RULE, builder.PREVIOUS_CURRENT_RULE, builder.PREVIOUS_LOOKUP_RULE]) {
    for (const userRule of [builder.PREVIOUS_USER_RULE, builder.PREVIOUS_CURRENT_USER_RULE]) {
      for (const dynamic of [false, true]) {
        const old = "Organisatiebeleid " + previous + " " + userRule + "\n[govchat-stream-id:abc]";
        const expression = dynamic ? "={{ " + JSON.stringify(old) + " }}" : old;
        const graph = { nodes: [{ id: "AIAgentOrchestrator", name: "Agent", parameters: { options: { systemMessage: expression } } }], connections: {} };
        builder.applyManualTool(graph);
        const upgraded = graph.nodes[0].parameters.options.systemMessage;
        const output = dynamic ? new Function("return " + upgraded.slice(3, -2))() : upgraded;
        assert.equal(output.split(builder.RULE).length - 1, 1);
        assert.equal(output.split(builder.USER_RULE).length - 1, 1);
        assert.doesNotMatch(output, /Bij fouten: meld veilig dat de handleiding niet beschikbaar is/);
        assert.ok(output.startsWith("Organisatiebeleid "));
        assert.ok(output.endsWith("\n[govchat-stream-id:abc]"));
        const before = JSON.stringify(graph); builder.applyManualTool(graph);
        assert.equal(JSON.stringify(graph), before);
      }
    }
  }
});
test("published manual tool contract bounds recovery and requires revision-bound full passages", () => {
  const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, "../../agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"))[0];
  const tool = workflow.nodes.find(n => n.id === "ToolManual");
  assert.ok(tool.parameters.toolDescription.includes(builder.SEARCH_RULE));
  assert.match(tool.parameters.toolDescription, /alle zoekwoorden moeten in dezelfde passage voorkomen/);
  assert.match(tool.parameters.toolDescription, /één kernwoord.*niet meerdere synoniemen/);
  assert.match(tool.parameters.toolDescription, /foutcode of foutmelding wel eerst exact en volledig/);
  assert.match(tool.parameters.toolDescription, /geheel getal van 1–8; gebruik nooit limit 10/);
  assert.match(tool.parameters.toolDescription, /hoogstens twee extra zoekopdrachten/);
  assert.match(tool.parameters.toolDescription, /INVALID_INPUT is een afgewezen aanvraag, geen zoekresultaat/);
  assert.match(tool.parameters.toolDescription, /binnen hetzelfde maximum van twee extra zoekopdrachten/);
  assert.match(tool.parameters.toolDescription, /eenmaal de actuele inhoudsopgave/);
  assert.match(tool.parameters.toolDescription, /altijd de volledige passage.*action get.*ontvangen ID.*ontvangen revisie/);
  assert.match(tool.parameters.toolDescription, /zoeksnippet of inhoudsopgave is geen volledige inhoudsbron/);
  assert.match(tool.parameters.toolDescription, /geen garantie/);
  const requested = [];
  const body = new Function("$fromAI", "return " + tool.parameters.jsonBody.slice(3, -2));
  const request = '{"action":"search","query":"kennisgrens","limit":5}';
  assert.equal(body((...args) => { requested.push(args); return request; }), request);
  assert.match(requested[0][1], /limit weglaten \(5\) of geheel getal 1–8/);
  assert.match(requested[0][1], /geen lijst synoniemen/);
  for (const agent of workflow.nodes.filter(n => ["AIAgentOrchestrator", "AIAgentAuthorizedMcp", "AIAgentInternal"].includes(n.id))) {
    assert.ok(agent.parameters.options.systemMessage.includes(builder.SEARCH_RULE));
  }
});
test("search-only hot update preserves newer organization guidance and final stream marker", () => {
  for (const dynamic of [false, true]) {
    for (const stream of ["", "\n[govchat-stream-id:test-stream]"]) {
      const original = "Nieuw organisatiebeleid en bronselectie blijven ongewijzigd." + stream;
      const expression = dynamic ? "={{ " + JSON.stringify(original) + " }}" : original;
      const updated = builder.appendSearchRule(expression);
      const output = dynamic ? new Function("return " + updated.slice(3, -2))() : updated;
      const expected = stream ? original.slice(0, -stream.length) + " " + builder.SEARCH_RULE + stream : original + " " + builder.SEARCH_RULE;
      assert.equal(output, expected);
      assert.equal(builder.appendSearchRule(updated), updated);
      assert.equal(output.split(builder.SEARCH_RULE).length - 1, 1);
    }
  }
});
test("both orchestrator routes preserve prompt/name expression and final stream correlation", () => {
  const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, "../../agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"))[0];
  const before = JSON.stringify(workflow); builder.applyManualTool(workflow); assert.equal(JSON.stringify(workflow), before);
  const names = workflow.nodes.filter(n => ["AIAgentOrchestrator", "AIAgentAuthorizedMcp"].includes(n.id)).map(n => n.name);
  assert.deepEqual(workflow.connections.govchat_manual_tool.ai_tool[0].map(c => c.node), names);
  const original = '={{ $json.customPrompt + "\\nNaam: " + $json.name + "\\n[govchat-stream-id:abc]" }}';
  const expression = builder.appendRule(original), fn = new Function("$json", "return " + expression.slice(3, -2));
  const output = fn({ customPrompt: "Mijn specifieke beleid", name: "LAICA" }); assert.ok(output.startsWith("Mijn specifieke beleid\nNaam: LAICA")); assert.ok(output.endsWith("\n[govchat-stream-id:abc]")); assert.ok(output.includes(builder.RULE));
  for (const n of builder.manualWorkflow().nodes) if (n.parameters.jsCode) new Function(n.parameters.jsCode);
  for (const n of workflow.nodes.filter(n => names.includes(n.name))) { new Function("return " + n.parameters.options.systemMessage.slice(3, -2)); assert.ok(n.parameters.options.systemMessage.includes(builder.RULE)); }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(__dirname, "../../agents/n8n/workflows/govchat-manual-read.json"), "utf8")), [builder.manualWorkflow()]);
});
test("tool policy fail closed before selection and at invocation, including disable between calls", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "manual-tool-")); const file = path.join(root, "manual-config.json"), old = process.env.N8N_MANUAL_POLICY_FILE;
  process.env.N8N_MANUAL_POLICY_FILE = file;
  t.after(() => { if (old === undefined) delete process.env.N8N_MANUAL_POLICY_FILE; else process.env.N8N_MANUAL_POLICY_FILE = old; fs.rmSync(root, { recursive: true, force: true }); });
  const tool = { name: "govchat_manual_tool", _call: async () => "actual source" };
  assert.deepEqual(policy.selectTools([tool]), []); policy.guardTool(tool); await assert.rejects(tool._call(), e => e.code === "MANUAL_UNAVAILABLE");
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, enabled: true, agentEnabled: true, revision: "12345678-1234-1234-1234-123456789abc" })); assert.equal(policy.selectTools([tool]).length, 1); assert.equal(await tool._call(), "actual source");
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, enabled: false, agentEnabled: true })); await assert.rejects(tool._call()); assert.deepEqual(policy.selectTools([tool]), []);
  fs.writeFileSync(file, "corrupt"); await assert.rejects(tool._call());
});
