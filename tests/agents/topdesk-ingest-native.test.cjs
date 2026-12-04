'use strict';
// Pinned public n8n, stdin-only synthetic fixture, isolated tmpfs and no mounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const IMAGE = 'docker.n8n.io/n8nio/n8n@sha256:761374d4eb841b0a22771d6bd68f0e8d827b4979ae4e490045517b13fc1259dd';

test('native n8n pagination, task gates and item pairing with synthetic HTTP services', { timeout: 240000 }, () => {
  const workflow = JSON.parse(fs.readFileSync(require('node:path').resolve(__dirname,
    '../../agents/n8n/workflows/topdesk-knowledge-items-ingest.json')));
  workflow.id = 'synthetic-topdesk';
  workflow.nodes = workflow.nodes.filter(n => !['Weekly schedule', 'Run with parameters'].includes(n.name));
  delete workflow.connections['Weekly schedule']; delete workflow.connections['Run with parameters'];
  const cfg = workflow.nodes.find(n => n.name.startsWith('1. Configuration'));
  cfg.parameters.jsCode = cfg.parameters.jsCode
    .replace('pageSize:500', 'pageSize:2').replace('vectorSize:3072', 'vectorSize:3')
    .replace("nightlyDay:input.nightly_day||null", "nightlyDay:'2026-12-03'")
    .replace("nightlyOwner:input.nightly_owner||null", "nightlyOwner:'synthetic-owner'")
    .replaceAll('__TOPDESK_BASE_URL__', 'http://127.0.0.1:18080')
    .replaceAll('http://qdrant:6333', 'http://127.0.0.1:18080')
    .replaceAll('http://litellm:4000/embeddings', 'http://127.0.0.1:18080/embeddings')
    .replaceAll('http://tika:9998/tika', 'http://127.0.0.1:18080/tika');
  for (const n of workflow.nodes) if (n.type.endsWith('.httpRequest')) {
    delete n.credentials; delete n.parameters.authentication; delete n.parameters.genericAuthType;
    n.parameters.url = n.parameters.url.replace('http://nightly-sync:8091', 'http://127.0.0.1:18080');
  }
  const script = `
const fs=require('fs'),http=require('http'),{spawn}=require('child_process'),assert=require('assert/strict');
const workflow=${JSON.stringify(workflow)};
const trace=[],events=new Map();let scenario='success',deliveryRetried=false;
const row=id=>({id,title:'synthetic',content:'fixture',visibility:{sspVisibility:'VISIBLE'}});
const server=http.createServer(async(req,res)=>{
 let raw='';for await(const c of req)raw+=c;const u=new URL(req.url,'http://fixture');
 trace.push({method:req.method,path:u.pathname,start:u.searchParams.get('start'),size:u.searchParams.get('page_size'),hasQuery:u.searchParams.has('query')});
 const send=(body,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
 if(u.pathname==='/observe/topdesk'){
  const e=JSON.parse(raw).event;events.set(e.event_key,e);
  if(!deliveryRetried){deliveryRetried=true;return send({},503);}return send({accepted:true});
 }
 if(u.pathname.endsWith('/points')){
  const source=JSON.parse(raw).points[0].payload.source_id;
  if(scenario==='upsert-partial'&&source==='00000000-0000-4000-8000-000000000002')return send({},503);
  return send({status:'ok',result:{status:'completed'}});
 }
 if(u.pathname.startsWith('/collections/'))return send({result:{config:{params:{vectors:{size:3,distance:'Cosine'}}}}});
 if(u.pathname==='/embeddings')return send({data:[{embedding:[1,2,3]}]});
 if(u.pathname==='/tika'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('synthetic extracted text');}
 if(u.pathname.endsWith('/download')){if(scenario==='download-failure'||scenario==='download-partial'&&u.pathname.includes('/file-b/'))return send({},503);res.writeHead(200,{'Content-Type':'application/octet-stream'});return res.end('synthetic bytes');}
 const start=Number(u.searchParams.get('start')||0);
 if(u.pathname.endsWith('/attachments')){
  const parent=u.pathname.split('/').at(-2);
   if(parent==='00000000-0000-4000-8000-000000000001')return send([{id:'file-a'},{id:'file-b'}]);
  return send([]);
 }
 if(u.pathname.endsWith('/knowledgeItems')){
   if(scenario==='page-failure'&&start===2)return send({},429);
   const page=(items,more=false)=>send({item:items,...(more?{next:u.pathname+'?start='+(start+items.length)+'&page_size='+u.searchParams.get('page_size')}:{})},more?206:200);
   if(scenario==='bounded')return page([row('full-page-'+start+'-a'),row('full-page-'+start+'-b')],true);
   const first=[row('00000000-0000-4000-8000-000000000001'),row('00000000-0000-4000-8000-000000000002')];
   if(scenario==='ignored-offset')return send({item:first,next:u.pathname+'?start=2&page_size=2'},206);
   if(scenario==='repeated-short')return page(start===0?first:[first[0]],start===0);
   if(scenario==='reordered-subset')return page(start===0?[...first,row('third')]:[first[1],first[0]],start===0);
   if(scenario==='filtered-repeat')return page(start===0?first.map(r=>({...r,visibility:{sspVisibility:'INVISIBLE'}})):[first[0]],start===0);
   return page(start===0?first:[],start===0);
 }send({},404);
});
const cli=args=>new Promise(resolve=>{const child=spawn('n8n',args,{env:process.env});let text='';child.stdout.on('data',b=>text+=b);child.stderr.on('data',b=>text+=b);child.on('exit',code=>resolve({code,text}));});
(async()=>{await new Promise(r=>server.listen(18080,'127.0.0.1',r));
 for(const value of ['success','page-failure','bounded','ignored-offset','repeated-short','reordered-subset','filtered-repeat','download-failure','download-partial','upsert-partial']){
  scenario=value;trace.length=0;events.clear();deliveryRetried=false;
  const fixture=JSON.parse(JSON.stringify(workflow));if(value==='bounded'||value==='ignored-offset')fixture.nodes.find(n=>n.name.startsWith('1. Configuration')).parameters.jsCode=fixture.nodes.find(n=>n.name.startsWith('1. Configuration')).parameters.jsCode.replace('maxPages:100','maxPages:2');
  if(value==='reordered-subset')fixture.nodes.find(n=>n.name.startsWith('1. Configuration')).parameters.jsCode=fixture.nodes.find(n=>n.name.startsWith('1. Configuration')).parameters.jsCode.replace('pageSize:2','pageSize:3');
  fs.writeFileSync('/tmp/workflow.json',JSON.stringify([fixture]));
  const imported=await cli(['import:workflow','--input=/tmp/workflow.json']);assert.equal(imported.code,0,imported.text);
  const result=await cli(['execute','--id=synthetic-topdesk','--rawOutput']);
   const all=[...events.values()],starts=all.filter(e=>e.version===2&&e.outcome==='started'),terminals=all.filter(e=>e.version===2&&e.outcome!=='started');
   const inventoryRequests=trace.filter(t=>t.path.endsWith('/knowledgeItems'));
   assert.deepEqual(inventoryRequests.map(t=>t.start),value==='reordered-subset'?['0','3']:['0','2']);
   assert.ok(inventoryRequests.every(t=>t.size===(value==='reordered-subset'?'3':'2')&&t.hasQuery));
  if(value==='success'){
   assert.equal(result.code,0,result.text);assert.equal(starts.length,8);assert.equal(terminals.length,8);
   assert.equal(all.filter(e=>e.version===1&&e.outcome==='acknowledged').length,4);
   const attachmentRequests=trace.filter(t=>t.path.endsWith('/attachments'));
   const parentA=attachmentRequests.filter(t=>t.path.includes('00000000-0000-4000-8000-000000000001')).map(t=>t.start);
   const parentB=attachmentRequests.filter(t=>t.path.includes('00000000-0000-4000-8000-000000000002')).map(t=>t.start);
   assert.deepEqual(parentA,[null]);assert.deepEqual(parentB,[null]);
   assert.equal(all.filter(e=>e.version===1&&e.stage==='attachment_inventory'&&e.outcome==='complete').length,2);
  }else{
   assert.notEqual(result.code,0,result.text);assert.ok(all.some(e=>e.outcome==='failed'),result.text);
   if(value==='page-failure')assert.ok(all.some(e=>e.reason==='rate_limited'));
    if(value==='bounded')assert.ok(all.some(e=>e.reason==='pagination_bound'));
    if(['ignored-offset','repeated-short','reordered-subset','filtered-repeat'].includes(value))assert.ok(all.some(e=>e.reason==='invalid_response'));
    if(['page-failure','bounded','ignored-offset','repeated-short','reordered-subset','filtered-repeat'].includes(value)){
     assert.equal(trace.filter(t=>t.method==='PUT'&&t.path.endsWith('/points')).length,0);
     assert.equal(trace.filter(t=>t.path==='/embeddings'||t.path==='/tika'||t.path.endsWith('/download')).length,0);
     assert.equal(all.filter(e=>e.version===1&&e.outcome==='acknowledged').length,0);
    }
   if(value==='download-failure')assert.ok(all.some(e=>e.version===2&&e.stage==='attachment_write'&&e.outcome==='failed'));
   if(value.startsWith('download-'))assert.equal(all.filter(e=>e.version===1&&e.stage==='article_write'&&e.outcome==='acknowledged').length,2);
   if(value==='download-partial'){
    assert.equal(all.filter(e=>e.version===1&&e.stage==='attachment_write'&&e.outcome==='acknowledged').length,1);
    assert.equal(all.filter(e=>e.version===2&&e.stage==='attachment_write'&&e.outcome==='failed').length,1);
   }
   if(value==='upsert-partial'){
    assert.equal(all.filter(e=>e.version===1&&e.stage==='article_write'&&e.outcome==='acknowledged').length,1);
    assert.equal(all.filter(e=>e.version===2&&e.stage==='article_write'&&e.outcome==='failed').length,1);
   }
  }
  for(const terminal of terminals)assert.ok(starts.some(s=>s.attempt_key===terminal.attempt_key));
  console.log('NATIVE '+value+' starts='+starts.length+' terminals='+terminals.length+' deliveryRetry='+deliveryRetried);
  console.log('NATIVE_EVENTS '+JSON.stringify({scenario:value,events:all}));
 }
 server.close();
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});`;
  const result = spawnSync('docker', ['run', '--rm', '-i', '--network', 'none', '--read-only',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=1g',
    '--tmpfs', '/tmp:rw,nosuid,size=256m,uid=1000,gid=1000',
    '--tmpfs', '/home/node/.n8n:rw,nosuid,size=256m,uid=1000,gid=1000',
    '-e', 'N8N_ENCRYPTION_KEY=synthetic-validation-only', '-e', 'N8N_DIAGNOSTICS_ENABLED=false',
    '-e', 'N8N_VERSION_NOTIFICATIONS_ENABLED=false', '-e', 'NODE_FUNCTION_ALLOW_BUILTIN=crypto',
    '--entrypoint', 'node', IMAGE, '-'], { input: script, encoding: 'utf8', timeout: 220000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error || ''));
  const fixtures = result.stdout.split('\n').filter(line => line.startsWith('NATIVE_EVENTS '))
    .map(line => JSON.parse(line.slice('NATIVE_EVENTS '.length)));
  assert.equal(fixtures.length, 10);
  // Replay the actual native producer envelopes through the real SQL journal,
  // not the JavaScript synthetic contract model.
  const persisted = spawnSync('python3', ['-c', `
import sys,json,sqlite3
sys.path.insert(0,'services/openbesluitvorming-nightly')
import topdesk_journal as j
for fixture in json.load(sys.stdin):
 db=sqlite3.connect(':memory:');db.row_factory=sqlite3.Row
 db.execute('CREATE TABLE jobs(source TEXT,day TEXT,owner TEXT,status TEXT)');j.migrate(db)
 db.execute("INSERT INTO jobs VALUES('topdesk','2026-12-03','synthetic-owner','running')")
 j.start(db,'2026-12-03','synthetic-owner','2026-12-03T01:00:00+00:00')
 for event in fixture['events']:
  j.observe(db,'2026-12-03','synthetic-owner',event)
  j.observe(db,'2026-12-03','synthetic-owner',event)
 s=j.summary(db.execute('SELECT * FROM topdesk_sessions').fetchone())
 starts=sum(e['version']==2 and e['outcome']=='started' for e in fixture['events'])
 failed=sum(e['version']==2 and e['outcome']=='failed' for e in fixture['events'])
 writes=sum(e['version']==1 and e['outcome']=='acknowledged' for e in fixture['events'])
 assert (s['attempts'],s['failed_attempts'],s['processed'],s['retries'],s['unfinished_attempts'])==(starts,failed,writes,0,0),s
 db.close()
print('Native producer events accepted and deduplicated by real SQL journal for ten scenarios')
`], { input: JSON.stringify(fixtures), encoding: 'utf8', cwd: require('node:path').resolve(__dirname, '../..') });
  assert.equal(persisted.status, 0, persisted.stdout + persisted.stderr);
  console.log(result.stdout.split('\n').filter(line => line.startsWith('NATIVE ')).join('\n'));
  console.log(persisted.stdout);
});
