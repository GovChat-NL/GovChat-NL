'use strict';
// Standalone, loopback-only smoke harness. No live APIs, model calls or Docker
// services. All documents below are synthetic. Output goes outside the repo.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.VERSIMPELAAR_SCREENSHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'versimpelaar-smoke-'));
fs.mkdirSync(out, { recursive:true });
fs.rmSync(path.join(out,'report.json'),{force:true});
fs.rmSync(path.join(out,'failure.png'),{force:true});
const now = Date.now();
const source = 'De aanvraag wordt op grond van artikel 5 van de Awb binnen 14 dagen beoordeeld.';
const unsafe = '<img src=x onerror="window.modelExecuted=true">';
const resultText = 'U krijgt binnen 14 dagen een beoordeling van uw aanvraag. Dat staat in artikel 5 van de Awb.\n\n' + unsafe;
const checks = {numbers:true, terminology:true, legal_references:true, factual_equivalence:true};
const jobs = new Map([['previous',{id:'previous',title:'Eerdere brief',status:'completed',input:{text:source,level:'B1',preserved_words:[]},source:{kind:'text'},progress:{completedChunks:1,totalChunks:1,percent:100},createdAt:now,expiresAt:now+86400000,result:{ok:true,text:source,level:'B1',status:'unchanged',changes:[],warnings:['Dit is al duidelijke taal.'],checks}}]]);
const uploads = new Map();
const requests=[]; let serial=0,logouts=0,refreshes=0,configRequests=0,polls=0,mode='success',uploadFailure=0,pollFailure=0,configFailure=0;
const metadata = record => { const {input,result,error,text,...data}=record; return data; };
function send(res,data,status=200) { res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data)); }
async function body(req) { const chunks=[];for await(const chunk of req)chunks.push(chunk);return Buffer.concat(chunks); }
const server = http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost'); const name=url.pathname;
    if(name==='/api/auth/refresh') {
      refreshes++;res.setHeader('Set-Cookie','refreshToken=synthetic-session; HttpOnly; SameSite=Lax; Path=/');send(res,{token:'synthetic-'+refreshes});return;
    }
    if(name==='/api/user'){assert.match(req.headers.authorization||'',/^Bearer synthetic-/);send(res,{id:'synthetic-user',name:'Sanne de Vries',email:'sanne@example.test',avatar:'javascript:alert(1)'});return;}
    if(name==='/api/auth/logout'){logouts++;send(res,{message:'ok'});return;}
    if(name.startsWith('/govchat-api/versimpelaar/')) {
      if(req.headers.authorization) assert.match(req.headers.authorization,/^Bearer synthetic-/);
      const part=name.slice('/govchat-api/versimpelaar'.length);
      requests.push({part,method:req.method});
      if(part==='/config') { configRequests++;if(configFailure){send(res,{ok:false,error:{code:configFailure===404?'DISABLED':'UNKNOWN'}},configFailure);return;}if(configRequests===1){send(res,{ok:false,error:{code:'UNAUTHORIZED'}},401);return;}send(res,{ok:true,levels:['B1','B2'],defaultLevel:'B1',maxCharacters:100000,maxUploadBytes:10485760,chunkCharacters:4000,formats:['pdf','docx','doc','odt','txt','rtf'],retentionDays:30,historyLimit:50,uploadRetentionHours:24,maxUploads:10,maxActiveJobs:2});return; }
      if(part==='/history' && req.method==='GET'){send(res,{ok:true,history:[...jobs.values()].filter(j=>j.status==='completed').reverse().map(metadata)});return;}
      if(part==='/jobs' && req.method==='GET'){send(res,{ok:true,jobs:[...jobs.values()].reverse().map(metadata)});return;}
      if(part==='/uploads' && req.method==='GET'){send(res,{ok:true,uploads:[...uploads.values()].map(metadata)});return;}
      if(part==='/uploads' && req.method==='POST') {
        const bytes=await body(req);assert.ok(bytes.length);assert.notEqual(req.headers['content-type'],'multipart/form-data');
        assert.ok(req.headers['x-filename']);const filename=decodeURIComponent(req.headers['x-filename']);
        await new Promise(r=>setTimeout(r,150));
        if(uploadFailure){const status=uploadFailure;uploadFailure=0;send(res,{ok:false,error:{code:'UNREADABLE',message:'private parser internals'}},status);return;}
        const upload={id:'upload-'+(++serial),filename,text:source,characters:source.length,bytes:bytes.length,createdAt:now,expiresAt:now+86400000};uploads.set(upload.id,upload);send(res,{ok:true,upload},201);return;
      }
      if(part==='/jobs' && req.method==='POST') {
        const input=JSON.parse(await body(req));assert.deepEqual(Object.keys(input).sort(),(input.title?['text','level','preserved_words','title']:['text','level','preserved_words']).sort());
        const record={id:'job-'+(++serial),title:input.title||'Vereenvoudigde tekst',status:'queued',input:{text:input.text,level:input.level,preserved_words:input.preserved_words},source:{kind:'text'},progress:{completedChunks:0,totalChunks:2,percent:0},createdAt:now,expiresAt:now+2592000000,_mode:mode,_polls:0};jobs.set(record.id,record);send(res,{ok:true,job:record},202);return;
      }
      const match=part.match(/^\/(jobs|history|uploads)\/([^/]+)(\/cancel)?$/);
      if(match) {
        const [,kind,id,cancel]=match;const record=(kind==='uploads'?uploads:jobs).get(id);if(!record){send(res,{ok:false},404);return;}
        if(req.method==='DELETE'){(kind==='uploads'?uploads:jobs).delete(id);send(res,{ok:true});return;}
        if(cancel){record.status='cancelled';send(res,{ok:true,job:record});return;}
        if(req.method==='PATCH'){const data=JSON.parse(await body(req));assert.deepEqual(Object.keys(data),['title']);record.title=data.title;send(res,{ok:true,entry:record});return;}
        if(kind==='jobs' && ['queued','running'].includes(record.status)) {
          polls++;
          if(pollFailure){pollFailure=0;send(res,{ok:false},503);return;}
          record._polls++;
          if(record._mode==='failure'){record.status='failed';record.error={code:'SERVER_RESTARTED',message:'private model detail'};}
          else if(record._mode==='hold')record.status='running';
          else if(record._polls===1){record.status='running';record.progress={completedChunks:1,totalChunks:2,percent:50};}
          else {record.status='completed';record.progress={completedChunks:2,totalChunks:2,percent:100};record.result={ok:true,text:record._mode==='unchanged'?record.input.text:resultText,level:record.input.level,status:record._mode==='unchanged'?'unchanged':'simplified',changes:['Lange zinnen zijn korter gemaakt.',unsafe],warnings:['Controleer de betekenis en voorwaarden.'],checks};}
        }
        send(res,kind==='history'?{ok:true,entry:record}:{ok:true,job:record});return;
      }
      send(res,{ok:false},404);return;
    }
    if(name==='/blank'){res.end('<!doctype html><title>Smoke klaar</title>');return;}
    let file=name==='/versimpelaar/'?'overlay/src/apps/versimpelaar/index.html':name.startsWith('/govchat-overlay/src/')?'overlay/src/'+name.slice('/govchat-overlay/src/'.length):null;
    if(!file||file.includes('..')){res.writeHead(404);res.end();return;}
    res.setHeader('Content-Type',file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css':'application/javascript');res.end(fs.readFileSync(path.join(root,file)));
  } catch(error) { console.error(error);send(res,{ok:false},500); }
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({headless:true, ...(process.env.PLAYWRIGHT_CHROMIUM ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM} : {})});
  const context=await browser.newContext({viewport:{width:1440,height:1100},colorScheme:'light',permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.accept());
  const visible=async id=>{await page.locator('#'+id).waitFor({state:'visible'});};
  const confirm=async()=>{await visible('confirm-dialog');await page.locator('#confirm-ok').click();};
  const fresh=async()=>{if(await page.evaluate(()=>matchMedia('(max-width: 900px)').matches&&!document.body.classList.contains('sidebar-open'))){await page.locator('#menu').click();await page.waitForTimeout(250);}await page.locator('#new').click();if(await page.locator('#confirm-dialog').isVisible())await confirm();await page.waitForFunction(()=>document.getElementById('source').value===''&&!document.getElementById('choose').disabled);};
  try {
    await page.goto(origin+'/versimpelaar/');await page.locator('#source').waitFor();
    await page.waitForFunction(()=>!document.getElementById('source').disabled);
    assert.equal(await page.locator('#title').textContent(),'Versimpelaar');
    assert.equal(await page.locator('.terms').getAttribute('open'),null);
    assert.equal(await page.locator('#sidebar').isVisible(),true);assert.equal(await page.locator('#menu').getAttribute('aria-expanded'),'true');
    await page.locator('#refresh').click();
    // One token for the page, one forced refresh after the 401 on the first config request.
    assert.equal(refreshes,2);assert.equal(configRequests,2);assert.equal(await page.locator('#run').isDisabled(),true);
    await page.waitForFunction(()=>document.getElementById('account-name').textContent==='Sanne de Vries');assert.equal(await page.locator('#account-avatar').textContent(),'SD');assert.equal(await page.locator('#account-avatar img').count(),0);
    await page.locator('#account').click();assert.equal(await page.locator('#account-menu').isVisible(),true);assert.equal(await page.locator('#account-email').textContent(),'sanne@example.test');
    await page.screenshot({path:path.join(out,'desktop-light-account-menu.png')});
    await page.keyboard.press('ArrowDown');assert.equal(await page.locator('#account-help').evaluate(el=>el===document.activeElement),true);
    await page.keyboard.press('Escape');assert.equal(await page.locator('#account-menu').isVisible(),false);assert.equal(await page.locator('#account').evaluate(el=>el===document.activeElement),true);
    await page.locator('#account').click();await page.locator('#open-settings').click();await visible('settings-dialog');
    await page.locator('[name="setting-level"][value="B2"]').check();assert.equal(await page.locator('[name="level"][value="B2"]').isChecked(),true);
    await page.screenshot({path:path.join(out,'desktop-light-settings.png')});
    await page.locator('#settings-dialog [data-close].primary').click();
    await page.reload();await page.waitForFunction(()=>!document.getElementById('source').disabled);assert.equal(await page.locator('[name="level"][value="B2"]').isChecked(),true);
    await page.evaluate(()=>localStorage.removeItem('versimpelaar-level'));await page.reload();await page.waitForFunction(()=>!document.getElementById('source').disabled);assert.equal(await page.locator('[name="level"][value="B1"]').isChecked(),true);
    await page.locator('#menu').click();assert.equal(await page.locator('#sidebar').isVisible(),false);assert.equal(await page.locator('#menu').getAttribute('aria-expanded'),'false');
    await page.screenshot({path:path.join(out,'desktop-light-sidebar-collapsed.png')});
    await page.reload();await page.waitForFunction(()=>!document.getElementById('source').disabled);assert.equal(await page.locator('#sidebar').isVisible(),false);
    await page.locator('#menu').click();assert.equal(await page.locator('#sidebar').isVisible(),true);assert.equal(await page.evaluate(()=>localStorage.getItem('versimpelaar-sidebar')),null);
    await page.screenshot({path:path.join(out,'desktop-light-empty.png'),fullPage:true});
    await page.locator('#theme').click();assert.equal(await page.locator('#theme').getAttribute('aria-pressed'),'true');
    await page.screenshot({path:path.join(out,'desktop-dark-empty.png'),fullPage:true});
    await page.locator('#help').click();await visible('help-dialog');assert.ok(await page.locator('#help-dialog').evaluate(el=>el.contains(document.activeElement)));
    await page.keyboard.press('Escape');assert.equal(await page.locator('#help-dialog').isVisible(),false);assert.equal(await page.locator('#help').evaluate(el=>el===document.activeElement),true);
    await page.locator('#theme').click();await page.locator('#source').fill(source);
    await page.locator('.terms summary').click();
    assert.equal(await page.locator('#terms').isVisible(),false);const before=await page.locator('#term-chips .term-chip').count();
    await page.locator('#term-input').fill('Kamer van Koophandel');await page.keyboard.press('Enter');assert.equal(await page.locator('#term-chips .term-chip').count(),before+1);assert.equal(await page.locator('#term-input').inputValue(),'');
    await page.locator('[data-term="Kamer van Koophandel"]').click();assert.equal(await page.locator('#term-chips .term-chip').count(),before);
    await page.locator('#terms-bulk').click();assert.equal(await page.locator('#terms').isVisible(),true);await page.locator('#terms').fill('Awb\nartikel 5');await page.locator('#terms-bulk').click();
    assert.deepEqual(await page.locator('#term-chips .term-chip span').allTextContents(),['Awb','artikel 5']);
    await page.screenshot({path:path.join(out,'desktop-light-terms.png'),fullPage:true});await page.locator('input[name="level"][value="B2"]').check();
    await page.locator('#run').click();await visible('progress');assert.equal(await page.locator('#output').isVisible(),false);assert.equal(await page.locator('#source').getAttribute('readonly'),'');
    await page.waitForFunction(()=>document.getElementById('progress-bar').value===50);assert.match(await page.locator('#progress-detail').textContent(),/1 van 2/);
    await page.screenshot({path:path.join(out,'desktop-light-progress.png'),fullPage:true});
    await visible('output');assert.equal(await page.locator('#output').textContent(),resultText);assert.equal(await page.locator('#output img').count(),0);assert.equal(await page.evaluate(()=>window.modelExecuted),undefined);
    const completed=[...jobs.values()].find(j=>j.id.startsWith('job-'));assert.equal(completed.input.level,'B2');assert.deepEqual(completed.input.preserved_words,['Awb','artikel 5']);
    await page.locator('#copy').click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),resultText);
    assert.equal(await page.locator('#download').count(),0);
    assert.equal(await page.locator('#warnings').isVisible(),true);await page.locator('.changes-details summary').click();assert.equal(await page.locator('#changes').isVisible(),true);assert.equal(await page.locator('#warnings').isVisible(),true);assert.equal(await page.locator('#changes img').count(),0);
    await page.screenshot({path:path.join(out,'desktop-light-result.png'),fullPage:true});
    await page.locator(`[data-action="rename"][data-id="${completed.id}"]`).click();await visible('rename-value');await page.locator('#rename-value').fill('Brief voor inwoners');await confirm();
    await page.waitForFunction(()=>[...document.querySelectorAll('#history .record-name')].some(el=>el.textContent==='Brief voor inwoners'));
    await page.locator('[data-action="open"][data-id="previous"]').click();await confirm();await page.waitForFunction(()=>document.getElementById('result-status').textContent==='Niet vereenvoudigd');
    assert.equal(await page.locator('#output').textContent(),source);
    assert.equal(await page.locator('.text-item.selected [data-action="open"][data-id="previous"]').count(),1);
    await page.locator(`[data-action="delete"][data-id="${completed.id}"]`).click();await confirm();await page.waitForFunction(id=>!document.querySelector(`[data-action="open"][data-id="${id}"]`),completed.id);assert.equal(jobs.has(completed.id),false);
    await page.keyboard.press('Escape');await fresh();
    const types={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',doc:'application/msword',odt:'application/vnd.oasis.opendocument.text',txt:'text/plain',rtf:'application/rtf'};
    for(const [ext,mimeType] of Object.entries(types)){
      await page.locator('#file').setInputFiles({name:'Document ü.'+ext,mimeType,buffer:Buffer.from('synthetic bytes '+ext)});
      if(await page.locator('#confirm-dialog').isVisible())await confirm();
      await page.waitForFunction(ext=>document.getElementById('upload-status').textContent.startsWith('Document ü.'+ext+' ·')&&!document.getElementById('choose').disabled,ext);
      assert.equal(await page.locator('#source').inputValue(),source);
    }
    assert.equal(uploads.size,5);
    await page.locator('#source').fill(source+' Bewerkt.');await page.locator('#run').click();await visible('output');
    assert.equal([...jobs.values()].at(-1).input.text,source+' Bewerkt.');
    await fresh();uploadFailure=422;
    await page.locator('#file').setInputFiles({name:'Onleesbaar.pdf',mimeType:'application/pdf',buffer:Buffer.from('synthetic corrupt')});await visible('error');assert.match(await page.locator('#error').textContent(),/geen bruikbare tekst/);assert.doesNotMatch(await page.locator('#error').textContent(),/internals/);
    const transfer=await page.evaluateHandle(()=>{const data=new DataTransfer();data.items.add(new File(['synthetic drop'],'Gesleept.txt',{type:'text/plain'}));return data;});
    await page.dispatchEvent('#dropzone','dragover',{dataTransfer:transfer});assert.match(await page.locator('#dropzone').getAttribute('class'),/dragging/);
    await page.dispatchEvent('#dropzone','drop',{dataTransfer:transfer});await page.waitForFunction(()=>document.getElementById('upload-status').textContent.includes('Gesleept.txt')&&!document.getElementById('choose').disabled);assert.equal(uploads.size,6);await transfer.dispose();
    await page.locator('#file').setInputFiles({name:'fout.exe',mimeType:'application/octet-stream',buffer:Buffer.from('x')});assert.match(await page.locator('#error').textContent(),/Kies een PDF/);
    await page.locator('.uploads-section summary').click();const uploadId=[...uploads.keys()][0];await page.locator(`[data-action="delete"][data-id="${uploadId}"]`).click();await confirm();await page.waitForFunction(id=>!document.querySelector(`#uploads [data-id="${id}"]`),uploadId);assert.equal(uploads.has(uploadId),false);await page.keyboard.press('Escape');
    mode='hold';pollFailure=1;await page.locator('#source').fill(source);await page.locator('#run').click();await visible('resume');assert.match(await page.locator('#progress-title').textContent(),/niet bereikbaar/);
    const pollsBefore=polls;await page.waitForTimeout(1800);assert.equal(polls,pollsBefore);await page.locator('#resume').click();await page.waitForFunction(()=>document.getElementById('progress-title').textContent==='Even geduld, je tekst wordt vereenvoudigd');
    await page.locator('#cancel').click();await confirm();await visible('terminal');assert.match(await page.locator('#terminal-title').textContent(),/geannuleerd/);assert.equal(await page.locator('#output').isVisible(),false);
    mode='failure';await page.locator('#retry').click();await confirm();await visible('terminal');await page.waitForFunction(()=>document.getElementById('terminal-title').textContent==='Vereenvoudigen is niet gelukt');assert.match(await page.locator('#terminal-detail').textContent(),/opnieuw gestart/);
    await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'mobile-light-failure.png'),fullPage:true});
    await fresh();await page.locator('.terms').evaluate(el=>el.open=false);await page.screenshot({path:path.join(out,'mobile-light-empty.png'),fullPage:true});
    await page.locator('#sidebar').waitFor({state:'hidden'});assert.equal(await page.locator('#menu').isVisible(),true);assert.equal(await page.locator('#scrim').isVisible(),false);
    await page.locator('#menu').click();await page.waitForFunction(()=>document.body.classList.contains('sidebar-open'));assert.equal(await page.locator('#menu').getAttribute('aria-expanded'),'true');await page.waitForTimeout(300);
    await page.screenshot({path:path.join(out,'mobile-light-sidebar.png')});
    await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.body.classList.contains('sidebar-open')),false);assert.equal(await page.locator('#menu').evaluate(el=>el===document.activeElement),true);
    assert.ok(await page.locator('#source').evaluate(el=>el.getBoundingClientRect().height<=280));
    assert.ok(await page.locator('#empty').evaluate(el=>el.getBoundingClientRect().height<=120));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.locator('#theme').click();await page.screenshot({path:path.join(out,'mobile-dark-empty.png'),fullPage:true});
    // Basic semantic coverage. Native dialog keyboard interaction was checked above.
    assert.equal(await page.locator('html').getAttribute('lang'),'nl');assert.equal(await page.locator('main').count(),1);
    const unnamed=await page.locator('button').evaluateAll(nodes=>nodes.filter(el=>!el.hidden&&!el.textContent.trim()&&!el.getAttribute('aria-label')).length);assert.equal(unnamed,0);
    // A link from the chat opens that result directly and cleans up the address.
    const chatId='0c4a1f5e-1d2b-4c3d-8e9f-0a1b2c3d4e5f';jobs.set(chatId,{...jobs.get('previous'),id:chatId,title:'Uit de chat',source:{kind:'chat'},result:{...jobs.get('previous').result,text:'Uit de chat vereenvoudigd.',status:'simplified',warnings:[]}});
    await page.goto(origin+'/versimpelaar/#open='+chatId);await page.waitForFunction(()=>document.getElementById('output').textContent==='Uit de chat vereenvoudigd.');
    assert.equal(await page.evaluate(()=>location.hash),'');assert.equal(await page.locator('#source').inputValue(),source);
    await page.goto(origin+'/versimpelaar/#open=11111111-2222-4333-8444-555555555555');await page.waitForFunction(()=>/niet \(meer\) beschikbaar/.test(document.getElementById('error').textContent));
    const storage=await page.evaluate(()=>({local:Object.keys(localStorage),session:Object.keys(sessionStorage)}));assert.deepEqual(storage.local,['color-theme']);assert.deepEqual(storage.session,[]);
    mode='hold';await page.locator('#source').fill(source);await page.locator('#run').click();await visible('progress');
    await page.goto(origin+'/blank');const afterNavigation=polls;await page.waitForTimeout(2000);assert.equal(polls,afterNavigation);
    for(const status of [401,404,503]){
      configFailure=status;const errorContext=await browser.newContext();const errorPage=await errorContext.newPage();
      await errorPage.goto(origin+'/versimpelaar/');await errorPage.locator('#error').waitFor({state:'visible'});
      assert.equal(await errorPage.locator('#source').isDisabled(),true);assert.equal(await errorPage.locator('#boot-retry').isVisible(),true);
      if(status===401)assert.equal(await errorPage.locator('#login').isVisible(),true);
      await errorContext.close();
    }
    configFailure=0;
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({ok:true,screenshots:fs.readdirSync(out).filter(f=>f.endsWith('.png')),refreshes,configRequests,requests:requests.length,uploadFormats:Object.keys(types),checks:['light/dark desktop/mobile','keyboard help/confirm dialog Escape/focus restore; visible collapsible history','safe model text','copy exact bytes; download absent','B1/B2 and terms','completed/failed/cancelled/unchanged','progress and poll recovery','history open/rename/delete','all upload formats, drag/drop and 422/unsupported errors','401/disabled/503 config errors','edited extraction snapshot','no private browser storage','polling stopped on navigation'],pageErrors:errors},null,2));
    console.log('Versimpelaar browser smoke passed. Screenshots/report: '+out);
  } catch(error) {await page.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});throw error;} finally {await browser.close();await new Promise(r=>server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
