const test = require('node:test');
const assert = require('node:assert/strict');
const { toolWorkflow } = require('../../scripts/versimpelaar-workflow');
const workflow = toolWorkflow();
const request = { text: 'U krijgt 14 dagen.', level: 'B1', preserved_words: [] };
const run = output => new Function('$json', '$', workflow.nodes.find(n => n.id === 'return').parameters.jsCode)(output, name => {
  assert.equal(name, 'Prepare Request');
  return { first: () => ({ json: { request } }) };
});
const valid = () => ({ ok: true, text: request.text, level: 'B1', status: 'unchanged', changes: [], warnings: [], chunks: 1,
  checks: { numbers: true, terminology: true, legal_references: true, factual_equivalence: true } });

test('inline tool keeps credentials out of node output and disables execution persistence', () => {
  const prepare = new Function('$json', '$env', workflow.nodes.find(n => n.id === 'prepare').parameters.jsCode);
  const result = prepare({ request: JSON.stringify(request) }, { VERSIMPELAAR_WEBHOOK_TOKEN: 'synthetic-token' });
  assert.deepEqual(result, [{ json: { request } }]);
  assert.ok(!JSON.stringify(result).includes('synthetic-token'));
  assert.equal(workflow.nodes.find(n => n.id === 'http').parameters.headerParameters.parameters[0].value, '={{ $env.VERSIMPELAAR_WEBHOOK_TOKEN }}');
  assert.equal(workflow.settings.saveDataErrorExecution, 'none');
  assert.equal(workflow.settings.saveDataSuccessExecution, 'none');
  assert.equal(workflow.settings.saveManualExecutions, false);
  assert.equal(workflow.settings.saveExecutionProgress, false);
  assert.throws(() => prepare({ request: '{"text":"Kop","unexpected":true}' }, { VERSIMPELAAR_WEBHOOK_TOKEN: 'synthetic-token' }));
});

test('inline tool rejects malformed, empty, numerically changed and unchecked successes', () => {
  for (const output of [
    { ok: true, text: '', checks: { factual_equivalence: true } },
    { ...valid(), text: 'U krijgt 99 dagen.', status: 'simplified' },
    { ...valid(), level: 'B2' },
    { ...valid(), checks: { factual_equivalence: true } },
    { ...valid(), chunks: -1 },
    { ok: false, text: 'misleading success' },
    { ok: false, error: { code: 'FACT_CHECK_FAILED', message: 42 } },
  ]) assert.throws(() => run(output));
  assert.deepEqual(JSON.parse(run(valid())[0].json.response), valid());
});

test('inline tool returns only validated success fields and bounded explicit failures', () => {
  assert.deepEqual(JSON.parse(run({ ...valid(), token: 'synthetic-secret' })[0].json.response), valid());
  const failure = JSON.parse(run({ ok: false, error: { code: 'FACT_CHECK_FAILED', message: 'synthetic upstream detail' }, text: 'not a result' })[0].json.response);
  assert.equal(failure.ok, false);
  assert.equal(failure.error.code, 'FACT_CHECK_FAILED');
  assert.equal(failure.text, undefined);
  assert.ok(!JSON.stringify(failure).includes('synthetic upstream detail'));
});
