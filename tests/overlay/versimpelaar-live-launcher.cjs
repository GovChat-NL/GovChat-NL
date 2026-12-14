// Dedicated page/API live; comparison chat page explicitly synthetic DOM.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {origin,session,out}=require('../versimpelaar/live-config.cjs').browserConfig();
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {pdf}=require('../versimpelaar/live-extraction.cjs');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addCookies([{name:'refreshToken',value:session.refreshToken,url:origin,httpOnly:true,secure:true,sameSite:'Strict'},{name:'token_provider',value:'librechat',url:origin,httpOnly:true,secure:true,sameSite:'Strict'}]);
 const page=await context.newPage(),report={checks:[],comparison:'synthetic chat DOM, not native-chat screenshot',pageErrors:[]};
 page.on('pageerror',e=>report.pageErrors.push(e.name));page.on('dialog',d=>d.accept());let uploadId;
 const check=x=>report.checks.push(x);
 const shape=()=>page.locator('#gc-launcher-btn').evaluate(el=>{const s=getComputedStyle(el);return {html:el.innerHTML,height:s.height,radius:s.borderRadius,font:s.font,background:s.backgroundColor,color:s.color};});
 const cards=()=>page.locator('.gc-app-card').evaluateAll(items=>items.map(el=>({id:el.dataset.id,url:el.dataset.url,target:el.dataset.target,text:el.textContent.replace(/\s+/g,' ').trim()})));
 try{
  await page.goto(origin+'/versimpelaar/');await page.locator('#source:not([disabled])').waitFor();await page.locator('#gc-launcher-btn').waitFor();
  assert.equal(await page.locator('[data-govchat-launcher-mount] #gc-launcher-btn').count(),1);assert.equal(await page.locator('#gc-launcher-btn').count(),1);assert.equal(await page.locator('#download').count(),0);
  assert.equal(await page.locator('.brand-chat').getAttribute('href'),'/c/new');assert.equal(await page.locator('.brand [aria-current="page"]').evaluate(el=>!!el.closest('a')),false);check('explicit mount; no duplicate launcher; split brand; download absent');
  const dedicatedShape=await shape();await page.locator('#gc-launcher-btn').focus();await page.keyboard.press('Enter');await page.locator('#gc-app-backdrop').waitFor();const dedicatedCards=await cards();
  await page.screenshot({path:path.join(out,'live-dedicated-apps.png'),fullPage:true});await page.keyboard.press('Escape');assert.equal(await page.locator('#gc-launcher-btn').evaluate(el=>el===document.activeElement),true);check('Apps keyboard and focus restoration');
  page.on('response',async r=>{if(r.url().endsWith('/versimpelaar/uploads')&&r.request().method()==='POST'&&r.status()===201){const data=await r.json();if(data.upload.filename==='synthetic-multipage.pdf')uploadId=data.upload.id;}});
  await page.locator('#file').setInputFiles({name:'synthetic-multipage.pdf',mimeType:'application/pdf',buffer:pdf()});await page.waitForFunction(()=>document.getElementById('source').value.includes('Synthetic page 3')&&!document.getElementById('choose').disabled);
  const source=await page.locator('#source').inputValue();for(const n of [1,2,3])assert.ok(source.includes('Synthetic page '+n));check('real upload API and shared extractor: complete three-page selectable PDF');
  await page.locator('#source').fill(source+'\nMijn eigen bewerking.');await page.locator('#file').setInputFiles({name:'synthetic-corrupt.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a PDF')});await page.locator('#confirm-ok').click();await page.locator('#error:not([hidden])').waitFor();assert.equal(await page.locator('#source').inputValue(),source+'\nMijn eigen bewerking.');check('real failed upload preserves edited source');
  await page.screenshot({path:path.join(out,'live-pdf-preview-failure-preserves-text.png'),fullPage:true});await page.locator('#new').click();await page.locator('#confirm-ok').click();assert.equal(await page.locator('#source').inputValue(),'');check('new text resets workspace');
  await page.locator('#theme').click();await page.setViewportSize({width:390,height:844});await page.locator('#gc-launcher-btn').click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'live-dedicated-apps-mobile-dark.png'),fullPage:true});await page.keyboard.press('Escape');await page.locator('#theme').click();await page.setViewportSize({width:1440,height:1000});
  await page.route('**/c/new?launcher-harness=1',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><title>SYNTHETIC CHAT HARNESS</title><link rel="stylesheet" href="/govchat-overlay/src/launcher.css?v=20261130-3"><script type="module" src="/govchat-overlay/src/overlay.js?minimal=1&v=20261130-3"></script></head><body><main><header><div><button data-testid="header-open-sidebar-button">Menu</button></div></header><h1>Synthetic chat DOM — not native authenticated chat</h1><textarea data-testid="text-input"></textarea></main></body></html>'}));
  await page.goto(origin+'/c/new?launcher-harness=1');await page.locator('#gc-launcher-btn').waitFor();assert.deepEqual(await shape(),dedicatedShape);await page.locator('#gc-launcher-btn').click();assert.deepEqual(await cards(),dedicatedCards);await page.screenshot({path:path.join(out,'synthetic-chat-harness-same-apps.png'),fullPage:true});check('same button shape, popup cards/order/routes in explicit chat harness');
  await page.locator('.gc-app-card[data-id="versimpelaar"]').click();await page.waitForURL(origin+'/versimpelaar/');check('chat harness Apps -> dedicated route');await page.locator('.brand-chat').click();await page.waitForURL(url=>url.pathname==='/c/new'||url.pathname.startsWith('/login'));check('brand -> chat/SSO');assert.deepEqual(report.pageErrors,[]);report.ok=true;
 }catch(e){report.ok=false;report.failure=e.name;await page.screenshot({path:path.join(out,'launcher-failure.png'),fullPage:true}).catch(()=>{});throw e;}
 finally{if(uploadId)await context.request.delete(origin+'/govchat-api/versimpelaar/uploads/'+uploadId,{headers:{Origin:origin}});fs.writeFileSync(path.join(out,'launcher-upload-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));await browser.close();}
})().catch(e=>{console.error(e.name+': launcher/upload acceptance failed');process.exitCode=1;});
