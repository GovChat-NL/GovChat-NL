'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { REQUEST_META_LABEL, TITLE_REQUEST_MARKER } = require('../shared');
const { STEPS, TOOLS, STEP_AGENT_INPUTS, buildOrchestratorWorkflow, buildStepAgentWorkflow, buildAll } = require('../generate-workflow');
const { stepFromTemplate } = require('../template');
const { TEST_TEMPLATE } = require('./fixtures/template-fixture');
// The id of a default substep, by its number in the default template.
const idOf = (label) =>
  TEST_TEMPLATE.steps.flatMap((step) => stepFromTemplate(TEST_TEMPLATE, step.id).substeps).find((substep) => substep.label === label).id;


const orchestrator = buildOrchestratorWorkflow(STEPS)[0];
const agents = STEPS.map((step) => buildStepAgentWorkflow(step)[0]);
const workflows = [orchestrator, ...agents];

/** Runs the code of a Code node the way n8n does: with `$json` (the item
 *  that comes in), `$env`, and `$('name')` for the output of an earlier
 *  node. Nothing else is in scope, so a function or constant the generator
 *  forgot to copy in fails here. */
function runCode(workflow, name, $json, earlier = {}, env = {}) {
  const node = workflow.nodes.find((n) => n.name === name);
  assert.ok(node && node.type === 'n8n-nodes-base.code', `${workflow.name} has a Code node "${name}"`);
  const $ = (other) => {
    assert.ok(other in earlier, `"${name}" reads "${other}", which did not run`);
    return { first: () => ({ json: earlier[other] }) };
  };
  const items = new Function('$json', '$env', '$', node.parameters.jsCode)($json, env, $);
  assert.ok(Array.isArray(items) && items.length === 1 && items[0].json, `"${name}" returns one item`);
  return items[0].json;
}

test('the generated files are up to date with the source', () => {
  for (const file of buildAll()) {
    assert.equal(fs.readFileSync(file.path, 'utf-8'), JSON.stringify(file.data, null, 2) + '\n', `${file.path}: run "node generate-workflow.js"`);
  }
});

test('every workflow has a stable id, and every node is connected to nodes that exist', () => {
  assert.equal(new Set(workflows.map((w) => w.id)).size, workflows.length);
  for (const w of workflows) {
    const names = new Set(w.nodes.map((n) => n.name));
    assert.equal(names.size, w.nodes.length, `${w.name}: node names are unique`);
    assert.equal(new Set(w.nodes.map((n) => n.id)).size, w.nodes.length, `${w.name}: node ids are unique`);
    const linked = new Set();
    for (const [from, kinds] of Object.entries(w.connections)) {
      assert.ok(names.has(from), `${w.name}: connection from unknown node "${from}"`);
      linked.add(from);
      for (const outputs of Object.values(kinds)) {
        for (const targets of outputs) {
          for (const target of targets) {
            assert.ok(names.has(target.node), `${w.name}: connection to unknown node "${target.node}"`);
            linked.add(target.node);
          }
        }
      }
    }
    for (const name of names) assert.ok(linked.has(name), `${w.name}: node "${name}" is not connected`);
  }
});

test('the orchestrator keeps the address the bridge calls, and has one tool per step', () => {
  const webhook = orchestrator.nodes.find((n) => n.type === 'n8n-nodes-base.webhook');
  assert.equal(webhook.parameters.path, 'beleidskompas-orchestrator');
  assert.equal(orchestrator.id, 'govchat-beleidskompas-orchestrator');
  const tools = orchestrator.nodes.filter((n) => n.type.endsWith('toolWorkflow'));
  assert.deepEqual(tools.map((t) => t.name), STEPS.map((step) => `stap${step.nr}_agent`));
  assert.deepEqual(tools.map((t) => t.parameters.workflowId.value), agents.map((a) => a.id));
});

test('a tool passes exactly the inputs the called workflow declares, and the model fills only what it may', () => {
  const declared = (w) => w.nodes.find((n) => n.type.endsWith('executeWorkflowTrigger')).parameters.workflowInputs.values.map((v) => v.name);
  for (const agent of agents) assert.deepEqual(declared(agent), STEP_AGENT_INPUTS);

  for (const tool of orchestrator.nodes.filter((n) => n.type.endsWith('toolWorkflow'))) {
    const inputs = tool.parameters.workflowInputs;
    assert.deepEqual(Object.keys(inputs.value), STEP_AGENT_INPUTS);
    assert.deepEqual(inputs.schema.map((s) => s.id), STEP_AGENT_INPUTS);
    const filledByModel = Object.entries(inputs.value).filter(([, value]) => value.includes('$fromAI')).map(([name]) => name);
    assert.deepEqual(filledByModel, ['substep_label', 'assignment']);
  }
});

/** The tools of an agent that call the admin at an address ending in `address`. */
function adminTools(agent, address) {
  return agent.nodes.filter((n) => n.type.endsWith('httpRequestTool') && n.parameters.url.endsWith(address));
}

test('the agent of every step can search the documents of its own step, and the model fills only the question', () => {
  for (const [i, agent] of agents.entries()) {
    const tools = adminTools(agent, '/api/beleidskompas/search');
    assert.equal(tools.length, 1, `${agent.name} has one search tool`);
    const [tool] = tools;
    assert.equal(agent.connections[tool.name].ai_tool[0][0].node, `AI Agent Stap ${STEPS[i].nr}`);
    assert.ok(tool.parameters.jsonBody.includes(`step_id: "${STEPS[i].id}"`));
    assert.ok(tool.parameters.jsonBody.includes("substep_id: $('Opdracht opbouwen').first().json.substep_id"));
    assert.equal(tool.parameters.jsonBody.match(/\$fromAI/g).length, 1);
    assert.ok(tool.parameters.jsonBody.includes("question: $fromAI("));
    // The case comes from the workflow, so the model cannot search another chat.
    assert.ok(tool.parameters.jsonBody.includes("case_id: $('Opdracht opbouwen').first().json.case_id"));
  }
});

test('the agent of every step can read the section around a passage of its own step, and the model fills only the passage id', () => {
  for (const [i, agent] of agents.entries()) {
    const tools = adminTools(agent, '/api/beleidskompas/section');
    assert.equal(tools.length, 1, `${agent.name} has one section tool`);
    const [tool] = tools;
    assert.equal(agent.connections[tool.name].ai_tool[0][0].node, `AI Agent Stap ${STEPS[i].nr}`);
    assert.ok(tool.parameters.jsonBody.includes(`step_id: "${STEPS[i].id}"`));
    assert.ok(tool.parameters.jsonBody.includes("substep_id: $('Opdracht opbouwen').first().json.substep_id"));
    assert.ok(tool.parameters.jsonBody.includes("case_id: $('Opdracht opbouwen').first().json.case_id"));
    assert.equal(tool.parameters.jsonBody.match(/\$fromAI/g).length, 1);
    assert.ok(tool.parameters.jsonBody.includes("chunk_id: $fromAI("));
  }
});

test('every agent has all the tools, each connected to its agent, and the model fills only the fields it should', () => {
  for (const agent of agents) {
    const names = agent.nodes.filter((n) => n.type.endsWith('httpRequestTool')).map((n) => n.name);
    assert.deepEqual(names, Object.values(TOOLS).map((tool) => tool.name), agent.name);
  }

  for (const [i, agent] of agents.entries()) {
    const [score] = adminTools(agent, '/api/beleidskompas/instruments/score');
    const [info] = adminTools(agent, '/api/beleidskompas/instruments/info');
    const [search] = adminTools(agent, '/api/beleidskompas/search');
    for (const tool of [score, info, search]) {
      assert.equal(agent.connections[tool.name].ai_tool[0][0].node, `AI Agent Stap ${STEPS[i].nr}`);
      // The admin checks the step and the substep against the live template.
      assert.ok(tool.parameters.jsonBody.includes(`step_id: "${STEPS[i].id}"`), tool.name);
      assert.ok(tool.parameters.jsonBody.includes("substep_id: $('Opdracht opbouwen').first().json.substep_id"), tool.name);
    }

    const filledByModel = score.parameters.jsonBody.match(/(\w+): \$fromAI/g).map((field) => field.split(':')[0]);
    assert.deepEqual(filledByModel, ['intervention_reasons', 'role', 'steering', 'legal_basis', 'stakeholders']);

    assert.equal(info.name, 'Instrumentinfo');
    assert.equal(info.parameters.jsonBody.match(/\$fromAI/g).length, 1);
    assert.ok(info.parameters.jsonBody.includes('name: $fromAI('));
    // The outcome of the info tool is not shown in the chat as a turn of its own.
    assert.equal(agent.nodes.some((n) => n.name.includes('(Instrumentinfo)')), false);
  }
});

test('every step stores what a tool returned as a turn of its own, before the report, only for a tool that is shown in the chat', () => {
  for (const agent of agents) {
    const stores = agent.nodes.filter((n) => n.name.startsWith('Uitkomst opslaan'));
    assert.equal(stores.length, 1, agent.name);
    const [store] = stores;
    assert.equal(store.name, 'Uitkomst opslaan (Instrumentenkiezer)');
    assert.match(store.parameters.url, /\/turns$/);
    assert.ok(store.parameters.jsonBody.includes('kind: $json.kind') && store.parameters.jsonBody.includes('data: $json.data'));

    const next = (name, branch = 0) => agent.connections[name].main[branch][0].node;
    assert.equal(next('Antwoord verwerken'), 'Uitkomst voor de chat (Instrumentenkiezer)');
    assert.equal(next('Uitkomst gevonden? (Instrumentenkiezer)', 0), store.name);
    assert.equal(next('Uitkomst gevonden? (Instrumentenkiezer)', 1), 'Rapport gemaakt?');
    assert.equal(next(store.name), 'Rapport gemaakt?');

    // A failure in either node does not stop the workflow, so the report is still made.
    const lookUp = agent.nodes.find((n) => n.name.startsWith('Uitkomst voor de chat'));
    assert.deepEqual([lookUp.onError, store.onError], ['continueRegularOutput', 'continueRegularOutput']);
  }
});

test('the turn for the chat says in its text what the instrument score returned', () => {
  const stepAgent = agents[STEPS.findIndex((step) => step.id === 'stap3')];
  const agentNode = stepAgent.nodes.find((n) => n.type === '@n8n/n8n-nodes-langchain.agent');

  // What the score returns for a case without an answer about steering.
  // Twelve instruments with the same score and points. The first two have
  // the same name.
  const scored = (instrument, category) => ({ instrument, category, score: 86, points: { steering: 94, role: 100, intervention_reasons: 90, legal_basis: 60, stakeholders: 60 } });
  const instruments = [
    scored('Projectbesluit', 'Omgevingswet'),
    scored('Projectbesluit', 'Grond & Vastgoed'),
    ...Array.from({ length: 10 }, (_, index) => scored(`Instrument ${index + 3}`, 'Financieel')),
  ];
  const points = '(sturing 94, rol 100, reden voor overheidsinterventie 90, wettelijke basis 60, belanghebbenden 60)';
  const returned = {
    answers: { intervention_reasons: ['marktfalen', 'publiek_goed_dienst'], role: 'stimuleren', stakeholders: [] },
    assumed_answers: { steering: 'neutraal' },
    weights: { steering: 30, role: 24, intervention_reasons: 22, legal_basis: 14, stakeholders: 10 },
    instruments,
  };
  const agentReply = { intermediateSteps: [{ action: { tool: 'Instrumentenkiezer', toolInput: {} }, observation: JSON.stringify(returned) }] };

  const turn = runCode(stepAgent, 'Uitkomst voor de chat (Instrumentenkiezer)', {}, {
    'Opdracht opbouwen': { case_id: 'c1', user_id: 'u1', step_id: 'stap3', substep_id: 's1' },
    [agentNode.name]: agentReply,
  });

  // The explanation of the tool goes along, for the page to show above the scores.
  assert.deepEqual(turn.data, { ...returned, explanation: { title: 'Instrumentenkiezer', paragraphs: require('../tools/instrument-score').explanation } });
  assert.deepEqual(turn.text.split('\n'), [
    'Uitkomst van "Instrumentenkiezer". De gebruiker ziet deze uitkomst in de chat.',
    'Gerekend met: sturing niet ingevuld, gerekend met neutraal; rol stimuleren; reden voor overheidsinterventie marktfalen, publiek goed dienst; wettelijke basis niet ingevuld; belanghebbenden niet ingevuld.',
    'Zo zwaar telt elk antwoord mee in de score: sturing 30%, rol 24%, reden voor overheidsinterventie 22%, wettelijke basis 14%, belanghebbenden 10%.',
    'De instrumenten met de hoogste score, en tussen haakjes de punten per antwoord:',
    `1. Projectbesluit (Omgevingswet) 86 ${points}`,
    `2. Projectbesluit (Grond & Vastgoed) 86 ${points}`,
    ...Array.from({ length: 8 }, (_, index) => `${index + 3}. Instrument ${index + 3} 86 ${points}`),
    'De gebruiker kan in de chat ook de andere 2 instrumenten met hun score zien.',
  ]);
});

test('every agent and chain has a model, and a failing model or store call does not stop its workflow', () => {
  for (const w of workflows) {
    for (const agent of w.nodes.filter((n) => /\.(agent|chainLlm)$/.test(n.type))) {
      const models = Object.entries(w.connections).filter(([, kinds]) => kinds.ai_languageModel && kinds.ai_languageModel[0][0].node === agent.name);
      assert.equal(models.length, 1, `${w.name}: ${agent.name} has one model`);
      assert.equal(agent.onError, 'continueRegularOutput');
    }
    for (const call of w.nodes.filter((n) => n.type.endsWith('.httpRequest'))) assert.equal(call.onError, 'continueRegularOutput');
  }
});

// --- The Code nodes, run in the order a request passes them ---

const env = { N8N_WEBHOOK_TOKEN: 'geheim', BELEIDSKOMPAS_STORE_URL: 'http://store', BELEIDSKOMPAS_STORE_TOKEN: 'store-token' };
const pageMessage = (request) => `Zichtbaar\n\n[${REQUEST_META_LABEL}]: data:application/json;base64,${Buffer.from(JSON.stringify(request), 'utf8').toString('base64')}`;
const webhook = (body) => ({ headers: { authorization: 'Bearer geheim' }, body: { sessionId: 'c1', userId: 'u1', ...body } });
// What the admin answers: the published template and its settings.
const live = { version_id: 'v1', flow: TEST_TEMPLATE, settings: { default_model: 'een-model' } };
const state = { id: 'c1', reports: { [idOf('1.1')]: { version: 1, text: '### Probleemdefinitie\n**Probleem:** x\n\n---\nDisclaimer' } }, turns: [] };

test('a request for a report passes through the Code nodes of the orchestrator and a step agent', () => {
  const request = runCode(orchestrator, 'Verzoek voorbereiden', webhook({ currentMessage: pageMessage({ substep_id: idOf('2.1'), message: '' }) }), {}, env);
  assert.deepEqual([request.kind, request.substep_id], ['report', idOf('2.1')]);

  const context = runCode(orchestrator, 'Gegevens voor de agents klaarzetten', state, { 'Verzoek voorbereiden': request, 'Template ophalen': live });
  assert.equal(context.ok, true);
  assert.ok(context.prompt.endsWith('Verzoek: werk deelstap 2.1 uit.'));
  assert.equal(context.findings, state.reports[idOf('1.1')].text);

  // What the orchestrator's tool call hands the agent of step 2.
  const toolInput = { substep_label: '2.1', assignment: 'uitwerken', case_id: context.case_id, user_id: context.user_id, findings: context.findings, conversation: context.conversation, template: context.step_templates.stap2 };
  const assignment = runCode(agents[1], 'Opdracht opbouwen', toolInput);
  assert.deepEqual([assignment.mode, assignment.step_id, assignment.model], ['report', 'stap2', 'een-model']);
  assert.ok(assignment.user_prompt.includes(`Bevindingen tot nu toe:\n${state.reports[idOf('1.1')].text}`));

  const agentReply = { output: '### Rolbepaling\n**Oordeel:** regisserend\n\n### Aannames en ontbrekende informatie\n- budget onbekend' };
  const reply = runCode(agents[1], 'Antwoord verwerken', agentReply, { 'Opdracht opbouwen': assignment });
  assert.equal(reply.save, true);
  // The store answers with the text as it stored it.
  const saved = { version: 1, text: 'Het rapport zoals het is opgeslagen.' };
  const result = runCode(agents[1], 'Resultaat voor de orchestrator', saved, { 'Opdracht opbouwen': assignment, 'Antwoord verwerken': reply });
  assert.deepEqual([result.kind, result.saved, result.report], ['report', true, saved.text]);

  const orchestratorReply = { output: 'Deelstap 2.1 is uitgewerkt. Het budget ontbreekt nog.', intermediateSteps: [{ action: { tool: 'stap2_agent', toolInput: { substep_label: '2.1', assignment: 'uitwerken' } } }] };
  const answer = runCode(orchestrator, 'Antwoord opbouwen', orchestratorReply, { 'Gegevens voor de agents klaarzetten': context });
  assert.deepEqual([answer.ok, answer.mode, answer.step_id], [true, 'report', 'stap2']);

  const finished = runCode(orchestrator, 'Antwoord afronden', { seq: 1 }, { 'Antwoord opbouwen': answer, 'Antwoord opslaan': { seq: 1 } });
  assert.deepEqual(finished, answer);
});

test('the orchestrator has the kennisteam tool, and a referral is stored as a turn of its own after the answer', () => {
  const tool = orchestrator.nodes.find((n) => n.type.endsWith('toolCode'));
  assert.equal(tool.name, 'kennisteam');
  // The tool for new information is a tool of the orchestrator too, and what it names is stored with the answer.
  assert.equal(orchestrator.connections.nieuwe_informatie.ai_tool[0][0].node, 'AI Agent Orchestrator');
  assert.ok(orchestrator.nodes.find((n) => n.name === 'Antwoord opslaan').parameters.jsonBody.includes('new_information: $json.new_information'));
  assert.equal(orchestrator.connections[tool.name].ai_tool[0][0].node, 'AI Agent Orchestrator');

  const next = (name, branch = 0) => orchestrator.connections[name].main[branch][0].node;
  assert.equal(next('Antwoord opslaan'), 'Verwezen naar het kennisteam?');
  assert.equal(next('Verwezen naar het kennisteam?', 0), 'Verwijzing opslaan');
  assert.equal(next('Verwezen naar het kennisteam?', 1), 'Antwoord afronden');
  assert.equal(next('Verwijzing opslaan'), 'Antwoord afronden');
  const stored = orchestrator.nodes.find((n) => n.name === 'Verwijzing opslaan').parameters.jsonBody;
  assert.ok(stored.includes('kind: "kennisteam"') && !stored.includes('step_id') && stored.includes(".referral"));
});

test('a referral that could not be stored is reported like an answer that could not be stored', () => {
  const answer = { ok: true, text: 'Antwoord.', answer: 'Antwoord.', referral: 'Wil je hulp?' };
  const finish = (afterAnswer) => runCode(orchestrator, 'Antwoord afronden', afterAnswer, { 'Antwoord opbouwen': answer, 'Antwoord opslaan': { seq: 1 } });
  assert.equal(finish({ seq: 2 }).store_error, undefined);
  assert.equal(finish({ error: { message: 'HTTP 500' } }).store_error, 'assistant_turn: HTTP 500');
});

test('an invalid assignment skips the agent and still gives the orchestrator a result', () => {
  const assignment = runCode(agents[0], 'Opdracht opbouwen', { substep_label: '3.1', assignment: 'uitwerken', case_id: 'c1', user_id: 'u1', findings: '', conversation: '', template: JSON.stringify({ step: STEPS[0] }) });
  assert.equal(assignment.valid, false);
  assert.equal(runCode(agents[0], 'Resultaat voor de orchestrator', assignment, { 'Opdracht opbouwen': assignment }).kind, 'error');
});

test('a title request, and the message when the turn of the user cannot be stored', () => {
  const request = runCode(orchestrator, 'Verzoek voorbereiden', webhook({ currentMessage: `${TITLE_REQUEST_MARKER} Geef een titel.\n\nUser: Een casus over dorpshuizen.\nAI: ...` }), {}, env);
  assert.equal(request.kind, 'title');
  assert.equal(runCode(orchestrator, 'Titel opbouwen', { text: 'Dorpshuizen verduurzamen' }, { 'Verzoek voorbereiden': request }).text, 'Dorpshuizen verduurzamen');
  assert.equal(runCode(orchestrator, 'Titel opbouwen', { error: { message: 'x' } }, { 'Verzoek voorbereiden': request }).text, 'Een casus over dorpshuizen.');

  const failed = runCode(orchestrator, 'Opslagfout melden', { error: { message: 'HTTP 500' } });
  assert.deepEqual([failed.ok, failed.error], [false, 'user_turn: HTTP 500']);
  assert.ok(failed.text.length > 0);
});
