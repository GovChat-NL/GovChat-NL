'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { DISCLAIMER } = require('../shared');
const { CITING_INSTRUCTION, CHAT_SOURCES_INSTRUCTION, SEARCH_LEVELS, buildAssignment, processReply, buildResult, buildToolOutputForChat } = require('../step-agent');
const { TOOL_NAMES } = require('../generate-workflow');
const STEPS = [require('../steps/step1').STEP, require('../steps/step2').STEP, require('../steps/step3').STEP, require('../steps/step4').STEP];
const { stepFromTemplate } = require('../template');
const { TEST_TEMPLATE } = require('./fixtures/template-fixture');
// The id of a default substep, by its number in the default template.
const idOf = (label) =>
  TEST_TEMPLATE.steps.flatMap((step) => stepFromTemplate(TEST_TEMPLATE, step.id).substeps).find((substep) => substep.label === label).id;


const [step1, step2] = STEPS;

/** What the orchestrator passes of the template: every step as
 *  stepFromTemplate gives it, with a label per substep. */
function templateFor(template = TEST_TEMPLATE) {
  return JSON.stringify({
    model: 'een-model',
    rules: template.rules,
    report_prompt: template.report_prompt,
    conversation_prompt: template.conversation_prompt,
    report_disclaimer: DISCLAIMER,
    steps: template.steps.map((step) => stepFromTemplate(template, step.id)),
  });
}

const input = {
  step_id: step1.id,
  substep_label: '1.2',
  assignment: 'uitwerken',
  case_id: 'c1',
  user_id: 'u1',
  findings: '**Stap 1 · 1.1**\n\n### Probleemdefinitie\n**Probleem:** x',
  conversation: 'Gebruiker: hallo',
  agent_template: templateFor(),
};

test('the assignment for a report holds only the asked substep, with its answer format, and the earlier reports in full', () => {
  const a = buildAssignment({ toolNames: TOOL_NAMES, input });

  assert.deepEqual([a.mode, a.valid, a.step_id, a.substep_id, a.substep_title, a.model], ['report', true, 'stap1', idOf('1.2'), 'Overheidsinterventie', 'een-model']);
  assert.ok(a.system_prompt.startsWith(TEST_TEMPLATE.steps[0].prompt));
  assert.ok(a.system_prompt.includes('Deelstap 1.2: Overheidsinterventie'));
  assert.ok(!a.system_prompt.includes('Deelstap 1.1:'));
  assert.ok(!/\{\{\w+\}\}/.test(a.system_prompt), 'every placeholder is filled');
  const format = ['### Samenvatting casus', '### Overheidsinterventie', '### Redenering', '### Aannames en ontbrekende informatie'];
  assert.deepEqual(format.map((h) => a.system_prompt.indexOf(h)).sort((x, y) => x - y), format.map((h) => a.system_prompt.indexOf(h)));
  assert.ok(format.every((h) => a.system_prompt.includes(h)));

  assert.equal(
    a.user_prompt,
    'Bevindingen tot nu toe:\n**Stap 1 · 1.1**\n\n### Probleemdefinitie\n**Probleem:** x\n\nLaatste beurten van het gesprek:\nGebruiker: hallo\n\n' +
      'Opdracht: werk deelstap 1.2 (Overheidsinterventie) uit.',
  );
});

test('the list of the documents the user added in the chat comes first in what the agent reads', () => {
  const a = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, documents: '- "nota.pdf": Een nota over subsidie.' } });
  assert.ok(a.user_prompt.startsWith('Documenten die de gebruiker in dit gesprek heeft toegevoegd (zoek erin met "Zoeken in documenten"):\n- "nota.pdf": Een nota over subsidie.\n\nBevindingen tot nu toe:'));
});

test('every substep of every step gets a complete assignment', () => {
  for (const step of STEPS) {
    for (const substep of step.substeps) {
      const label = `${step.nr}.${step.substeps.indexOf(substep) + 1}`;
      const a = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, step_id: step.id, substep_label: label } });
      assert.equal(a.mode, 'report', label);
      assert.equal(a.substep_id, substep.id, label);
      assert.ok(a.system_prompt.includes(`Deelstap ${label}: ${substep.title}`), label);
      assert.ok(!/\{\{\w+\}\}/.test(a.system_prompt), substep.id);
    }
  }
});

test('a report for a substep of another step, a step that does not exist, or an assignment without a template, is invalid', () => {
  const a = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, step_id: step2.id } });
  assert.deepEqual([a.mode, a.valid, a.error], ['invalid', false, 'Stap 2 kent deelstap "1.2" niet. Bekende deelstappen: 2.1.']);
  assert.deepEqual(buildResult({ assignment: a, reply: null, saved: null }), { kind: 'error', error: a.error });

  // The error names the steps that exist, so the orchestrator's model can correct itself.
  const unknown = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, step_id: 'stap9' } });
  const known = TEST_TEMPLATE.steps.map((step) => `${step.id} (${step.title})`).join(', ');
  assert.deepEqual([unknown.mode, unknown.valid, unknown.error], ['invalid', false, `Stap "stap9" bestaat niet. Bekende stappen: ${known}.`]);

  // Without the template of the admin there is nothing to work with.
  const none = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, agent_template: '' } });
  assert.deepEqual([none.mode, none.valid], ['invalid', false]);
});

test('any other assignment is a question: about one substep, or about the whole step', () => {
  const whole = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, substep_label: '', assignment: 'Waarom is dit een provinciaal belang?' } });
  assert.deepEqual([whole.mode, whole.substep_id], ['conversation', '']);
  assert.ok(whole.system_prompt.includes('Deelstap 1.1: Probleemdefinitie') && whole.system_prompt.includes('Deelstap 1.5: Integrale afweging'));
  assert.ok(!whole.system_prompt.includes('### Redenering'), 'a question gets no answer format');
  assert.ok(whole.user_prompt.includes('Bericht van de gebruiker:\nWaarom is dit een provinciaal belang?'));

  const one = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, assignment: 'Waarom beperkt?' } });
  assert.ok(one.system_prompt.includes('Deelstap 1.2:') && !one.system_prompt.includes('Deelstap 1.1:'));
});

test('the agent is told how to cite for a report, and to name sources without passage numbers for a question', () => {
  const report = buildAssignment({ toolNames: TOOL_NAMES, input });
  const question = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, assignment: 'Waarom beperkt?' } });

  assert.ok(report.system_prompt.endsWith(CITING_INSTRUCTION));
  assert.ok(!report.system_prompt.includes(CHAT_SOURCES_INSTRUCTION));
  assert.ok(question.system_prompt.endsWith(CHAT_SOURCES_INSTRUCTION));
  assert.ok(!question.system_prompt.includes(CITING_INSTRUCTION));
});

test('a search level adds its text to the report of its own substep only; at level 2 the report reads as before', () => {
  const [first, second, ...rest] = TEST_TEMPLATE.steps[0].substeps;
  const withLevel = (level) => ({ ...TEST_TEMPLATE, steps: [{ ...TEST_TEMPLATE.steps[0], substeps: [first, { ...second, search_level: level }, ...rest] }, ...TEST_TEMPLATE.steps.slice(1)] });
  const prompt = (template, changes) => buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, ...changes, agent_template: templateFor(template) } }).system_prompt;

  assert.equal(prompt(withLevel(2), {}), prompt(TEST_TEMPLATE, {}));
  assert.ok(prompt(withLevel(4), {}).includes(`Deelstap 1.2: ${second.title}\n${second.prompt}\n${SEARCH_LEVELS[4]}\n\n`));
  assert.ok(!prompt(withLevel(4), { substep_label: '1.1' }).includes(SEARCH_LEVELS[4]));
  // The chat does not show citations, so a question gets no search level.
  assert.ok(!prompt(withLevel(4), { substep_label: '', assignment: 'Vraag' }).includes(SEARCH_LEVELS[4]));
});

test('the model names a moved substep by its new label, and the report is stored under its id', () => {
  // Overheidsinterventie, the second substep, is moved to the top of step 1.
  const [first, second, ...rest] = TEST_TEMPLATE.steps[0].substeps;
  const moved = { ...TEST_TEMPLATE, steps: [{ ...TEST_TEMPLATE.steps[0], substeps: [second, first, ...rest] }, ...TEST_TEMPLATE.steps.slice(1)] };
  const a = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, substep_label: '1.1', agent_template: templateFor(moved) } });

  assert.deepEqual([a.mode, a.substep_id, a.substep_label, a.substep_title], ['report', idOf('1.2'), '1.1', 'Overheidsinterventie']);
  assert.ok(a.system_prompt.includes('Deelstap 1.1: Overheidsinterventie'));
  assert.ok(a.user_prompt.endsWith('Opdracht: werk deelstap 1.1 (Overheidsinterventie) uit.'));

  const processed = processReply({ assignment: a, agent: { output: '### Overheidsinterventie\n**Oordeel:** ja' } });
  assert.equal(processed.substep_id, idOf('1.2'));
  assert.ok(processed.report_text.startsWith('**Stap 1 · Publiek en provinciaal belang · 1.1 Overheidsinterventie**'));
});

const assignment = buildAssignment({ toolNames: TOOL_NAMES, input });
const reply =
  '```markdown\n### Samenvatting casus\nKort.\n\n### Overheidsinterventie\n**Oordeel:** ja\n\n### Redenering\n1. a\n\n### Aannames en ontbrekende informatie\n- budget onbekend\n- looptijd onbekend\n```';
const agent = { output: reply };

test('the reply for a report is stored with the step heading and the disclaimer, without the code block', () => {
  const processed = processReply({ assignment, agent });

  assert.equal(processed.save, true);
  assert.ok(processed.report_text.startsWith('**Stap 1 · Publiek en provinciaal belang · 1.2 Overheidsinterventie**\n\n### Samenvatting casus\nKort.'));
  assert.ok(processed.report_text.endsWith(`- budget onbekend\n- looptijd onbekend\n\n---\n${DISCLAIMER}`));
  assert.ok(!processed.report_text.includes('```'));
  assert.equal(processed.error, null);
});

test('the orchestrator gets the report as it was stored', () => {
  const processed = processReply({ assignment, agent });
  // The store put markers in place of the references the agent wrote.
  const saved = { version: 3, text: 'Het rapport met markers [^1].' };
  const result = buildResult({ assignment, reply: processed, saved });
  assert.deepEqual(result, {
    kind: 'report',
    step_id: 'stap1',
    substep_label: '1.2',
    saved: true,
    version: 3,
    error: null,
    report: saved.text,
    tools: [],
  });
});

test('a report that could not be stored says so', () => {
  const processed = processReply({ assignment, agent });
  const result = buildResult({ assignment, reply: processed, saved: { error: { message: 'HTTP 500' } } });
  assert.deepEqual([result.saved, result.version, result.error], [false, null, 'Het rapport is gemaakt, maar opslaan is mislukt.']);
});

test('a failing or silent agent stores nothing and gives the orchestrator an error', () => {
  const failed = processReply({ assignment, agent: { error: { message: 'LiteLLM 500' } } });
  assert.deepEqual([failed.save, failed.error], [false, 'LiteLLM 500']);
  assert.deepEqual(buildResult({ assignment, reply: failed, saved: null }), { kind: 'error', error: 'LiteLLM 500' });
  assert.equal(processReply({ assignment, agent: { output: '' } }).error, 'De agent van stap 1 gaf geen antwoord.');
});

test('the answer to a question goes back as it is and is not stored', () => {
  const question = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, assignment: 'Waarom beperkt?' } });
  const processed = processReply({ assignment: question, agent: { output: 'Omdat de provincie maar deels bevoegd is.' } });
  assert.equal(processed.save, false);
  assert.deepEqual(buildResult({ assignment: question, reply: processed, saved: null }), { kind: 'answer', step_id: 'stap1', answer: 'Omdat de provincie maar deels bevoegd is.', tools: [] });
});

test('what a tool returned becomes a turn for the chat, from the last call of the tool', () => {
  const tool = { name: 'Instrumentenkiezer', shownInChatAs: 'instrumenten' };
  const question = buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, assignment: 'Welke instrumenten passen?' } });
  const call = (role, instruments) => ({
    action: { tool: 'Instrumentenkiezer', toolInput: { rol: role } },
    // n8n keeps what the tool returned as text.
    observation: JSON.stringify({ instruments }),
  });
  const search = { action: { tool: 'Zoeken_in_documenten', toolInput: { zoekvraag: 'subsidie' } }, observation: '{"chunks":[]}' };

  const turn = buildToolOutputForChat({ assignment: question, agent: { intermediateSteps: [call('faciliteren', ['Voucher']), search, call('stimuleren', ['Subsidies', 'Voucher'])] }, tool });
  assert.deepEqual(turn, {
    found: true,
    case_id: question.case_id,
    user_id: question.user_id,
    step_id: 'stap1',
    asked_from: question.substep_id || null,
    kind: 'instrumenten',
    text: 'Uitkomst van "Instrumentenkiezer". De gebruiker ziet deze uitkomst in de chat.',
    data: { instruments: ['Subsidies', 'Voucher'] },
  });

  // A tool that can say what it returned as text, says so in the text of the turn.
  const withText = { ...tool, outputAsText: (output) => output.instruments.join(', ') };
  const described = buildToolOutputForChat({ assignment: question, agent: { intermediateSteps: [call('stimuleren', ['Subsidies', 'Voucher'])] }, tool: withText });
  assert.equal(described.text, 'Uitkomst van "Instrumentenkiezer". De gebruiker ziet deze uitkomst in de chat.\nSubsidies, Voucher');

  // No call of the tool, or a call that returned an error, gives no turn.
  assert.deepEqual(buildToolOutputForChat({ assignment: question, agent: { intermediateSteps: [search] }, tool }), { found: false });
  const refused = { action: { tool: 'Instrumentenkiezer', toolInput: {} }, observation: '{"error":"Unknown value for role"}' };
  assert.deepEqual(buildToolOutputForChat({ assignment: question, agent: { intermediateSteps: [refused] }, tool }), { found: false });
});

test('the agent is told which tools it has: those of the substep when it has its own choice, those of the step otherwise, and for a question about the whole step those of the step', () => {
  const [first, ...rest] = TEST_TEMPLATE.steps[2].substeps;
  const template = {
    ...TEST_TEMPLATE,
    steps: TEST_TEMPLATE.steps.map((step) => (step.id === 'stap3' ? { ...step, substeps: [{ ...first, tools: ['instrument_info'] }, { ...rest[0], tools: [] }, ...rest.slice(1)] } : step)),
  };
  const step3 = STEPS[2];
  const ask = (substep_label, assignment = 'uitwerken') => buildAssignment({ toolNames: TOOL_NAMES, input: { ...input, step_id: step3.id, substep_label, assignment, agent_template: templateFor(template) } }).system_prompt;

  assert.ok(ask('3.1').includes('Je gebruikt alleen deze tools: Instrumentinfo.'));
  assert.ok(ask('3.2').includes('Je hebt geen tools.'));
  // Without a choice of its own the substep has the tools of its step.
  assert.ok(ask('3.3').includes('Je gebruikt alleen deze tools: Zoeken in documenten, Instrumentenkiezer, Instrumentinfo.'));
  // A question about the whole step, and a question about a substep.
  assert.ok(ask('', 'Waarom?').includes('Je gebruikt alleen deze tools: Zoeken in documenten, Instrumentenkiezer, Instrumentinfo.'));
  assert.ok(ask('3.1', 'Waarom?').includes('Je gebruikt alleen deze tools: Instrumentinfo.'));
});
