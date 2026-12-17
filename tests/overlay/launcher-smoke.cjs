// Synthetic chat DOM uses the pinned LibreChat header/composer selectors.
// LIVE_ORIGIN tests the deployed assets/config on that origin, never user chats.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.VERSIMPELAAR_SCREENSHOTS;
const html = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/govchat-overlay/src/launcher.css"><script type="module" src="/govchat-overlay/src/overlay.js?minimal=1&v=2"></script><style>body{margin:0;font:14px system-ui;background:#f7f8fa;color:#243746}main{margin:0 auto;max-width:1100px}#header{display:flex;align-items:center;height:52px;border-bottom:1px solid #ddd;padding:0 12px}.model{flex:1}textarea{display:block;margin:160px auto 20px;width:80%;height:90px}p{text-align:center}</style></head><body><main><div id="header"><div><button data-testid="header-open-sidebar-button" aria-label="Zijbalk openen">☰</button></div><span class="model">GovChat — synthetische chatnavigatie</span></div><textarea data-testid="text-input" aria-label="Bericht"></textarea><p>Alleen synthetische testgegevens</p></main></body></html>`;
const server = http.createServer((req,res)=>{
  const url = new URL(req.url,'http://local');
  if(url.pathname==='/c/new'){res.setHeader('Content-Type','text/html');res.end(html);return;}
  if(url.pathname==='/govchat-overlay/apps.json') {res.setHeader('Content-Type','application/json');res.end(JSON.stringify({title:'Apps',enabled:true,apps:[{id:'chat',name:'Chat',url:'/c/new',target:'navigate'},{id:'versimpelaar',name:'Versimpelaar',description:'Maak een tekst makkelijker te lezen',url:'/versimpelaar/',target:'navigate'},{id:'other',name:'Andere app',url:'https://example.org/',target:'blank'}]}));return;}
  if(url.pathname==='/versimpelaar/'){res.setHeader('Content-Type','text/html');res.end('<h1>Versimpelaar</h1>');return;}
  if(url.pathname==='/govchat-overlay/loader.js'){res.setHeader('Content-Type','application/javascript');res.end(fs.readFileSync(path.join(root,'overlay/defaults/loader.js')));return;}
  const file=path.join(root,url.pathname.replace('/govchat-overlay/','overlay/'));
  if(!url.pathname.startsWith('/govchat-overlay/src/')||url.pathname.includes('..')){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'application/javascript');res.end(fs.readFileSync(file));
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin=process.env.LIVE_ORIGIN || 'http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM?{executablePath:process.env.PLAYWRIGHT_CHROMIUM}:{})});
  const context=await browser.newContext();const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  if(process.env.LIVE_ORIGIN) await page.route(origin+'/c/new',route=>route.fulfill({contentType:'text/html',body:html}));
  try {
    for(const [name,width,height] of [['desktop',1440,900],['mobile',390,844]]) {
      await page.setViewportSize({width,height});await page.goto(origin+'/c/new');
      const button=page.locator('#gc-launcher-btn');await button.waitFor({state:'visible'});
      assert.equal(await button.getAttribute('aria-label'),'Apps openen');
      assert.equal(await button.evaluate(el=>el.closest('#header').id),'header');
      assert.ok(await button.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<80;}));
      await page.waitForTimeout(1200);assert.equal(await button.count(),1);
      await button.focus();await page.keyboard.press('Enter');await page.locator('#gc-app-backdrop').waitFor({state:'visible'});
      await page.keyboard.press('Escape');assert.equal(await button.evaluate(el=>el===document.activeElement),true);
      // Header replacement and a second module entry must not duplicate buttons.
      await page.evaluate(()=>{const old=document.getElementById('header');const next=old.cloneNode(true);next.querySelector('#gc-launcher-btn').remove();old.replaceWith(next);});
      await page.waitForTimeout(1200);await button.waitFor({state:'visible'});assert.equal(await button.count(),1);
      await page.evaluate(()=>import('/govchat-overlay/src/overlay.js?v=2'));await page.waitForTimeout(200);assert.equal(await button.count(),1);
      await page.evaluate(()=>new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/govchat-overlay/loader.js';script.onload=resolve;script.onerror=reject;document.head.append(script);}));
      await page.waitForTimeout(300);assert.equal(await button.count(),1);
      await page.screenshot({path:path.join(out,'chat-harness-'+name+'.png')});
      if(name==='desktop') {
        // Keyboard: Ctrl+K opens the menu under its button, arrows and letters move, Ctrl+K closes it again.
        await page.locator('textarea').focus();await page.keyboard.press('Control+k');const menu=page.locator('#gc-app-backdrop');await menu.waitFor({state:'visible'});
        assert.equal(await button.getAttribute('aria-expanded'),'true');
        assert.ok(await page.evaluate(()=>{const m=document.getElementById('gc-app-backdrop').getBoundingClientRect(),b=document.getElementById('gc-launcher-btn').getBoundingClientRect();return m.top>=b.bottom&&Math.abs(m.right-b.right)<=2&&m.width<=400;}),'menu hangs under the button');
        assert.equal(await page.locator('.gc-app-card[aria-current="page"]').getAttribute('data-id'),'chat');
        assert.equal(await page.evaluate(()=>document.activeElement.dataset.id),'versimpelaar','focus starts on the first app that is not the current page');
        await page.keyboard.press('ArrowRight');assert.equal(await page.evaluate(()=>document.activeElement.dataset.id),'other');
        await page.keyboard.press('Home');assert.equal(await page.evaluate(()=>document.activeElement.dataset.id),'chat');
        await page.keyboard.press('v');assert.equal(await page.evaluate(()=>document.activeElement.dataset.id),'versimpelaar');
        assert.match(await page.locator('#gc-app-hint').textContent(),/Maak een tekst makkelijker/);
        await page.keyboard.press('Control+k');await menu.waitFor({state:'detached'});
        assert.equal(await button.evaluate(el=>el===document.activeElement),true);assert.equal(await button.getAttribute('aria-expanded'),'false');
      }
      await button.click();await page.locator('.gc-app-card[data-id="versimpelaar"]').waitFor({state:'visible'});
      await page.screenshot({path:path.join(out,'apps-harness-'+name+'.png')});
      await page.locator('.gc-app-card[data-id="versimpelaar"]').click();await page.waitForURL(origin+'/versimpelaar/');
      assert.match(await page.title().catch(()=>'' ) + await page.locator('h1').textContent(),/Versimpelaar/);
    }
    await page.goto(origin+'/c/new');await page.locator('#gc-launcher-btn').waitFor();
    await page.evaluate(()=>history.pushState({},'', '/login'));await page.waitForTimeout(100);
    assert.equal(await page.locator('#gc-launcher-btn').count(),0);
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,'launcher-report.json'),JSON.stringify({ok:true,origin,mode:'synthetic pinned chat DOM; deployed public assets when LIVE_ORIGIN is set',checks:['visible labeled Apps desktop/mobile','Enter/Escape and focus restoration','Ctrl+K, arrow keys, type-ahead and menu placement','React header replacement','no duplicate module launchers','configured Versimpelaar click navigates real page','no login injection'],pageErrors:errors},null,2));
    console.log('Launcher browser smoke passed: '+origin);
  } finally {await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
