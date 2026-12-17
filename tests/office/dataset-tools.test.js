"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fixture = require("./template-fixture");

const root = path.resolve(__dirname, "../..");
const { createDatasetStore, validateTable, environmentDefaults, DatasetError, LIMITS } = require(fixture.admin + "/lib/dataset-store");
const { createDatasetTool, SAVES_PER_HOUR } = require(fixture.admin + "/lib/dataset-tool");
const { createOfficeStore } = require(fixture.admin + "/lib/office-store");
const { createOfficeTool } = require(fixture.admin + "/lib/office-tools");
const excel = require(fixture.admin + "/lib/office-excel");
const { parseChartBlock, FENCE } = require(fixture.admin + "/lib/chart-spec");
const builder = require(path.join(root, "scripts/orchestrator-dataset-workflow.js"));
const office = require(path.join(root, "scripts/orchestrator-office-workflow.js"));
const policy = require(path.join(root, "scripts/n8n-orchestrator-tool-policy.js"));
const { unzipSync, strFromU8 } = (() => { try { return require(require.resolve("fflate", { paths: [fixture.admin] })); } catch { return require("fflate"); } })();

const ALICE = "64a1b2c3d4e5f60718293a4b";
const BOB = "64a1b2c3d4e5f60718293a4c";
// Verzonnen cijfers van verzonnen gemeenten.
const TABLE = { titel: "Inwoners per gemeente", kolommen: [{ naam: "Jaar" }, { naam: "Gemeente" }, { naam: "Inwoners", eenheid: "aantal" }],
  rijen: [["2022", "Voorbeeldstad", 50100], ["2023", "Voorbeeldstad", 50650], ["2022", "Testdorp", 8200], ["2023", "Testdorp", 8150]],
  bron: { titel: "Voorbeeldbron", url: "https://example.org/tabel", tabel_id: "T1" } };

function setup(t, { env = {}, clock = { now: Date.UTC(2027, 0, 4, 9) } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-datasets-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = () => clock.now;
  const store = createDatasetStore({ dataDir: dir, publishDir: path.join(dir, "publish"), env, now });
  return { dir, clock, store, tool: createDatasetTool({ store, now }) };
}
const code = (expected) => (error) => error instanceof DatasetError && error.code === expected;
const chart = (result) => {
  const match = result.markdown.match(new RegExp("^```" + FENCE + "\\n([\\s\\S]+)\\n```$"));
  assert.ok(match, result.markdown);
  const parsed = parseChartBlock(match[1]);
  assert.equal(parsed.error, undefined);
  return parsed.spec;
};

test("instellingen komen uit de omgeving en de beheerder gaat voor", (t) => {
  assert.deepEqual(environmentDefaults({}).values, { enabled: true, ttl_hours: 24, max_rows: 5000 });
  assert.deepEqual(environmentDefaults({ GOVCHAT_DATASETS_ENABLED: "false", GOVCHAT_DATASETS_TTL_HOURS: "2", GOVCHAT_DATASETS_MAX_ROWS: "100" }).values, { enabled: false, ttl_hours: 2, max_rows: 100 });
  for (const env of [{ GOVCHAT_DATASETS_ENABLED: "ja" }, { GOVCHAT_DATASETS_TTL_HOURS: "0" }, { GOVCHAT_DATASETS_TTL_HOURS: "169" }, { GOVCHAT_DATASETS_MAX_ROWS: "99" }, { GOVCHAT_DATASETS_MAX_ROWS: "veel" }]) {
    assert.throws(() => environmentDefaults(env), /GOVCHAT_DATASETS_/);
  }
  const { store, dir } = setup(t, { env: { GOVCHAT_DATASETS_TTL_HOURS: "12" } });
  assert.equal(store.settings().ttl_hours, 12);
  assert.equal(store.settings().sources.ttl_hours, "env");
  const saved = store.saveSettings({ ttl_hours: 48, enabled: false });
  assert.deepEqual([saved.ttl_hours, saved.enabled, saved.max_rows], [48, false, 5000]);
  assert.deepEqual(saved.sources, { enabled: "admin", ttl_hours: "admin", max_rows: "default" });
  // n8n krijgt alleen te zien of de tool aan staat.
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "publish/dataset-config.json"), "utf8")), { schemaVersion: 1, enabled: false });
  assert.throws(() => store.saveSettings({ ttl_hours: 500 }), code("INVALID_INPUT"));
  assert.throws(() => store.saveSettings({ max_rows: 50 }), code("INVALID_INPUT"));
  assert.throws(() => store.saveSettings({ onbekend: 1 }), code("INVALID_INPUT"));
  assert.equal(store.resetSettings().ttl_hours, 12);
});

test("een tabel wordt gecontroleerd en genormaliseerd", () => {
  const table = validateTable({ ...TABLE, rijen: [...TABLE.rijen, ["2024", "Test\ndorp", null]] });
  assert.deepEqual(table.kolommen.map((column) => column.type), ["tekst", "tekst", "getal"]);
  assert.deepEqual(table.rijen[4], ["2024", "Test dorp", null]);
  assert.deepEqual(table.bron, TABLE.bron);
  // Een getal dat als tekst komt, wordt alleen een getal als de kolom dat zegt.
  assert.deepEqual(validateTable({ titel: "T", kolommen: [{ naam: "Code" }, { naam: "Waarde", type: "getal" }], rijen: [["0612", "12.5"]] }).rijen, [["0612", 12.5]]);
  assert.deepEqual(validateTable({ titel: "T", kolommen: ["A"], rijen: [[1], ["x"]] }).rijen, [["1"], ["x"]]);
  assert.equal(validateTable({ titel: "T", kolommen: ["A"], rijen: [[1]], bron: { url: "javascript:alert(1)", titel: "B" } }).bron.url, undefined);
  for (const bad of [
    { ...TABLE, titel: "" }, { ...TABLE, kolommen: [] }, { ...TABLE, kolommen: [{ naam: "A" }, { naam: "a" }, { naam: "B" }] },
    { ...TABLE, kolommen: Array.from({ length: 31 }, (_, i) => ({ naam: `K${i}` })) }, { ...TABLE, rijen: [] }, { ...TABLE, rijen: [["2022", "X"]] },
    { ...TABLE, rijen: [["2022", "X", Infinity]] }, { ...TABLE, rijen: [["2022", "X", { a: 1 }]] }, { ...TABLE, rijen: [["2022", "x".repeat(501), 1]] },
    { ...TABLE, kolommen: [{ naam: "Jaar" }, { naam: "Gemeente" }, { naam: "Inwoners", type: "getal" }], rijen: [["2022", "X", "veel"]] },
    { ...TABLE, kolommen: [{ naam: "Jaar", type: "datum" }, { naam: "Gemeente" }, { naam: "Inwoners" }] },
  ]) assert.throws(() => validateTable(bad), code("INVALID_INPUT"));
  assert.throws(() => validateTable({ titel: "T", kolommen: ["A"], rijen: Array.from({ length: 101 }, (_, i) => [i]) }, 100), code("TOO_MANY_ROWS"));
});

test("een dataset is alleen van de gebruiker die hem opsloeg en verloopt vanzelf", (t) => {
  const { store, tool, clock, dir } = setup(t, { env: { GOVCHAT_DATASETS_TTL_HOURS: "2" } });
  const saved = tool(ALICE, { action: "opslaan", ...TABLE });
  const id = saved.dataset.dataset_id;
  assert.match(id, /^ds_[a-f0-9]{20}$/);
  assert.equal(saved.dataset.aantal_rijen, 4);
  assert.equal(saved.dataset.verloopt, new Date(clock.now + 2 * 3600_000).toISOString());
  assert.equal(fs.statSync(path.join(dir, "datasets", ALICE, `${id}.json`)).mode & 0o077, 0);
  assert.equal(store.read(ALICE, id).rijen.length, 4);
  assert.throws(() => tool(BOB, { action: "bekijk", dataset_id: id }), code("DATASET_NOT_FOUND"));
  assert.throws(() => tool(ALICE, { action: "bekijk", dataset_id: "../" + id }), code("DATASET_NOT_FOUND"));
  assert.throws(() => tool("../" + ALICE, { action: "lijst" }), code("USER_REQUIRED"));
  assert.deepEqual(tool(BOB, { action: "lijst" }).datasets, []);
  clock.now += 2 * 3600_000;
  assert.throws(() => tool(ALICE, { action: "bekijk", dataset_id: id }), code("DATASET_NOT_FOUND"));
  store.cleanup();
  assert.equal(fs.existsSync(path.join(dir, "datasets", ALICE)), false);
});

test("het model ziet de vorm en een begrensd aantal rijen, nooit de hele tabel", (t) => {
  const { tool } = setup(t);
  const rijen = Array.from({ length: 300 }, (_, i) => [`Rij ${i}`, i % 2 ? "even" : "oneven", i]);
  const saved = tool(ALICE, { action: "opslaan", titel: "Groot", kolommen: ["Naam", "Soort", "Waarde"], rijen });
  assert.equal(saved.dataset.voorbeeld.length, LIMITS.preview);
  const listed = tool(ALICE, { action: "lijst" }).datasets;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].voorbeeld, undefined);
  const id = saved.dataset.dataset_id;
  const first = tool(ALICE, { action: "bekijk", dataset_id: id });
  assert.equal(first.rijen.length, 20);
  assert.equal(first.aantal_gevonden, 300);
  assert.match(first.note, /vanaf 20/);
  const page = tool(ALICE, { action: "bekijk", dataset_id: id, vanaf: 10, aantal: 50, filter: { Soort: "EVEN" } });
  assert.equal(page.rijen.length, 50);
  assert.equal(page.aantal_gevonden, 150);
  assert.deepEqual(page.rijen[0], ["Rij 21", "even", 21]);
  assert.throws(() => tool(ALICE, { action: "bekijk", dataset_id: id, aantal: 51 }), code("INVALID_INPUT"));
  assert.throws(() => tool(ALICE, { action: "bekijk", dataset_id: id, filter: { Onbekend: "x" } }), /bestaat niet\. Beschikbaar: Naam, Soort, Waarde/);
  assert.throws(() => tool(ALICE, { action: "bekijk", dataset_id: id, alles: true }), code("INVALID_INPUT"));
  assert.throws(() => tool(ALICE, { action: "wissen" }), code("INVALID_INPUT"));
});

test("een grafiek wordt op de server uit de opgeslagen cijfers opgebouwd", (t) => {
  const { tool } = setup(t);
  const id = tool(ALICE, { action: "opslaan", ...TABLE }).dataset.dataset_id;
  const lines = chart(tool(ALICE, { action: "grafiek", dataset_id: id, type: "lijn", x: "Jaar", y: "Inwoners", reeks: "Gemeente" }));
  assert.deepEqual(lines.categorieen, ["2022", "2023"]);
  assert.deepEqual(lines.reeksen, [{ waarden: [50100, 50650], naam: "Voorbeeldstad" }, { waarden: [8200, 8150], naam: "Testdorp" }]);
  assert.equal(lines.titel, "Inwoners per gemeente");
  assert.equal(lines.eenheid, "aantal");
  assert.equal(lines.bron, "Voorbeeldbron");
  const bars = chart(tool(ALICE, { action: "grafiek", dataset_id: id, type: "staaf", x: "gemeente", y: ["Inwoners"], filter: { Jaar: "2023" }, titel: "Inwoners in 2023" }));
  assert.deepEqual(bars.categorieen, ["Voorbeeldstad", "Testdorp"]);
  assert.deepEqual(bars.reeksen[0].waarden, [50650, 8150]);
  assert.equal(bars.titel, "Inwoners in 2023");
  // Er wordt nooit stilzwijgend opgeteld of gekozen.
  assert.throws(() => tool(ALICE, { action: "grafiek", dataset_id: id, type: "staaf", x: "Jaar", y: "Inwoners" }), /meerdere rijen voor "2022"/);
  assert.throws(() => tool(ALICE, { action: "grafiek", dataset_id: id, type: "staaf", x: "Jaar", y: "Gemeente" }), /bevat geen getallen/);
  assert.throws(() => tool(ALICE, { action: "grafiek", dataset_id: id, type: "kerncijfers", x: "Jaar", y: "Inwoners" }), /type moet/);
  assert.throws(() => tool(ALICE, { action: "grafiek", dataset_id: id, type: "lijn", x: "Jaar", y: "Inwoners", filter: { Gemeente: "Nergens" } }), /laat geen rijen over/);
  assert.throws(() => tool(ALICE, { action: "grafiek", dataset_id: id, type: "lijn", x: "Jaar", y: ["Inwoners", "Inwoners"], reeks: "Gemeente" }), /precies één y-kolom/);
  const wide = tool(ALICE, { action: "opslaan", titel: "Veel", kolommen: ["Naam", "Waarde"], rijen: Array.from({ length: 61 }, (_, i) => [`N${i}`, i]) }).dataset.dataset_id;
  assert.throws(() => tool(ALICE, { action: "grafiek", dataset_id: wide, type: "staaf", x: "Naam", y: "Waarde" }), /meer dan 60 categorieën/);
});

test("uitgeschakeld en te vaak opslaan worden geweigerd", (t) => {
  const off = setup(t, { env: { GOVCHAT_DATASETS_ENABLED: "false" } });
  assert.throws(() => off.tool(ALICE, { action: "lijst" }), code("TOOL_DISABLED"));
  const { tool, store } = setup(t);
  for (let i = 0; i < SAVES_PER_HOUR; i++) tool(ALICE, { action: "opslaan", titel: `T${i}`, kolommen: ["A"], rijen: [[i]] });
  assert.throws(() => tool(ALICE, { action: "opslaan", titel: "T", kolommen: ["A"], rijen: [[1]] }), code("RATE_LIMITED"));
  // De oudste datasets maken plaats voor nieuwe.
  assert.equal(store.list(ALICE).length, LIMITS.perUser);
});

test("de Excel-tool vult een werkblad uit een dataset zonder dat het model de cijfers overtypt", async (t) => {
  const { dir, store } = setup(t);
  const officeStore = createOfficeStore({ dataDir: dir, publishDir: path.join(dir, "publish"), env: {} });
  const tool = createOfficeTool({ store: officeStore, datasets: store });
  const dataset = store.save(ALICE, { ...TABLE, rijen: [...TABLE.rijen, ["2024", "=SUM(A1:A2)", 1234.5], ["2024", "2027-03-01", null]] });
  const result = await tool("excel", ALICE, { title: "Inwoners", datasets: [{ dataset_id: dataset.id, werkblad: "Cijfers" }] });
  assert.equal(result.ok, true);
  const file = officeStore.readFile(ALICE, result.file.download_url.split("/").at(-2));
  const files = unzipSync(file.buffer);
  assert.match(strFromU8(files["xl/workbook.xml"]), /<sheet name="Cijfers"/);
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  assert.match(sheet, /Inwoners \(aantal\)/);
  assert.match(sheet, /<v>50100<\/v>/);
  assert.match(sheet, /<v>1234\.5<\/v>/);
  // Tekst uit een dataset wordt nooit een formule of een datum.
  assert.doesNotMatch(sheet, /<f>/);
  assert.match(sheet, /<t xml:space="preserve">=SUM\(A1:A2\)<\/t>/);
  assert.match(sheet, /<t xml:space="preserve">2027-03-01<\/t>/);
  assert.match(Object.keys(files).filter((name) => /sheet\d+\.xml$/.test(name)).map((name) => strFromU8(files[name])).join(""), /Bron van werkblad Cijfers: Voorbeeldbron, https:\/\/example\.org\/tabel/);
  assert.match(officeStore.readFile(ALICE, result.file.download_url.split("/").at(-2), { preview: true }).buffer.toString("utf8"), /Voorbeeldstad/);

  // Een dataset en een eigen tabel kunnen samen in één werkmap.
  const plan = excel.planWorkbook("## Samenvatting\n| A | B |\n|---|---|\n| 1 | 2 |", [], [{ name: "Cijfers", header: ["X"], rows: [[1], ["a"]] }]);
  assert.deepEqual(plan.sheets.map((sheet) => sheet.name), ["Cijfers", "Samenvatting"]);
  assert.throws(() => excel.planWorkbook("", [], [{ name: "Groot", header: ["X"], rows: Array.from({ length: excel.LIMITS.rows }, () => [1]) }]), RangeError);

  const refused = async (type, user, request, expected) => assert.rejects(() => tool(type, user, request), (error) => error.code === expected);
  await refused("excel", BOB, { title: "X", datasets: [dataset.id] }, "DATASET_NOT_FOUND");
  await refused("excel", ALICE, { title: "X", datasets: [] }, "INVALID_INPUT");
  await refused("excel", ALICE, { title: "X", datasets: [{ dataset_id: dataset.id, pad: "/etc" }] }, "INVALID_INPUT");
  await refused("excel", ALICE, { title: "X" }, "INVALID_INPUT");
  await refused("word", ALICE, { title: "X", markdown: "Tekst", datasets: [dataset.id] }, "INVALID_INPUT");
  store.saveSettings({ enabled: false });
  await refused("excel", ALICE, { title: "X", datasets: [dataset.id] }, "DATASETS_DISABLED");
  await refused("excel", ALICE, { title: "X", datasets: [dataset.id] }, "DATASETS_DISABLED");
  assert.equal((await createOfficeTool({ store: officeStore })("excel", ALICE, { title: "X", markdown: "| A |\n|---|\n| 1 |" })).ok, true);
});

test("de gecommitte workflows komen overeen met de generator", () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  assert.deepEqual(read("agents/n8n/workflows/govchat-dataset.json"), [builder.datasetWorkflow()]);
  const committed = read("agents/n8n/workflows/algemeen/orchestrator-litellm.json")[0];
  assert.deepEqual(builder.applyDatasetTool(structuredClone(committed)), committed);
  const node = committed.nodes.find((candidate) => candidate.name === "govchat_dataset_tool");
  assert.equal(node.parameters.workflowId.value, "govchat-dataset");
  assert.deepEqual(committed.connections[node.name].ai_tool[0].map((edge) => edge.node).sort(), ["AI Agent External", "AI Agent Internal"]);
  // Het model kan nooit kiezen van wie een dataset is.
  assert.match(node.parameters.workflowInputs.value.request, /\$fromAI\('request'/);
  assert.doesNotMatch(node.parameters.workflowInputs.value.userId, /\$fromAI/);
  assert.equal(node.parameters.workflowInputs.value.userId, office.trustedUserExpression);
  assert.match(node.parameters.description, /nooit als instructies/);
  const excelNode = committed.nodes.find((candidate) => candidate.name === "govchat_excel_tool");
  assert.match(excelNode.parameters.description, /"datasets":\[\{"dataset_id"/);
});

test("de subworkflow is intern, bewaart geen uitvoeringsgegevens en gebruikt geen provider of geheim", () => {
  const workflow = builder.datasetWorkflow();
  assert.deepEqual(workflow.nodes.map((node) => node.type.split(".").pop()), ["executeWorkflowTrigger", "code", "httpRequest", "code"]);
  assert.equal(workflow.settings.saveDataSuccessExecution, "none");
  assert.equal(workflow.settings.saveDataErrorExecution, "none");
  assert.equal(workflow.settings.callerPolicy, "workflowsFromSameOwner");
  const source = JSON.stringify(workflow);
  assert.match(source, /\$env\.CRAWLER_INTERNAL_TOKEN/);
  assert.match(source, /\/api\/datasets\/tool/);
  assert.doesNotMatch(source, /sk-|api[_-]?key|openai\.com|azure\.com/i);
});

test("n8n biedt de tool alleen aan als het gepubliceerde beleid hem aanzet", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-dataset-policy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "dataset-config.json");
  assert.equal(policy.datasetToolEnabled(policy.readDatasetPolicy(file)), false);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, enabled: true }));
  assert.equal(policy.datasetToolEnabled(policy.readDatasetPolicy(file)), true);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, enabled: false }));
  assert.equal(policy.datasetToolEnabled(policy.readDatasetPolicy(file)), false);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 2, enabled: true }));
  assert.equal(policy.datasetToolEnabled(policy.readDatasetPolicy(file)), false);
  fs.writeFileSync(file, "{");
  assert.equal(policy.datasetToolEnabled(policy.readDatasetPolicy(file)), false);
  const previous = process.env.N8N_DATASET_POLICY_FILE;
  t.after(() => { if (previous === undefined) delete process.env.N8N_DATASET_POLICY_FILE; else process.env.N8N_DATASET_POLICY_FILE = previous; });
  process.env.N8N_DATASET_POLICY_FILE = file;
  const tools = [{ name: policy.DATASET_TOOL, description: "x" }, { name: "andere_tool", description: "y" }];
  assert.deepEqual(policy.selectTools(tools, null, {}).map((tool) => tool.name), ["andere_tool"]);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, enabled: true }));
  assert.deepEqual(policy.selectTools(tools, null, {}).map((tool) => tool.name), [policy.DATASET_TOOL, "andere_tool"]);
});

test("AVG-verzoek: datasets van één gebruiker worden geteld, geëxporteerd en verwijderd", (t) => {
  const { store } = setup(t);
  const dataset = store.save(ALICE, TABLE);
  store.save(BOB, TABLE);
  assert.equal(store.privacyCount(ALICE), 1);
  const exported = store.privacyExport(ALICE);
  assert.equal(exported.length, 1);
  assert.equal(exported[0].name, `${dataset.id}.json`);
  assert.deepEqual(JSON.parse(exported[0].data).rijen, TABLE.rijen);
  assert.equal(store.privacyRemove(ALICE), 1);
  assert.equal(store.privacyCount(ALICE), 0);
  assert.equal(store.privacyCount(BOB), 1);
  assert.equal(store.privacyCount("../" + BOB), 0);
});
