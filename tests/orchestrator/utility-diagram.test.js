"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const lib = path.join(root, "services/admin-overlay/admin/lib/");
const { validateDiagramSpec, parseDiagramBlock, toMarkdown, LIMITS, KINDS, FENCE } = require(lib + "diagram-spec");
const { diagramTool } = require(lib + "utility-diagram");
const { createUtilityHandler } = require(lib + "utility-tools");
const { environmentDefaults, normalizeConfig, mergeConfig, TOOL_NAMES } = require(lib + "orchestrator-config");
const policy = require(path.join(root, "scripts/n8n-orchestrator-tool-policy.js"));
const generator = require(path.join(root, "scripts/orchestrator-utility-workflow.js"));

const flow = () => ({
  titel: "Aanvraag behandelen",
  stappen: [
    { id: "a", tekst: "Aanvraag ontvangen", soort: "start" },
    { id: "b", tekst: "Is de aanvraag compleet?", soort: "beslissing" },
    { id: "c", tekst: "Aanvulling opvragen" },
    { id: "d", tekst: "Afgerond", soort: "einde" },
  ],
  pijlen: [{ van: "a", naar: "b" }, { van: "b", naar: "c", tekst: "Nee" }, { van: "c", naar: "b" }, { van: "b", naar: "d", tekst: "Ja" }],
});
const invalid = (spec, pattern) => assert.throws(() => validateDiagramSpec(spec), (error) => error.code === "INVALID_INPUT" && pattern.test(error.message));
const withStep = (index, change) => { const spec = flow(); spec.stappen[index] = { ...spec.stappen[index], ...change }; return spec; };
const withArrow = (index, change) => { const spec = flow(); spec.pijlen[index] = { ...spec.pijlen[index], ...change }; return spec; };

test("browser and admin copies of the diagram specification are identical", () => {
  assert.equal(fs.readFileSync(lib + "diagram-spec.js", "utf8"), fs.readFileSync(path.join(root, "overlay/src/shared/diagram-spec.js"), "utf8"));
});

test("valid specifications are normalised to known fields only", () => {
  const spec = validateDiagramSpec({ ...flow(), titel: "  Aanvraag   behandelen ", ondertitel: "Regulier", bron: "Fictief", richting: "omlaag" });
  assert.deepEqual(spec, { titel: "Aanvraag behandelen", ondertitel: "Regulier", stappen: [
    { id: "a", tekst: "Aanvraag ontvangen", soort: "start" }, { id: "b", tekst: "Is de aanvraag compleet?", soort: "beslissing" },
    { id: "c", tekst: "Aanvulling opvragen" }, { id: "d", tekst: "Afgerond", soort: "einde" },
  ], pijlen: [{ van: "a", naar: "b" }, { van: "b", naar: "c", tekst: "Nee" }, { van: "c", naar: "b" }, { van: "b", naar: "d", tekst: "Ja" }], bron: "Fictief" });
  assert.equal(validateDiagramSpec({ ...flow(), richting: "rechts" }).richting, "rechts");
  assert.equal(validateDiagramSpec(withStep(2, { soort: "stap", rol: "Frontoffice" })).stappen[2].rol, "Frontoffice");
  assert.equal(validateDiagramSpec(withStep(2, { soort: "stap" })).stappen[2].soort, undefined);
  assert.equal(validateDiagramSpec(withStep(2, { tekst: "Wachten < 8 weken & <b>melden</b>" })).stappen[2].tekst, "Wachten < 8 weken & <b>melden</b>");
  // Numeric ids from a model are accepted and become text.
  const numeric = validateDiagramSpec({ titel: "T", stappen: [{ id: 1, tekst: "A" }, { id: 2, tekst: "B" }], pijlen: [{ van: 1, naar: 2 }] });
  assert.deepEqual(numeric.pijlen, [{ van: "1", naar: "2" }]);
  for (const soort of KINDS.filter((kind) => kind !== "beslissing" && kind !== "einde")) assert.ok(validateDiagramSpec(withStep(2, { soort })));
});

test("invalid specifications are rejected with a Dutch explanation", () => {
  invalid(null, /JSON-object/);
  invalid([], /JSON-object/);
  invalid({ ...flow(), titel: "" }, /titel ontbreekt/);
  invalid({ ...flow(), titel: "x".repeat(LIMITS.title + 1) }, /langer dan/);
  invalid({ ...flow(), script: "alert(1)" }, /onbekend veld/);
  invalid({ ...flow(), type: "flowchart" }, /onbekend veld/);
  invalid({ ...flow(), richting: "links" }, /richting moet/);
  invalid({ ...flow(), stappen: [flow().stappen[0]] }, /minstens twee stappen/);
  invalid({ ...flow(), pijlen: [] }, /minstens één pijl/);
  invalid(withStep(2, { kleur: "red" }), /onbekend veld/);
  invalid(withStep(2, { url: "https://example.org" }), /onbekend veld/);
  invalid(withStep(2, { soort: "subproces" }), /soort moet/);
  invalid(withStep(2, { id: "a" }), /meer dan één keer/);
  invalid(withStep(2, { id: "stap 3" }), /alleen letters/);
  invalid(withStep(2, { id: "__proto__" }), /niet toegestaan|alleen letters/);
  invalid(withStep(2, { id: "x".repeat(LIMITS.id + 1) }), /alleen letters/);
  invalid(withStep(2, { tekst: "" }), /tekst ontbreekt/);
  invalid(withStep(2, { tekst: 12 }), /moet tekst zijn/);
  invalid(withStep(2, { tekst: "x".repeat(LIMITS.text + 1) }), /langer dan/);
  invalid(withStep(2, { tekst: "regel\neen" }), /niet-toegestane tekens/);
  invalid(withStep(2, { tekst: "verborgen‮tekst" }), /niet-toegestane tekens/);
  invalid(withArrow(0, { naar: "z" }), /onbekende stap "z"/);
  invalid(withArrow(0, { naar: "a" }), /dezelfde stap/);
  invalid(withArrow(2, { van: "a", naar: "b" }), /dubbel/);
  invalid(withArrow(0, { stijl: "dashed" }), /onbekend veld/);
  invalid(withArrow(1, { tekst: "x".repeat(LIMITS.arrowText + 1) }), /langer dan/);
  invalid(withArrow(1, { tekst: undefined }), /heeft een tekst nodig/);
  invalid({ ...flow(), stappen: [...flow().stappen, { id: "los", tekst: "Losse stap" }] }, /geen pijl/);
  invalid({ ...flow(), pijlen: [{ van: "a", naar: "b" }, { van: "b", naar: "c", tekst: "Nee" }, { van: "c", naar: "d" }] }, /minstens twee uitgaande pijlen/);
  invalid({ ...flow(), pijlen: [...flow().pijlen, { van: "d", naar: "a" }] }, /eindpunt/);
  const many = (count) => ({ titel: "T", stappen: Array.from({ length: count }, (_, i) => ({ id: `s${i}`, tekst: `Stap ${i}` })),
    pijlen: Array.from({ length: count - 1 }, (_, i) => ({ van: `s${i}`, naar: `s${i + 1}` })) });
  assert.equal(validateDiagramSpec(many(LIMITS.steps)).stappen.length, LIMITS.steps);
  invalid(many(LIMITS.steps + 1), /Maximaal 40 stappen/);
  const roles = many(8); roles.stappen.forEach((step, i) => { step.rol = `Rol ${i}`; });
  invalid(roles, /Maximaal 6 verschillende rollen/);
  const dense = many(12); dense.pijlen = [];
  for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) if (a !== b && dense.pijlen.length <= LIMITS.arrows) dense.pijlen.push({ van: `s${a}`, naar: `s${b}` });
  invalid(dense, /Maximaal 80 pijlen/);
});

test("the markdown block is one line of JSON in a procesdiagram fence and survives a round trip", () => {
  const spec = validateDiagramSpec(flow());
  const markdown = toMarkdown(spec);
  assert.equal(FENCE, "procesdiagram");
  assert.match(markdown, /^```procesdiagram\n\{.*\}\n```$/);
  assert.equal(markdown.split("\n").length, 3);
  assert.deepEqual(parseDiagramBlock(markdown.split("\n")[1]).spec, spec);
  assert.deepEqual(parseDiagramBlock('{"titel":"Half'), { error: "Geen geldige JSON", incomplete: true });
  assert.match(parseDiagramBlock('{"titel":"T","stappen":[],"pijlen":[]}').error, /minstens twee stappen/);
  assert.equal(parseDiagramBlock("x".repeat(LIMITS.bytes + 1)).error, "Het diagram is te groot");
  // A step text cannot close the fence: JSON keeps it on one line and backticks stay inside the string.
  const tricky = toMarkdown(validateDiagramSpec(withStep(2, { tekst: "``` einde blok" })));
  assert.equal(tricky.split("\n").length, 3);
});

test("the tool returns the block and an instruction, and reports invalid input as a tool error", () => {
  const result = diagramTool(flow());
  assert.equal(result.ok, true);
  assert.equal(result.tool, "diagram");
  assert.equal(result.stappen, 4);
  assert.equal(result.pijlen, 4);
  assert.match(result.markdown, /^```procesdiagram\n/);
  assert.match(result.instructie, /exact en volledig/);
  assert.throws(() => diagramTool({ ...flow(), stappen: [] }), (error) => error.code === "INVALID_INPUT" && error instanceof require(lib + "utility-common").ToolError && /minstens twee/.test(error.message));
});

test("configuration: environment default, admin override and an older published policy", () => {
  assert.ok(TOOL_NAMES.includes("diagram"));
  assert.equal(environmentDefaults({}).tools.diagram, true);
  assert.equal(environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_DIAGRAM: "false" }).tools.diagram, false);
  assert.throws(() => environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_DIAGRAM: "nee" }));
  const off = environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_DIAGRAM: "false" });
  // A stored admin choice wins over the environment; without one the environment decides.
  assert.equal(normalizeConfig({ tools: { diagram: true } }, off).tools.diagram, true);
  assert.equal(normalizeConfig({ tools: { time: true } }, off).tools.diagram, false);
  assert.equal(mergeConfig({ tools: { diagram: false } }, {}, environmentDefaults({})).tools.diagram, false);
  assert.throws(() => mergeConfig({ tools: { diagram: "ja" } }, {}, environmentDefaults({})));
});

test("n8n offers the tool only when the published policy enables it", (t) => {
  assert.equal(policy.TOOL_KEYS.govchat_diagram_tool, "diagram");
  const tools = [{ name: "govchat_diagram_tool" }, { name: "govchat_time_tool" }];
  const base = { calculator: true, nos_news: true, l1_news: true, holidays: true, time: true };
  for (const key of Object.values(policy.TOOL_KEYS)) if (!(key in base)) base[key] = true;
  const names = (config) => policy.selectTools(tools, config).map((tool) => tool.name);
  assert.deepEqual(names({ tools: { ...base, diagram: true } }), ["govchat_diagram_tool", "govchat_time_tool"]);
  assert.deepEqual(names({ tools: { ...base, diagram: false } }), ["govchat_time_tool"]);
  assert.deepEqual(names(null), []);
  // A policy file published before this tool existed keeps the other tools working; the new tool stays off.
  const directory = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "diagram-policy-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "orchestrator-config.json");
  const legacy = { ...base }; delete legacy.diagram;
  fs.writeFileSync(file, JSON.stringify({ tools: legacy, default_timezone: "Europe/Amsterdam" }));
  const published = policy.readPolicy(file);
  assert.ok(published);
  assert.deepEqual(names(published), ["govchat_time_tool"]);
  fs.writeFileSync(file, JSON.stringify({ tools: { ...legacy, diagram: "true" }, default_timezone: "Europe/Amsterdam" }));
  assert.equal(policy.readPolicy(file), null);
});

test("the internal route validates, honours the policy and never echoes unknown fields", async () => {
  let config = normalizeConfig({}, environmentDefaults({}));
  const handler = createUtilityHandler({ readConfig: () => config, token: "secret" });
  const invoke = (body, tool = "diagram") => new Promise((resolve) => {
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { resolve({ statusCode: this.statusCode, value }); } };
    handler({ params: { tool }, body, get: (name) => (name.toLowerCase() === "authorization" ? "Bearer secret" : undefined), headers: { authorization: "Bearer secret" } }, response);
  });
  const ok = await invoke(flow());
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.value.ok, true);
  assert.match(ok.value.markdown, /^```procesdiagram\n/);
  const bad = await invoke({ ...flow(), onclick: "x" });
  assert.equal(bad.value.ok, false);
  assert.equal(bad.value.error.code, "INVALID_INPUT");
  assert.match(bad.value.error.message, /onbekend veld/);
  config = mergeConfig({ tools: { diagram: false } }, config, environmentDefaults({}));
  const disabled = await invoke(flow());
  assert.equal(disabled.statusCode, 403);
  assert.equal(disabled.value.error.code, "TOOL_DISABLED");
});

test("the orchestrator export carries the tool, its sub-workflow and the description from the generator", () => {
  const definition = generator.definitions.find((item) => item.key === "diagram");
  assert.deepEqual({ id: definition.id, name: definition.name }, { id: "ToolDiagram", name: "govchat_diagram_tool" });
  const example = definition.description.match(/bijvoorbeeld: (\{.*?\}\]\})\. Elke stap/);
  assert.ok(example, "de toolbeschrijving bevat een voorbeeld");
  assert.equal(validateDiagramSpec(JSON.parse(example[1])).stappen.length, 5);
  for (const kind of KINDS) assert.ok(definition.description.includes(kind), kind);
  assert.ok(definition.description.includes(String(LIMITS.steps)) && definition.description.includes(String(LIMITS.arrows)) && definition.description.includes(String(LIMITS.text)));
  const exported = JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"));
  const workflow = Array.isArray(exported) ? exported[0] : exported;
  const node = workflow.nodes.find((item) => item.id === "ToolDiagram");
  assert.equal(node.name, "govchat_diagram_tool");
  assert.equal(node.parameters.description, definition.description);
  assert.equal(node.parameters.workflowId.value, "govchat-utility-diagram");
  const targets = workflow.connections.govchat_diagram_tool.ai_tool[0].map((link) => link.node);
  assert.ok(targets.length >= 1);
  const sub = JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/govchat-utility-diagram.json"), "utf8"));
  assert.deepEqual(sub, [generator.utilityWorkflow(definition)]);
  assert.ok(!sub[0].nodes.some((item) => item.type === "n8n-nodes-base.webhook"));
});
