"use strict";
// Luna/Terra/Sol: LibreChat modelSpecs -> bridge ?model=<tier> -> n8n chat model expression.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const root = path.resolve(__dirname, "..");
const TIERS = ["luna", "terra", "sol"];

function modelExpression() {
  const [workflow] = JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"));
  const node = workflow.nodes.find(item => item.name === "OpenAI Chat Model (Orchestrator)");
  assert.equal(node.parameters.model.mode, "id");
  const match = /^=\{\{([\s\S]*)\}\}$/.exec(node.parameters.model.value);
  assert.ok(match, "model must be an n8n expression");
  return (env, query, adminModel = "") => new Function("$env", "$", `return ${match[1]};`)(env, name => {
    if (name === "Detect Image Messages") return { first: () => ({ json: { orchestratorModel: adminModel } }) };
    assert.equal(name, "Webhook Orchestrator");
    return { first: () => ({ json: { query } }) };
  });
}

test("every modelSpec has a bridge route that passes its tier to the orchestrator webhook", () => {
  const config = yaml.load(fs.readFileSync(path.join(root, "librechat.yaml"), "utf8"));
  const routes = JSON.parse(fs.readFileSync(path.join(root, "bridge/models.json"), "utf8"));
  const specs = config.modelSpecs.list.filter(spec => spec.preset.endpoint === "govchat-orchestrator");
  assert.deepEqual(specs.map(spec => spec.preset.model), TIERS);
  assert.equal(specs.filter(spec => spec.default).map(spec => spec.name).join(), "luna");
  const endpoint = config.endpoints.custom.find(item => item.name === "govchat-orchestrator");
  for (const tier of TIERS) {
    assert.equal(routes[tier], `http://n8n:5678/webhook/orchestrator?model=${tier}`);
    assert.ok(endpoint.models.default.includes(tier));
  }
  assert.equal(routes["govchat-orchestrator"], "http://n8n:5678/webhook/orchestrator", "existing conversations keep working");
});

test("the model chosen in GovChat Admin wins; the environment is only the fallback", () => {
  const resolve = modelExpression();
  const env = { N8N_ORCHESTRATOR_MODEL_LUNA: "gpt-5.4", N8N_ORCHESTRATOR_MODEL_SOL: "gpt-6.2-sol" };
  assert.equal(resolve(env, { model: "sol" }, "admin-sol"), "admin-sol");
  assert.equal(resolve(env, { model: "sol" }, ""), "gpt-6.2-sol");
  assert.equal(resolve(env, { model: "sol" }, "  "), "gpt-6.2-sol");
});

test("the orchestrator workflow asks GovChat Admin for the model of the requested slot", () => {
  const [workflow] = JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"));
  const code = workflow.nodes.find(item => item.name === "Detect Image Messages").parameters.jsCode;
  assert.match(code, /\/api\/internal\/orchestrator\/models\?model=' \+ encodeURIComponent\(requestedSlot\)/);
  assert.match(code, /authorization: 'Bearer ' \+ promptToken/);
  assert.match(code, /orchestratorModel,\n/);
  assert.ok(code.indexOf("BEGIN MODEL CHOICE") > code.indexOf("const promptToken"));
});

test("the orchestrator maps the chosen tier to its LiteLLM model and falls back to Luna", () => {
  const resolve = modelExpression();
  const env = { N8N_ORCHESTRATOR_MODEL_LUNA: "gpt-5.4", N8N_ORCHESTRATOR_MODEL_TERRA: "gpt-6.1-terra", N8N_ORCHESTRATOR_MODEL_SOL: "gpt-6.2-sol" };
  assert.equal(resolve(env, { model: "luna" }), "gpt-5.4");
  assert.equal(resolve(env, { model: "terra" }), "gpt-6.1-terra");
  assert.equal(resolve(env, { model: " SOL " }), "gpt-6.2-sol");
  for (const query of [{}, undefined, { model: "constructor" }, { model: "__proto__" }, { model: "gpt-6.2-sol" }]) {
    assert.equal(resolve(env, query), "gpt-5.4");
  }
  assert.equal(resolve({ N8N_ORCHESTRATOR_MODEL_LUNA: "gpt-5.4", N8N_ORCHESTRATOR_MODEL_SOL: " " }, { model: "sol" }), "gpt-5.4");
  assert.equal(resolve({}, { model: "terra" }), "gpt-5.4");
});
