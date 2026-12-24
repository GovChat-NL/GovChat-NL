'use strict';

/**
 * The agent of a step: one workflow in n8n that works for every step of
 * the template.
 *
 * The orchestrator calls the agent as a tool and names the step by its id.
 * The workflow then does three things, each with a function from this file:
 *
 * 1. buildAssignment  - decide what the agent is told (before the agent)
 * 2. processReply     - take the agent's reply apart (after the agent)
 * 3. buildResult      - decide what the orchestrator gets back
 *
 * There are two kinds of assignment. "uitwerken" asks for the report of one
 * substep. The workflow stores that report itself, so what the page shows
 * is what the agent wrote, whatever the orchestrator says about it. The
 * orchestrator gets the report to read. Anything else is a question, and
 * its answer goes back as it is.
 *
 * The workflow holds no texts of its own. The orchestrator passes what the
 * agent needs from the template the admin published: the steps with their
 * substeps, the rules, the prompt texts, the disclaimer and the model. The
 * agent takes its own step from those steps.
 *
 * generate-workflow.js copies these functions into the Code nodes.
 */

const { toolCalls, nodeError } = require('./shared');

// --- 1. Before the agent: what it is told ---

// What the agent is told about citing, with every report. It is here and
// not in the template of the admin, because the admin service reads the
// references in exactly this form when it stores a report.
const CITING_INSTRUCTION = [
  'Bronnen: haal je iets uit een passage die je met "Zoeken in documenten" hebt gevonden, zet er dan direct achter een verwijzing met het id van die passage en het stuk van de passage waar je het uit haalt: [412: "het stuk uit de passage"].',
  'Neem dat stuk letterlijk over, zonder iets te veranderen of in te korten.',
  'Zet elke verwijzing tussen eigen haken, ook als er meer achter elkaar staan: [412: "..."] [87: "..."].',
  'Verwijs alleen naar een passage die je zelf hebt gevonden.',
  'Staat er in de bevindingen een marker zoals [^3] achter iets wat je overneemt, neem die marker dan mee.',
  'Zet een verwijzing of een marker alleen in gewone tekst of in een punt van een opsomming, niet in een kopje en niet op de regel van een oordeel.',
].join(' ');

// What the agent is told about sources in the chat. The chat does not turn
// references into citations, so a passage id would reach the user as a
// bare number.
const CHAT_SOURCES_INSTRUCTION = 'Bronnen: noem in je antwoord geen id\'s of nummers van passages. Noem een bron bij naam: het document, en het kopje of de pagina.';

// Which statements of a substep carry a reference, by the search level the
// admin set for it. Only for a report, the one place where references become
// citations. The agent writes the same text at every level. Level 2 is how
// the agent works without a level: it adds nothing.
const SEARCH_LEVELS = {
  1: 'Noem in je tekst de bronnen waarop deze deelstap steunt.',
  3: 'Zet een verwijzing bij elke conclusie, elk oordeel en elk kernfeit van deze deelstap. Zoek met "Zoeken in documenten" tot je voor elk daarvan een passage hebt. Je schrijft dezelfde tekst; de verwijzingen komen erbij.',
  4: 'Zet een verwijzing bij elke uitspraak die uit de documenten komt: elk feit, elke regel, elk cijfer en elke definitie. Zoek met "Zoeken in documenten" tot je voor elk daarvan een passage hebt. Je schrijft dezelfde tekst; de verwijzingen komen erbij.',
  5: 'Zet achter elke zin van deze deelstap een verwijzing naar elke passage die de zin steunt: zoveel verwijzingen als nodig zijn om de hele zin te dekken. Zoek met "Zoeken in documenten" tot elke zin gedekt is. Je schrijft dezelfde tekst; de verwijzingen komen erbij.',
};

/** True when the assignment asks for a report: the word "uitwerken". */
function asksForReport(assignmentText) {
  return /^uitwerk/i.test(String(assignmentText || '').trim());
}

/** The system prompt: a prompt text of the template with the step's texts
 *  filled in. `substeps` are the substeps the agent works on. With
 *  `searchLevels`, each substep gets the text of its search level. */
function buildSystemPrompt({ template, step, substeps, rules, searchLevels = false }) {
  const values = {
    role: step.role,
    substeps: substeps
      .map((substep) => [`Deelstap ${substep.label}: ${substep.title}\n${substep.instruction}`, searchLevels && SEARCH_LEVELS[substep.search_level]].filter(Boolean).join('\n'))
      .join('\n\n'),
    rules: rules.map((rule) => '- ' + rule).join('\n'),
    substep_format: substeps.map((substep) => substep.format).join('\n\n'),
  };
  // {{name}} in the template becomes values.name; an unknown name stays.
  return template.replace(/\{\{(\w+)\}\}/g, (placeholder, name) => (name in values ? values[name] : placeholder));
}

/** The user prompt: what there is to read about the case, then the task. */
function buildUserPrompt({ input, task }) {
  const parts = [];

  if (input.documents) parts.push(`Documenten die de gebruiker in dit gesprek heeft toegevoegd (zoek erin met "Zoeken in documenten"):\n${input.documents}`);
  if (input.findings) parts.push(`Bevindingen tot nu toe:\n${input.findings}`);
  if (input.conversation) parts.push(`Laatste beurten van het gesprek:\n${input.conversation}`);
  parts.push(task);

  return parts.join('\n\n');
}

/** What the orchestrator passed of the template, or null when it is not
 *  there or cannot be read. It travels as JSON text, because an input of a
 *  workflow is text. */
function readTemplate(text) {
  try {
    const template = JSON.parse(String(text || ''));
    return template && Array.isArray(template.steps) ? template : null;
  } catch (_) {
    return null;
  }
}

/** What the agent is told.
 *
 *  `input` is what the orchestrator's tool call passed:
 *  - step_id, substep_label, assignment: filled in by the orchestrator's
 *    model; substep_label is the number of the substep as a person sees it,
 *    like 1.2
 *  - case_id, user_id, documents, findings, conversation, agent_template: filled
 *    in by the orchestrator workflow; `documents` lists the documents the
 *    user added in this chat, `findings` holds the earlier reports in full,
 *    `agent_template` what readTemplate reads
 *  - `toolNames` is the name the model sees of each tool, by the name of the
 *    tool in the template
 *
 *  The result has a `mode`:
 *  - "report": work out the one substep that was named
 *  - "conversation": answer a question, about the named substep or, when
 *    none is named, about the whole step
 *  - "invalid": the template is missing, the template has no step with
 *    step_id, or a report was asked for a substep this step does not have */
function buildAssignment({ input, toolNames }) {
  const given = input || {};

  const invalid = (error) => ({ case_id: given.case_id, user_id: given.user_id, mode: 'invalid', valid: false, error });

  const template = readTemplate(given.agent_template);
  if (!template) return invalid('De agent van een stap kreeg geen template mee.');

  // The orchestrator's model names the step by its id, so it can name one that does not exist.
  const stepId = String(given.step_id || '').trim();
  const step = template.steps.find((candidate) => candidate.id === stepId);
  if (!step) {
    const known = template.steps.map((candidate) => `${candidate.id} (${candidate.title})`).join(', ');
    return invalid(`Stap "${stepId}" bestaat niet. Bekende stappen: ${known}.`);
  }

  // The orchestrator's model names the substep by its label. The store uses the id.
  const substepLabel = String(given.substep_label || '').trim();
  const substep = step.substeps.find((candidate) => candidate.label === substepLabel) || null;
  const forReport = asksForReport(given.assignment);

  // What every result carries, whatever the mode.
  const about = {
    case_id: given.case_id,
    user_id: given.user_id,
    step_id: step.id,
    step_nr: step.nr,
    step_title: step.title,
    substep_id: substep ? substep.id : '',
    substep_label: substep ? substep.label : '',
    substep_title: substep ? substep.title : '',
    model: template.model,
    report_disclaimer: String(template.report_disclaimer || ''),
  };

  if (forReport && !substep) {
    const known = step.substeps.map((candidate) => candidate.label).join(', ');
    const error = `Stap ${step.nr} kent deelstap "${substepLabel}" niet. Bekende deelstappen: ${known}.`;
    return { ...about, mode: 'invalid', valid: false, error };
  }

  // One rule per line.
  const rules = String(template.rules || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  // A question without a substep is about the whole step.
  const substeps = substep ? [substep] : step.substeps;
  // A substep without a choice of its own has the tools of its step.
  const tools = ((substep && substep.tools) || step.tools || []).map((tool) => toolNames[tool]).filter(Boolean);
  const toolLine = tools.length ? `Je gebruikt alleen deze tools: ${tools.join(', ')}.` : 'Je hebt geen tools.';

  if (forReport) {
    return {
      ...about,
      mode: 'report',
      valid: true,
      system_prompt: `${buildSystemPrompt({ template: String(template.report_prompt || ''), step, substeps, rules, searchLevels: true })}\n\n${toolLine}\n\n${CITING_INSTRUCTION}`,
      user_prompt: buildUserPrompt({ input: given, task: `Opdracht: werk deelstap ${substep.label} (${substep.title}) uit.` }),
    };
  }

  return {
    ...about,
    mode: 'conversation',
    valid: true,
    system_prompt: `${buildSystemPrompt({ template: String(template.conversation_prompt || ''), step, substeps, rules })}\n\n${toolLine}\n\n${CHAT_SOURCES_INSTRUCTION}`,
    user_prompt: buildUserPrompt({ input: given, task: `Bericht van de gebruiker:\n${String(given.assignment || '').trim()}` }),
  };
}

// --- 2. After the agent: its reply ---

/** The reply without a surrounding ```markdown code block, if it had one. */
function unwrapCodeBlock(text) {
  const trimmed = String(text || '').trim();
  const wrapped = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed);
  return wrapped ? wrapped[1].trim() : trimmed;
}

/** Takes the agent's reply apart. `assignment` is what buildAssignment
 *  returned, `agent` the output of the AI Agent node.
 *
 *  For a report the result holds the text to store (`report_text`: the
 *  step heading, the reply, and the disclaimer of the template when it has
 *  one). The references the agent wrote are still in that text; the store
 *  turns them into citations. `save` says whether there is a report to
 *  store. */
function processReply({ assignment, agent }) {
  const text = unwrapCodeBlock(agent && agent.output);

  let error = nodeError(agent);
  if (!error && !text) error = `De agent van stap ${assignment.step_nr} gaf geen antwoord.`;

  const heading = `**Stap ${assignment.step_nr} · ${assignment.step_title} · ${assignment.substep_label} ${assignment.substep_title}**`;
  const footer = assignment.report_disclaimer ? '---\n' + assignment.report_disclaimer : '';

  return {
    mode: assignment.mode,
    case_id: assignment.case_id,
    user_id: assignment.user_id,
    step_id: assignment.step_id,
    substep_id: assignment.substep_id,
    substep_label: assignment.substep_label,
    save: assignment.mode === 'report' && !error,
    report_text: [heading, text, footer].filter(Boolean).join('\n\n'),
    answer: text,
    tools: toolCalls(agent),
    error,
  };
}

// --- 3. What the orchestrator gets back ---

/** The result of the tool call, as the orchestrator's model reads it.
 *
 *  `reply` is what processReply returned; it is absent when the assignment
 *  was invalid, because the agent did not run then. `saved` is what the
 *  store answered to storing the report; it is absent when nothing was
 *  stored.
 *
 *  The result has a `kind`:
 *  - "error": something went wrong; `error` says what
 *  - "answer": the answer to a question, as the agent gave it
 *  - "report": the report, and whether the store has it */
function buildResult({ assignment, reply, saved }) {
  if (assignment.mode === 'invalid') {
    return { kind: 'error', error: assignment.error };
  }
  if (reply.error) {
    return { kind: 'error', error: reply.error };
  }
  if (reply.mode === 'conversation') {
    return { kind: 'answer', step_id: assignment.step_id, answer: reply.answer, tools: reply.tools };
  }

  // The store answers with the version number of the report it stored and
  // the text as it stored it, with markers in place of the references.
  const stored = Boolean(saved) && Number.isInteger(saved.version);

  return {
    kind: 'report',
    step_id: assignment.step_id,
    substep_label: reply.substep_label,
    saved: stored,
    version: stored ? saved.version : null,
    error: stored ? null : 'Het rapport is gemaakt, maar opslaan is mislukt.',
    report: stored ? saved.text : reply.report_text,
    tools: reply.tools,
  };
}

// --- 4. What a tool returned, for the chat ---

/** The object a tool returned, from the form in which n8n keeps it, or null
 *  when the tool returned no object. Depending on its version, n8n keeps
 *  the object itself, the object as text, or either of those in a list or
 *  as a block of text: `{ type: "text", text }`. */
function readToolOutput(kept) {
  if (typeof kept === 'string') {
    try {
      return readToolOutput(JSON.parse(kept));
    } catch {
      return null;
    }
  }
  if (Array.isArray(kept)) return kept.map(readToolOutput).find(Boolean) || null;
  if (!kept || typeof kept !== 'object') return null;
  if (kept.type === 'text' && typeof kept.text === 'string') return readToolOutput(kept.text);
  return kept;
}

/** The turn that shows in the chat what `tool` returned the last time the
 *  agent called it. `found` is false when the agent did not call the tool,
 *  or the tool returned an error.
 *
 *  - `tool` is `{ name, shownInChatAs, explanation, outputAsText }` from the
 *    file of the tool.
 *  - `kind` is the kind of the turn, by which the page knows how to draw it.
 *  - `data` is what the tool returned. For a tool with an `explanation`,
 *    `data` also has `explanation`: the name of the tool as `title` and the
 *    explanation as `paragraphs`. The page draws the turn from `data`.
 *  - `text` is what the agents read of the turn in the conversation. A tool
 *    with `outputAsText` says in the text what it returned. */
function buildToolOutputForChat({ assignment, agent, tool }) {
  // n8n names a tool after its node, with "_" in place of every space.
  const nameInN8n = (name) => String(name || '').replace(/\s+/g, '_');
  const steps = agent && Array.isArray(agent.intermediateSteps) ? agent.intermediateSteps : [];
  const calls = steps.filter((step) => step && step.action && nameInN8n(step.action.tool) === nameInN8n(tool.name));

  const lastCall = calls[calls.length - 1];
  const output = lastCall ? readToolOutput(lastCall.observation) : null;
  if (!output || output.error) return { found: false };

  const title = `Uitkomst van "${tool.name}". De gebruiker ziet deze uitkomst in de chat.`;

  return {
    found: true,
    case_id: assignment.case_id,
    user_id: assignment.user_id,
    step_id: assignment.step_id,
    asked_from: assignment.substep_id || null,
    kind: tool.shownInChatAs,
    text: tool.outputAsText ? `${title}\n${tool.outputAsText(output)}` : title,
    data: tool.explanation ? { ...output, explanation: { title: tool.name, paragraphs: tool.explanation } } : output,
  };
}

module.exports = {
  CITING_INSTRUCTION,
  CHAT_SOURCES_INSTRUCTION,
  SEARCH_LEVELS,
  asksForReport,
  buildSystemPrompt,
  buildUserPrompt,
  readTemplate,
  buildAssignment,
  unwrapCodeBlock,
  processReply,
  buildResult,
  readToolOutput,
  buildToolOutputForChat,
};
