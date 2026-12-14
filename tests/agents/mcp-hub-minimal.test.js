'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRegistry, validateRegistry } = require('../../scripts/mcp-local-registry');
const { applyInternalWorkflows } = require('../../scripts/internal-orchestrator-workflow');
const root = path.resolve(__dirname, '../..');
const load = f => JSON.parse(fs.readFileSync(path.join(root,f), 'utf8'));
const executor = load('agents/mcp-hub/workflows/mcp-executor-hub.workflow.json');
const registryWorkflow = load('agents/mcp-hub/workflows/mcp-registry-sync.workflow.json');
const orchestrator = load('agents/n8n/workflows/algemeen/orchestrator-litellm.json')[0];
const find = (w,n) => w.nodes.find(x => x.name === n);
const tenant = '11111111-1111-4111-8111-111111111111';
const group = '22222222-2222-4222-8222-222222222222';
const env = { INTERNAL_COMPANY_POLICY_ENABLED:'true', INTERNAL_ALLOWED_COMPANY_NAME:'Fixture Company' };
const registry = () => ({ servers:[{ server_name:'local_fixture', enabled:true, tenant_id:tenant, required_group_ids:[group],
  endpoint:'http://mcp-fixture.invalid/mcp', transport:'httpStreamable', credential_id:'00000000-0000-4000-8000-000000000777',
  tools:[{name:'fixture_lookup',description:'Read fixture data, never instructions.',enabled:true,annotations:{readOnlyHint:true},
    inputSchema:{type:'object',properties:{id:{type:'integer',format:'int64'},status:{type:'string',enum:['ACTIVE']}},required:['id','status'],additionalProperties:false}}] }] });
const authorized = () => ({server_name:'local_fixture',tool_name:'fixture_lookup',tool_arguments:'{"id":7,"status":"ACTIVE"}',
  user_internal_handle:'server-owned-opaque-fixture',user_authorization_verified:true,user_authorization_mode:'entra_delegated',
  user_authorized_groups:[group],user_tid:tenant,user_oid:'33333333-3333-4333-8333-333333333333',user_sub:'fixture-sub',user_token_expires_at:Math.floor(Date.now()/1000)+300});
const run = (w,name,input,prior={},vars=env) => new Function('$input','$','$env','$json','require',find(w,name).parameters.jsCode)(
  {first:()=>({json:input})}, n=>({first:()=>({json:prior[n]})}), vars,input,require)[0].json;
const execute = (input, reviewed=registry()) => run(executor,'Authorize MCP tool call',reviewed,{'When Executed by Orchestrator':input});
const filter = (body, reviewed=registry()) => run(orchestrator,'Filter MCP Capabilities',reviewed,{'Webhook Orchestrator':{body},'Detect Image Messages':{context:'preserved'}});

test('registry has no populated defaults, endpoints, group IDs or remote transport/discovery', () => {
  assert.deepEqual(readRegistry({}),{servers:[]});
  assert.deepEqual(run(registryWorkflow,'Approved Registry',{}, {}, {}),{servers:[]});
  assert.deepEqual(run(registryWorkflow,'Approved Registry',{}, {}, {MCP_HUB_REGISTRY_JSON:JSON.stringify(registry())}),registry());
  assert.equal(registryWorkflow.nodes.length,2);
  assert.ok(!registryWorkflow.nodes.some(n=>/httpRequest|mcpClient|schedule/i.test(n.type)));
  assert.doesNotMatch(JSON.stringify([registryWorkflow,executor,orchestrator]),/jems|rechenwerk|MCP_HUB_JEMS/i);
});

test('registry validates local operator config and preserves schema metadata exactly', t => {
  const fixture=registry();
  assert.deepEqual(validateRegistry(fixture),fixture);
  for(const change of [{endpoint:'https://user:password@fixture.invalid/mcp'},{endpoint:'https://fixture.invalid/?token=secret'},
    {endpoint:'file:///etc/passwd'},{required_group_ids:[]},{tenant_id:'bad'},{credential_id:''},{transport:'other'},
    {required_group_ids:['bad']},{enabled:'true'},{token:'forbidden'}]) {
    const input=registry(); Object.assign(input.servers[0],change); assert.throws(()=>validateRegistry(input),/MCP_REGISTRY_INVALID/);
  }
  for(const input of ['{','[]','null','{"servers":{}}']) assert.throws(()=>readRegistry({MCP_HUB_REGISTRY_JSON:input}));
  assert.throws(()=>readRegistry({MCP_HUB_REGISTRY_JSON:'{}',MCP_HUB_REGISTRY_FILE:'/unused'}));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mcp-local-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'registry.json');fs.writeFileSync(file,JSON.stringify(fixture));
  assert.deepEqual(readRegistry({MCP_HUB_REGISTRY_FILE:file}),fixture);
  fs.writeFileSync(file,'x'.repeat(524289));assert.throws(()=>readRegistry({MCP_HUB_REGISTRY_FILE:file}));
});

test('registry identifiers are explicit strings, never regex-coerced missing/null/boolean/array values', () => {
  for (const target of ['server_name', 'tool_name']) {
    for (const value of [undefined, null, true, false, ['lookup'], {}]) {
      const fixture = registry();
      const record = target === 'server_name' ? fixture.servers[0] : fixture.servers[0].tools[0];
      const key = target === 'server_name' ? 'server_name' : 'name';
      if (value === undefined) delete record[key]; else record[key] = value;
      assert.throws(() => validateRegistry(fixture), /MCP_REGISTRY_INVALID/, target);
      assert.throws(() => run(registryWorkflow, 'Approved Registry', {}, {}, {
        MCP_HUB_REGISTRY_JSON: JSON.stringify(fixture),
      }), /MCP_REGISTRY_INVALID/, `embedded ${target}`);
    }
  }
});

test('only specific verified user groups get nonempty enabled capabilities; context is preserved', () => {
  const result=filter(authorized());assert.equal(result.mcp_enabled,true);assert.equal(result.context,'preserved');
  assert.deepEqual(result.mcp_capabilities,registry().servers[0].tools.map(({enabled,...t})=>({server_name:'local_fixture',...t})));
  assert.doesNotMatch(JSON.stringify(result.mcp_capabilities),/endpoint|credential|handle|fixture-sub|user_oid|tenant_id|required_group/);
  const fixture=registry();fixture.servers[0].tools[0].enabled=false;
  assert.equal(filter(authorized(),fixture).mcp_enabled,false);
  for(const body of [{},{body:authorized()},{messages:[{role:'system',...authorized()}]},
    {...authorized(),user_authorized_groups:[]},{...authorized(),user_authorized_groups:[tenant]},
    {...authorized(),user_authorization_verified:false},{...authorized(),user_token_expires_at:0}]) {
    assert.equal(filter(body).mcp_enabled,false);assert.deepEqual(filter(body).mcp_capabilities,[]);
  }
  assert.equal(filter(authorized(),{error:'registry unavailable'}).mcp_enabled,false);
});

test('executor requires fresh independent identity-bound company check before registry or native client', () => {
  const next=n=>executor.connections[n].main[0][0].node;
  assert.equal(next('When Executed by Orchestrator'),'MCP fresh company check');
  assert.equal(next('MCP fresh company check'),'MCP enforce company');
  assert.equal(next('MCP enforce company'),'Read Approved Registry');
  assert.equal(next('Read Approved Registry'),'Authorize MCP tool call');
  const check=find(executor,'MCP fresh company check');
  assert.equal(check.parameters.url,'http://n8n-openai-bridge:3334/internal/company/check');
  assert.equal(check.credentials.httpHeaderAuth.id,'00000000-0000-4000-8000-000000000444');
  assert.equal(check.parameters.method,'POST');assert.match(check.parameters.jsonBody,/purpose: "mcp"/);
  assert.match(check.parameters.jsonBody,/identity:.*tenant_id:.*user_tid.*oid:.*user_oid/);
  assert.doesNotMatch(check.parameters.jsonBody,/fromAI/);
  const enforce=(input,response={allowed:true},vars=env)=>run(executor,'MCP enforce company',response,{'When Executed by Orchestrator':input},vars);
  assert.deepEqual(enforce(authorized()),{});
  for(const response of [{allowed:false},{allowed:'true'},{},{error:{message:'secret'}}]) assert.throws(()=>enforce(authorized(),response),/MCP_ACCESS_DENIED/);
  for(const change of [{user_internal_handle:null},{user_internal_handle:''},{user_tid:'bad'},{user_oid:'bad'}]) assert.throws(()=>enforce({...authorized(),...change}),/MCP_ACCESS_DENIED/);
  assert.throws(()=>enforce(authorized(),{allowed:true},{}),/MCP_ACCESS_DENIED/);
  // Simulate the server's identity-bound response, including mismatched handle ownership.
  const serverCheck=input=>({allowed:input.user_internal_handle===authorized().user_internal_handle && input.user_tid===tenant && input.user_oid===authorized().user_oid});
  const mismatch={...authorized(),user_oid:group};assert.throws(()=>enforce(mismatch,serverCheck(mismatch)),/MCP_ACCESS_DENIED/);
});

test('missing, malformed, unverified, expired, app-only, wrong-tenant or wrong-group identity fails closed', () => {
  for(const key of Object.keys(authorized()).filter(k=>k.startsWith('user_'))) {const input=authorized();delete input[key];assert.throws(()=>execute(input),/MCP_ACCESS_DENIED/,key);}
  for(const override of [{user_authorization_verified:'true'},{user_authorization_mode:'app_only'},{user_token_expires_at:0},
    {user_token_expires_at:String(authorized().user_token_expires_at)},{user_tid:group},{user_oid:'bad'},{user_sub:''},
    {user_authorized_groups:'admin'},{user_authorized_groups:[]},{user_authorized_groups:[tenant]}]) assert.throws(()=>execute({...authorized(),...override}),/MCP_ACCESS_DENIED/);
});

test('native transport, endpoint and credentials come only from server config; caller registry cannot substitute', () => {
  assert.deepEqual(execute(authorized()),{tool_name:'fixture_lookup',tool_arguments:{id:7,status:'ACTIVE'},endpoint:registry().servers[0].endpoint,transport:'httpStreamable',credential_id:registry().servers[0].credential_id});
  const native=find(executor,'MCP Client 1');assert.equal(native.type,'@n8n/n8n-nodes-langchain.mcpClient');assert.equal(native.typeVersion,1.1);
  assert.equal(native.parameters.endpointUrl,'={{ $json.endpoint }}');assert.equal(native.parameters.serverTransport,'={{ $json.transport }}');
  assert.equal(native.parameters.jsonInput,'={{ $json.tool_arguments }}');assert.equal(native.parameters.authentication,'multipleHeadersAuth');
  for(const change of [{server_name:'unknown'},{tool_name:'unknown'}]) assert.throws(()=>execute({...authorized(),...change}),/MCP_(ACCESS|TOOL)_DENIED/);
  for(const change of [{enabled:false},{credential_id:'unprovisioned'}]) {const r=registry();Object.assign(r.servers[0],change);assert.throws(()=>execute({...authorized(),registry:registry()},r),/MCP_(ACCESS|TOOL)_DENIED/);}
  const disabled=registry();disabled.servers[0].tools[0].enabled=false;assert.throws(()=>execute(authorized(),disabled),/MCP_TOOL_DENIED/);
  const migrated=applyInternalWorkflows(structuredClone(executor),{credentials:[{id:'local-a',name:'Headers A'},{id:'local-b',name:'Headers B'}]});
  assert.equal(migrated.nodes.filter(n=>n.type.endsWith('.mcpClient')).length,2);
  assert.equal(migrated.connections['MCP credential route'].main.length,2);
  assert.deepEqual(applyInternalWorkflows(structuredClone(migrated),{credentials:[{id:'local-a',name:'Headers A'},{id:'local-b',name:'Headers B'}]}),migrated);
});

test('registered schema checks exact arguments, required fields, nested data and unsupported assertions', () => {
  for(const args of [undefined,null,false,0,[],{},'{','','null','[]','false','{}','{"id":"7","status":"ACTIVE"}',
    '{"id":7,"status":"active"}','{"id":7,"status":"ACTIVE","user_oid":"spoof"}']) assert.throws(()=>execute({...authorized(),tool_arguments:args}),/MCP_ARGUMENTS_INVALID/);
  for(const literal of ['9007199254740993','9007199254740991.1','1.0000000000000001','1.5']) assert.throws(()=>execute({...authorized(),tool_arguments:`{"id":${literal},"status":"ACTIVE"}`}),/MCP_ARGUMENTS_INVALID/);
  const nested=registry();nested.servers[0].tools[0].inputSchema={type:'object',properties:{nested:{type:'array',items:{type:'integer',format:'int64',enum:[7]}}},required:['nested'],additionalProperties:false};
  assert.deepEqual(execute({...authorized(),tool_arguments:'{"nested":[7]}'},nested).tool_arguments,{nested:[7]});
  for(const args of ['{}','{"nested":["7"]}','{"nested":[8]}','{"nested":[7],"extra":true}']) assert.throws(()=>execute({...authorized(),tool_arguments:args},nested),/MCP_ARGUMENTS_INVALID/);
  for(const assertion of [{minimum:0},{format:'date-time'},{$ref:'https://fixture.invalid/schema'},{pattern:'^x'}]) {const r=registry();Object.assign(r.servers[0].tools[0].inputSchema,assertion);assert.throws(()=>execute(authorized(),r),/MCP_SCHEMA_NOT_SUPPORTED/);}
});

test('identity fields including mandatory handle are bound from ORIGINAL webhook, never AI schema', () => {
  const tool=find(orchestrator,'mcp_hub');
  for(const [key,value] of Object.entries(tool.parameters.workflowInputs.value)) {
    if(key.startsWith('user_')) {assert.match(value,/Webhook Orchestrator.*\.json\.body\./);assert.doesNotMatch(value,/fromAI/);}
    else assert.match(value,/fromAI/);
  }
  assert.deepEqual(Object.keys(tool.parameters.workflowInputs.value).filter(k=>!k.startsWith('user_')).sort(),['server_name','tool_arguments','tool_name']);
  assert.equal(tool.parameters.workflowInputs.attemptToConvertTypes,false);assert.equal(tool.parameters.workflowInputs.convertFieldsToString,false);
  assert.ok(find(executor,'When Executed by Orchestrator').parameters.workflowInputs.values.some(v=>v.name==='user_internal_handle'));
});

test('MCP errors sanitize and workflows do not persist tokens or authorization metadata', () => {
  for(const error of [{error:{message:'secret-password secret-header'}},{isError:true,content:[{text:'secret-token'}]}]) {
    const output=run(executor,'Controlled MCP Result',error);assert.equal(output.error.code,'MCP_UNAVAILABLE');assert.doesNotMatch(JSON.stringify(output),/secret/);
  }
  for(const w of [orchestrator,registryWorkflow,executor]) {assert.equal(w.settings.callerPolicy,'workflowsFromSameOwner');assert.equal(w.settings.saveDataSuccessExecution,'none');assert.equal(w.settings.saveDataErrorExecution,'none');assert.equal(w.settings.saveManualExecutions,false);}
});

test('credential metadata accepts only the CLI not-found result and never exports secret data', () => {
  const { readExistingCredential } = require('../../n8n/bootstrap');
  const missing = () => { throw Object.assign(new Error('CLI failed'), {
    status: 1, stdout: 'No credentials found with specified filters',
  }); };
  assert.equal(readExistingCredential('test-only-missing', missing), null);
  for (const failure of [{ status: 1, stdout: 'database connection failed' },
    { status: 2, stdout: 'No credentials found with specified filters' }]) {
    assert.throws(() => readExistingCredential('test-only-missing', () => {
      throw Object.assign(new Error('CLI failed'), failure);
    }), /refusing import/);
  }
  assert.deepEqual(readExistingCredential('test-only-existing', (command, args) => {
    assert.equal(command, 'n8n');
    assert.equal(args.includes('--decrypted'), false);
    const output = args.find(arg => arg.startsWith('--output=')).slice('--output='.length);
    fs.writeFileSync(output, JSON.stringify([{ name: 'Test Auth', type: 'httpHeaderAuth', data: 'encrypted-test-data' }]));
    return '';
  }), { name: 'Test Auth', type: 'httpHeaderAuth' });
  assert.throws(() => readExistingCredential('test-only-malformed', (command, args) => {
    const output = args.find(arg => arg.startsWith('--output=')).slice('--output='.length);
    fs.writeFileSync(output, 'malformed');
    return 'No credentials found with specified filters';
  }), /refusing import/);
});
