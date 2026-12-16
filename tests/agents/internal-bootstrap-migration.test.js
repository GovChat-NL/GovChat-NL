'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bootstrap = require('../../n8n/bootstrap');
const { readRegistry } = require('../../scripts/mcp-local-registry');
const root = path.resolve(__dirname, '../..');
const directory = path.join(root, 'agents/n8n/workflows');
const parent = JSON.stringify({ version: 8, statisticsIntegrationVersion: 1, mcpHubVersion: 2,
  topdeskCompanySecurityVersion: 1, topdeskSearchEnabled: false });
const current = JSON.stringify({ version: 1 });
const affected = ['govchat-orchestrator-litellm', 'govchat-mcp-registry-sync', 'govchat-mcp-executor-hub',
  '3d74c6d5-0475-4b79-9f11-2a876fd1c002'].sort();
const env = { N8N_ENABLE_TOPDESK_SEARCH: 'false' };
const source = fs.readFileSync(path.join(directory, 'algemeen/orchestrator-litellm.json'), 'utf8');

test('new marker scopes migration to four IDs and leaves the old parent marker sufficient for unrelated features', () => {
  const workflows = bootstrap.discoverWorkflows(directory, env);
  for (const marker of [null, 'invalid', JSON.stringify({version: 0})]) {
    const plan = bootstrap.getWorkflowImportPlan(workflows, parent, false, env, marker);
    assert.deepEqual(plan.flatMap(w => w.ids).sort(), affected);
    assert.ok(plan.every(w => !w.ids.includes('govchat-obv-statistics')));
  }
  assert.deepEqual(bootstrap.getWorkflowImportPlan(workflows, parent, false, env, current), []);
  const changed = bootstrap.getWorkflowImportPlan(workflows, parent, false, {N8N_ENABLE_TOPDESK_SEARCH:'true'}, current);
  assert.deepEqual(changed.flatMap(w => w.ids).sort(), [affected[0], 'govchat-orchestrator-litellm'].sort());
});

test('mixed files import and verify only selected IDs, preserving unrelated workflow and inactive status', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'internal-migration-'));
  try {
    const unrelated = {id:'unrelated-owned-workflow',name:'Unrelated',active:true,nodes:[],connections:{},settings:{}};
    const fullPath = path.join(temporary, 'mixed.json');
    const workflow = JSON.parse(source)[0];
    const original = JSON.stringify([workflow, unrelated]);
    fs.writeFileSync(fullPath, original);
    const entries = [{fullPath,file:'mixed.json',ids:[workflow.id,unrelated.id],inactiveIds:[]}];
    const plan = bootstrap.getWorkflowImportPlan(entries, parent, false, env, null);
    assert.deepEqual(plan[0].ids, [workflow.id]);
    const output = bootstrap.writeRenderedWorkflow(plan[0], env, path.join(temporary, 'rendered'));
    assert.deepEqual(JSON.parse(fs.readFileSync(output)).map(w => w.id), [workflow.id]);
    assert.equal(fs.readFileSync(fullPath, 'utf8'), original);
  } finally { fs.rmSync(temporary, {recursive:true,force:true}); }
});

for (const enabled of ['false', 'true']) {
  test(`rendering after TOPdesk enable=${enabled} is idempotent and retains classification and internal-only tools`, () => {
    const settings = {...env,N8N_ENABLE_TOPDESK_SEARCH:enabled};
    const rendered = bootstrap.renderWorkflowTemplate(source, settings);
    assert.equal(bootstrap.renderWorkflowTemplate(rendered, settings), rendered);
    const w = JSON.parse(rendered)[0];
    const ids = w.nodes.map(n => n.id), names = w.nodes.map(n => n.name);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(new Set(names).size, names.length);
    assert.equal(w.connections['Webhook Orchestrator'].main[0][0].node, 'Fresh company classification');
    const check = w.nodes.find(n => n.name === 'Fresh company classification');
    assert.match(check.parameters.url, /\/internal\/company\/check$/);
    assert.match(check.parameters.jsonBody, /classification/);
    assert.equal(check.onError, 'continueRegularOutput');
    assert.equal(w.connections['Is Internal Company'].main[1][0].node, 'Prepare External chat');
    assert.deepEqual(w.connections.mcp_hub.ai_tool[0].map(e => e.node), ['AI Agent Internal']);
    if (enabled === 'true') assert.deepEqual(w.connections.topdesk_knowledge_search_tool.ai_tool[0].map(e => e.node), ['AI Agent Internal']);
    else assert.ok(!names.includes('TOPdesk availability') && !names.includes('topdesk_knowledge_search_tool'));
  });
}

test('explicit legacy company fallback reaches workflow gates but conflicting aliases refuse rendering', () => {
  const w = JSON.parse(bootstrap.renderWorkflowTemplate(source, {...env,TOPDESK_ALLOWED_COMPANY_NAME:'Synthetic company'}))[0];
  const gate = w.nodes.find(n => n.name === 'Is Internal Company').parameters.conditions.conditions[0].leftValue;
  assert.match(gate, /INTERNAL_ALLOWED_COMPANY_NAME \?\? \$env.TOPDESK_ALLOWED_COMPANY_NAME/);
  assert.ok(!JSON.stringify(w).includes('Synthetic company'));
  assert.throws(() => bootstrap.renderWorkflowTemplate(source, {...env,INTERNAL_ALLOWED_COMPANY_NAME:'A',TOPDESK_ALLOWED_COMPANY_NAME:'B'}), /Conflicting/);
  assert.throws(() => bootstrap.renderWorkflowTemplate(source, {...env,INTERNAL_ALLOWED_COMPANY_NAME:'',TOPDESK_ALLOWED_COMPANY_NAME:'B'}), /Conflicting/);
});

test('generic credential profiles are metadata-only, reject duplicate/reserved IDs, and scope changes to executor', () => {
  const profiles = [{id:'operator-profile-one',name:'Operator one'},{id:'operator-profile-two',name:'Operator two'}];
  const settings = {...env,MCP_HUB_CREDENTIAL_PROFILES_JSON:JSON.stringify(profiles)};
  assert.deepEqual(bootstrap.buildMcpCredentialProfiles(settings), profiles);
  for (const value of ['invalid', '[]', JSON.stringify([profiles[0],profiles[0]]),
    JSON.stringify([{...profiles[0],password:'never accept secrets'}]),
    JSON.stringify([{id:'00000000-0000-4000-8000-000000000222',name:'Collision'}])]) {
    assert.throws(() => bootstrap.buildMcpCredentialProfiles({MCP_HUB_CREDENTIAL_PROFILES_JSON:value}), /MCP_CREDENTIAL_CONFIG_INVALID/);
  }
  const workflows = bootstrap.discoverWorkflows(directory, settings);
  assert.deepEqual(bootstrap.getWorkflowImportPlan(workflows,parent,false,settings,current).flatMap(w => w.ids), ['govchat-mcp-executor-hub']);
  assert.deepEqual(bootstrap.getWorkflowImportPlan(workflows,parent,false,settings,JSON.stringify({version:1,credentialProfiles:profiles})), []);
  const entry = workflows.find(w => w.ids.includes('govchat-mcp-executor-hub'));
  const w = JSON.parse(bootstrap.renderWorkflowTemplate(fs.readFileSync(entry.fullPath,'utf8'),settings));
  assert.deepEqual(w.nodes.filter(n => n.name.startsWith('MCP Client ')).map(n => n.credentials.httpMultipleHeadersAuth), profiles);
  assert.ok(w.nodes.some(n => n.name === 'MCP credential route'));
});

test('managed credentials are synchronised from the environment, never decrypted, and collisions refuse all import calls', () => {
  const credential = {id:'synthetic-id',name:'Synthetic',type:'httpMultipleHeadersAuth',data:{}};
  const logs = [];
  const log = line => logs.push(line);
  let imports = 0;
  const inputs = [];
  const execute = (command,args) => {
    assert.equal(command,'n8n');
    assert.equal(args[0],'import:credentials');
    assert.equal(args.includes('--decrypted'), false);
    const input = args[1].slice('--input='.length);
    assert.deepEqual(JSON.parse(fs.readFileSync(input)), [credential]);
    assert.equal(fs.statSync(input).mode & 0o777, 0o600);
    inputs.push(input);
    imports++;
  };
  // An existing compatible credential is rewritten with the current value (for example after a token rotation).
  assert.equal(bootstrap.syncManagedCredential(credential,{readExisting:() => ({name:credential.name,type:credential.type}),execute,log}), 'gesynchroniseerd');
  assert.equal(imports, 1);
  // A collision on the managed ID refuses before any import.
  assert.throws(() => bootstrap.syncManagedCredential(credential,{readExisting:() => ({name:'Other owner credential',type:credential.type}),execute,log}), /collision/);
  assert.equal(imports, 1);
  assert.equal(bootstrap.syncManagedCredential(credential,{readExisting:() => null,execute,log}), 'aangemaakt');
  assert.equal(imports, 2);
  assert.equal(bootstrap.syncManagedCredential(null,{readExisting:() => { throw new Error('not called'); },execute,log}), null);
  for (const input of inputs) assert.equal(fs.existsSync(input), false);
  // Failures and logs never reveal credential data.
  assert.throws(() => bootstrap.syncManagedCredential({...credential,data:{value:'synthetic-secret'}},{readExisting:() => null,execute:() => { throw new Error('synthetic-secret'); },log}), error => !/synthetic-secret/.test(error.message) && /details withheld/.test(error.message));
  assert.deepEqual(logs, ["[bootstrap] Credential 'Synthetic' gesynchroniseerd vanuit de omgeving", "[bootstrap] Credential 'Synthetic' aangemaakt vanuit de omgeving"]);
});

test('bridge and LiteLLM credentials follow the current environment values', () => {
  const bridge = bootstrap.buildBridgeCredential({N8N_WEBHOOK_TOKEN:' synthetic-rotated-token '});
  assert.equal(bridge.id, '00000000-0000-4000-8000-000000000444');
  assert.deepEqual(bridge.data, {name:'Authorization', value:'Bearer synthetic-rotated-token'});
  assert.throws(() => bootstrap.buildBridgeCredential({}), /N8N_WEBHOOK_TOKEN required/);
  const litellm = bootstrap.buildLiteLLMCredential({LITELLM_API_KEY:'synthetic-key', LITELLM_URL:'http://litellm.invalid:4000/'});
  assert.equal(litellm.id, '00000000-0000-4000-8000-000000000111');
  assert.deepEqual(litellm.data, {apiKey:'synthetic-key', url:'http://litellm.invalid:4000/v1'});
  assert.throws(() => bootstrap.buildLiteLLMCredential({LITELLM_URL:'http://litellm.invalid:4000'}), /LITELLM_API_KEY/);
});

test('neutral example and registry have no organization, endpoint or group defaults', () => {
  const example = fs.readFileSync(path.join(root,'.env.example'),'utf8');
  assert.match(example, /^INTERNAL_COMPANY_POLICY_ENABLED='false'$/m);
  assert.match(example, /^INTERNAL_ALLOWED_COMPANY_NAME=''$/m);
  assert.ok(!/^TOPDESK_ALLOWED_COMPANY_NAME=/m.test(example));
  for (const name of ['MCP_HUB_REGISTRY_JSON','MCP_HUB_REGISTRY_FILE','MCP_HUB_CREDENTIAL_PROFILES_JSON']) assert.match(example,new RegExp(`^${name}=''$`,'m'));
  assert.deepEqual(readRegistry({}), {servers:[]});
  assert.deepEqual(readRegistry({MCP_HUB_REGISTRY_JSON:'{"servers":[]}'}), {servers:[]});
  assert.throws(() => readRegistry({MCP_HUB_REGISTRY_JSON:'{"servers":[]}',MCP_HUB_REGISTRY_FILE:'not-read'}), /MCP_REGISTRY_INVALID/);
});

test('mocked import/verify/publication writes the new marker only after success and repeat run issues no commands', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'internal-publish-'));
  try {
    const markerFile = path.join(temporary,'parent-marker');
    const internalMarkerFile = path.join(temporary,'internal-marker');
    fs.writeFileSync(markerFile,parent);
    const workflows = bootstrap.discoverWorkflows(directory,env);
    const calls = [];
    const options = {env,markerFile,internalMarkerFile,outputDir:path.join(temporary,'rendered'),run:args => {
      assert.equal(fs.existsSync(internalMarkerFile),false);
      calls.push(args);
      if (args[0] === 'import:workflow') {
        const parsed = JSON.parse(fs.readFileSync(args[1].slice('--input='.length)));
        assert.ok((Array.isArray(parsed) ? parsed : [parsed]).every(w => affected.includes(w.id)));
      } else assert.ok(affected.includes(args[1].slice('--id='.length)));
    }};
    bootstrap.importVerifyAndPublish(workflows,options);
    assert.equal(JSON.parse(fs.readFileSync(internalMarkerFile)).version,1);
    assert.equal(calls.filter(args => args[0] === 'import:workflow').length,4);
    assert.equal(calls.filter(args => args[0] === 'export:workflow').length,4);
    assert.equal(calls.filter(args => args[0] === 'publish:workflow').length,3);
    assert.deepEqual(calls.filter(args => args[0] === 'unpublish:workflow').map(args => args[1]),[`--id=${affected[0]}`]);
    const count = calls.length;
    bootstrap.importVerifyAndPublish(workflows,{...options,run:() => assert.fail('repeat migration must be idle')});
    assert.equal(calls.length,count);
    fs.unlinkSync(internalMarkerFile);
    fs.writeFileSync(markerFile,parent);
    assert.throws(() => bootstrap.importVerifyAndPublish(workflows,{...options,run:args => {
      if (args[0] === 'publish:workflow') throw new Error('synthetic publication failure');
    }}),/synthetic publication failure/);
    assert.equal(fs.existsSync(internalMarkerFile),false);
    assert.equal(fs.readFileSync(markerFile,'utf8'),parent);
  } finally { fs.rmSync(temporary,{recursive:true,force:true}); }
});
