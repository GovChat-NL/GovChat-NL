'use strict';

// Algemene antwoordregels van de orkestrator en het verbergen van de afbeeldingstool
// als afbeeldingen maken uit staat. Offline: geen model, geen stack.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { RULE, MARKER, applyAnswerRules } = require('../scripts/orchestrator-answer-rules-workflow');
const { IMAGE_GATE } = require('../scripts/orchestrator-image-edit-workflow');
const policy = require('../scripts/n8n-orchestrator-tool-policy');

const file = path.resolve(__dirname, '../agents/n8n/workflows/algemeen/orchestrator-litellm.json');
const load = () => JSON.parse(fs.readFileSync(file, 'utf8'))[0];
const systemFor = (workflow, name) => {
  const agent = workflow.nodes.find(node => node.name === name);
  return vm.runInNewContext(agent.parameters.options.systemMessage.slice(3, -2), { $json: { orchestratorPrompt: 'Organisatieprompt', body: {} } });
};

test('de antwoordregels staan in de systeemprompt van beide agents, ook bij een eigen organisatieprompt', () => {
  const workflow = load();
  for (const name of ['AI Agent External', 'AI Agent Internal']) {
    const system = systemFor(workflow, name);
    assert.ok(system.startsWith('Organisatieprompt'));
    assert.ok(system.includes(RULE), name);
    assert.equal(system.split(MARKER).length, 2, 'de regels staan er precies één keer in');
  }
  assert.match(RULE, /Bedoel je onderdeel 5 als geheel, of fase 5 daarbinnen\?/);
  assert.match(RULE, /document .*is geen afbeelding/);
  assert.match(RULE, /nooit alleen met een melding dat iets niet kan/);
});

test('ook het directe antwoord op een bijgevoegde afbeelding krijgt de antwoordregels', () => {
  const code = load().nodes.find(node => node.id === 'DetectImageMessages').parameters.jsCode;
  assert.ok(code.includes(`content: orchestratorPrompt + ${JSON.stringify('\n\n' + RULE)} }`));
});

test('zonder afbeeldingstool wordt een bijgevoegde afbeelding niet naar bewerken gestuurd', () => {
  const code = load().nodes.find(node => node.id === 'DetectImageMessages').parameters.jsCode;
  assert.ok(code.includes(IMAGE_GATE));
  assert.match(IMAGE_GATE, /N8N_ENABLE_IMAGE_TOOL/);
});

test('de afbeeldingstool zegt zelf dat hij niet voor documenten is', () => {
  const tool = load().nodes.find(node => node.name === 'image_generation_tool');
  assert.match(tool.parameters.description, /een document is geen afbeelding/);
});

test('de generator is idempotent op de export', () => {
  const workflow = load();
  const before = structuredClone(workflow);
  applyAnswerRules(workflow);
  applyAnswerRules(workflow);
  assert.deepEqual(workflow, before);
});

test('een andere versie van de regels wordt niet stil overschreven of verdubbeld', () => {
  const workflow = load();
  const agent = workflow.nodes.find(node => node.id === 'AIAgentOrchestrator');
  agent.parameters.options.systemMessage = agent.parameters.options.systemMessage.replace(RULE, MARKER + ' oude tekst');
  assert.throws(() => applyAnswerRules(workflow), /Andere versie/);
});

test('de afbeeldingstool wordt alleen aangeboden als afbeeldingen maken aan staat', () => {
  const tools = () => [{ name: 'image_generation_tool', description: 'x' }, { name: 'versimpelaar_b1_tool', description: 'y' }];
  const names = env => policy.selectTools(tools(), null, env).map(tool => tool.name);
  for (const value of [undefined, '', 'false', 'nee', '1']) {
    assert.deepEqual(names({ N8N_ENABLE_IMAGE_TOOL: value }), ['versimpelaar_b1_tool'], String(value));
  }
  for (const value of ['true', 'TRUE', ' true ']) {
    assert.deepEqual(names({ N8N_ENABLE_IMAGE_TOOL: value }), ['image_generation_tool', 'versimpelaar_b1_tool'], value);
  }
});
