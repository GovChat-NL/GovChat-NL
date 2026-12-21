'use strict';
// Browsercontrole voor de regel "Auto koos ..." onder een antwoord (#455): een nagebootste
// chatpagina met de opbouw van LibreChat, de echte overlaymodule en een nep-API in plaats
// van LibreChat en GovChat Admin. Controleert dat de regel onder het laatste antwoord komt,
// dat hij na herladen blijft staan, dat een keuze van een eerdere vraag niet telt en dat er
// niets gebeurt als Auto uit staat.
// Gebruik: node tests/overlay/auto-model-note-browser.cjs [--shots <map>]
// Vereist Playwright met Chromium; geen account, netwerk of omgeving nodig.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://127.0.0.1:30097';
const CONVERSATION = '6f1c2a40-0000-4000-8000-000000000455';
const ASKED = Date.parse('2026-12-21T10:00:00.000Z');
const MESSAGES = [
  { messageId: 'm-1', isCreatedByUser: true, createdAt: new Date(ASKED - 300_000).toISOString(), text: 'Wanneer is het gemeentehuis open?' },
  { messageId: 'm-2', parentMessageId: 'm-1', isCreatedByUser: false, model: 'auto', text: 'Het gemeentehuis is op werkdagen open van 9.00 tot 17.00 uur. Voor een paspoort maak je eerst een afspraak.' },
  { messageId: 'm-3', parentMessageId: 'm-2', isCreatedByUser: true, createdAt: new Date(ASKED).toISOString(), text: 'Vergelijk de voor- en nadelen van twee varianten voor de nieuwe fietsroute en onderbouw een advies.' },
  { messageId: 'm-4', parentMessageId: 'm-3', isCreatedByUser: false, model: 'auto', text: 'Variant A volgt de bestaande weg en is goedkoper, maar kruist twee drukke punten. Variant B is veiliger en kost meer. Mijn advies: kies variant B als verkeersveiligheid zwaarder weegt dan de kosten.' },
];
const turn = m => m.isCreatedByUser
  ? `<div class="message-render" id="${m.messageId}"><div class="user-turn"><div data-testid="message-body" class="user">${m.text}</div></div></div>`
  : `<div class="message-render" id="${m.messageId}"><div class="agent-turn"><div class="who">Assistent</div><div data-testid="message-body"><p>${m.text}</p></div><div class="actions">⧉ 👍 👎</div></div></div>`;
const HTML = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GovChat-NL</title>
<style>
  html,body,#root{margin:0;height:100%;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#fff;color:#212121}
  html.dark,html.dark body,html.dark #root{background:#212121;color:#ececec}
  .app{display:flex;height:100%}.side{width:260px;background:#f7f7f8;border-right:1px solid #e5e5e5;padding:16px;box-sizing:border-box;font-size:14px;color:#555}
  html.dark .side{background:#171717;border-color:#2f2f2f;color:#aaa}
  main{flex:1;min-width:0;display:flex;flex-direction:column}header{height:52px;display:flex;align-items:center;gap:12px;padding:0 16px;font-weight:600;border-bottom:1px solid #eee}
  .picker{font-weight:500;font-size:14px;border:1px solid #d4d4d4;border-radius:10px;padding:5px 12px}html.dark .picker{border-color:#404040}
  html.dark header{border-color:#2f2f2f}.thread{flex:1;overflow:auto;padding:24px 16px}.message-render{max-width:760px;margin:0 auto 24px;line-height:1.65;display:flex}
  .user-turn{margin-left:auto;max-width:85%}.agent-turn{flex:1}.who{font-weight:600;margin-bottom:4px}.user{background:#f4f4f4;border-radius:18px;padding:10px 16px}html.dark .user{background:#2f2f2f}
  .actions{color:#8e8e8e;font-size:14px;letter-spacing:6px}p{margin:0 0 6px}@media(max-width:700px){.side{display:none}}
</style></head><body><div id="root"><div class="app"><nav class="side">Vandaag<br><br>Fietsroute varianten</nav><main>
<header>GovChat-NL <span class="picker">Auto ▾</span></header><div class="thread">${MESSAGES.map(turn).join('')}</div></main></div></div>
<script type="module" src="/entry.js"></script></body></html>`;

function serve(page, state) {
  return page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) return route.abort();
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === `/c/${CONVERSATION}`) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML });
    if (url.pathname === '/entry.js') return route.fulfill({ contentType: 'text/javascript', body: 'import { initializeAutoModelNote } from "/govchat-overlay/src/shared/auto-model-note.js"; initializeAutoModelNote();' });
    if (url.pathname.startsWith('/govchat-overlay/src/shared/')) {
      const name = path.basename(url.pathname);
      if (!['auto-model-note.js', 'auto-model-note-core.js', 'librechat-api.js'].includes(name)) return route.abort();
      return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, 'overlay/src/shared', name), 'utf8') });
    }
    if (url.pathname === '/govchat-overlay/orchestrator-auto.json') return json(200, state.enabled ? { version: 1, enabled: true, default: false, label: 'Auto', description: 'Kiest per vraag het passende model.' } : { version: 1, enabled: false });
    if (url.pathname === '/api/auth/refresh') return json(200, { token: 'nep-sessie' });
    if (url.pathname === `/api/messages/${CONVERSATION}` && request.method() === 'GET') { state.reads += 1; return json(200, MESSAGES); }
    if (url.pathname === '/govchat-api/orchestrator/auto-choice' && request.method() === 'GET') {
      assert.equal(request.headers().authorization, 'Bearer nep-sessie');
      assert.equal(url.searchParams.get('chat'), CONVERSATION);
      state.asked += 1;
      return json(200, state.choice);
    }
    return route.abort();
  });
}

async function open(browser, state, options = {}) {
  const context = await browser.newContext({ viewport: options.viewport || { width: 1280, height: 760 }, deviceScaleFactor: options.scale || 1, colorScheme: options.dark ? 'dark' : 'light', storageState: options.storage });
  const page = await context.newPage();
  await serve(page, state);
  await page.goto(`${ORIGIN}/c/${CONVERSATION}`);
  if (options.dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
  return { context, page };
}

async function main() {
  const shotsIndex = process.argv.indexOf('--shots');
  const shots = shotsIndex > 0 ? path.resolve(process.argv[shotsIndex + 1]) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name) }); };
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const scale = shots ? 2 : 1;
  const fresh = { slot: 'sol', label: 'Sol', at: ASKED + 900 };
  try {
    // 1. De regel komt onder het laatste antwoord en blijft staan na herladen, ook als
    //    GovChat Admin de keuze inmiddels vergeten is.
    const state = { enabled: true, reads: 0, asked: 0, choice: fresh };
    const { context, page } = await open(browser, state, { scale });
    const line = page.locator('#m-4 [data-gc-auto-model-note]');
    await line.waitFor({ timeout: 8000 });
    assert.equal(await line.textContent(), 'Auto koos Sol voor dit antwoord.');
    assert.equal(await page.locator('[data-gc-auto-model-note]').count(), 1, 'alleen onder het laatste antwoord');
    await shot(page, 'auto-koos.png');
    const storage = await context.storageState();
    await context.close();
    const forgotten = { enabled: true, reads: 0, asked: 0, choice: { slot: null } };
    const again = await open(browser, forgotten, { storage });
    await again.page.locator('#m-4 [data-gc-auto-model-note]').waitFor({ timeout: 8000 });
    await again.page.waitForTimeout(2500);
    assert.equal(forgotten.asked, 0, 'een bekende regel wordt niet opnieuw opgevraagd');
    await again.context.close();

    // 2. Een keuze van vóór de vraag hoort bij een eerder antwoord: geen regel.
    const stale = { enabled: true, reads: 0, asked: 0, choice: { slot: 'luna', label: 'Luna', at: ASKED - 300_000 } };
    const old = await open(browser, stale);
    await old.page.waitForTimeout(3500);
    assert.equal(stale.asked, 1);
    assert.equal(await old.page.locator('[data-gc-auto-model-note]').count(), 0);
    await old.context.close();

    // 3. Een naam met opmaak komt als gewone tekst in beeld.
    const odd = { enabled: true, reads: 0, asked: 0, choice: { slot: 'terra', label: '<b>Terra</b>', at: ASKED + 5 } };
    const plain = await open(browser, odd);
    await plain.page.locator('[data-gc-auto-model-note]').waitFor({ timeout: 8000 });
    assert.equal(await plain.page.locator('[data-gc-auto-model-note] b').count(), 0);
    await plain.context.close();

    // 4. Auto uit: de module vraagt het gesprek niet eens op.
    const off = { enabled: false, reads: 0, asked: 0, choice: fresh };
    const disabled = await open(browser, off);
    await disabled.page.waitForTimeout(3000);
    assert.deepEqual([off.reads, off.asked], [0, 0]);
    assert.equal(await disabled.page.locator('[data-gc-auto-model-note]').count(), 0);
    await disabled.context.close();

    if (shots) {
      for (const [name, options] of [['auto-koos-donker.png', { dark: true }], ['auto-koos-mobiel.png', { viewport: { width: 390, height: 844 } }]]) {
        const view = await open(browser, { enabled: true, reads: 0, asked: 0, choice: fresh }, { ...options, scale });
        const box = view.page.locator('[data-gc-auto-model-note]');
        await box.waitFor({ timeout: 8000 });
        await box.scrollIntoViewIfNeeded();
        await shot(view.page, name);
        await view.context.close();
      }
    }
    console.log('regel Auto koos: browsercontrole geslaagd');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
