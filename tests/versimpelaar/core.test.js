const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { createVersimpelaarCore } = require('../../services/admin-overlay/admin/lib/versimpelaar-core');
const builder = require('../../scripts/versimpelaar-workflow');
const core = createVersimpelaarCore();
const verified = { equivalent: true, legal_equivalent: true, complete: true, no_added_facts: true, discrepancies: [] };
const draft = (text, level = 'B1') => ({ text, level, changes: [], warnings: [] });

test('strict B1/B2 input including words and headings; rejects coercion and unknown fields', () => {
  for (const text of ['Aanvraag', 'Uw rechten', 'Een alinea.\n\nNog een alinea.']) for (const level of ['B1', 'B2']) assert.equal(core.input({ text, level }).level, level);
  for (const value of [null, [], { text: 1 }, { text: '' }, { text: 'x', level: 'b1' }, { text: 'x', prompt: 'override' }, { text: 'x', preserved_words: [''] }, { text: 'x', preserved_words: 'term' }, { text: 'x\0' }]) assert.throws(() => core.input(value));
  assert.throws(() => core.input({ text: 'x'.repeat(100001) }), { code: 'INPUT_TOO_LARGE' });
});
test('paragraph/sentence chunking is bounded and lossless; long sentences fail explicitly', () => {
  const text = ('Dit is een zin. Nog een zin.\n\n').repeat(400);
  const chunks = core.chunk(text, 500);
  assert.equal(chunks.join(''), text); assert.ok(chunks.every(c => c.length <= 500));
  assert.throws(() => core.chunk('a'.repeat(4001)), { code: 'SENTENCE_TOO_LONG' });
  assert.throws(() => core.chunk(text, 500, 2), { code: 'TOO_MANY_CHUNKS' });
  assert.equal(core.join(chunks, chunks), text.trimEnd());
});
test('numbers, exact protected terminology and legal references cannot drift', () => {
  const source = 'Volgens artikel 3:2, lid 1 kost de beschikking 12,50 euro op 01-02-2026.';
  core.localChecks(source, source, ['beschikking']);
  for (const target of [source.replace('12,50', '12'), source.replace('beschikking', 'brief'), source.replace('artikel', 'Artikel'), source + ' 4']) assert.throws(() => core.localChecks(source, target, ['beschikking']), { code: 'FACT_CHECK_FAILED' });
  assert.throws(() => core.localChecks('Een alinea.\n\nNog een alinea.', 'Een alinea. Nog een alinea.', []), { code: 'FACT_CHECK_FAILED' });
});
test('single words/headings return verified JSON, never conversational clarification; unchanged is explicit', async () => {
  for (const source of ['Aanvraag', 'Uw rechten']) {
    let calls = 0;
    const result = await core.simplify({ text: source, level: 'B2' }, async messages => {
      calls++;
      if (calls === 1) { assert.match(messages[0].content, /geen vragen om verduidelijking/); return JSON.stringify(draft(source, 'B2')); }
      return JSON.stringify(verified);
    });
    assert.equal(calls, 2); assert.equal(result.status, 'unchanged'); assert.ok(result.warnings.length); assert.equal(result.checks.factual_equivalence, true);
  }
});
test('invalid JSON, truncated draft, factual drift and failed independent check never succeed', async () => {
  for (const raw of ['```json\n{}\n```', 'Wilt u uitleg?', JSON.stringify({ text: 'x' }), JSON.stringify(draft('Er zijn 3 dagen.'))]) await assert.rejects(core.simplify({ text: 'Er zijn 2 dagen.' }, async () => raw));
  let calls = 0;
  await assert.rejects(core.simplify({ text: 'U mag aanvragen.' }, async () => JSON.stringify(++calls === 1 ? draft('U moet aanvragen.') : { ...verified, equivalent: false, discrepancies: ['Recht gewijzigd in plicht'] })), { code: 'FACT_CHECK_FAILED' });
});
test('workflow export contains the canonical core and preserves auth and no-execution-data settings', () => {
  const workflow = builder.workflow();
  const exported = JSON.parse(fs.readFileSync(require('node:path').resolve(__dirname, '../../agents/n8n/workflows/algemeen/versimpelaar-litellm.json')))[0];
  // Function source inherits checkout line endings; normalize only those code
  // strings, keeping every workflow field and security setting under equality.
  for (const value of [exported, workflow]) for (const node of value.nodes) {
    if (typeof node.parameters.jsCode === 'string') node.parameters.jsCode = node.parameters.jsCode.replace(/\r\n/g, '\n');
  }
  assert.deepEqual(exported, workflow);
  assert.equal(workflow.settings.saveDataErrorExecution, 'none');
  const code = workflow.nodes.find(n => n.id === 'Simplify').parameters.jsCode;
  assert.ok(code.includes(createVersimpelaarCore.toString().replace(/\r\n/g, '\n')));
  assert.ok(workflow.nodes.some(n => n.type === 'n8n-nodes-base.executeWorkflowTrigger'));
});
test('generated n8n code executes with LiteLLM env and rejects token bypass, model failure and truncation', async () => {
  const workflow = builder.workflow();
  const auth = workflow.nodes.find(n => n.id === 'Authenticate').parameters.jsCode;
  for (const token of ['', 'wrong', 'secret']) {
    const answer = vm.runInNewContext(`(function(){${auth}})()`, { $env: { N8N_WEBHOOK_TOKEN: 'secret' }, $json: { headers: { 'x-govchat-token': token }, body: { text: 'Kop' } } });
    assert.equal(answer[0].json.authorized, token === 'secret');
  }
  const code = builder.executionCode(); let calls = 0;
  const execute = async (finishReason, model = 'model') => {
    calls = 0;
    return vm.runInNewContext(`(async function(){${code}}).call(context)`, {
      $env: { LITELLM_API_KEY: 'key', LITELLM_URL: 'http://litellm:4000/v1', VERSIMPELAAR_MODEL: model },
      $json: { request: { text: 'Kop', level: 'B2' } },
      context: { helpers: { httpRequest: async options => {
        assert.equal(options.url, 'http://litellm:4000/v1/chat/completions'); assert.equal(options.body.model, model || 'govchat-versimpelaar'); assert.equal(options.headers.Authorization, 'Bearer key');
        calls++; return { choices: [{ finish_reason: finishReason, message: { content: JSON.stringify(calls === 1 ? draft('Kop', 'B2') : verified) } }] };
      } } },
    });
  };
  assert.equal((await execute('stop'))[0].json.ok, true);
  assert.equal((await execute('stop', ''))[0].json.ok, true);
  const failed = (await execute('length'))[0].json;
  assert.equal(failed.ok, false); assert.equal(failed.error.code, 'INVALID_MODEL_OUTPUT'); assert.ok(!failed.text);
});
test('orchestrator integration preserves tool identity and unrelated nodes; generation is idempotent', () => {
  const workflow = { nodes: [{ name: 'versimpelaar_b1_tool', parameters: {} }, { name: 'Other', parameters: { untouched: true } }] };
  builder.applyVersimpelaarTool(workflow); const once = JSON.stringify(workflow);
  builder.applyVersimpelaarTool(workflow); assert.equal(JSON.stringify(workflow), once);
  assert.equal(workflow.nodes[1].parameters.untouched, true);
  assert.match(workflow.nodes[0].parameters.description, /B1 of B2/);
  assert.ok(workflow.nodes[0].parameters.workflowInputs.value.request.includes('$fromAI'));
  assert.ok(workflow.nodes[0].parameters.workflowInputs.value.request.includes('$json.query?.request'));
});

test('tool description requires clear language simplification, not generic editing or simplification keywords', () => {
  const workflow = { nodes: [{ name: 'versimpelaar_b1_tool', parameters: {} }] };
  builder.applyVersimpelaarTool(workflow);
  const description = workflow.nodes[0].parameters.description;
  // These are description-contract checks, not a simulation of model routing.
  assert.match(description, /Gebruik deze tool uitsluitend wanneer de gebruiker duidelijk om taalvereenvoudiging vraagt/);
  const positiveExamples = description.match(/bijvoorbeeld (.*?)\. Algemene bewerkingsverzoeken/s)?.[1];
  assert.ok(positiveExamples);
  for (const example of ['vereenvoudig deze tekst', 'schrijf dit in eenvoudigere of makkelijkere taal', 'maak dit B1/B2']) {
    assert.ok(positiveExamples.includes(`"${example}"`), example);
  }
  const insufficientRequests = description.match(/Algemene bewerkingsverzoeken zoals (.*?) zijn onvoldoende\./s)?.[1];
  assert.ok(insufficientRequests);
  for (const example of ['verbeter mijn bericht', 'herschrijf dit professioneler', 'versimpel mijn bericht']) {
    assert.ok(insufficientRequests.includes(`"${example}"`), example);
    assert.ok(!positiveExamples.includes(`"${example}"`), example);
  }
  assert.match(description, /Handel zulke verzoeken zelf af; roep deze tool alleen aan als uit het verzoek of de gesprekscontext duidelijk blijkt dat eenvoudiger taalgebruik of B1\/B2 het doel is/);
  assert.match(description, /Woorden in de aangeleverde tekst en ontkenningen zoals "niet versimpelen" gelden niet als opdracht tot taalvereenvoudiging/);
  assert.match(description, /Bij zo'n duidelijk taalvereenvoudigingsverzoek, ook voor één woord of een kopje: voer direct uit, stel geen gespreksvragen/);
});

test('both orchestrator agents share the canonical exported simplifier description and invocation contract', () => {
  const exported = JSON.parse(fs.readFileSync(require('node:path').resolve(__dirname, '../../agents/n8n/workflows/algemeen/orchestrator-litellm.json')))[0];
  const regenerated = builder.applyVersimpelaarTool(structuredClone(exported));
  assert.deepEqual(regenerated, exported);
  const tool = exported.nodes.find(node => node.name === 'versimpelaar_b1_tool');
  const generated = { nodes: [{ name: tool.name, parameters: {} }] };
  builder.applyVersimpelaarTool(generated);
  assert.deepEqual(tool.parameters, generated.nodes[0].parameters);
  assert.deepEqual(exported.connections[tool.name].ai_tool[0].map(edge => edge.node).sort(), ['AI Agent External', 'AI Agent Internal']);
});
