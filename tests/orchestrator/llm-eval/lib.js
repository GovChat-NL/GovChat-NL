'use strict';

/**
 * Pure helpers for the orchestrator LLM evaluation.
 *
 * Reads the exported n8n orchestrator workflow and rebuilds, without a running
 * stack, what the orchestrator model sees: the system prompt, the flattened
 * chat input and the tool definitions (name, description, parameters).
 * No network access happens here; see run.js for the provider calls.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../../..');
const DEFAULT_WORKFLOW = path.join(ROOT, 'agents/n8n/workflows/algemeen/orchestrator-litellm.json');
const { withAppHints } = require('../../../services/admin-overlay/admin/lib/orchestrator-app-hints');
const DEFAULT_PROMPT = path.join(ROOT, 'services/admin-overlay/admin/lib/orchestrator-prompt-default.json');
const AGENTS = { external: 'AI Agent External', internal: 'AI Agent Internal' };
// n8n's built-in calculator tool has no description in the export.
const CALCULATOR_DESCRIPTION = 'Useful for getting the result of a math expression. The input to this tool should be a valid mathematical expression that could be executed by a simple calculator.';

function loadWorkflow(file = DEFAULT_WORKFLOW) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const workflow = Array.isArray(raw) ? raw[0] : raw;
  if (!workflow || !Array.isArray(workflow.nodes)) throw new Error(`Geen n8n-workflow in ${file}`);
  return workflow;
}

function loadDefaultPrompt(file = DEFAULT_PROMPT) {
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  const prompt = typeof value === 'string' ? value : value && value.prompt;
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error(`Geen masterprompt in ${file}`);
  // As with the tools, every app counts as switched on: the model sees its pointer.
  if (file === DEFAULT_PROMPT) return withAppHints(prompt, { anonimiseren: true, vertaler: true, altTeksten: true, vergelijken: true });
  return prompt;
}

/** Stub for $('Node name') lookups: every gate reports "available". */
function nodeLookupStub() {
  const json = { allowed: true, mcp_enabled: true, mcp_registry_valid: true };
  return () => ({ first: () => ({ json }), item: { json }, all: () => [{ json }] });
}

/** Evaluate an n8n parameter: plain text, "=text" or "={{ js }}". */
function evaluateParameter(value, context = {}) {
  if (typeof value !== 'string') return value;
  if (!value.startsWith('=')) return value;
  const body = value.slice(1);
  const match = body.match(/^\{\{([\s\S]*)\}\}\s*$/);
  if (!match) return body;
  const sandbox = {
    $json: context.$json || {},
    $env: context.$env || {},
    $now: new Date(),
    $: nodeLookupStub(),
    $fromAI: () => '',
    JSON, Math, Date, String, Number, Array, Object, RegExp, Error,
  };
  return vm.runInNewContext(match[1], sandbox, { timeout: 1000 });
}

/** Collect every $fromAI('name', 'description', 'type') call in a node's parameters. */
function extractFromAI(parameters) {
  const found = new Map();
  const re = /\$fromAI\(\s*(['"])([^'"]+)\1\s*(?:,\s*(['"])((?:\\.|(?!\3)[\s\S])*?)\3)?\s*(?:,\s*(['"])(\w+)\5)?/g;
  const walk = (v) => {
    if (typeof v === 'string') {
      for (const m of v.matchAll(re)) {
        const name = m[2];
        if (!found.has(name)) {
          found.set(name, { name, description: (m[4] || '').replace(/\\(['"\\])/g, '$1'), type: m[6] || 'string' });
        }
      }
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(parameters);
  return [...found.values()];
}

function jsonSchemaType(type) {
  const t = String(type || 'string').toLowerCase();
  if (t === 'number' || t === 'integer') return { type: 'number' };
  if (t === 'boolean') return { type: 'boolean' };
  if (t === 'array') return { type: 'array', items: {} };
  if (t === 'object' || t === 'json') return { type: 'object' };
  return { type: 'string' };
}

function toolParameters(node) {
  if (node.type.endsWith('.toolCalculator')) {
    return { type: 'object', properties: { input: { type: 'string', description: 'Rekenexpressie' } }, required: ['input'] };
  }
  const properties = {};
  const required = [];
  const schema = node.parameters?.workflowInputs?.schema || [];
  for (const field of extractFromAI(node.parameters)) {
    const declared = schema.find((s) => s.id === field.name);
    properties[field.name] = { ...jsonSchemaType(declared ? declared.type : field.type), description: field.description };
    if (declared ? declared.required : schema.length === 0) required.push(field.name);
  }
  return { type: 'object', properties, required };
}

/** Tool definitions (OpenAI function format) connected to the chosen agent. */
function extractTools(workflow, agent = 'external', context = {}, { includeDisabled = false } = {}) {
  const agentName = AGENTS[agent] || agent;
  const names = new Set();
  for (const [source, outputs] of Object.entries(workflow.connections || {})) {
    for (const link of (outputs.ai_tool || []).flat()) if (link && link.node === agentName) names.add(source);
  }
  const tools = [];
  for (const node of workflow.nodes) {
    if (!names.has(node.name) || (node.disabled && !includeDisabled)) continue;
    const raw = node.parameters?.description || node.parameters?.toolDescription || '';
    const description = node.type.endsWith('.toolCalculator') ? CALCULATOR_DESCRIPTION : String(evaluateParameter(raw, context) || '');
    tools.push({ type: 'function', function: { name: node.name, description, parameters: toolParameters(node) } });
  }
  return tools.sort((a, b) => a.function.name.localeCompare(b.function.name));
}

function agentNode(workflow, agent = 'external') {
  const name = AGENTS[agent] || agent;
  const node = workflow.nodes.find((n) => n.name === name);
  if (!node) throw new Error(`Agentnode "${name}" niet gevonden`);
  return node;
}

/** System prompt exactly as the workflow expression builds it. */
function buildSystemPrompt(workflow, { agent = 'external', organizationPrompt, messages = [], env = {}, json = {} } = {}) {
  const node = agentNode(workflow, agent);
  const $json = { ...json, body: { messages }, messages, orchestratorPrompt: organizationPrompt };
  return String(evaluateParameter(node.parameters?.options?.systemMessage || '', { $json, $env: env }));
}

/** The workflow flattens the conversation into one "[role] text" user turn. */
function buildAgentInput(workflow, { agent = 'external', messages = [], env = {} } = {}) {
  const node = agentNode(workflow, agent);
  const $json = { body: { messages }, messages };
  return String(evaluateParameter(node.parameters?.text || '', { $json, $env: env }));
}

/** Validate cases against the tools that exist in the workflow. Returns error strings. */
function validateCases(cases, toolNames) {
  const errors = [];
  const ids = new Set();
  if (!Array.isArray(cases) || !cases.length) return ['cases moet een niet-lege lijst zijn'];
  for (const c of cases) {
    const where = `case ${c && c.id ? c.id : '(zonder id)'}`;
    if (!c || typeof c.id !== 'string' || !/^[a-z0-9-]+$/.test(c.id)) errors.push(`${where}: id moet kebab-case zijn`);
    else if (ids.has(c.id)) errors.push(`${where}: dubbele id`);
    else ids.add(c.id);
    if (!Array.isArray(c.messages) || !c.messages.length) errors.push(`${where}: messages ontbreekt`);
    else if (c.messages[c.messages.length - 1].role !== 'user') errors.push(`${where}: laatste bericht moet van de gebruiker zijn`);
    const expect = c.expect || {};
    const isChain = expect.chain !== undefined;
    if (isChain) {
      // Ketencase: het model krijgt nagespeelde toolresultaten terug en moet de tools in deze volgorde gebruiken.
      if (expect.tool !== undefined) errors.push(`${where}: gebruik expect.chain of expect.tool, niet beide`);
      if (!Array.isArray(expect.chain) || !expect.chain.length || expect.chain.some((step) => !(Array.isArray(step) ? step.length && step.every((t) => typeof t === 'string') : typeof step === 'string'))) {
        errors.push(`${where}: expect.chain moet een niet-lege lijst van tools (of lijsten met alternatieven) zijn`);
      }
      const results = c.tool_results;
      if (!results || typeof results !== 'object' || Array.isArray(results)) errors.push(`${where}: tool_results ontbreekt (object van toolnaam naar resultaat)`);
      else {
        for (const [name, value] of Object.entries(results)) {
          if (!toolNames.includes(name)) errors.push(`${where}: tool_results bevat onbekende tool ${name}`);
          const list = Array.isArray(value) ? value : [value];
          if (!list.length || list.some((v) => v === undefined || v === null)) errors.push(`${where}: tool_results.${name} is leeg`);
        }
        for (const name of chainTools(expect.chain)) if (!Object.hasOwn(results, name) && toolNames.includes(name)) errors.push(`${where}: tool_results mist een resultaat voor ${name}`);
      }
      if (expect.max_steps !== undefined && !(Number.isInteger(expect.max_steps) && expect.max_steps >= 2 && expect.max_steps <= 30)) errors.push(`${where}: expect.max_steps moet een geheel getal van 2 tot 30 zijn`);
    } else if (expect.tool === undefined) errors.push(`${where}: expect.tool ontbreekt ("none" of lijst met tools) of gebruik expect.chain`);
    // "none" in een lijst betekent: geen tool is ook goed (bijvoorbeeld eerst een vraag terugstellen).
    const listed = [...(Array.isArray(expect.tool) ? expect.tool.filter((t) => t !== 'none') : []), ...(isChain ? chainTools(expect.chain) : []), ...(expect.forbid || [])];
    for (const name of listed) if (!toolNames.includes(name)) errors.push(`${where}: onbekende tool ${name}`);
    if (!isChain && expect.tool !== 'none' && !(Array.isArray(expect.tool) && expect.tool.length)) errors.push(`${where}: expect.tool moet "none" of een niet-lege lijst zijn`);
    if (c.agent && !AGENTS[c.agent]) errors.push(`${where}: onbekende agent ${c.agent}`);
  }
  return errors;
}

function chainTools(chain) {
  return Array.isArray(chain) ? chain.flatMap((step) => (Array.isArray(step) ? step : [step])).filter((t) => typeof t === 'string') : [];
}

/** Nagespeeld resultaat voor de n-de aanroep van een tool; het laatste resultaat herhaalt zich. */
function scriptedToolResult(testCase, name, callIndex) {
  const value = testCase.tool_results?.[name];
  if (value === undefined) return JSON.stringify({ ok: false, error: 'Deze tool is in deze test niet beschikbaar.' });
  const list = Array.isArray(value) ? value : [value];
  const picked = list[Math.min(callIndex, list.length - 1)];
  return typeof picked === 'string' ? picked : JSON.stringify(picked);
}

/**
 * Score een hele beurt tegen expect.chain. calledRounds is per modelronde de lijst aangeroepen tools.
 * De verwachte tools moeten in volgorde voorkomen (andere aanroepen ertussen mogen, tenzij verboden);
 * een latere stap mag niet in dezelfde ronde staan als de stap waarvan hij afhangt.
 */
function scoreChain(testCase, calledRounds, { finished = true } = {}) {
  const expect = testCase.expect || {};
  const flat = calledRounds.flat();
  const forbidden = flat.filter((t) => (expect.forbid || []).includes(t));
  if (forbidden.length) return { pass: false, reason: `verboden tool aangeroepen: ${[...new Set(forbidden)].join(', ')}` };
  let round = 0;
  const path = [];
  for (const step of expect.chain) {
    const options = Array.isArray(step) ? step : [step];
    let found = -1;
    for (let i = round; i < calledRounds.length && found < 0; i += 1) if (calledRounds[i].some((t) => options.includes(t))) found = i;
    if (found < 0) {
      const seen = flat.length ? flat.join(' → ') : 'geen tool';
      return { pass: false, reason: `stap ${path.length + 1} (${options.join(' of ')}) ontbreekt of staat niet na de vorige stap; kreeg ${seen}` };
    }
    path.push(calledRounds[found].find((t) => options.includes(t)));
    round = found + 1;
  }
  if (!finished) return { pass: false, reason: `keten ${path.join(' → ')} gevolgd, maar geen eindantwoord binnen het stappenmaximum` };
  return { pass: true, reason: `keten ${path.join(' → ')} in ${calledRounds.length} toolronde(s)` };
}

/** Score one model turn against a case. */
function scoreRouting(testCase, calledTools) {
  const expect = testCase.expect || {};
  const forbidden = calledTools.filter((t) => (expect.forbid || []).includes(t));
  if (forbidden.length) return { pass: false, reason: `verboden tool aangeroepen: ${forbidden.join(', ')}` };
  if (expect.tool === 'none') {
    return calledTools.length ? { pass: false, reason: `geen tool verwacht, wel: ${calledTools.join(', ')}` } : { pass: true, reason: 'geen tool, zoals verwacht' };
  }
  if (!calledTools.length && expect.tool.includes('none')) return { pass: true, reason: 'geen tool, toegestaan' };
  const hit = calledTools.find((t) => expect.tool.includes(t));
  if (hit) return { pass: true, reason: `${hit} aangeroepen` };
  return { pass: false, reason: calledTools.length ? `verwacht ${expect.tool.join(' of ')}, kreeg ${calledTools.join(', ')}` : `verwacht ${expect.tool.join(' of ')}, kreeg geen tool` };
}

function coverage(cases, toolNames) {
  const positive = new Set(cases.flatMap((c) => [...(Array.isArray(c.expect?.tool) ? c.expect.tool.filter((t) => t !== 'none') : []), ...chainTools(c.expect?.chain)]));
  return toolNames.filter((t) => !positive.has(t));
}

module.exports = {
  AGENTS, DEFAULT_PROMPT, DEFAULT_WORKFLOW, ROOT,
  buildAgentInput, buildSystemPrompt, coverage, evaluateParameter, extractFromAI, extractTools,
  chainTools, loadDefaultPrompt, loadWorkflow, scoreChain, scoreRouting, scriptedToolResult, validateCases,
};
