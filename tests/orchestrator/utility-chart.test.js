"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const lib = path.join(root, "services/admin-overlay/admin/lib/");
const { validateChartSpec, parseChartBlock, toMarkdown, LIMITS, TYPES } = require(lib + "chart-spec");
const { chartTool } = require(lib + "utility-chart");
const { createUtilityHandler } = require(lib + "utility-tools");
const { environmentDefaults, normalizeConfig, mergeConfig, TOOL_NAMES } = require(lib + "orchestrator-config");
const policy = require(path.join(root, "scripts/n8n-orchestrator-tool-policy.js"));
const generator = require(path.join(root, "scripts/orchestrator-utility-workflow.js"));

const bar = () => ({ type: "staaf", titel: "Aanvragen per jaar", categorieen: ["2023", "2024"], reeksen: [{ naam: "Aanvragen", waarden: [120, 135] }] });
const invalid = (spec, pattern) => assert.throws(() => validateChartSpec(spec), (error) => error.code === "INVALID_INPUT" && pattern.test(error.message));

test("browser and admin copies of the chart specification are identical", () => {
  assert.equal(fs.readFileSync(lib + "chart-spec.js", "utf8"), fs.readFileSync(path.join(root, "overlay/src/shared/chart-spec.js"), "utf8"));
});

test("valid specifications are normalised to known fields only", () => {
  const spec = validateChartSpec({ ...bar(), titel: "  Aanvragen per jaar ", eenheid: "€", bron: "Fictief", gestapeld: true, categorieen: [2023, "2024"] });
  assert.deepEqual(spec, { type: "staaf", titel: "Aanvragen per jaar", categorieen: ["2023", "2024"], reeksen: [{ waarden: [120, 135], naam: "Aanvragen" }], eenheid: "€", bron: "Fictief" });
  assert.equal(validateChartSpec({ ...bar(), gestapeld: true, reeksen: [{ naam: "A", waarden: [1, 2] }, { naam: "B", waarden: [3, 4] }] }).gestapeld, true);
  assert.deepEqual(validateChartSpec({ type: "lijn", titel: "Verloop", categorieen: ["a", "b", "c"], reeksen: [{ waarden: [1, null, 3] }] }).reeksen[0].waarden, [1, null, 3]);
  const tiles = validateChartSpec({ type: "kerncijfers", titel: "Kern", items: [{ label: "Binnen termijn", waarde: 92.4, eenheid: "%", toelichting: "norm 90%" }] });
  assert.deepEqual(tiles.items, [{ label: "Binnen termijn", waarde: 92.4, eenheid: "%", toelichting: "norm 90%" }]);
  assert.equal(validateChartSpec({ ...bar(), titel: "Inwoners < 18 jaar" }).titel, "Inwoners < 18 jaar");
  for (const type of TYPES.filter((item) => item !== "kerncijfers")) assert.equal(validateChartSpec({ ...bar(), type }).type, type);
});

test("invalid specifications are rejected with a Dutch explanation", () => {
  invalid(null, /JSON-object/);
  invalid([], /JSON-object/);
  invalid({ ...bar(), type: "scatter" }, /type moet/);
  invalid({ ...bar(), titel: "" }, /titel ontbreekt/);
  invalid({ ...bar(), titel: "x".repeat(LIMITS.title + 1) }, /langer dan/);
  invalid({ ...bar(), script: "alert(1)" }, /onbekend veld/);
  invalid({ ...bar(), reeksen: [{ naam: "A", waarden: [1, 2], kleur: "red" }] }, /onbekend veld/);
  invalid({ ...bar(), reeksen: [{ naam: "A", waarden: [1] }] }, /evenveel getallen/);
  invalid({ ...bar(), reeksen: [{ naam: "A", waarden: [1, "2"] }] }, /moet een getal zijn/);
  invalid({ ...bar(), reeksen: [{ naam: "A", waarden: [1, null] }] }, /moet een getal zijn/);
  invalid({ ...bar(), reeksen: [{ naam: "A", waarden: [1, Infinity] }] }, /moet een getal zijn/);
  invalid({ ...bar(), reeksen: [{ naam: "A", waarden: [1, 1e16] }] }, /te groot/);
  invalid({ ...bar(), categorieen: ["a", "a"] }, /dubbele labels/);
  invalid({ ...bar(), reeksen: [{ naam: "A", waarden: [1, 2] }, { naam: "A", waarden: [1, 2] }] }, /dubbele namen/);
  invalid({ ...bar(), reeksen: [{ waarden: [1, 2] }, { naam: "B", waarden: [1, 2] }] }, /naam ontbreekt/);
  invalid({ ...bar(), gestapeld: "ja" }, /true of false/);
  invalid({ ...bar(), type: "cirkel", reeksen: [{ waarden: [1, -2] }] }, /negatieve waarden/);
  invalid({ ...bar(), type: "cirkel", reeksen: [{ waarden: [0, 0] }] }, /groter dan nul/);
  invalid({ ...bar(), type: "ring", reeksen: [{ naam: "A", waarden: [1, 2] }, { naam: "B", waarden: [1, 2] }] }, /precies één reeks/);
  invalid({ type: "cirkel", titel: "T", categorieen: Array.from({ length: 9 }, (_, i) => `d${i}`), reeksen: [{ waarden: Array(9).fill(1) }] }, /maximaal 8 delen/);
  invalid({ type: "staaf", titel: "T", categorieen: Array.from({ length: 61 }, (_, i) => `c${i}`), reeksen: [{ waarden: Array(61).fill(1) }] }, /Maximaal 60/);
  invalid({ type: "staaf", titel: "T", categorieen: ["a"], reeksen: Array.from({ length: 9 }, (_, i) => ({ naam: `r${i}`, waarden: [1] })) }, /Maximaal 8 reeksen/);
  invalid({ type: "kerncijfers", titel: "T", items: [] }, /minstens één/);
  invalid({ type: "kerncijfers", titel: "T", items: [{ label: "A", waarde: "veel" }] }, /moet een getal zijn/);
  invalid({ type: "kerncijfers", titel: "T", items: [{ label: "A", waarde: 1 }], reeksen: [] }, /onbekend veld/);
});

test("control and invisible direction characters are refused in every text field", () => {
  for (const code of [0x00, 0x0a, 0x1b, 0x7f, 0x200b, 0x202e, 0x2066, 0xfeff]) {
    const hidden = `a${String.fromCharCode(code)}b`;
    invalid({ ...bar(), titel: hidden }, /niet-toegestane tekens/);
    invalid({ ...bar(), categorieen: [hidden, "b"] }, /niet-toegestane tekens/);
    invalid({ ...bar(), reeksen: [{ naam: hidden, waarden: [1, 2] }] }, /niet-toegestane tekens/);
    invalid({ ...bar(), bron: hidden }, /niet-toegestane tekens/);
  }
});

test("markdown block is one fenced line that text cannot break out of", () => {
  const spec = validateChartSpec({ ...bar(), titel: "``` einde", bron: "~~~ <script>alert(1)</script>" });
  const lines = toMarkdown(spec).split("\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "```grafiek");
  assert.equal(lines[2], "```");
  assert.deepEqual(parseChartBlock(lines[1]).spec, spec);
});

test("parseChartBlock never throws and separates unfinished from invalid input", () => {
  assert.equal(parseChartBlock('{"type":"staaf","titel":"Aan').incomplete, true);
  assert.equal(parseChartBlock('{"type":"taart"}').incomplete, undefined);
  assert.match(parseChartBlock('{"type":"taart"}').error, /type moet/);
  assert.match(parseChartBlock("x".repeat(LIMITS.bytes + 1)).error, /te groot/);
  assert.match(parseChartBlock(undefined).error, /Geen grafiektekst/);
  assert.match(parseChartBlock('{"__proto__":{"type":"staaf"}}').error, /type moet/);
});

test("chart tool returns the validated block and maps errors to INVALID_INPUT", () => {
  const result = chartTool(bar());
  assert.equal(result.ok, true);
  assert.equal(result.type, "staaf");
  assert.ok(result.markdown.startsWith("```grafiek\n{"));
  assert.match(result.instructie, /exact en volledig/);
  assert.throws(() => chartTool({ ...bar(), type: "x" }), { code: "INVALID_INPUT", status: 400 });
});

test("internal endpoint serves chart only when enabled and authenticated", async () => {
  let enabled = true;
  const handler = createUtilityHandler({ token: "secret", readConfig: () => ({ tools: { chart: enabled } }),
    client: { get: async () => { throw new Error("chart tool must not fetch"); } } });
  const invoke = async (token, body) => {
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.value = value; return this; } };
    await handler({ params: { tool: "chart" }, body, get: (name) => (name === "authorization" ? `Bearer ${token}` : undefined) }, response);
    return response;
  };
  assert.equal((await invoke("secret", bar())).value.ok, true);
  assert.equal((await invoke("wrong", bar())).statusCode, 401);
  const bad = await invoke("secret", { ...bar(), type: "x" });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.value.error.code, "INVALID_INPUT");
  assert.match(bad.value.error.message, /type moet/);
  enabled = false;
  const disabled = await invoke("secret", bar());
  assert.equal(disabled.statusCode, 403);
  assert.equal(disabled.value.error.code, "TOOL_DISABLED");
});

test("chart is configurable by environment default and admin override", () => {
  assert.ok(TOOL_NAMES.includes("chart"));
  assert.equal(environmentDefaults({}).tools.chart, true);
  assert.equal(environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_CHART: "false" }).tools.chart, false);
  assert.throws(() => environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_CHART: "nee" }), /Invalid boolean/);
  const off = environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_CHART: "false" });
  // Een opgeslagen configuratie van vóór deze tool erft de omgevingsstandaard.
  assert.equal(normalizeConfig({ tools: { time: true } }, off).tools.chart, false);
  // De keuze in het beheerpaneel wint van de omgeving.
  assert.equal(mergeConfig({ tools: { chart: true } }, {}, off).tools.chart, true);
  assert.throws(() => mergeConfig({ tools: { chart: "true" } }, {}, off), /must be boolean/);
});

test("n8n policy offers the chart tool only when published as enabled; older policies stay valid", () => {
  const directory = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "govchat-chart-policy-"));
  const file = path.join(directory, "policy.json");
  const base = { calculator: true, nos_news: true, l1_news: true, holidays: true, time: true };
  const tools = [{ name: "govchat_chart_tool" }, { name: "govchat_time_tool" }];
  try {
    fs.writeFileSync(file, JSON.stringify({ tools: base, default_timezone: "Europe/Amsterdam" }));
    assert.deepEqual(policy.selectTools(tools, policy.readPolicy(file)).map((tool) => tool.name), ["govchat_time_tool"]);
    fs.writeFileSync(file, JSON.stringify({ tools: { ...base, chart: true }, default_timezone: "Europe/Amsterdam" }));
    assert.equal(policy.selectTools(tools, policy.readPolicy(file)).length, 2);
    fs.writeFileSync(file, JSON.stringify({ tools: { ...base, chart: "true" }, default_timezone: "Europe/Amsterdam" }));
    assert.equal(policy.readPolicy(file), null);
    assert.equal(policy.selectTools(tools, null).length, 0);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("orchestrator export and subworkflow match the generator", () => {
  const definition = generator.definitions.find((item) => item.key === "chart");
  const orchestrator = JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"))[0];
  const node = orchestrator.nodes.find((item) => item.name === "govchat_chart_tool");
  assert.equal(node.parameters.description, definition.description);
  assert.equal(node.parameters.workflowId.value, "govchat-utility-chart");
  assert.deepEqual(orchestrator.connections.govchat_chart_tool.ai_tool[0].map((edge) => edge.node).sort(), ["AI Agent External", "AI Agent Internal"]);
  assert.equal(fs.readFileSync(path.join(root, "agents/n8n/workflows/govchat-utility-chart.json"), "utf8"),
    JSON.stringify([generator.utilityWorkflow(definition)], null, 2) + "\n");
  // De voorbeeldaanroep in de toolbeschrijving moet zelf geldig zijn.
  const example = definition.description.match(/bijvoorbeeld: (\{.*?\})\. type:/)[1];
  assert.equal(validateChartSpec(JSON.parse(example)).type, "staaf");
  assert.match(definition.description, /verzin of schat geen cijfers/);
});

test("admin editor exposes the chart switch", () => {
  const html = fs.readFileSync(path.join(root, "services/admin-overlay/admin/views/orchestrator-editor.html"), "utf8");
  assert.match(html, /id="tool-chart" type="checkbox"/);
  assert.equal(html.match(/'time', 'chart'[,\]]/g).length, 2);
});

test("manual editor has one label per capability, including the chart", () => {
  const source = fs.readFileSync(path.join(root, "services/admin-overlay/admin/views/help-editor-assets/editor.js"), "utf8");
  const capabilities = JSON.parse(source.match(/const CAPABILITIES = (\[.*?\]);/)[1]);
  const labels = JSON.parse(source.match(/const CAP_LABELS = (\[.*?\]);/)[1]);
  assert.equal(labels.length, capabilities.length);
  assert.equal(labels[capabilities.indexOf("chart")], "Grafieken");
});
