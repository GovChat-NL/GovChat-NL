'use strict';

// Offline tests for the orchestrator LLM evaluation: no provider, no stack.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { execFile } = require('node:child_process');
const lib = require('./lib');

const workflow = lib.loadWorkflow();
const prompt = lib.loadDefaultPrompt();

test('tooldefinities komen uit de workflow export', () => {
  const external = lib.extractTools(workflow, 'external').map((t) => t.function.name);
  const internal = lib.extractTools(workflow, 'internal').map((t) => t.function.name);
  assert.ok(external.includes('versimpelaar_b1_tool'));
  assert.ok(external.includes('govchat_calculator_tool'));
  assert.ok(!external.includes('mcp_hub'), 'mcp_hub hoort alleen bij de interne agent');
  assert.ok(internal.includes('mcp_hub'));
  for (const tool of lib.extractTools(workflow, 'internal')) {
    assert.ok(tool.function.description.trim().length > 20, `${tool.function.name} heeft een beschrijving`);
    assert.equal(tool.function.parameters.type, 'object');
  }
});

test('systeemprompt wordt opgebouwd met de masterprompt en gebruikerscontext', () => {
  const messages = [{ role: 'user', content: 'hoi' }];
  const system = lib.buildSystemPrompt(workflow, { organizationPrompt: prompt, messages });
  assert.ok(system.startsWith(prompt.slice(0, 200)));
  assert.match(system, /FINAL_ANSWER/);
  assert.throws(() => lib.buildSystemPrompt(workflow, { organizationPrompt: '', messages }), /Masterprompt/);
  assert.equal(lib.buildAgentInput(workflow, { messages }), '[user] hoi');
});

test('$fromAI-parameters worden herkend in beide quotestijlen', () => {
  const found = lib.extractFromAI({ a: "={{ $fromAI('request', 'JSON-string', 'string') }}", b: '={{ $fromAI("query", "Zoekterm", "string", "") }}' });
  assert.deepEqual(found.map((f) => f.name), ['request', 'query']);
  assert.equal(found[1].description, 'Zoekterm');
});

test('routingscore', () => {
  const c = { expect: { tool: ['a', 'b'], forbid: ['x'] } };
  assert.equal(lib.scoreRouting(c, ['b']).pass, true);
  assert.equal(lib.scoreRouting(c, []).pass, false);
  assert.equal(lib.scoreRouting(c, ['a', 'x']).pass, false);
  assert.equal(lib.scoreRouting({ expect: { tool: 'none' } }, []).pass, true);
  assert.equal(lib.scoreRouting({ expect: { tool: 'none' } }, ['a']).pass, false);
  // "none" in een lijst: geen tool is ook goed, een andere tool niet.
  const ofGeen = { expect: { tool: ['a', 'none'], forbid: ['x'] } };
  assert.equal(lib.scoreRouting(ofGeen, []).pass, true);
  assert.equal(lib.scoreRouting(ofGeen, ['a']).pass, true);
  assert.equal(lib.scoreRouting(ofGeen, ['b']).pass, false);
  assert.deepEqual(lib.validateCases([{ id: 'c', messages: [{ role: 'user', content: 'q' }], expect: ofGeen.expect }], ['a', 'x']), []);
  assert.deepEqual(lib.coverage([{ expect: ofGeen.expect }], ['a', 'none']), ['none']);
});

test('cases.json is geldig', () => {
  const cases = require('./cases.json');
  const names = lib.extractTools(workflow, 'internal').map((t) => t.function.name);
  assert.deepEqual(lib.validateCases(cases, names), []);
  assert.ok(lib.validateCases([{ id: 'X', messages: [], expect: {} }], names).length >= 3);
});

function runCli(args, env) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(__dirname, 'run.js'), ...args], { env: { PATH: process.env.PATH, ...env } }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
}

test('volledige run tegen een nep-provider', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const payload = JSON.parse(body);
      seen.push({ auth: req.headers.authorization, apiKey: req.headers['api-key'], payload });
      const input = payload.messages[payload.messages.length - 1].content;
      const message = /B1-niveau/.test(input)
        ? { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'versimpelaar_b1_tool', arguments: '{}' } }] }
        : { role: 'assistant', content: 'Goedemorgen! Waarmee kan ik helpen?' };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const result = await runCli(['--only', 'b1-expliciet,geen-tool-groet,tijd-nu', '--min-score', '0.6'], {
      EVAL_BASE_URL: `http://127.0.0.1:${port}/v1`, EVAL_API_KEY: 'test-key', EVAL_MODEL: 'nep-model',
    });
    assert.equal(result.code, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /2\/3/);
    assert.match(result.stdout, /tijd-nu \| ❌/);
    assert.equal(seen.length, 3);
    assert.equal(seen[0].auth, 'Bearer test-key');
    assert.equal(seen[0].apiKey, undefined);
    assert.equal(seen[0].payload.model, 'nep-model');
    assert.ok(seen[0].payload.tools.length >= 10);
    assert.match(seen[0].payload.messages[0].content, /FINAL_ANSWER/);

    const azure = await runCli(['--only', 'b1-expliciet'], { EVAL_BASE_URL: `http://127.0.0.1:${port}/v1`, EVAL_API_KEY: 'az', EVAL_API_KEY_HEADER: 'api-key' });
    assert.equal(azure.code, 0, azure.stderr + azure.stdout);

    const strict = await runCli(['--only', 'b1-expliciet,tijd-nu'], { EVAL_BASE_URL: `http://127.0.0.1:${port}/v1`, EVAL_API_KEY: 'k' });
    assert.equal(strict.code, 1, 'onder de drempel faalt de run');
  } finally {
    server.close();
  }
});

test('ketencases: volgorde, alternatieven, verboden tools en ontbrekend eindantwoord', () => {
  const c = { expect: { chain: ['openbesluitvorming_statistics_tool', ['govchat_chart_tool', 'govchat_word_document_tool']], forbid: ['image_generation_tool'] } };
  assert.equal(lib.scoreChain(c, [['openbesluitvorming_statistics_tool'], ['govchat_chart_tool']]).pass, true);
  assert.equal(lib.scoreChain(c, [['openbesluitvorming_statistics_tool'], ['govchat_time_tool'], ['govchat_word_document_tool']]).pass, true, 'een tussenstap mag');
  assert.equal(lib.scoreChain(c, [['govchat_chart_tool'], ['openbesluitvorming_statistics_tool']]).pass, false, 'verkeerde volgorde');
  assert.equal(lib.scoreChain(c, [['openbesluitvorming_statistics_tool', 'govchat_chart_tool']]).pass, false, 'afhankelijke stap in dezelfde ronde kan het resultaat niet gebruiken');
  assert.equal(lib.scoreChain(c, [['openbesluitvorming_statistics_tool']]).pass, false, 'keten niet afgemaakt');
  assert.equal(lib.scoreChain(c, []).pass, false);
  assert.match(lib.scoreChain(c, [['openbesluitvorming_statistics_tool'], ['image_generation_tool'], ['govchat_chart_tool']]).reason, /verboden/);
  assert.match(lib.scoreChain(c, [['openbesluitvorming_statistics_tool'], ['govchat_chart_tool']], { finished: false }).reason, /geen eindantwoord/);
  const twice = { expect: { chain: ['govchat_word_document_tool', 'govchat_word_document_tool'] } };
  assert.equal(lib.scoreChain(twice, [['govchat_word_document_tool']]).pass, false, 'dezelfde tool twee keer vraagt twee rondes');
  assert.equal(lib.scoreChain(twice, [['govchat_word_document_tool'], ['govchat_word_document_tool']]).pass, true);
});

test('ketencases: validatie en nagespeelde toolresultaten', () => {
  const names = ['govchat_time_tool', 'govchat_chart_tool'];
  const ok = { id: 'keten', messages: [{ role: 'user', content: 'x' }], tool_results: { govchat_time_tool: ['eerste', { ok: true }] }, expect: { chain: ['govchat_time_tool'] } };
  assert.deepEqual(lib.validateCases([ok], names), []);
  assert.equal(lib.scriptedToolResult(ok, 'govchat_time_tool', 0), 'eerste');
  assert.equal(lib.scriptedToolResult(ok, 'govchat_time_tool', 5), '{"ok":true}', 'het laatste resultaat herhaalt zich');
  assert.match(lib.scriptedToolResult(ok, 'govchat_chart_tool', 0), /niet beschikbaar/);
  const bad = (change) => lib.validateCases([{ ...ok, ...change }], names).join('\n');
  assert.match(bad({ tool_results: undefined }), /tool_results ontbreekt/);
  assert.match(bad({ tool_results: {} }), /mist een resultaat voor govchat_time_tool/);
  assert.match(bad({ tool_results: { govchat_time_tool: 'x', onbekend: 'y' } }), /onbekende tool onbekend/);
  assert.match(bad({ expect: { chain: [] } }), /expect\.chain/);
  assert.match(bad({ expect: { chain: ['govchat_time_tool'], tool: ['govchat_time_tool'] } }), /niet beide/);
  assert.match(bad({ expect: { chain: ['bestaat_niet'] } }), /onbekende tool bestaat_niet/);
  assert.match(bad({ expect: { chain: ['govchat_time_tool'], max_steps: 1 } }), /max_steps/);
  assert.deepEqual(lib.coverage([ok], names), ['govchat_chart_tool'], 'een ketenstap telt als positieve case');
});

test('ketencase tegen een nep-provider: toolresultaten gaan terug naar het model', async () => {
  const seen = [];
  const call = (id, name) => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: '{"request":"{}"}' } }] });
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const payload = JSON.parse(body);
      seen.push(payload);
      const tools = payload.messages.filter((m) => m.role === 'tool');
      const message = tools.length === 0 ? call('a', 'openbesluitvorming_statistics_tool')
        : tools.length === 1 && /"ok":\s*true/.test(tools[0].content) ? call('b', 'govchat_chart_tool')
        : { role: 'assistant', content: tools.length === 1 ? 'De cijfers konden niet worden opgehaald.' : 'Hier is de grafiek.' };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const env = { EVAL_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, EVAL_API_KEY: 'k' };
    const result = await runCli(['--only', 'keten-statistiek-naar-grafiek,keten-stopt-bij-fout,keten-nieuws-naar-b1', '--min-score', '0.6', '--concurrency', '1'], env);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /keten-statistiek-naar-grafiek \| ✅ 1\/1 \| keten openbesluitvorming_statistics_tool → govchat_chart_tool in 2 toolronde/);
    assert.match(result.stdout, /keten-stopt-bij-fout \| ✅/);
    assert.match(result.stdout, /keten-nieuws-naar-b1 \| ❌/, 'de nep-provider kiest hier de verkeerde tool');
    const chart = seen.filter((p) => p.messages.filter((m) => m.role === 'tool').length === 2)[0];
    assert.ok(chart, 'derde ronde bevat beide toolresultaten');
    assert.match(chart.messages[0].content, /hooguit 11 toolrondes/);
    assert.equal(chart.messages[2].role, 'assistant');
    assert.equal(chart.messages[3].tool_call_id, 'a');
    assert.match(chart.messages[3].content, /"count":\s*2674/);
    assert.match(chart.messages[5].content, /```grafiek/);
  } finally {
    server.close();
  }
});

test('zonder sleutel geeft de run een duidelijke fout', async () => {
  const result = await runCli([], {});
  assert.equal(result.code, 2);
  assert.match(result.stderr, /EVAL_API_KEY/);
});

test('niet-JSON-antwoord van de provider geeft een duidelijke fout', async () => {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('OK\n')); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const result = await runCli(['--only', 'b1-expliciet'], { EVAL_BASE_URL: `http://127.0.0.1:${server.address().port}`, EVAL_API_KEY: 'k' });
    assert.equal(result.code, 2);
    assert.match(result.stdout, /geen JSON/);
  } finally {
    server.close();
  }
});
