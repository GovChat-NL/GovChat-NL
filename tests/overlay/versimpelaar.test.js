'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const app = 'overlay/src/apps/versimpelaar/';
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
function load(globals = {}, shared = false) {
  const context = vm.createContext({ AbortController, setTimeout, clearTimeout, Date, encodeURIComponent, getLibreChatAuthToken: async () => 'synthetic-token', ...globals });
  let code = (shared ? read('overlay/src/shared/librechat-api.js') : '') + '\n' + read('overlay/src/shared/error-reference.js');
  code += '\n' + read(app + 'api.js') + '\n' + read(app + 'controller.js');
  code = code.replace(/^import .*;\s*$/gm, '').replace(/^export /gm, '');
  vm.runInContext(code + '\nglobalThis.lib = {createApi, ApiError, errorMessage, parseTerms, validateFile, createController};', context);
  return context.lib;
}
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; };
test('every request carries the cached bearer token and success never forces a refresh', async () => {
  const calls=[]; const asked=[];
  const api=load().createApi(async (url, options)=>{calls.push(options);return response({ok:true});},async force=>{asked.push(force);return 'token';});
  await api.config(); await api.start({text:'synthetic'});
  assert.deepEqual(asked,[false,false]); assert.equal(calls.length,2);
  assert.equal(calls[0].credentials,'include');
  for (const call of calls) assert.equal(call.headers.Authorization,'Bearer token');
});
test('explicit 401 gets exactly one forced refresh and retry, preserving mutation body', async () => {
  for(const finalStatus of [200,401]) {
    const calls=[];const asked=[];
    const api=load().createApi(async (url,options)=>{calls.push(options);return response({ok:finalStatus===200},calls.length===1?401:finalStatus);},async force=>{asked.push(force);return force?'fresh-token':'cached-token';});
    if(finalStatus===200) await api.start({text:'synthetic'});
    else await assert.rejects(api.start({text:'synthetic'}),e=>e.status===401);
    assert.equal(calls.length,2);assert.deepEqual(asked,[false,true]);
    assert.equal(calls[0].headers.Authorization,'Bearer cached-token');
    assert.equal(calls[1].headers.Authorization,'Bearer fresh-token');
    assert.equal(calls[1].body,calls[0].body);assert.equal(calls[1].method,'POST');
  }
});
test('network errors on all mutations never refresh or automatically retry', async () => {
  for(const mutate of [a=>a.start({text:'x'}),a=>a.cancel('x'),a=>a.rename('x','title'),a=>a.remove('jobs','x'),a=>a.upload({name:'x.txt',type:'text/plain'})]) {
    let calls=0;const forced=[];
    const api=load().createApi(async()=>{calls++;throw Error('lost response');},async force=>{if(force)forced.push(force);return 'token';});
    await assert.rejects(mutate(api),/lost response/);assert.equal(calls,1);assert.equal(forced.length,0);
  }
});
test('403 and aborted 401 do not force a refresh', async () => {
  for(const status of [403,401]) {
    let calls=0;const forced=[]; const abort=new AbortController();if(status===401)abort.abort();
    const api=load().createApi(async()=>{calls++;return response({ok:false},status);},async force=>{if(force)forced.push(force);return 'token';});
    await assert.rejects(api.config(abort.signal),e=>e.status===status);assert.equal(calls,1);assert.equal(forced.length,0);
  }
});
const flush = async () => { for (let i=0;i<10;i++) await Promise.resolve(); };
const job = (id = 'one', status = 'queued') => ({ id, status, input: { text:'Brontekst', level:'B1', preserved_words:[] }, progress: { completedChunks:0,totalChunks:2,percent:0 } });
function harness(overrides = {}) {
  const ticks = new Map(); let sequence = 0; const changes = [];
  const api = {
    config: async () => ({ok:true, maxCharacters:1000}), jobs: async () => ({jobs:[]}), history: async () => ({history:[]}), uploads: async () => ({uploads:[]}),
    start: async () => ({job:job()}), job: async () => ({job:job()}), entry: async id => ({entry:job(id,'completed')}),
    cancel: async id => ({job:job(id,'cancelled')}), remove: async () => ({ok:true}), rename: async id => ({entry:job(id,'completed')}),
    upload: async () => ({upload:{id:'upload',text:'Extractie'}}), ...overrides,
  };
  const lib = load();
  const controller = lib.createController(api, state => changes.push(state.job?.status || state.pending), { setTimer:fn => { ticks.set(++sequence,fn); return sequence; }, clearTimer:id => ticks.delete(id) });
  const tick = async () => { const first=ticks.entries().next().value; assert.ok(first, 'poll scheduled'); ticks.delete(first[0]); await first[1](); };
  return {controller, ticks, tick, api, changes, lib};
}

test('API uses same-origin base, credentials, JSON mutations and raw file upload with encoded name', async () => {
  const calls=[]; const {createApi}=load();
  const api=createApi(async (url,options) => { calls.push({url,options}); return response({ok:true}); });
  const signal=new AbortController().signal;
  const file={name:'Besluit ü.pdf',type:'application/pdf',size:4};
  await api.upload(file,signal); await api.start({text:'x',level:'B2',preserved_words:['Awb']},signal);
  await api.rename('a/b','Nieuwe naam',signal); await api.cancel('id',signal); await api.remove('uploads','id',signal);
  for(const {url,options} of calls) { assert.ok(url.startsWith('/govchat-api/versimpelaar/')); assert.equal(options.credentials,'include'); assert.equal(options.cache,'no-store'); assert.equal(options.signal,signal); }
  assert.equal(calls[0].options.body,file); assert.equal(calls[0].options.headers['X-Filename'],encodeURIComponent(file.name));
  assert.equal(calls[0].options.headers['Content-Type'],'application/pdf');
  assert.deepEqual(JSON.parse(calls[1].options.body),{text:'x',level:'B2',preserved_words:['Awb']});
  assert.ok(calls[2].url.endsWith('/history/a%2Fb')); assert.deepEqual(JSON.parse(calls[2].options.body),{title:'Nieuwe naam'});
  assert.equal(calls[3].options.method,'POST'); assert.equal(calls[4].options.method,'DELETE');
  assert.throws(()=>api.remove('secrets','id'),/Invalid resource/);
});
test('LibreChat token is fetched once, refreshed once on 401, upload body kept, no retry of a mutation on 502',async()=>{
  let refreshes=0,uploads=0; const body={name:'test.txt',type:'text/plain'};
  const {createApi}=load({fetch:async(url,options)=>{
    if(url==='/api/auth/refresh'){refreshes++;assert.equal(options.credentials,'include');return response({token:'token-'+refreshes});}
    assert.equal(options.headers.Authorization,'Bearer token-'+refreshes);assert.equal(options.body,body);assert.equal(options.credentials,'include');
    uploads++;return uploads===1?response({ok:false,error:{code:'UNAUTHORIZED'}},401):response({ok:true,upload:{id:'u'}});
  }},true);
  await createApi().upload(body);assert.equal(refreshes,2);assert.equal(uploads,2);
  let calls=0;const api=createApi(async()=>{calls++;return response({ok:false,error:{code:'UPSTREAM_FAILURE',message:'secret'}},502);});
  await assert.rejects(api.start({text:'x'}),error=>error.status===502);assert.equal(calls,1);
});
test('session refresh failure becomes actionable 401; retry is bounded if API keeps rejecting',async()=>{
  const failure=load({fetch:async()=>response({},401)},true);
  await assert.rejects(failure.createApi().config(),e=>e.status===401);
  let refresh=0,requests=0;
  const lib=load({fetch:async url=>url==='/api/auth/refresh'?(refresh++,response({token:'t'})):(requests++,response({ok:false},401))},true);
  await assert.rejects(lib.createApi().config(),e=>e.status===401);assert.equal(refresh,2);assert.equal(requests,2);
});
test('all HTTP error categories and invalid JSON are safe; model/server messages never appear',async()=>{
  const lib=load();
  for(const status of [400,401,403,404,413,415,422,429,502,503]){
    const api=lib.createApi(async()=>response({ok:false,error:{code:'UNKNOWN',message:'<script>secret internal URL</script>'}},status));
    await assert.rejects(api.config(),e=>e.status===status&&!lib.errorMessage(e).includes('secret'));
    assert.ok(lib.errorMessage({status}).length>20);
  }
  await assert.rejects(lib.createApi(async()=>({ok:true,status:200,json:async()=>{throw Error('bad')}})).config(),e=>e.code==='INVALID_RESPONSE');
});
test('file validation honors configured limits and all extraction formats, empty/unsupported files rejected',()=>{
  const {validateFile,parseTerms}=load();const config={formats:['pdf','docx','doc','odt','txt','rtf'],maxUploadBytes:1024};
  for(const ext of config.formats)assert.equal(validateFile({name:'TEST.'+ext.toUpperCase(),size:10},config),'');
  for(const file of [{name:'x.exe',size:10},{name:'x.pdf',size:0},{name:'x.pdf',size:1025}])assert.ok(validateFile(file,config));
  assert.deepEqual(Array.from(parseTerms(' Awb\n\nAwb\r\nartikel 5')),['Awb','artikel 5']);
  for(const value of ['x'.repeat(121),Array.from({length:101},(_,i)=>'t'+i).join('\n'),'a\x00b'])assert.throws(()=>parseTerms(value));
});
test('completed chunks come only from server; terminal result stops polling and refreshes history',async()=>{
  const h=harness({job:async()=>({job:{...job('one','completed'),progress:{completedChunks:2,totalChunks:2,percent:100},result:{text:'Resultaat'}}})});
  await h.controller.start({text:'x'});assert.equal(h.controller.state.job.progress.percent,0);assert.equal(h.ticks.size,1);
  await h.tick();await flush();assert.equal(h.controller.state.job.result.text,'Resultaat');assert.equal(h.ticks.size,0);
  h.controller.dispose();
});
test('poll error stops automatic retries, leaves active job truthful, explicit resume schedules again',async()=>{
  let calls=0;const h=harness({job:async()=>{calls++;throw Error('network');}});
  await h.controller.start({text:'x'});await h.tick();assert.equal(h.controller.state.pollError,true);assert.equal(h.controller.state.job.status,'queued');assert.equal(h.ticks.size,0);assert.equal(calls,1);
  h.controller.resume();assert.equal(h.ticks.size,1);h.controller.dispose();
});
test('cancel invalidates an in-flight poll even if upstream ignores abort',async()=>{
  const late=deferred();let signal;const h=harness({job:(_,s)=>{signal=s;return late.promise;}});
  await h.controller.start({text:'x'});const poll=h.tick();await flush();
  await h.controller.cancel();assert.equal(signal.aborted,true);assert.equal(h.controller.state.job.status,'cancelled');
  late.resolve({job:{...job('one','completed'),result:{text:'Late unsafe'}}});await poll;
  assert.equal(h.controller.state.job.status,'cancelled');assert.equal(h.ticks.size,0);h.controller.dispose();
});
test('opening another history entry rejects late poll from the previous document',async()=>{
  const late=deferred();const h=harness({job:()=>late.promise});await h.controller.start({text:'x'});const poll=h.tick();await flush();
  await h.controller.open('other');late.resolve({job:job('one','completed')});await poll;
  assert.equal(h.controller.state.job.id,'other');assert.equal(h.ticks.size,0);h.controller.dispose();
});
test('teardown clears queued timers and aborts in-flight polls with no late state notification',async()=>{
  const late=deferred();let signal;const h=harness({job:(_,s)=>{signal=s;return late.promise;}});
  await h.controller.start({text:'x'});const poll=h.tick();await flush();h.controller.dispose();const before=h.changes.length;
  assert.equal(signal.aborted,true);assert.equal(h.ticks.size,0);late.resolve({job:job('one','completed')});await poll;
  assert.equal(h.changes.length,before);assert.equal(h.controller.state.job.status,'queued');
  const second=harness();await second.controller.start({text:'x'});second.controller.dispose();assert.equal(second.ticks.size,0);
});
test('teardown during job creation/upload ignores late data and blocks subsequent mutations',async()=>{
  for(const method of ['start','upload']){
    const late=deferred();let signal;const h=harness({[method]:(_,s)=>{signal=s;return late.promise;}});
    const pending=h.controller[method]({text:'x'});await flush();h.controller.dispose();const before=h.changes.length;
    assert.equal(signal.aborted,true);late.resolve(method==='start'?{job:job()}:{upload:{id:'u',text:'Private'}});
    assert.equal(await pending,false);assert.equal(h.controller.state.job,null);assert.equal(h.controller.state.upload,null);assert.equal(h.changes.length,before);assert.equal(h.ticks.size,0);
    assert.equal(await h.controller.start({text:'x'}),false);
  }
});
test('double submits are suppressed while mutation is pending and while selected job is active',async()=>{
  const late=deferred();let calls=0;const h=harness({start:()=>{calls++;return late.promise;}});
  const first=h.controller.start({text:'x'});assert.equal(await h.controller.start({text:'x'}),false);assert.equal(h.controller.reset(),false);
  late.resolve({job:job()});await first;assert.equal(await h.controller.start({text:'x'}),false);assert.equal(calls,1);h.controller.dispose();
});
test('late older list refresh never replaces a newer list snapshot',async()=>{
  const older=deferred();let calls=0;const h=harness({history:()=>++calls===1?older.promise:Promise.resolve({history:[{id:'new'}]})});
  const first=h.controller.refresh();await h.controller.refresh();older.resolve({history:[{id:'old'}]});await first;
  assert.equal(h.controller.state.history[0].id,'new');h.controller.dispose();
});
test('uncertain mutation error is not auto-retried and metadata is refreshed for reconciliation',async()=>{
  let starts=0,reads=0;const h=harness({start:async()=>{starts++;throw Error('lost response');},jobs:async()=>{reads++;return {jobs:[job('server-saved')]};}});
  assert.equal(await h.controller.start({text:'x'}),false);await flush();assert.equal(starts,1);assert.equal(reads,1);assert.equal(h.controller.state.jobs[0].id,'server-saved');assert.ok(h.controller.state.error);h.controller.dispose();
});
test('failed cancellation/deletion resumes tracking, successful deletion clears selected result only',async()=>{
  const h=harness({cancel:async()=>{throw Error('network');},remove:async()=>{throw Error('network');}});
  await h.controller.start({text:'x'});assert.equal(await h.controller.cancel(),false);assert.equal(h.ticks.size,1);
  assert.equal(await h.controller.remove('jobs','one'),false);assert.equal(h.ticks.size,1);
  h.api.remove=async()=>({ok:true});await h.controller.remove('uploads','other');assert.equal(h.controller.state.job.id,'one');
  await h.controller.remove('jobs','one');assert.equal(h.controller.state.job,null);assert.equal(h.ticks.size,0);h.controller.dispose();
});
test('history rename retains selected entry, upload failure preserves prior source preview',async()=>{
  const h=harness({rename:async id=>({entry:{...job(id,'completed'),title:'Nieuw'}})});
  await h.controller.open('one');await h.controller.rename('one','Nieuw');assert.equal(h.controller.state.job.title,'Nieuw');
  await h.controller.upload({});h.api.upload=async()=>{throw new h.lib.ApiError(422,'UNREADABLE');};await h.controller.upload({});assert.equal(h.controller.state.upload.text,'Extractie');assert.match(h.controller.state.error,/geen bruikbare tekst/);h.controller.dispose();
});
test('upload failure keeps the selected result; success alone replaces it and messages distinguish bounded causes',async()=>{
  const h=harness();await h.controller.open('one');await h.controller.upload({});
  assert.equal(h.controller.state.job,null);await h.controller.open('one');
  h.api.upload=async()=>{throw new h.lib.ApiError(422,'ENCRYPTED_DOCUMENT');};
  await h.controller.upload({});assert.equal(h.controller.state.job.id,'one');assert.match(h.controller.state.error,/beveiligd/);
  for(const [code, pattern] of [['UNREADABLE_EXTRACTION',/onvoldoende leesbaar/],['INCOMPLETE_EXTRACTION',/geen gedeeltelijke tekst/],['INPUT_TOO_LARGE',/tekenlimiet/],['EXTRACTION_TIMEOUT',/duurde te lang/]]) assert.match(h.lib.errorMessage({code}),pattern);
  h.controller.dispose();
});
test('integration serves dedicated page, existing mount is reused, launcher configs expose no Versimpelaar secret',()=>{
  for(const name of ['overlay/defaults/apps.json','services/admin-overlay/apps.json','services/admin-overlay/admin/defaults/apps.json']){
    const config=JSON.parse(read(name));const app=config.apps.find(a=>a.id==='versimpelaar');assert.equal(app.target,'navigate');assert.equal(app.url,'/versimpelaar/');assert.equal(app.config,undefined);
    if(config.landing)assert.ok(config.landing.apps.includes('versimpelaar'));
  }
  assert.match(read('nginx/librechat-overlay.conf'),/location = \/versimpelaar\/ \{[\s\S]*?root \/opt\/librechat\/overlay\/src\/apps\/versimpelaar;/);
  assert.match(read('docker-compose.yml'),/\.\/overlay\/src:\/opt\/librechat\/overlay\/src:ro/);
  for(const name of ['overlay/src/overlay.js','services/admin-overlay/loader.js','services/admin-overlay/admin/defaults/loader.js']){
    assert.match(read(name),/function openVersimpelaar\(\) \{\s*window.location.href = "\/versimpelaar\/";/);
    assert.doesNotMatch(read(name),/gc_versimpelaar_preserved_words|fetch\(vsState.webhookUrl/);
    new vm.Script(read(name).replace(/^import .*;\s*$/gm,'').replaceAll('import.meta.url', '"https://govchat.test/govchat-overlay/src/overlay.js"'));
  }
  const page=read(app+'page.js');assert.doesNotMatch(page,/innerHTML|insertAdjacentHTML/);assert.match(page,/clipboard.writeText\(output\)/);
  assert.equal((page.match(/localStorage.setItem/g)||[]).length,4);assert.match(page,/localStorage.setItem\("versimpelaar-level", event.target.value\)/);assert.doesNotMatch(page,/localStorage.setItem\([^)]*(?:terms|source|email|name)/i);assert.match(page,/localStorage.setItem\("color-theme"/);assert.match(page,/localStorage.setItem\("versimpelaar-sidebar", "collapsed"\)/);
  assert.match(read(app+'index.html'),/<html lang="nl">/);
});
