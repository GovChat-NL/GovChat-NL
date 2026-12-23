'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { REQUEST_META_LABEL, TITLE_REQUEST_MARKER, FAILURE_MARKER, WARNING_MARKER } = require('../shared');
const {
  MESSAGES,
  REFERRAL_TOOL,
  NEW_INFORMATION_TOOL,
  prepareRequest,
  buildContext,
  buildTitle,
  buildAnswer,
  finishAnswer,
} = require('../orchestrator');
const STEPS = [require('../steps/step1').STEP, require('../steps/step2').STEP, require('../steps/step3').STEP, require('../steps/step4').STEP];
const { stepFromTemplate } = require('../template');
const { TEST_TEMPLATE } = require('./fixtures/template-fixture');

// A failure text as the page gets it, with the line it knows a failure by.
const asFailure = (code) => `${MESSAGES[code]}\n\n${FAILURE_MARKER}${code}`;

const env = { N8N_WEBHOOK_TOKEN: 'geheim', BELEIDSKOMPAS_STORE_URL: 'http://store', BELEIDSKOMPAS_STORE_TOKEN: 'store-token' };
const headers = { authorization: 'Bearer geheim' };
// What the admin answers: the published template and its settings.
const live = { version_id: 'v1', flow: TEST_TEMPLATE, settings: { default_model: 'een-model' } };

// The id of a default substep, by its number in the default template.
const idOf = (label) =>
  TEST_TEMPLATE.steps.flatMap((step) => stepFromTemplate(TEST_TEMPLATE, step.id).substeps).find((substep) => substep.label === label).id;

function pageMessage(request, shown = 'Zichtbare tekst') {
  return `${shown}\n\n[${REQUEST_META_LABEL}]: data:application/json;base64,${Buffer.from(JSON.stringify(request), 'utf8').toString('base64')}`;
}

function prepare(body, overrides = {}) {
  return prepareRequest({ body: { sessionId: 'c1', userId: 'u1', ...body }, headers, env, now: 1000, ...overrides });
}

const report11 = '**Stap 1 · Publiek en provinciaal belang · 1.1 Probleemdefinitie**\n\n### Samenvatting casus\nKort.\n\n### Probleemdefinitie\n**Probleem:** x\n\n---\nDisclaimer';
const report12 = '**Stap 1 · Publiek en provinciaal belang · 1.2 Overheidsinterventie**\n\n### Overheidsinterventie\n**Oordeel:** beperkt\n\n---\nDisclaimer';
const state = {
  id: 'c1',
  reports: { [idOf('1.1')]: { version: 2, text: report11 }, [idOf('1.2')]: { version: 1, text: report12 } },
  turns: [
    { role: 'user', text: 'hallo' },
    { role: 'assistant', text: 'dag' },
  ],
};

// --- prepareRequest ---

test('a wrong token is refused without a text, so the caller learns nothing', () => {
  const refused = prepareRequest({ body: { sessionId: 'c1', userId: 'u1' }, headers: { authorization: 'Bearer fout' }, env, now: 1 });
  assert.deepEqual([refused.kind, refused.ok, refused.text], ['refused', false, '']);
});

test('a request for a report: the block of the page names the substep', () => {
  const request = prepare({ currentMessage: pageMessage({ substep_id: '3.2', message: '' }) });
  assert.deepEqual(request, { kind: 'report', ok: true, case_id: 'c1', user_id: 'u1', substep_id: '3.2', message: '', started_at: 1000 });
});

test('a typed message from the page keeps the substep the user is in', () => {
  const request = prepare({ chatInput: pageMessage({ substep_id: '1.2', message: 'Waarom beperkt?' }) });
  assert.deepEqual([request.kind, request.substep_id, request.message], ['message', '1.2', 'Waarom beperkt?']);
});

test('a message typed in the chat of LibreChat has no substep', () => {
  const request = prepare({ currentMessage: 'Wat is de rol van de provincie?' });
  assert.deepEqual([request.kind, request.substep_id, request.message], ['message', '', 'Wat is de rol van de provincie?']);
});

test('without a store, or without the conversation and the user from the bridge, the request is refused', () => {
  const noStore = prepare({ currentMessage: 'Vraag' }, { env: { N8N_WEBHOOK_TOKEN: 'geheim' } });
  assert.deepEqual([noStore.kind, noStore.text], ['refused', asFailure('store_missing')]);
  const noUser = prepareRequest({ body: { sessionId: 'c1', currentMessage: 'Vraag' }, headers, env, now: 1 });
  assert.deepEqual([noUser.kind, noUser.text], ['refused', asFailure('store_missing')]);
});

test('a title request is recognised in the message and in the system prompt, and works without a store', () => {
  const convo = `${TITLE_REQUEST_MARKER} Geef een titel.\n\nUser: ${pageMessage({ substep_id: '1.1', message: 'Een gemeente wil een zwembad subsidiëren.' })}\nAI: Dat hangt af van ...`;
  const inMessage = prepare({ currentMessage: convo });
  assert.deepEqual([inMessage.kind, inMessage.title_source, inMessage.case_id], ['title', 'Een gemeente wil een zwembad subsidiëren.', 'c1']);

  const inSystem = prepareRequest({ body: { systemPrompt: `x ${TITLE_REQUEST_MARKER}`, currentMessage: 'User: Een casus.\nAI: antwoord' }, headers, env: { N8N_WEBHOOK_TOKEN: 'geheim' }, now: 1 });
  assert.deepEqual([inSystem.kind, inSystem.title_source], ['title', 'Een casus.']);
});

// --- buildContext ---

test('the context holds every report in full, the conversation and the request', () => {
  const request = prepare({ currentMessage: pageMessage({ substep_id: idOf('1.3'), message: '' }) });
  const context = buildContext({ request, state, live });

  assert.equal(context.ok, true);
  assert.equal(context.conversation, 'Gebruiker: hallo\nBeleidskompas: dag');
  assert.equal(context.findings, `${report11}\n\n${report12}`);
  assert.equal(
    context.prompt,
    `Bevindingen tot nu toe:\n${report11}\n\n${report12}\n\nLaatste beurten van het gesprek:\nGebruiker: hallo\nBeleidskompas: dag\n\nVerzoek: werk deelstap 1.3 uit.`,
  );
});

test('the agents get the list of the documents the user added in the chat that are ready, not their text', () => {
  const documents = [
    { id: '8', filename: 'nota.pdf', index_status: 'ready', summary: 'Een nota over subsidie.' },
    { id: '9', filename: 'bijlage.docx', index_status: 'indexing', summary: '' },
    { id: '10', filename: 'cijfers.xlsx', index_status: 'ready', summary: '' },
  ];
  const request = prepare({ currentMessage: pageMessage({ substep_id: idOf('1.1'), message: 'Wat staat er in de nota?' }) });
  const context = buildContext({ request, state: { ...state, documents }, live });

  assert.equal(context.documents, '- "nota.pdf": Een nota over subsidie.\n- "cijfers.xlsx": geen beschrijving');
  assert.ok(context.prompt.startsWith(`Documenten die de gebruiker in dit gesprek heeft toegevoegd (de agent van een stap kan erin zoeken):\n${context.documents}\n\nBevindingen tot nu toe:`));
  assert.equal(buildContext({ request, state, live }).documents, '');
});

test('the agent of a step gets the reports up to and including the substep of a report, and all of them for a question', () => {
  const later = { ...state, reports: { [idOf('2.1')]: { version: 1, text: 'Rapport 2.1' }, ...state.reports } };

  const report = buildContext({ request: prepare({ currentMessage: pageMessage({ substep_id: idOf('1.2'), message: '' }) }), state: later, live });
  assert.equal(report.findings, `${report11}\n\n${report12}`);
  assert.ok(report.prompt.includes('Rapport 2.1'), 'the orchestrator reads every report');

  const question = buildContext({ request: prepare({ currentMessage: pageMessage({ substep_id: idOf('1.2'), message: 'Waarom?' }) }), state: later, live });
  assert.equal(question.findings, `${report11}\n\n${report12}\n\nRapport 2.1`);
});

test('a report of a substep that is no longer in the template reaches no model', () => {
  const withOld = { ...state, reports: { '1.1': { version: 1, text: 'Oud rapport' }, ...state.reports } };
  for (const message of ['', 'Waarom?']) {
    const context = buildContext({ request: prepare({ currentMessage: pageMessage({ substep_id: idOf('1.2'), message }) }), state: withOld, live });
    assert.ok(!context.findings.includes('Oud rapport') && !context.prompt.includes('Oud rapport'));
  }
});

test('a typed message says where the user is', () => {
  const request = prepare({ currentMessage: 'Waarom beperkt?' });
  const context = buildContext({ request, state, live });
  assert.ok(context.prompt.endsWith('Bericht van de gebruiker (de gebruiker zit in deelstap onbekend):\nWaarom beperkt?'));
});

test('a new case has no reports and no conversation yet', () => {
  const request = prepare({ currentMessage: pageMessage({ substep_id: idOf('1.1'), message: '' }) });
  const context = buildContext({ request, state: { id: 'c1', reports: {}, turns: [] }, live });
  assert.equal(context.prompt, 'Bevindingen tot nu toe: (nog geen deelstap uitgewerkt)\n\nVerzoek: werk deelstap 1.1 uit.');
  assert.equal(context.findings, '');
});

test('when the store or the template cannot be read, there is no answer but a message for the chat', () => {
  const request = prepare({ currentMessage: 'Vraag' });
  const unreadable = buildContext({ request, state: { error: { message: 'ECONNREFUSED' } }, live });
  assert.deepEqual([unreadable.ok, unreadable.text, unreadable.error], [false, asFailure('store_failed'), 'state: ECONNREFUSED']);
  const noTemplate = buildContext({ request, state, live: { error: { message: 'HTTP 503' } } });
  assert.deepEqual([noTemplate.ok, noTemplate.text, noTemplate.error], [false, asFailure('store_failed'), 'template: HTTP 503']);
});

test('a request for a report of a substep that does not exist is refused with a message for the chat', () => {
  const request = prepare({ currentMessage: pageMessage({ substep_id: '9.9', message: '' }) });
  const refused = buildContext({ request, state, live });
  assert.deepEqual([refused.ok, refused.text, refused.answer], [false, asFailure('unknown_step'), asFailure('unknown_step')]);
});

test('the context holds what the agents need from the template', () => {
  const edited = { ...live, flow: { ...TEST_TEMPLATE, rules: 'Een eigen regel.', orchestrator_prompt: 'Eigen instructie.\n{{steps}}' } };
  const context = buildContext({ request: prepare({ currentMessage: 'Vraag' }), state, live: edited });

  assert.equal(context.model, 'een-model');
  assert.ok(context.system_prompt.startsWith('Eigen instructie.\n- stap1: stap 1, Publiek en provinciaal belang (1.1 Probleemdefinitie, '));
  const forAgent = JSON.parse(context.agent_template);
  assert.deepEqual([forAgent.model, forAgent.rules], ['een-model', 'Een eigen regel.']);
  assert.deepEqual(forAgent.steps, TEST_TEMPLATE.steps.map((step) => stepFromTemplate(TEST_TEMPLATE, step.id)));
});

test('the models read the number of a substep in the list, while the page sends its id', () => {
  // Overheidsinterventie is moved to the top, and a substep is added.
  const [first, second, ...rest] = TEST_TEMPLATE.steps[0].substeps;
  const added = { ...first, id: 'sub_k3x9q2m7', title: 'Nieuw' };
  const flow = { ...TEST_TEMPLATE, steps: [{ ...TEST_TEMPLATE.steps[0], substeps: [second, first, ...rest, added] }, ...TEST_TEMPLATE.steps.slice(1)] };
  const moved = { ...live, flow };

  const report = buildContext({ request: prepare({ currentMessage: pageMessage({ substep_id: idOf('1.2'), message: '' }) }), state, live: moved });
  assert.equal(report.substep_id, idOf('1.2'));
  assert.ok(report.prompt.endsWith('Verzoek: werk deelstap 1.1 uit.'));
  assert.ok(report.system_prompt.includes('(1.1 Overheidsinterventie, 1.2 Probleemdefinitie, '));

  const question = buildContext({ request: prepare({ currentMessage: pageMessage({ substep_id: 'sub_k3x9q2m7', message: 'Klopt dit?' }) }), state, live: moved });
  assert.equal(question.substep_id, 'sub_k3x9q2m7');
  assert.ok(question.prompt.endsWith('Bericht van de gebruiker (de gebruiker zit in deelstap 1.6):\nKlopt dit?'));
});

// --- The orchestrator's prompt ---

test('the system prompt of the orchestrator lists every step of the template by its id, also a step the admin added', () => {
  const added = { id: 'step_x7k2', nr: 5, title: 'Evaluatie', prompt: 'Je evalueert.', substeps: [{ id: 'sub_e1', title: 'Terugblik', prompt: 'Kijk terug.', answer_format: '### Terugblik' }] };
  const template = { ...TEST_TEMPLATE, steps: [...TEST_TEMPLATE.steps, added] };
  const context = buildContext({ request: prepare({ currentMessage: 'Vraag' }), state, live: { ...live, flow: template } });

  assert.ok(!context.system_prompt.includes('{{'));
  for (const step of STEPS) assert.ok(context.system_prompt.includes(`- ${step.id}: stap ${step.nr}, ${step.title} (`), step.id);
  assert.ok(context.system_prompt.includes('- step_x7k2: stap 5, Evaluatie (5.1 Terugblik)'));
  assert.deepEqual(JSON.parse(context.agent_template).steps.map((step) => step.id), [...STEPS.map((step) => step.id), 'step_x7k2']);
});

// --- buildTitle ---

test('the title is what the model replied, without wrapping characters, with the prefix', () => {
  const request = { kind: 'title', case_id: 'c1', user_id: 'u1', title_source: 'Een gemeente wil een zwembad subsidiëren met provinciaal geld.' };
  const title = buildTitle({ request, reply: { text: ' "**Subsidie zwembad**" \n' } });
  assert.deepEqual([title.ok, title.mode, title.text, title.answer, title.case_id], [true, 'title', 'Subsidie zwembad', 'Subsidie zwembad', 'c1']);
});

test('without a usable reply the title is made from the first words of the case', () => {
  const request = { kind: 'title', case_id: 'c1', user_id: 'u1', title_source: 'Een gemeente wil een zwembad subsidiëren met provinciaal geld en vraagt advies.' };
  assert.equal(buildTitle({ request, reply: { error: { message: 'timeout' } } }).text, 'Een gemeente wil een zwembad subsidiëren met provinciaal…');
  assert.equal(buildTitle({ request: { ...request, title_source: '' }, reply: { text: '' } }).text, 'Beleidskompas casus');
});

// --- buildAnswer ---

const context = buildContext({ request: prepare({ currentMessage: pageMessage({ substep_id: idOf('1.2'), message: '' }) }), state, live });

test('the answer after a report: the message of the orchestrator and the step it called', () => {
  const agent = { output: ' Deelstap 1.2 is uitgewerkt. Het budget ontbreekt nog. ', intermediateSteps: [{ action: { tool: 'stap_agent', toolInput: { step_id: 'stap1', substep_label: '1.2', assignment: 'uitwerken' } } }] };
  const answer = buildAnswer({ context, agent, now: 18500 });

  assert.deepEqual(answer, {
    case_id: 'c1',
    user_id: 'u1',
    mode: 'report',
    step_id: 'stap1',
    asked_from: idOf('1.2'),
    tools: [{ tool: 'stap_agent', input: { step_id: 'stap1', substep_label: '1.2', assignment: 'uitwerken' } }],
    referral: '',
    new_information: [],
    duration_ms: 17500,
    ok: true,
    text: 'Deelstap 1.2 is uitgewerkt. Het budget ontbreekt nog.',
    answer: 'Deelstap 1.2 is uitgewerkt. Het budget ontbreekt nog.',
  });
});

test('an answer in which the orchestrator called the new information tool names the substeps the user gave new information about', () => {
  const typed = buildContext({ request: prepare({ currentMessage: pageMessage({ substep_id: idOf('1.2'), message: 'Het gaat om Daalhof.' }) }), state, live });
  const call = (tool, toolInput) => ({ action: { tool, toolInput } });
  const inform = (given, steps) => buildAnswer({ context: given, agent: { output: 'Ok.', intermediateSteps: steps }, now: 2000 }).new_information;

  // By the numbers a person sees; each substep once, and a number without a substep is left out.
  assert.deepEqual(inform(typed, [call(NEW_INFORMATION_TOOL, { query: '1.1, 1.2 en 1.1' })]), [idOf('1.1'), idOf('1.2')]);
  assert.deepEqual(inform(typed, [call(NEW_INFORMATION_TOOL, 'deelstap 9.9')]), []);
  // A question calls no tool.
  assert.deepEqual(inform(typed, []), []);
  // A substep that is worked out in the same turn has the information in its report.
  assert.deepEqual(inform(typed, [call(NEW_INFORMATION_TOOL, '1.1, 1.2'), call('stap_agent', { step_id: 'stap1', substep_label: '1.1', assignment: 'uitwerken' })]), [idOf('1.2')]);
  // A request for a report holds no message of the user, so no new information.
  assert.deepEqual(inform(context, [call(NEW_INFORMATION_TOOL, '1.1')]), []);
});

test('an answer in which the orchestrator called the kennisteam tool carries the referral, with the contact text from the template', () => {
  const withAddress = { ...live, flow: { ...live.flow, specialist_contact: 'kennisteam@provincie.example\n043 123 45 67\nKamer 2.14' } };
  const helpContext = buildContext({ request: prepare({ currentMessage: 'Ik snap niet wat ik hier moet doen.' }), state, live: withAddress });
  const contact = 'Neem dan contact op met het kennisteam:\nkennisteam@provincie.example\n043 123 45 67\nKamer 2.14';
  assert.equal(helpContext.referral, `Wil je hulp{{topic}}? ${contact}`);

  const referred = buildAnswer({ context: helpContext, agent: { output: 'Het kennisteam kan je hierbij helpen.', intermediateSteps: [{ action: { tool: REFERRAL_TOOL, toolInput: { query: ' het kiezen van een instrument. ' } } }] }, now: 2000 });
  assert.deepEqual([referred.ok, referred.text, referred.step_id], [true, 'Het kennisteam kan je hierbij helpen.', null]);
  assert.equal(referred.referral, `Wil je hulp bij het kiezen van een instrument? ${contact}`);

  // The topic as plain text, and a call without one.
  const refer = (toolInput) => buildAnswer({ context: helpContext, agent: { output: 'Ok.', intermediateSteps: [{ action: { tool: REFERRAL_TOOL, toolInput } }] }, now: 2000 }).referral;
  assert.equal(refer('de stappen'), `Wil je hulp bij de stappen? ${contact}`);
  assert.equal(refer({}), `Wil je hulp? ${contact}`);

  const answered = buildAnswer({ context: helpContext, agent: { output: 'Beschrijf eerst je casus.', intermediateSteps: [] }, now: 2000 });
  assert.equal(answered.referral, '');

  // Without contact text in the template there is no referral, also when the agent called the tool.
  const noAddress = buildContext({ request: prepare({ currentMessage: 'Kan iemand mij helpen?' }), state, live: { ...live, flow: { ...live.flow, specialist_contact: '' } } });
  assert.equal(noAddress.referral, '');
  assert.equal(buildAnswer({ context: noAddress, agent: { output: 'Ok.', intermediateSteps: [{ action: { tool: REFERRAL_TOOL, toolInput: 'de stappen' } }] }, now: 2000 }).referral, '');
});

test('the answer to a question that involved two steps names the first one', () => {
  const messageContext = buildContext({ request: prepare({ currentMessage: 'Past de rol bij het probleem?' }), state, live });
  const agent = { output: 'Ja.', intermediateSteps: [{ action: { tool: 'stap_agent', toolInput: { step_id: 'stap2' } } }, { action: { tool: 'stap_agent', toolInput: { step_id: 'stap1' } } }] };
  const answer = buildAnswer({ context: messageContext, agent, now: 2000 });
  assert.deepEqual([answer.mode, answer.step_id, answer.asked_from, answer.tools.length], ['conversation', 'stap2', null, 2]);
});

test('the answer belongs to the first step that exists, when the orchestrator first named a step that does not', () => {
  const agent = { output: 'Ja.', intermediateSteps: [{ action: { tool: 'stap_agent', toolInput: { step_id: 'stap9' } } }, { action: { tool: 'stap_agent', toolInput: { step_id: 'stap3' } } }] };
  assert.equal(buildAnswer({ context, agent, now: 2000 }).step_id, 'stap3');
});

test('a failing or silent orchestrator gives a message for the chat, not an empty answer', () => {
  const failed = buildAnswer({ context, agent: { error: { message: 'LiteLLM 500' } }, now: 2000 });
  assert.deepEqual([failed.ok, failed.text, failed.answer, failed.error], [false, asFailure('no_answer'), asFailure('no_answer'), 'LiteLLM 500']);
  const silent = buildAnswer({ context, agent: { output: '  ' }, now: 2000 });
  assert.deepEqual([silent.ok, silent.text], [false, asFailure('no_answer')]);
});

test('when storing the turn of the orchestrator failed, the answer goes back with a warning after it', () => {
  const answer = { ok: true, text: 'Antwoord.', answer: 'Antwoord.' };
  assert.equal(finishAnswer({ answer, saveError: null }), answer);
  const warned = finishAnswer({ answer, saveError: 'HTTP 500' });
  const text = `Antwoord.\n\n${WARNING_MARKER}store_warning\n\n${MESSAGES.store_warning}`;
  assert.deepEqual([warned.ok, warned.text, warned.answer, warned.store_error], [true, text, text, 'assistant_turn: HTTP 500']);
});
