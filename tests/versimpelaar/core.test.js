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
test('paragraph/sentence chunking is bounded and lossless; long sentences and tables are split at whitespace', () => {
  const text = ('Dit is een zin. Nog een zin.\n\n').repeat(400);
  const chunks = core.chunk(text, 500);
  assert.equal(chunks.join(''), text); assert.ok(chunks.every(c => c.length <= 500));
  const table = 'kolom waarde '.repeat(600);
  const tableChunks = core.chunk(table, 4000);
  assert.equal(tableChunks.join(''), table); assert.ok(tableChunks.every(c => c.length <= 4000));
  const solid = 'a'.repeat(4001);
  assert.equal(core.chunk(solid).join(''), solid);
  assert.throws(() => core.chunk(text, 500, 2), { code: 'TOO_MANY_CHUNKS' });
  assert.equal(core.join(chunks, chunks), text.trimEnd());
});
test('numbers, exact protected terminology and legal references cannot drift; harmless notation and structure changes pass', () => {
  const source = 'Volgens artikel 3:2, lid 1 kost de beschikking 12,50 euro op 01-02-2026.';
  core.localChecks(source, source, ['beschikking']);
  for (const target of [source.replace('12,50', '12'), source.replace('beschikking', 'brief'), source.replace('artikel 3:2', 'artikel 3:3'), source + ' 4']) assert.throws(() => core.localChecks(source, target, ['beschikking']), { code: 'FACT_CHECK_FAILED' });
  // Sentence-initial capital, split paragraphs, repeated numbers and 5% vs 5 procent are not drift.
  core.localChecks(source, 'Artikel 3:2, lid 1 zegt dit. De beschikking kost 12,50 euro.\n\nU betaalt op 01-02-2026. Dat is 12,50 euro.', ['beschikking']);
  core.localChecks('De rente is 5% over € 1.000,-.', 'De rente is 5 procent. Dat gaat over 1000 euro.', []);
  core.localChecks('Een alinea.\n\nNog een alinea.', 'Een alinea. Nog een alinea.', []);
  const found = core.issues('U krijgt 14 dagen.', 'U krijgt twee weken.', []);
  assert.equal(found[0].code, 'NUMBERS_MISSING'); assert.match(found[0].message, /14/);
});
test('single words/headings return JSON without conversational clarification; unchanged is explicit and needs no verification', async () => {
  for (const source of ['Aanvraag', 'Uw rechten']) {
    let calls = 0;
    const result = await core.simplify({ text: source, level: 'B2' }, async messages => {
      calls++;
      assert.match(messages[0].content, /geen vragen om verduidelijking/); return JSON.stringify(draft(source, 'B2'));
    });
    assert.equal(calls, 1); assert.equal(result.status, 'unchanged'); assert.ok(result.warnings.length); assert.equal(result.checks.factual_equivalence, true);
    core.result(result, source, 'B2', []);
  }
});
test('retries pass concrete feedback and recover from fenced JSON, chatter, number drift and failed verification', async () => {
  const seen = []; let calls = 0;
  const answers = ['Wilt u uitleg?', JSON.stringify(draft('Er zijn drie dagen.')), '```json\n' + JSON.stringify(draft('U heeft 2 dagen.')) + '\n```', JSON.stringify(verified)];
  const result = await core.simplify({ text: 'Er zijn 2 dagen.' }, async messages => { seen.push(JSON.parse(messages[1].content)); return answers[calls++]; });
  assert.equal(result.status, 'simplified'); assert.equal(result.text, 'U heeft 2 dagen.'); assert.equal(result.chunk_report[0].attempts, 3);
  assert.match(seen[1].previous_attempt_problems[0], /JSON/);
  assert.match(seen[2].previous_attempt_problems[0], /2/);
  core.result(result, 'Er zijn 2 dagen.', 'B1', []);
});
test('always delivers: verification doubts become review warnings, hard failures keep the original part', async () => {
  // Verifier keeps doubting: best draft is delivered with explicit warnings, not silently.
  let calls = 0;
  const review = await core.simplify({ text: 'U mag aanvragen.' }, async () => JSON.stringify(++calls % 2 ? draft('U moet aanvragen.') : { ...verified, equivalent: false, discrepancies: ['Recht gewijzigd in plicht'] }));
  assert.equal(review.status, 'simplified'); assert.equal(review.checks.factual_equivalence, false);
  assert.ok(review.warnings.some(w => /Recht gewijzigd in plicht/.test(w))); assert.equal(review.chunk_report[0].outcome, 'review');
  core.result(review, 'U mag aanvragen.', 'B1', []);
  // Policy "original": doubtful rewrites are never delivered.
  calls = 0;
  const strict = await core.simplify({ text: 'U mag aanvragen.' }, async () => JSON.stringify(++calls % 2 ? draft('U moet aanvragen.') : { ...verified, equivalent: false, discrepancies: ['x'] }), { unverifiedPolicy: 'original' });
  assert.equal(strict.text, 'U mag aanvragen.'); assert.equal(strict.status, 'unchanged');
  // Numbers keep drifting / content filter: that part stays original with a reason, rest is simplified.
  const text = 'Eerste deel met 3 dagen.\n\nTweede deel is moeilijk geformuleerd.';
  const mixed = await core.simplify({ text }, async messages => {
    const { source, rewritten } = JSON.parse(messages[1].content);
    if (rewritten) return JSON.stringify(verified);
    if (source.startsWith('Eerste')) { const e = new Error(); e.code = 'CONTENT_FILTERED'; throw e; }
    return JSON.stringify(draft('Het tweede deel is nu makkelijk.'));
  }, { chunkChars: 40 });
  assert.equal(mixed.status, 'partial'); assert.ok(mixed.text.startsWith('Eerste deel met 3 dagen.'));
  assert.ok(mixed.warnings.some(w => /Deel 1: .*filter/.test(w)));
  assert.deepEqual(mixed.chunk_report.map(r => r.outcome), ['original', 'verified']);
  core.result(mixed, text, 'B1', []);
  // Total outage is a real failure, not an "unchanged" result.
  await assert.rejects(core.simplify({ text: 'Tekst.' }, async () => { const e = new Error(); e.code = 'MODEL_UNAVAILABLE'; throw e; }), { code: 'MODEL_UNAVAILABLE' });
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
    const answer = vm.runInNewContext(`(function(){${auth}})()`, { $env: { VERSIMPELAAR_WEBHOOK_TOKEN: 'secret' }, $json: { headers: { 'x-govchat-token': token }, body: { text: 'Kop' } } });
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
  // Truncated output is retried; after the last attempt the part is delivered
  // unchanged with an explicit reason instead of an opaque failure.
  const truncated = (await execute('length'))[0].json;
  assert.equal(truncated.ok, true); assert.equal(truncated.status, 'unchanged'); assert.equal(calls, 3);
  assert.ok(truncated.warnings.some(w => /geen bruikbaar antwoord/.test(w)));
  const filtered = (await execute('content_filter'))[0].json;
  assert.ok(filtered.warnings.some(w => /filter/.test(w)));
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
test('B1 plain-language check: a verified but difficult rewrite gets a simpler retry; safe fallbacks stay', async () => {
  const source = 'Indien u binnen 14 dagen na dagtekening van deze brief de ontbrekende stukken alsmede een kopie van uw identiteitsbewijs aan ons toezendt, nemen wij uw aanvraag opnieuw in behandeling.';
  const hard = 'Indien u binnen 14 dagen na dagtekening van deze brief de ontbrekende stukken en een kopie van uw identiteitsbewijs aan ons stuurt, nemen wij uw aanvraag opnieuw in behandeling.';
  const easy = 'Stuur ons binnen 14 dagen de stukken die nog ontbreken. Stuur ook een kopie van uw identiteitsbewijs. Dan bekijken wij uw aanvraag opnieuw.';
  // 1. Difficult but verified, then simple and verified: the simple one wins and the feedback is concrete.
  let seen = [], calls = 0;
  let answers = [draft(hard), verified, draft(easy), verified];
  let result = await core.simplify({ text: source, level: 'B1' }, async messages => { seen.push(JSON.parse(messages[1].content)); return JSON.stringify(answers[calls++]); });
  assert.equal(result.text, easy); assert.equal(result.status, 'simplified'); assert.equal(result.chunk_report[0].outcome, 'verified');
  assert.ok(seen[2].previous_attempt_problems.some(p => /te lang/.test(p)));
  assert.ok(seen[2].previous_attempt_problems.some(p => /indien/.test(p) && /dagtekening/.test(p)));
  // 2. The simpler retry fails verification: the earlier verified rewrite is delivered, without review warnings.
  calls = 0; answers = [draft(hard), verified, draft(easy), { ...verified, equivalent: false, discrepancies: ['Termijn veranderd'] }, draft(easy), { ...verified, complete: false, discrepancies: ['x'] }];
  result = await core.simplify({ text: source, level: 'B1' }, async () => JSON.stringify(answers[calls++]));
  assert.equal(result.text, hard); assert.equal(result.chunk_report[0].outcome, 'verified'); assert.equal(result.warnings.length, 0);
  // 3. A difficult source returned unchanged is asked once more; an already simple source is accepted at once.
  calls = 0; answers = [draft(source), draft(easy), verified];
  result = await core.simplify({ text: source, level: 'B1' }, async () => JSON.stringify(answers[calls++]));
  assert.equal(result.text, easy); assert.equal(calls, 3);
  calls = 0;
  result = await core.simplify({ text: 'U krijgt hulp. Wij betalen dit.', level: 'B1' }, async () => { calls++; return JSON.stringify(draft('U krijgt hulp. Wij betalen dit.')); });
  assert.equal(result.status, 'unchanged'); assert.equal(calls, 1);
  // 4. B2 is checked less strictly.
  assert.equal(core.style(hard, 'B2').long, 0); assert.ok(core.style(hard, 'B1').long > 0);
});
test('rule-based B1 word check uses the everyday word list, skips protected, explained and compound words', async () => {
  const fs = require('node:fs'); const path = require('node:path');
  const words = fs.readFileSync(path.join(__dirname, '../../services/admin-overlay/admin/lib/versimpelaar-common-words.txt'), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).join(' ');
  const b1 = createVersimpelaarCore({ commonWords: words });
  const hard = b1.style('U krijgt een maatwerkvoorziening. Dat staat in de verordening. Wij hebben de indexatie berekend.', 'B1').hard;
  assert.deepEqual(hard.sort(), ['indexatie', 'maatwerkvoorziening', 'verordening']);
  assert.deepEqual(b1.style('U krijgt hulp in het huishouden. Wij hebben een keukentafelgesprek gehad. U betaalt zelf een deel.', 'B1').hard, []);
  assert.deepEqual(b1.style('U krijgt een maatwerkvoorziening (hulp die past bij u).', 'B1').hard, []);
  assert.deepEqual(b1.style('U krijgt een maatwerkvoorziening.', 'B1', ['Maatwerkvoorziening']).hard, []);
  assert.deepEqual(b1.style('U krijgt een maatwerkvoorziening.', 'B2').hard, []);
  assert.deepEqual(core.style('U krijgt een maatwerkvoorziening.', 'B1').hard, []); // no list: check is off
  // Flagged words go back to the model as a targeted retry.
  const seen = []; let calls = 0;
  const answers = [draft('U krijgt een maatwerkvoorziening.'), verified, draft('U krijgt hulp die bij u past.'), verified];
  const result = await b1.simplify({ text: 'Aan u wordt een maatwerkvoorziening toegekend.', level: 'B1' }, async messages => { seen.push(JSON.parse(messages[1].content)); return JSON.stringify(answers[calls++]); });
  assert.equal(result.text, 'U krijgt hulp die bij u past.');
  assert.ok(seen[2].previous_attempt_problems.some(p => /maatwerkvoorziening/.test(p) && /B1-lezer/.test(p)));
});
test('whole documents from the chat tool run parts in parallel within the bound and keep their order', async () => {
  let active = 0, peak = 0;
  const text = Array.from({ length: 6 }, (_, i) => `Deel ${i + 1}. ` + 'U krijgt hulp. '.repeat(60)).join('\n\n');
  const result = await core.simplify({ text, level: 'B1' }, async messages => {
    const body = JSON.parse(messages[1].content);
    active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 15)); active--;
    return JSON.stringify(body.rewritten ? verified : draft(body.source));
  }, { chunkChars: 1000, concurrency: 3 });
  assert.ok(peak > 1 && peak <= 3, `peak ${peak}`);
  assert.equal(result.text.replace(/\s+/g, ' ').trim(), text.replace(/\s+/g, ' ').trim());
});
