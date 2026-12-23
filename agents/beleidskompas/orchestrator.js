'use strict';

/**
 * The Beleidskompas orchestrator (the "orchestrator" workflow in n8n).
 *
 * Every chat message for the Beleidskompas endpoint arrives here first,
 * through the n8n-openai-bridge. The orchestrator is an AI Agent node. It
 * does not work out a step itself: every step has its own agent (see
 * step-agent.js), which the orchestrator calls as a tool. It decides which
 * step a request or a question is about, and writes the message the user
 * reads in the chat.
 *
 * Around the agent, Code nodes do what must always happen in a fixed order.
 * Before it: check the caller's token, take the message of the page apart,
 * and put together what the agent gets to read from the template the admin
 * published and the state of the case in the Beleidskompas store. After it: put the answer together. The
 * functions for those Code nodes are in this file. Reading from and writing
 * to the store is done by HTTP Request nodes in the workflow.
 *
 * The one request the agent never sees is LibreChat's request for a
 * conversation title, which is about no step.
 *
 * generate-workflow.js copies these functions, with the ones they use from
 * shared.js, into the Code nodes of beleidskompas-orchestrator.json, so the
 * code that runs in n8n is this code.
 */

const {
  TITLE_REQUEST_MARKER,
  FAILURE_MARKER,
  WARNING_MARKER,
  extractSuppliedToken,
  parsePageMessage,
  isTitleRequest,
  buildFallbackTitle,
  extractConvoUserText,
  toolCalls,
  nodeError,
} = require('./shared');
const { stepFromTemplate } = require('./template');

// What the user reads in the chat when a message cannot be answered.
//
// Without the store or the template there is no answer. The store is where
// the agents get the earlier reports and the conversation from, and where
// a report is kept. Without it an agent would answer as if the case were
// new and the answer would be lost, while the user sees a normal answer.
// The template, which the same service keeps, holds the prompts.
const MESSAGES = {
  // The page asked for a report of a substep that does not exist.
  unknown_step:
    'Beleidskompas weet niet bij welke deelstap dit bericht hoort en heeft het daarom niet beantwoord. ' +
    'Kies een stap op de Beleidskompas-pagina en stel je vraag opnieuw.',
  // The store is not set up, or the request names no conversation or user.
  store_missing: 'Beleidskompas kan zijn opslag niet gebruiken. Meld dit bij de beheerder.',
  // The store or the template could not be read, or the message of the user
  // could not be stored.
  store_failed: 'Beleidskompas kon zijn gegevens niet ophalen of opslaan. Probeer het zo opnieuw.',
  // Goes in front of an answer that could not be stored.
  store_warning: 'Let op: dit antwoord is mogelijk niet bewaard en ontbreekt dan als je de casus later opent.',
  // The orchestrator failed or said nothing.
  no_answer: 'Beleidskompas gaf geen antwoord. Probeer het zo opnieuw.',
  // The referral to the kennisteam. {{contact}} is how to reach it, as the
  // admin wrote it in the template (an address, a phone number, a room),
  // {{topic}} what the user needs help with (" bij …", or nothing).
  referral: 'Wil je hulp{{topic}}? Neem dan contact op met het kennisteam:\n{{contact}}',
};

// The failures a retry cannot help with: the page shows these without its
// retry button (it gets the list through orchestrator-markers.json).
const NO_RETRY = ['store_missing', 'unknown_step'];

// The tool with which the orchestrator calls the step agent. The model
// passes the id of the step in `step_id`.
const STEP_AGENT_TOOL = 'stap_agent';

// The tool with which the orchestrator refers the user to the kennisteam.
// The model passes what the user needs help with, in a few words.
// The referral is stored as a turn of its own with this name as its kind,
// which is how the page knows the turn (REFERRAL_KIND in panels/chat.js).
const REFERRAL_TOOL = 'kennisteam';

// The tool with which the orchestrator says that the message of the user
// holds new information about the case. The model passes the numbers of
// the worked-out substeps whose report that information changes. They are
// stored with the answer, and the page asks the user to work those
// substeps out again before going on.
const NEW_INFORMATION_TOOL = 'nieuwe_informatie';

/** The result when a message is not answered: `text` is what the page
 *  shows in its notice, `error` says what went wrong for whoever reads the execution.
 *  `base` is what the result carries along. `code` is the key of the text
 *  in MESSAGES; it goes behind the marker, so the page knows which failure it is. */
function failure(base, error, code) {
  const text = code && `${MESSAGES[code]}\n\n${FAILURE_MARKER}${code}`;
  return { step_id: null, ...base, ok: false, error, text, answer: text };
}

const TITLE_SYSTEM_PROMPT =
  'Je genereert uitsluitend een korte titel (maximaal 6 woorden) voor een gesprek, in het Nederlands. ' +
  'Geen opmaak, geen aanhalingstekens, geen toelichting: alleen de titel zelf.';

// How many turns of the conversation the agents get to read.
const MAX_TURNS = 100;

/** The text of the incoming message: the bridge delivers it in
 *  `currentMessage` and `chatInput`, direct webhook calls in `question`. */
function incomingMessage(body) {
  const b = body && typeof body === 'object' ? body : {};
  return String(b.currentMessage || b.chatInput || b.question || '');
}

/** The system prompt of the orchestrator agent: `promptText` with the list
 *  of steps filled in. The model names a step by the id at the start of its
 *  line when it calls the step agent. `steps` are the steps of the template,
 *  as stepFromTemplate gives them. */
function buildOrchestratorPrompt(steps, promptText) {
  const list = steps
    .map((step, index) => {
      const substeps = step.substeps.map((substep) => `${substep.label} ${substep.title}`).join(', ');
      return `- ${step.id}: stap ${step.nr || index + 1}, ${step.title} (${substeps})`;
    })
    .join('\n');
  return String(promptText || '').replaceAll('{{steps}}', list);
}

/** What kind of request came in, and its parts. `kind` is:
 *  - "refused": nothing is done; `text` is what the chat shows (empty for a
 *    wrong token, so the caller learns nothing);
 *  - "title": LibreChat asks for a conversation title, made from `title_source`;
 *  - "report": the page asks for the report of `substep_id`;
 *  - "message": the user typed `message`, from `substep_id` when the page
 *    said where the user is.
 *  Whether `substep_id` exists is checked later, against the template. The
 *  case is the conversation (`sessionId`) and belongs to the user
 *  (`userId`), both passed on by the bridge. `now` is the time in
 *  milliseconds, for the duration. */
function prepareRequest({ body, headers, env, now }) {
  const b = body && typeof body === 'object' ? body : {};
  const started_at = now;
  const refuse = (error, text) => failure({ kind: 'refused', started_at }, error, text);

  // A wrong token gives a normal answer with ok: false, not a thrown error:
  // n8n can turn a thrown error into an empty response, and then the caller
  // sees nothing at all.
  const expectedToken = String((env && env.N8N_WEBHOOK_TOKEN) || '').trim();
  if (expectedToken && extractSuppliedToken(headers) !== expectedToken) return refuse('Unauthorized webhook token', '');

  const case_id = String(b.sessionId || '').trim();
  const user_id = String(b.userId || '').trim();

  // LibreChat asks for a conversation title through this same endpoint. That
  // request carries TITLE_REQUEST_MARKER (set in librechat.yaml), sometimes
  // in systemPrompt and sometimes in the message itself.
  const text = incomingMessage(b);
  if (isTitleRequest(text) || isTitleRequest(String(b.systemPrompt || ''))) {
    // The title is made from what the user wrote, not from the block the
    // page put behind it.
    const conversation = parsePageMessage(extractConvoUserText(text.replaceAll(TITLE_REQUEST_MARKER, '')));
    const title_source = conversation.message || conversation.shown;
    return { kind: 'title', ok: true, case_id, user_id, title_source: title_source.slice(0, 2000), started_at };
  }

  const storeConfigured = Boolean(String((env && env.BELEIDSKOMPAS_STORE_URL) || '').trim() && String((env && env.BELEIDSKOMPAS_STORE_TOKEN) || '').trim());
  if (!storeConfigured) return refuse('Store not configured', 'store_missing');
  if (!case_id || !user_id) return refuse('No conversation or user from the bridge', 'store_missing');

  const parts = parsePageMessage(text);
  return {
    kind: parts.message ? 'message' : 'report',
    ok: true,
    case_id,
    user_id,
    substep_id: parts.substepId,
    message: parts.message,
    started_at,
  };
}

/** What the agents get to read and work with, from the template the admin
 *  published and the state of the case in the store.
 *
 *  From the state: the reports so far, the last turns of the conversation,
 *  the request, and the documents the user added in this chat (`documents`:
 *  per document its name and what it is about; the agent of a step
 *  searches in them, the text itself is not passed on). The orchestrator reads `prompt`, with every report in
 *  it. The agent of a step gets the reports as `findings`. For a typed
 *  message that is every report too. For a request for a report it is
 *  every report up to and including the substep asked for, because a report
 *  builds on what came before.
 *
 *  From the template: the instruction of the orchestrator (`system_prompt`),
 *  the referral to the kennisteam with how to reach it filled in (`referral`,
 *  empty when the template does not say how: then there is no referral),
 *  the model, and what the step agent needs (`agent_template`, with every
 *  step, as JSON text, because an input of a workflow is text).
 *
 *  `request` is what prepareRequest returned, `state` what the store
 *  answered and `live` what the admin answered. Without the store or the
 *  template there is no answer: the result is then `ok: false` with a
 *  message for the chat. */
function buildContext({ request, state, live }) {
  const flow = live && live.flow;
  const templateError = nodeError(live) || (flow && Array.isArray(flow.steps) ? null : 'No template in the answer of the admin');
  if (templateError) return failure(request, `template: ${templateError}`, 'store_failed');

  const stateError = nodeError(state) || (state && state.reports !== null && typeof state.reports === 'object' ? null : 'No state in the answer of the store');
  if (stateError) return failure(request, `state: ${stateError}`, 'store_failed');

  const steps = flow.steps
    .filter((step) => step && Array.isArray(step.substeps))
    .map((step) => stepFromTemplate(flow, step.id));
  const substeps = steps.flatMap((step) => step.substeps);
  const order = substeps.map((substep) => substep.id);
  const substep_id = order.includes(request.substep_id) ? request.substep_id : '';
  // The models read the number a person sees, not the id.
  const label = substep_id ? substeps.find((substep) => substep.id === substep_id).label : '';
  if (request.kind === 'report' && !substep_id) return failure(request, 'No substep recognised in the request', 'unknown_step');

  const model = String((live.settings && live.settings.default_model) || '').trim() || 'govchat-default';
  const agent_template = JSON.stringify({
    model,
    rules: String(flow.rules || ''),
    report_prompt: String(flow.report_prompt || ''),
    conversation_prompt: String(flow.conversation_prompt || ''),
    report_disclaimer: String(flow.report_disclaimer || ''),
    steps,
  });

  const reports = state.reports;
  // Only reports of substeps in the template: the page hides the others too.
  const ids = Object.keys(reports)
    .filter((id) => order.includes(id))
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const reportTexts = (reportIds) =>
    reportIds
      .map((id) => String(reports[id].text || '').trim())
      .filter(Boolean)
      .join('\n\n');

  const upTo = request.kind === 'report' ? order.indexOf(substep_id) : -1;
  const findings = reportTexts(ids.filter((id) => upTo === -1 || order.indexOf(id) <= upTo));
  const allReports = reportTexts(ids);
  const turns = Array.isArray(state.turns) ? state.turns : [];
  const conversation = turns.map((t) => `${t.role === 'user' ? 'Gebruiker' : 'Beleidskompas'}: ${String(t.text || '').trim()}`).join('\n');
  const asked =
    request.kind === 'message'
      ? `Bericht van de gebruiker (de gebruiker zit in deelstap ${label || 'onbekend'}):\n${request.message}`
      : `Verzoek: werk deelstap ${label} uit.`;

  // Only documents that are indexed: the others cannot be searched yet.
  const documents = (Array.isArray(state.documents) ? state.documents : [])
    .filter((document) => document.index_status === 'ready')
    .map((document) => `- "${document.filename}": ${String(document.summary || '').trim() || 'geen beschrijving'}`)
    .join('\n');

  const prompt = [
    documents && `Documenten die de gebruiker in dit gesprek heeft toegevoegd (de agent van een stap kan erin zoeken):\n${documents}`,
    allReports ? `Bevindingen tot nu toe:\n${allReports}` : 'Bevindingen tot nu toe: (nog geen deelstap uitgewerkt)',
    conversation && `Laatste beurten van het gesprek:\n${conversation}`,
    asked,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    ...request,
    substep_id,
    documents,
    findings,
    conversation,
    prompt,
    system_prompt: buildOrchestratorPrompt(steps, flow.orchestrator_prompt),
    referral: String(flow.specialist_contact || '').trim() && MESSAGES.referral.replace('{{contact}}', String(flow.specialist_contact).trim()),
    // The id of every substep by the number a person sees, which is what the models write.
    substep_ids: Object.fromEntries(substeps.map((substep) => [substep.label, substep.id])),
    step_ids: steps.map((step) => step.id),
    model,
    agent_template,
  };
}

/** The result when the message the user typed could not be stored. `saved`
 *  is what the store answered. */
function userTurnFailure({ saved }) {
  return failure({}, `user_turn: ${nodeError(saved)}`, 'store_failed');
}

/** The title LibreChat asked for, from what the model replied. Never fails:
 *  without a usable reply the title is made from the first words of the
 *  case, since a broken title must never break the conversation. */
function buildTitle({ request, reply }) {
  const raw = nodeError(reply) ? '' : String((reply && reply.text) || '');
  const wrapperChars = new Set(['"', "'", '#', '*', '_']);
  let start = 0;
  let end = raw.length;
  while (start < end && (wrapperChars.has(raw[start]) || /\s/.test(raw[start]))) start += 1;
  while (end > start && (wrapperChars.has(raw[end - 1]) || /\s/.test(raw[end - 1]))) end -= 1;
  const title = raw.slice(start, end) || buildFallbackTitle(request.title_source);
  return { ok: true, step_id: null, mode: 'title', case_id: request.case_id, user_id: request.user_id, answer: title, text: title };
}

/** The answer to a request, from what the orchestrator agent returned.
 *  `text` is its message for the chat. `step_id` is the step whose agent it
 *  called first and `tools` every tool it called. `referral` is the
 *  referral to the kennisteam when the agent called that tool, with what
 *  the user needs help with as the agent passed it, and empty otherwise. `context` is what buildContext returned. When the agent failed or said nothing, the result
 *  is `ok: false` with a message for the chat. */
function buildAnswer({ context, agent, now }) {
  const tools = toolCalls(agent);
  const error = nodeError(agent);
  const text = error ? '' : String((agent && agent.output) || '').trim();
  // The model can first name a step that does not exist and then correct
  // itself, so the answer belongs to the first call with a step of the template.
  const stepIdOf = (t) => String((t.input && t.input.step_id) || '').trim();
  const called = tools.find((t) => t.tool === STEP_AGENT_TOOL && context.step_ids.includes(stepIdOf(t)));

  // The topic is the one text the model passed to the tool, whatever n8n
  // named it. It goes inside a sentence, so it ends without a full stop.
  const passedTo = (tool) => String((tool && (typeof tool.input === 'string' ? tool.input : Object.values(tool.input || {}).find((value) => typeof value === 'string'))) || '');
  const referred = tools.find((t) => t.tool === REFERRAL_TOOL);
  const topic = passedTo(referred).trim().replace(/[.?!]+$/, '');

  // The substeps the user gave new information about, from the numbers the
  // model passed to the tool. Only a typed message can hold new information,
  // and a substep that was worked out in this same turn has it in its report.
  const numbers = context.kind === 'message' ? passedTo(tools.find((t) => t.tool === NEW_INFORMATION_TOOL)).match(/\d+\.\d+/g) || [] : [];
  const workedOut = tools.filter((t) => /^uitwerk/i.test(String((t.input && t.input.assignment) || '').trim())).map((t) => String(t.input.substep_label || '').trim());
  const new_information = [...new Set(numbers.filter((number) => !workedOut.includes(number)).map((number) => context.substep_ids[number]).filter(Boolean))];

  const base = {
    case_id: context.case_id,
    user_id: context.user_id,
    mode: context.kind === 'report' ? 'report' : 'conversation',
    step_id: called ? stepIdOf(called) : null,
    asked_from: context.substep_id || null,
    tools,
    referral: referred ? context.referral.replace('{{topic}}', topic ? ` bij ${topic}` : '') : '',
    new_information,
    duration_ms: now - context.started_at,
  };
  if (!text) return failure(base, error || 'The orchestrator returned no text', 'no_answer');
  return { ...base, ok: true, text, answer: text };
}

/** The answer as it goes back, after the turn of the orchestrator was
 *  written to the store: with a warning after it when that failed. */
function finishAnswer({ answer, saveError }) {
  if (!saveError) return answer;
  const text = `${answer.text}\n\n${WARNING_MARKER}store_warning\n\n${MESSAGES.store_warning}`;
  return { ...answer, text, answer: text, store_error: `assistant_turn: ${saveError}` };
}

module.exports = {
  STEP_AGENT_TOOL,
  MESSAGES,
  NO_RETRY,
  REFERRAL_TOOL,
  NEW_INFORMATION_TOOL,
  failure,
  TITLE_SYSTEM_PROMPT,
  MAX_TURNS,
  incomingMessage,
  buildOrchestratorPrompt,
  prepareRequest,
  buildContext,
  userTurnFailure,
  buildTitle,
  buildAnswer,
  finishAnswer,
};
