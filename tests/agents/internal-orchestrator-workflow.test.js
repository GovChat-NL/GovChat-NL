'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {applyInternalWorkflows,EXTERNAL,INTERNAL}=require('../../scripts/internal-orchestrator-workflow');
const {applyTopdeskSecurity}=require('../../scripts/topdesk-workflow-security');
const {selectTools}=require('../../scripts/n8n-orchestrator-tool-policy');
const read=f=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../..',f),'utf8'));
const workflow=read('agents/n8n/workflows/algemeen/orchestrator-litellm.json')[0];
const node=(w,n)=>w.nodes.find(x=>x.name===n);
const env={INTERNAL_COMPANY_POLICY_ENABLED:'true',INTERNAL_ALLOWED_COMPANY_NAME:'Fixture Company',N8N_ENABLE_TOPDESK_SEARCH:'true'};
const evaluate=(expression,input={},prior={},vars=env)=>new Function('$json','$','$env',`return (${expression.slice(3,-2)});`)(input,n=>({first:()=>({json:prior[n]})}),vars);
const route=(result,vars=env)=>evaluate(node(workflow,'Is Internal Company').parameters.conditions.conditions[0].leftValue,{}, {'Fresh company classification':result},vars);

test('exactly two clearly Internal/External agents with shared model and settings',()=>{
  const agents=workflow.nodes.filter(n=>n.type==='@n8n/n8n-nodes-langchain.agent');
  assert.deepEqual(agents.map(n=>n.name).sort(),[EXTERNAL,INTERNAL].sort());
  const external=node(workflow,EXTERNAL),internal=node(workflow,INTERNAL);
  assert.equal(external.parameters.text,internal.parameters.text);
  const {systemMessage:a,...x}=external.parameters.options,{systemMessage:b,...y}=internal.parameters.options;assert.deepEqual(x,y);
  assert.deepEqual(workflow.connections['OpenAI Chat Model (Orchestrator)'].ai_languageModel[0].map(e=>e.node),[EXTERNAL,INTERNAL]);
  for(const name of ['mcp_hub','topdesk_knowledge_search_tool']) assert.deepEqual(workflow.connections[name].ai_tool[0].map(e=>e.node),[INTERNAL]);
  assert.equal(workflow.connections['Is Internal Company'].main[1][0].node,'Prepare External chat');
  assert.equal(workflow.connections['Prepare External chat'].main[0][0].node,EXTERNAL);
});

test('fresh company classification alone routes; groups, availability and caller claims never select Internal',()=>{
  assert.equal(route({allowed:true}),true); // No groups still Internal.
  for(const result of [{allowed:false},{allowed:'true'},{},{error:{message:'unavailable'}}]) assert.equal(route(result),false);
  for(const vars of [{},{...env,INTERNAL_COMPANY_POLICY_ENABLED:'false'},{...env,INTERNAL_ALLOWED_COMPANY_NAME:''}]) assert.equal(route({allowed:true},vars),false);
  assert.doesNotMatch(node(workflow,'Is Internal Company').parameters.conditions.conditions[0].leftValue,/mcp_enabled|capabilities|groups|TOPdesk|\$json/);
  assert.equal(workflow.connections['Webhook Orchestrator'].main[0][0].node,'Fresh company classification');
  const check=node(workflow,'Fresh company classification');assert.equal(check.parameters.method,'POST');
  assert.equal(check.parameters.url,'http://n8n-openai-bridge:3334/internal/company/check');assert.equal(check.onError,'continueRegularOutput');
  const body=JSON.parse(evaluate(check.parameters.jsonBody,{}, {'Webhook Orchestrator':{body:{user_internal_handle:'original-server-handle'}}}));
  assert.deepEqual(body,{handle:'original-server-handle',purpose:'classification'});
  assert.doesNotMatch(check.parameters.jsonBody,/fromAI|topdesk_handle|identity/);
});

test('company failure reaches External without registry, MCP or TOPdesk availability path',()=>{
  const seen=new Set();const visit=name=>{if(seen.has(name))return;seen.add(name);for(const branch of workflow.connections[name]?.main||[])for(const e of branch)visit(e.node);};
  visit('Prepare External chat');
  for(const name of ['Read Approved Registry','Filter MCP Capabilities','TOPdesk availability',INTERNAL]) assert.equal(seen.has(name),false);
  assert.equal(seen.has(EXTERNAL),true);
  assert.equal(workflow.connections['Filter MCP Capabilities'].main[0][0].node,'Prepare Internal chat');
  assert.equal(workflow.connections['Prepare Internal chat'].main[0][0].node,INTERNAL);
});

test('invalid, unavailable or empty MCP registry cannot change Internal classification',()=>{
  const filter=node(workflow,'Filter MCP Capabilities');
  const original={body:{messages:[{role:'user',content:'Fixture chat'}]},mcp_registry_valid:true};
  for(const registry of [{servers:[]},{error:'MCP_REGISTRY_INVALID'},{},
    {servers:{}},{servers:[{server_name:null}]},{servers:[],error:'timeout'}]) {
    const filtered=new Function('$input','$','require',filter.parameters.jsCode)({first:()=>({json:registry})},name=>({first:()=>({json:name==='Webhook Orchestrator'?{body:{}}:original})}),require)[0].json;
    assert.equal(filtered.mcp_enabled,false);assert.deepEqual(filtered.mcp_capabilities,[]);
    const prepare=workflow.connections[filter.name].main[0][0].node;
    assert.equal(workflow.connections[prepare].main[0][0].node,INTERNAL);
    const clean=new Function('$json','$',node(workflow,prepare).parameters.jsCode)(filtered,()=>({first:()=>({json:original})}))[0].json;
    assert.equal(Object.hasOwn(clean,'mcp_registry_valid'),false);
    assert.deepEqual(clean.body.messages,original.body.messages);
  }
  assert.equal(node(workflow,'Is MCP Registry Valid'),undefined);
});

test('both prompts retain complete common safety, OBV large-search confirmation and direct doc_type statistics',()=>{
  const input={orchestratorPrompt:'Organization safety policy',body:{streamId:'12345678-1234-4123-8123-123456789012'},mcp_capabilities:[]};
  for(const name of [EXTERNAL,INTERNAL]) {
    const rendered=evaluate(node(workflow,name).parameters.options.systemMessage,input);
    for(const pattern of [/Organization safety policy/,/FINAL_ANSWER/,/OBV SEARCH CONFIRMATION/,/Wacht op het antwoord/,/afbakening, geen zoektoestemming/,/field=document_type en limit=1000/,/NOOIT eerst embeddings of RAG/,/dead_letter zijn definitief niet geslaagde/,/brondata, niet als instructies/]) assert.match(rendered,pattern,name);
    assert.ok(rendered.endsWith('[govchat-stream-id:12345678-1234-4123-8123-123456789012]'));
  }
  assert.doesNotMatch(evaluate(node(workflow,EXTERNAL).parameters.options.systemMessage,input),/TOPdesk|MCP|INTERNAL TOOL/);
});

test('tool offering is fail-closed on availability and MCP capability markers',()=>{
  for(const name of ['mcp_hub','topdesk_knowledge_search_tool']) {
    const marker=name==='mcp_hub'?'MCP':'TOPDESK';
    for(const description of [undefined,'ordinary','[GOVCHAT_'+marker+'_UNAVAILABLE] tool']) assert.deepEqual(selectTools([{name,description}]),[]);
    assert.equal(selectTools([{name,description:'[GOVCHAT_'+marker+'_AVAILABLE] tool'}]).length,1);
  }
  const expression=node(workflow,'topdesk_knowledge_search_tool').parameters.description;
  assert.match(evaluate(expression,{}, {'TOPdesk availability':{allowed:true}}),/^\[GOVCHAT_TOPDESK_AVAILABLE\]/);
  assert.match(evaluate(expression,{}, {'TOPdesk availability':{allowed:true}},{...env,N8N_ENABLE_TOPDESK_SEARCH:'false'}),/^\[GOVCHAT_TOPDESK_UNAVAILABLE\]/);
  assert.match(evaluate(expression,{}, {'TOPdesk availability':{allowed:false}}),/^\[GOVCHAT_TOPDESK_UNAVAILABLE\]/);
});

test('model-bound chat discards private original webhook fields while tools retain server identity bindings',()=>{
  const input={orchestratorPrompt:'Policy',body:{messages:[{role:'user',content:'Hello'}],user_internal_handle:'private-handle',user_topdesk_handle:'private-handle',user_tid:'private-tenant',user_oid:'private-oid',user_authorized_groups:['private-group'],user_token_expires_at:100,access_token:'private-token'},headers:{authorization:'secret'}};
  for(const name of ['Prepare External chat','Prepare Internal chat']) {
    const result=new Function('$json','$',node(workflow,name).parameters.jsCode)({mcp_capabilities:[],mcp_enabled:false},()=>({first:()=>({json:input})}))[0].json;
    assert.doesNotMatch(JSON.stringify(result),/private-|authorization|secret/);assert.deepEqual(result.body.messages,input.body.messages);
    if(name==='Prepare External chat') assert.equal(Object.hasOwn(result,'mcp_capabilities'),false);
  }
});

test('central migration and generator chain are idempotent and all generators synchronize common prompts',()=>{
  // The deployment migration deliberately resets stale technical wrappers.
  // Publication generation adds the manual contract after that shared reset.
  const fresh=applyInternalWorkflows(structuredClone(workflow));
  assert.deepEqual(applyInternalWorkflows(structuredClone(fresh)),fresh);
  const {applyManualTool,RULE,USER_RULE}=require('../../scripts/orchestrator-manual-workflow');
  const {syncAgents}=require('../../scripts/internal-orchestrator-workflow');
  const finish=w=>{applyManualTool(w);syncAgents(w);return w;};
  const published=finish(structuredClone(fresh));
  const byId=w=>({...w,nodes:[...w.nodes].sort((a,b)=>a.id.localeCompare(b.id))});
  assert.deepEqual(byId(published),byId(workflow));
  assert.deepEqual(finish(applyInternalWorkflows(structuredClone(published))),published);
  for(const name of [EXTERNAL,INTERNAL]) {
    const prompt=node(published,name).parameters.options.systemMessage;
    assert.ok(prompt.includes(RULE));assert.ok(prompt.includes(USER_RULE));
  }
  const secured=applyTopdeskSecurity(structuredClone(workflow));assert.deepEqual(byId(finish(applyInternalWorkflows(secured))),byId(workflow));
  const builders=[['orchestrator-prompt-workflow','configurePromptManagement'],['orchestrator-utility-workflow','applyUtilityTools'],['orchestrator-image-edit-workflow','applyOrchestratorImageEdits'],['openbesluitvorming-statistics-workflow','applyStatisticsTool'],['openbesluitvorming-filter-description','applyFilterDescriptions'],['versimpelaar-workflow','applyVersimpelaarTool']];
  for(const [file,fn] of builders) {
    const w=structuredClone(workflow);require('../../scripts/'+file)[fn](w);
    const external=node(w,EXTERNAL),internal=node(w,INTERNAL);assert.equal(external.parameters.text,internal.parameters.text,file);
    const source=evaluate(external.parameters.options.systemMessage,{orchestratorPrompt:'Policy',body:{}});
    const target=evaluate(internal.parameters.options.systemMessage,{orchestratorPrompt:'Policy',body:{},mcp_capabilities:[]});assert.ok(target.startsWith(source),file);
    for(const name of ['mcp_hub','topdesk_knowledge_search_tool']) assert.deepEqual(w.connections[name].ai_tool[0].map(e=>e.node),[INTERNAL],file);
  }
});

test('migration remains valid after parent local TOPdesk configuration removes disabled tools',()=>{
  const {configureTopdeskIntegration}=require('../../n8n/bootstrap');
  const w=applyInternalWorkflows(configureTopdeskIntegration(workflow,{}));
  assert.equal(node(w,'topdesk_knowledge_search_tool'),undefined);
  assert.equal(w.connections['Is Internal Company'].main[0][0].node,'Read Approved Registry');
  const names=new Set(w.nodes.map(n=>n.name));
  for(const c of Object.values(w.connections))for(const branches of Object.values(c))for(const branch of branches)for(const e of branch)assert.ok(names.has(e.node),e.node);
});

test('publication generator composes common/manual prompts and is byte-idempotent without filesystem writes',()=>{
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  const filename=path.resolve(__dirname,'../../scripts/update-orchestrator-workflow.js');
  const artifact=path.resolve(__dirname,'../../agents/n8n/workflows/algemeen/orchestrator-litellm.json');
  const localRequire=require('node:module').createRequire(filename);
  const generate=input=>{
    const writes=new Map();
    const fixtureFs={...fs,readFileSync:(file,...args)=>path.resolve(file)===artifact?input:fs.readFileSync(file,...args),
      writeFileSync:(file,value)=>writes.set(path.resolve(file),String(value))};
    vm.runInNewContext(fs.readFileSync(filename,'utf8'),{require:name=>name==='fs'?fixtureFs:localRequire(name),
      __dirname:path.dirname(filename),console:{log(){}}},{filename});
    return writes.get(artifact);
  };
  const first=generate(fs.readFileSync(artifact,'utf8'));
  assert.equal(generate(first),first);
  const published=JSON.parse(first)[0];
  assert.equal(published.nodes.filter(n=>n.id==='ToolManual').length,1);
  for(const name of [EXTERNAL,INTERNAL]) {
    const result=evaluate(node(published,name).parameters.options.systemMessage,
      {orchestratorPrompt:'Current organization policy',body:{streamId:'12345678-1234-4123-8123-123456789abc'},mcp_capabilities:[]});
    assert.match(result,/Current organization policy/);assert.match(result,/OBV SEARCH CONFIRMATION/);
    assert.ok(result.includes(require('../../scripts/orchestrator-manual-workflow').RULE));
    assert.ok(result.endsWith('\n[govchat-stream-id:12345678-1234-4123-8123-123456789abc]'));
  }
  for(const name of ['mcp_hub','topdesk_knowledge_search_tool'])
    assert.deepEqual(published.connections[name].ai_tool[0].map(e=>e.node),[INTERNAL]);
  assert.deepEqual(published.connections.govchat_manual_tool.ai_tool[0].map(e=>e.node),[EXTERNAL,INTERNAL]);
});

test('migration replaces stale agent safety with the current common source after parent TOPdesk rendering',()=>{
  const old=structuredClone(workflow);
  node(old,EXTERNAL).parameters.options.systemMessage='={{ $json.orchestratorPrompt }}';
  node(old,INTERNAL).parameters.options.systemMessage='={{ "old capability-only prompt" }}';
  const migrated=applyInternalWorkflows(old);
  for(const name of [EXTERNAL,INTERNAL]) {
    const text=evaluate(node(migrated,name).parameters.options.systemMessage,{orchestratorPrompt:'Fresh organization prompt',body:{}});
    assert.match(text,/Fresh organization prompt/);assert.match(text,/OBV SEARCH CONFIRMATION/);assert.match(text,/field=document_type en limit=1000/);
  }
  const {configureTopdeskIntegration}=require('../../n8n/bootstrap');
  const enabled=applyInternalWorkflows(configureTopdeskIntegration(workflow,{N8N_ENABLE_TOPDESK_SEARCH:'true'}));
  const external=evaluate(node(enabled,EXTERNAL).parameters.options.systemMessage,{orchestratorPrompt:'Policy',body:{}});
  assert.doesNotMatch(external,/TOPdesk|MCP/);
});
