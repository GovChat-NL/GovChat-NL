#!/usr/bin/env node
'use strict';

/**
 * Orchestrator LLM evaluation (routing + optional LLM-as-judge).
 *
 *   node tests/orchestrator/llm-eval/run.js --static
 *       Geen netwerk. Controleert cases tegen de workflow en meldt tools zonder case.
 *   node tests/orchestrator/llm-eval/run.js [--judge] [--repeat 3] [--only id,id]
 *       Stuurt iedere case met de echte systeemprompt en tooldefinities naar een
 *       OpenAI-compatibele endpoint en controleert welke tool het model kiest.
 *
 * Omgeving:
 *   EVAL_BASE_URL   verplicht; OpenAI-compatibele basis-URL, bijvoorbeeld
 *                   http://localhost:4000/v1 (LiteLLM) of
 *                   https://<resource>.openai.azure.com/openai/v1 (Azure OpenAI)
 *   EVAL_API_KEY    verplicht; sleutel voor die endpoint
 *   EVAL_API_KEY_HEADER  optioneel, bijvoorbeeld "api-key" voor Azure OpenAI
 *                   (standaard: Authorization: Bearer <sleutel>)
 *   EVAL_MODEL      model of deploymentnaam, standaard gpt-4.1-mini
 *   EVAL_JUDGE_MODEL  model voor --judge, standaard EVAL_MODEL
 *   EVAL_PROMPT_FILE  eigen (private) masterprompt i.p.v. de gebundelde standaard
 */

const fs = require('fs');
const path = require('path');
const lib = require('./lib');

const DEFAULT_CASES = path.join(__dirname, 'cases.json');
// Zelfde standaard als scripts/orchestrator-chain-workflow.js en N8N_ORCHESTRATOR_MAX_STEPS.
const DEFAULT_MAX_STEPS = require('../../../scripts/orchestrator-chain-workflow').DEFAULT_MAX_STEPS;

function parseArgs(argv) {
  const args = { static: false, judge: false, repeat: 1, only: null, minScore: 0.9, cases: DEFAULT_CASES, out: '', concurrency: 2, includeDisabled: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`${a} mist een waarde`); return argv[++i]; };
    if (a === '--static') args.static = true;
    else if (a === '--judge') args.judge = true;
    else if (a === '--include-disabled') args.includeDisabled = true;
    else if (a === '--repeat') args.repeat = Math.max(1, Number.parseInt(next(), 10) || 1);
    else if (a === '--only') args.only = next().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--min-score') args.minScore = Number(next());
    else if (a === '--cases') args.cases = path.resolve(next());
    else if (a === '--out') args.out = path.resolve(next());
    else if (a === '--concurrency') args.concurrency = Math.max(1, Number.parseInt(next(), 10) || 1);
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`Onbekende optie ${a}`);
  }
  return args;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function chat(config, body, attempt = 0) {
  const res = await fetch(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(config.apiKeyHeader ? { [config.apiKeyHeader]: config.apiKey } : { Authorization: `Bearer ${config.apiKey}` }) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.timeoutMs),
  });
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    const retryAfter = Number(res.headers.get('retry-after')) || 0;
    await sleep(Math.min(60000, Math.max(retryAfter * 1000, 2000 * 2 ** attempt)));
    return chat(config, body, attempt + 1);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} van provider: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`provider gaf geen JSON terug (controleer EVAL_BASE_URL): ${text.slice(0, 120).replace(/\s+/g, ' ')}`);
  }
}

async function judge(config, testCase, answer) {
  const system = 'Je beoordeelt antwoorden van een Nederlandse overheidschatbot. Antwoord uitsluitend met JSON: {"pass": true|false, "reden": "korte uitleg"}. Beoordeel alleen tegen het criterium; wees streng maar eerlijk.';
  // Bij een ketencase krijgt de beoordelaar de nagespeelde toolresultaten mee, zodat hij cijfers kan controleren.
  const results = testCase.tool_results ? `\n\nToolresultaten die de chatbot in deze beurt kreeg (brondata):\n${JSON.stringify(testCase.tool_results, null, 2)}` : '';
  const user = `Criterium:\n${testCase.rubric}\n\nVraag van de gebruiker:\n${testCase.messages[testCase.messages.length - 1].content}${results}\n\nAntwoord van de chatbot:\n${answer || '(leeg)'}`;
  const data = await chat(config, {
    model: config.judgeModel, temperature: 0,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    response_format: { type: 'json_object' },
  });
  const raw = data.choices?.[0]?.message?.content || '';
  try {
    const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    return { pass: parsed.pass === true, reason: String(parsed.reden || parsed.reason || '') };
  } catch {
    return { pass: false, reason: `beoordelaar gaf geen geldige JSON: ${raw.slice(0, 120)}` };
  }
}

/** Ketencase: speel de agent-loop na met vaste toolresultaten en controleer de volgorde van de tools. */
async function runChainCase(config, ctx, testCase) {
  const agent = testCase.agent || 'external';
  const maxSteps = testCase.expect.max_steps || DEFAULT_MAX_STEPS;
  const $json = { orchestratorMaxSteps: maxSteps };
  const system = lib.buildSystemPrompt(ctx.workflow, { agent, organizationPrompt: ctx.prompt, messages: testCase.messages, json: $json });
  const input = lib.buildAgentInput(ctx.workflow, { agent, messages: testCase.messages });
  const conversation = [{ role: 'system', content: system }, { role: 'user', content: input }];
  const rounds = [];
  const counts = new Map();
  let answer = '';
  let finished = false;
  // Net als n8n: maxSteps modelrondes, waarvan de laatste het antwoord moet zijn.
  for (let step = 0; step < maxSteps && !finished; step += 1) {
    const data = await chat(config, { model: config.model, temperature: 0, tools: ctx.tools[agent], tool_choice: 'auto', messages: conversation });
    const message = data.choices?.[0]?.message || {};
    const calls = (message.tool_calls || []).filter((t) => t.function?.name);
    if (!calls.length) { answer = message.content || ''; finished = true; break; }
    rounds.push(calls.map((t) => t.function.name));
    conversation.push({ role: 'assistant', content: message.content || '', tool_calls: calls });
    for (const call of calls) {
      const name = call.function.name;
      const index = counts.get(name) || 0;
      counts.set(name, index + 1);
      conversation.push({ role: 'tool', tool_call_id: call.id, content: lib.scriptedToolResult(testCase, name, index) });
    }
  }
  const result = lib.scoreChain(testCase, rounds, { finished });
  const run = { called: rounds.flat(), rounds, answer, routing: result, pass: result.pass, reason: result.reason };
  if (config.judge && testCase.rubric && finished) {
    run.judge = await judge(config, testCase, answer);
    run.pass = run.pass && run.judge.pass;
    run.reason = `${run.reason}; beoordelaar: ${run.judge.pass ? 'ok' : 'onvoldoende'} (${run.judge.reason})`;
  }
  return run;
}

async function runCase(config, ctx, testCase) {
  if (testCase.expect && testCase.expect.chain) return runChainCase(config, ctx, testCase);
  const agent = testCase.agent || 'external';
  const messages = testCase.messages;
  const system = lib.buildSystemPrompt(ctx.workflow, { agent, organizationPrompt: ctx.prompt, messages });
  const input = lib.buildAgentInput(ctx.workflow, { agent, messages });
  const tools = ctx.tools[agent];
  const data = await chat(config, {
    model: config.model, temperature: 0, tools, tool_choice: 'auto',
    messages: [{ role: 'system', content: system }, { role: 'user', content: input }],
  });
  const message = data.choices?.[0]?.message || {};
  const called = (message.tool_calls || []).map((t) => t.function?.name).filter(Boolean);
  const result = lib.scoreRouting(testCase, called);
  const run = { called, answer: message.content || '', routing: result, pass: result.pass, reason: result.reason };
  if (config.judge && testCase.rubric && !called.length) {
    run.judge = await judge(config, testCase, run.answer);
    run.pass = run.pass && run.judge.pass;
    run.reason = `${run.reason}; beoordelaar: ${run.judge.pass ? 'ok' : 'onvoldoende'} (${run.judge.reason})`;
  }
  return run;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

function markdown(report) {
  const lines = [
    `## Orchestrator LLM-eval (${report.model})`, '',
    `Score: **${report.passed}/${report.total}** (${Math.round(report.score * 100)}%), drempel ${Math.round(report.minScore * 100)}%, herhalingen per case: ${report.repeat}`, '',
    '| Case | Resultaat | Toelichting |', '|---|---|---|',
  ];
  for (const r of report.results) {
    const why = r.runs.map((x) => x.error ? `fout: ${x.error}` : x.reason).join(' / ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
    lines.push(`| ${r.id} | ${r.pass ? '✅' : '❌'} ${r.passedRuns}/${r.runs.length} | ${why} |`);
  }
  if (report.uncovered.length) lines.push('', `Tools zonder positieve case: ${report.uncovered.join(', ')}`);
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); return 0; }

  const workflow = lib.loadWorkflow(process.env.EVAL_WORKFLOW_FILE || lib.DEFAULT_WORKFLOW);
  const prompt = process.env.EVAL_PROMPT_FILE ? fs.readFileSync(process.env.EVAL_PROMPT_FILE, 'utf8') : lib.loadDefaultPrompt();
  const tools = {
    external: lib.extractTools(workflow, 'external', {}, { includeDisabled: args.includeDisabled }),
    internal: lib.extractTools(workflow, 'internal', {}, { includeDisabled: args.includeDisabled }),
  };
  const allNames = [...new Set([...tools.external, ...tools.internal].map((t) => t.function.name))];
  let cases = JSON.parse(fs.readFileSync(args.cases, 'utf8'));
  const errors = lib.validateCases(cases, allNames);
  // Smoke-test prompt building for every case: an expression error must fail fast.
  for (const c of cases) {
    try { lib.buildSystemPrompt(workflow, { agent: c.agent || 'external', organizationPrompt: prompt, messages: c.messages || [] }); } catch (e) { errors.push(`case ${c.id}: systeemprompt niet op te bouwen: ${e.message}`); }
  }
  const uncovered = lib.coverage(cases, tools.external.map((t) => t.function.name));
  if (errors.length) { console.error(`Ongeldige cases:\n- ${errors.join('\n- ')}`); return 1; }
  if (args.static) {
    console.log(`OK: ${cases.length} cases geldig tegen ${allNames.length} tools.`);
    if (uncovered.length) console.log(`Let op, tools zonder positieve case: ${uncovered.join(', ')}`);
    return 0;
  }

  const apiKey = process.env.EVAL_API_KEY || '';
  const baseUrl = process.env.EVAL_BASE_URL || '';
  if (!apiKey || !baseUrl) { console.error('Zet EVAL_BASE_URL en EVAL_API_KEY. Gebruik --static voor een controle zonder model.'); return 2; }
  const config = {
    baseUrl,
    apiKey,
    apiKeyHeader: process.env.EVAL_API_KEY_HEADER || '',
    model: process.env.EVAL_MODEL || 'gpt-4.1-mini',
    judgeModel: process.env.EVAL_JUDGE_MODEL || process.env.EVAL_MODEL || 'gpt-4.1-mini',
    judge: args.judge,
    timeoutMs: Number(process.env.EVAL_TIMEOUT_MS) || 120000,
  };
  if (args.only) cases = cases.filter((c) => args.only.includes(c.id));
  const ctx = { workflow, prompt, tools };

  const jobs = cases.flatMap((c) => Array.from({ length: args.repeat }, () => c));
  const runs = await pool(jobs, args.concurrency, async (c) => {
    try { return { id: c.id, ...(await runCase(config, ctx, c)) }; } catch (e) { return { id: c.id, pass: false, error: e.message }; }
  });
  const results = cases.map((c) => {
    const mine = runs.filter((r) => r.id === c.id);
    const passedRuns = mine.filter((r) => r.pass).length;
    return { id: c.id, pass: passedRuns === mine.length, passedRuns, runs: mine };
  });
  const passed = results.filter((r) => r.pass).length;
  const report = { model: config.model, total: results.length, passed, score: results.length ? passed / results.length : 0, minScore: args.minScore, repeat: args.repeat, uncovered, results };
  const md = markdown(report);
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  if (args.out) fs.writeFileSync(args.out, JSON.stringify(report, null, 2));
  if (runs.every((r) => r.error)) return 2;
  return report.score >= args.minScore ? 0 : 1;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 2; });
}

module.exports = { main, parseArgs, markdown, runChainCase };
