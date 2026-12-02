'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Expression } = require('/usr/local/lib/node_modules/n8n/node_modules/n8n-workflow');
const { applyInternalWorkflows } = require('../scripts/internal-orchestrator-workflow');
const root = path.resolve(__dirname, '..');
const template = JSON.parse(fs.readFileSync(path.join(root, 'agents/mcp-hub/workflows/mcp-executor-hub.workflow.json'), 'utf8'));
const workflow = applyInternalWorkflows(template);
const node = workflow.nodes.find(n => n.name === 'MCP fresh company check');
const fixture = {
  user_internal_handle: 'synthetic-bound-handle',
  user_tid: '11111111-1111-4111-8111-111111111111',
  user_oid: '22222222-2222-4222-8222-222222222222',
};
function evaluate(expression, input = fixture) {
  return new Expression('UTC').resolveSimpleParameterValue(expression, {
    $: name => {
      assert.equal(name, 'When Executed by Orchestrator');
      return { first: () => ({ json: input }) };
    },
  });
}
test('native n8n parser evaluates identity-bound MCP company check without losing authorization fields', () => {
  assert.deepEqual(JSON.parse(evaluate(node.parameters.jsonBody)), {
    handle: fixture.user_internal_handle,
    purpose: 'mcp',
    identity: { tenant_id: fixture.user_tid, oid: fixture.user_oid },
  });
});
test('regression reproduces syntax failure when nested object closures form an expression terminator', () => {
  const historical = node.parameters.jsonBody.replace('} }) }}', '}}) }}');
  assert.notEqual(historical, node.parameters.jsonBody);
  assert.throws(() => evaluate(historical), /invalid syntax/);
});
test('missing capability remains null and missing identity is not filled in by the expression', () => {
  assert.deepEqual(JSON.parse(evaluate(node.parameters.jsonBody, {})), { handle: null, purpose: 'mcp', identity: {} });
});
test('native parser handles credential-like characters as data, never expression source', () => {
  const input = { ...fixture, user_internal_handle: "synthetic-'quote-\\-}}-handle" };
  assert.equal(JSON.parse(evaluate(node.parameters.jsonBody, input)).handle, input.user_internal_handle);
});
