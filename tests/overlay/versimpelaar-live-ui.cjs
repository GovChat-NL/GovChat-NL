// Opt-in acceptance against a disposable account only. Session file is private.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { origin, session, out } = require('../versimpelaar/live-config.cjs').browserConfig();
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM?{executablePath:process.env.PLAYWRIGHT_CHROMIUM}:{})});
  const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']});
  await context.addCookies([{name:'refreshToken',value:session.refreshToken,url:origin,httpOnly:true,secure:true,sameSite:'Strict'},{name:'token_provider',value:'librechat',url:origin,httpOnly:true,secure:true,sameSite:'Strict'}]);
  const page=await context.newPage();page.on('dialog',d=>d.accept());
  const report={checks:[],nativeChat:false};let refreshes=0;
  page.on('request',r=>{if(r.url().includes('/api/auth/refresh'))refreshes++;});
  const check=name=>report.checks.push(name);
  try {
    await page.goto(origin+'/versimpelaar/');await page.locator('#source:not([disabled])').waitFor();
    assert.equal(await page.locator('#title').textContent(),'Versimpelaar');assert.equal(await page.locator('.terms').getAttribute('open'),null);assert.equal(await page.locator('#history-section').getAttribute('open'),null);check('authenticated calm default; options/history closed');
    await page.screenshot({path:path.join(out,'live-desktop-empty.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'live-mobile-empty.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);check('responsive mobile without horizontal overflow');
    await page.locator('#theme').click();await page.screenshot({path:path.join(out,'live-mobile-dark.png'),fullPage:true});await page.locator('#theme').click();
    await page.locator('#history-section > summary').focus();await page.keyboard.press('Enter');assert.notEqual(await page.locator('#history-section').getAttribute('open'),null);await page.keyboard.press('Enter');check('inline history keyboard expand/collapse');
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('#file').setInputFiles({name:'synthetic-ui.txt',mimeType:'text/plain',buffer:Buffer.from('De aanvraag moet voor 15 december 2026 binnen zijn. De subsidie is maximaal 250 euro.')});
    await page.waitForFunction(()=>document.getElementById('source').value.includes('250')&&!document.getElementById('choose').disabled);check('live TXT upload/extraction');
    await page.locator('input[value="B2"]').check();await page.locator('#run').click();await page.locator('#output:not([hidden])').waitFor({timeout:180000});
    assert.ok((await page.locator('#output').textContent()).length);assert.equal(await page.locator('#result-level').textContent(),'B2');check('live model job completes, safe B2 result');
    const output=await page.locator('#output').textContent();await page.locator('#copy').click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),output);
    assert.equal(await page.locator('#download').count(),0);assert.equal(await page.locator('#review details').count(),0);assert.equal(await page.locator('#warnings').isVisible(),true);check('copy exact output; download absent; feedback open');
    await page.screenshot({path:path.join(out,'live-desktop-result.png'),fullPage:true});
    if(await page.locator('#history-section').getAttribute('open')===null)await page.locator('#history-section > summary').click();await page.locator('#history [data-action="rename"]').first().click();await page.locator('#rename-value').fill('Synthetic acceptance renamed');await page.locator('#confirm-ok').click();await page.locator('#history [data-action="open"]', {hasText:'Synthetic acceptance renamed'}).waitFor();check('live history rename');
    await page.locator('#history [data-action="open"]').first().click();await page.locator('#confirm-ok').click();await page.locator('#source').waitFor({state:'visible'});check('live inline history open restores source');
    if(await page.locator('#history-section').getAttribute('open')===null)await page.locator('#history-section > summary').click();await page.locator('#history [data-action="delete"]').first().click();await page.locator('#confirm-ok').click();await page.locator('#history [data-action="delete"]').waitFor({state:'hidden'});check('live history delete');
    await page.locator('.uploads-section summary').click();await page.locator('#uploads [data-action="delete"]').first().click();await page.locator('#confirm-ok').click();await page.locator('#uploads [data-action="delete"]').waitFor({state:'hidden'});check('live upload delete');await page.keyboard.press('Escape');
    assert.equal(refreshes,0);check('accepted cookie-first API: no auth refresh');
    await page.goto(origin+'/c/new');
    try {await page.locator('textarea[data-testid="text-input"]').waitFor({timeout:15000});await page.locator('#gc-launcher-btn').waitFor({state:'visible'});await page.screenshot({path:path.join(out,'live-native-chat-synthetic.png')});report.nativeChat=true;await page.locator('#gc-launcher-btn').click();await page.locator('.gc-app-card[data-id="versimpelaar"]').click();await page.waitForURL(origin+'/versimpelaar/');check('actual native chat Apps -> Versimpelaar');}
    catch {report.nativeChatGap='Disposable local session cannot enter SSO-only native chat; no IdP bypass or fake openid tokens used.';report.nativeChatPath=new URL(page.url()).pathname;}
    report.ok=true;
  } catch(e) {report.ok=false;report.failure=e.name;await page.screenshot({path:path.join(out,'live-failure-synthetic.png'),fullPage:true}).catch(()=>{});throw e;}
  finally {
    // List/delete only this account's synthetic records; never enumerate users.
    report.cleanup=true;
    for(const kind of ['jobs','uploads']) {
      try {const r=await context.request.get(origin+'/govchat-api/versimpelaar/'+kind);const data=await r.json();for(const item of data[kind]||[]){const d=await context.request.delete(origin+'/govchat-api/versimpelaar/'+kind+'/'+item.id,{headers:{Origin:origin}});if(!d.ok())report.cleanup=false;}}
      catch {report.cleanup=false;}
    }
    fs.writeFileSync(path.join(out,'live-ui-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));await browser.close();
  }
})().catch(e=>{console.error(e.name+': live synthetic acceptance failed');process.exitCode=1;});
