"use strict";

// Tools combineren: instelbaar stappenmaximum (env + beheer) en de ketenregel in de orkestrator.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const { environmentDefaults, normalizeConfig, mergeConfig, MAX_STEPS } = require("../../services/admin-overlay/admin/lib/orchestrator-config");
const chain = require("../../scripts/orchestrator-chain-workflow");
const workflowFile = path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json");
const loadWorkflow = () => JSON.parse(fs.readFileSync(workflowFile, "utf8"))[0];
const node = (workflow, id) => workflow.nodes.find((candidate) => candidate.id === id);
const evaluate = (expression, $json) => vm.runInNewContext(expression.slice(3, -2), { $json, JSON, Math, String, Number, Error });

test("stappenmaximum: standaard, omgeving en beheer (beheer wint)", () => {
  assert.equal(MAX_STEPS.default, chain.DEFAULT_MAX_STEPS, "één standaard in beheer en workflow");
  assert.equal(MAX_STEPS.min, chain.MIN_MAX_STEPS);
  assert.equal(MAX_STEPS.max, chain.MAX_MAX_STEPS);
  assert.equal(environmentDefaults({}).max_steps, 12);
  assert.equal(environmentDefaults({ N8N_ORCHESTRATOR_MAX_STEPS: "" }).max_steps, 12);
  assert.equal(environmentDefaults({ N8N_ORCHESTRATOR_MAX_STEPS: " 20 " }).max_steps, 20);
  for (const value of ["1", "31", "abc", "8.5", "-3"]) {
    assert.throws(() => environmentDefaults({ N8N_ORCHESTRATOR_MAX_STEPS: value }), /max_steps/, `ongeldige omgevingswaarde ${value}`);
  }
  const defaults = environmentDefaults({ N8N_ORCHESTRATOR_MAX_STEPS: "20" });
  assert.equal(normalizeConfig({}, defaults).max_steps, 20, "oude opgeslagen config zonder veld volgt de omgeving");
  assert.equal(normalizeConfig({ max_steps: 6 }, defaults).max_steps, 6, "beheerwaarde wint van de omgeving");
  const saved = mergeConfig({ max_steps: 15 }, {}, defaults);
  assert.equal(saved.max_steps, 15);
  assert.equal(mergeConfig({ default_timezone: "UTC" }, saved, defaults).max_steps, 15, "andere wijziging laat het maximum staan");
  for (const value of [1, 31, 4.5, "12", null, true]) assert.throws(() => mergeConfig({ max_steps: value }, {}, defaults), /max_steps/);
});

test("workflow-export is het resultaat van de generator (idempotent)", () => {
  const before = fs.readFileSync(workflowFile, "utf8");
  const data = JSON.parse(before);
  chain.applyToolChaining(data[0]);
  assert.equal(JSON.stringify(data, null, 2) + "\n", before, "draai node scripts/orchestrator-chain-workflow.js en commit het resultaat");
  assert.throws(() => chain.applyToolChaining({ id: "iets-anders", nodes: [] }), /Alleen de GovChat-orkestrator/);
});

test("beide agents krijgen het ingestelde maximum; ongeldig valt terug op de standaard", () => {
  const workflow = loadWorkflow();
  for (const id of ["AIAgentOrchestrator", "AIAgentInternal"]) {
    const agent = node(workflow, id) || workflow.nodes.find((candidate) => candidate.name === "AI Agent Internal");
    const expression = agent.parameters.options.maxIterations;
    assert.equal(expression, chain.MAX_ITERATIONS);
    assert.equal(evaluate(expression, { orchestratorMaxSteps: 20 }), 20);
    assert.equal(evaluate(expression, { orchestratorMaxSteps: 2 }), 2);
    for (const bad of [undefined, null, "20", 1, 31, 7.5, NaN]) {
      const value = evaluate(expression, { orchestratorMaxSteps: bad });
      assert.equal(value, 12, `ongeldige waarde ${String(bad)}`);
      assert.equal(typeof value, "number", "n8n eist een getal voor maxIterations");
    }
  }
});

test("ketenregel staat één keer in beide systeemprompts en noemt het aantal toolrondes", () => {
  const workflow = loadWorkflow();
  for (const agent of workflow.nodes.filter((candidate) => candidate.type.endsWith(".agent"))) {
    const expression = agent.parameters.options.systemMessage;
    assert.equal(expression.split(chain.MARKER).length - 1, 1, `${agent.name}: regel precies één keer`);
    const marker = "\n[govchat-stream-id:11111111-1111-4111-8111-111111111111]";
    const prompt = (maxSteps) => evaluate(expression, { orchestratorPrompt: "Organisatieprompt.", orchestratorMaxSteps: maxSteps,
      body: { streamId: "11111111-1111-4111-8111-111111111111" }, mcp_capabilities: [] });
    const standard = prompt(undefined);
    assert.match(standard, /\[TOOLS COMBINEREN\] Gebruik een tool alleen als/, "toolkeuzeregel staat vooraan in de regel");
    assert.match(standard, /Heeft een vraag meerdere stappen nodig/);
    assert.match(standard, /hooguit 11 toolrondes/, "standaard 12 stappen = 11 toolrondes plus het antwoord");
    assert.match(prompt(5), /hooguit 4 toolrondes/);
    assert.ok(standard.endsWith(marker), "stream-marker blijft het einde van de prompt");
    assert.ok(standard.startsWith("Organisatieprompt."), "organisatieprompt blijft vooraan");
  }
});

test("een eerdere versie van de regel wordt op zijn plek vervangen, niet verdubbeld", () => {
  const workflow = loadWorkflow();
  const agent = node(workflow, "AIAgentOrchestrator");
  const current = agent.parameters.options.systemMessage;
  agent.parameters.options.systemMessage = current.replace("bepaal dan eerst welke tools", "OUDE TEKST welke tools");
  assert.notEqual(agent.parameters.options.systemMessage, current);
  agent.parameters.options.maxIterations = 8;
  chain.applyToolChaining(workflow);
  assert.equal(agent.parameters.options.systemMessage, current);
  assert.equal(agent.parameters.options.maxIterations, chain.MAX_ITERATIONS);
});

test("de workflow leest het maximum: beheer > omgeving > standaard, en faalt nooit op een onbereikbaar beheer", async () => {
  const code = node(loadWorkflow(), "DetectImageMessages").parameters.jsCode;
  const begin = code.indexOf("// BEGIN MAX STEPS"), end = code.indexOf("// END MAX STEPS");
  assert.ok(begin > 0 && end > begin);
  assert.equal(code.split("// BEGIN MAX STEPS").length - 1, 1);
  assert.match(code, /orchestratorModel,\n {4}orchestratorMaxSteps,\n/, "waarde gaat mee naar de agent");
  const block = code.slice(begin, end);
  const run = async (env, config) => {
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    const fn = new AsyncFunction("$env", "requestJson", "overlayConfigUrl", `${block}\nreturn orchestratorMaxSteps;`);
    return fn(env, async () => { if (config instanceof Error) throw config; return config; }, "http://beheer.invalid/config");
  };
  assert.equal(await run({}, {}), 12);
  assert.equal(await run({ N8N_ORCHESTRATOR_MAX_STEPS: "9" }, {}), 9);
  assert.equal(await run({ N8N_ORCHESTRATOR_MAX_STEPS: "9" }, { max_steps: 20 }), 20);
  assert.equal(await run({ N8N_ORCHESTRATOR_MAX_STEPS: "9" }, new Error("onbereikbaar")), 9);
  assert.equal(await run({ N8N_ORCHESTRATOR_MAX_STEPS: "99" }, { max_steps: "veel" }), 12, "ongeldige waarden vallen terug");
  assert.equal(await run({}, { max_steps: 31 }), 12);
});

test("de statistiekgenerator laat het instelbare maximum staan", () => {
  const { applyStatisticsTool } = require("../../scripts/openbesluitvorming-statistics-workflow");
  const workflow = loadWorkflow();
  applyStatisticsTool(workflow);
  for (const agent of workflow.nodes.filter((candidate) => candidate.type.endsWith(".agent"))) {
    assert.equal(agent.parameters.options.maxIterations, chain.MAX_ITERATIONS, agent.name);
  }
});

test("instelling is doorgegeven en beschreven", () => {
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const compose = read("docker-compose.yml");
  assert.equal(compose.split("N8N_ORCHESTRATOR_MAX_STEPS: ${N8N_ORCHESTRATOR_MAX_STEPS:-12}").length - 1, 2, "n8n en n8n-runners");
  assert.match(compose, /- N8N_ORCHESTRATOR_MAX_STEPS=\$\{N8N_ORCHESTRATOR_MAX_STEPS:-12\}/, "admin-overlay");
  assert.match(read(".env.example"), /^N8N_ORCHESTRATOR_MAX_STEPS='12'$/m);
  const editor = read("services/admin-overlay/admin/views/orchestrator-editor.html");
  assert.match(editor, /id="orchestratorMaxSteps" type="number" min="2" max="30"/);
  assert.match(editor, /orchestratorData\.max_steps = Number\(maxSteps\.value\)/);
  for (const file of ["docs/orchestrator-tools-combineren.md", "README.md", "docs/orchestrator-utility-tools.md"]) {
    assert.match(read(file), /N8N_ORCHESTRATOR_MAX_STEPS/, file);
  }
});
