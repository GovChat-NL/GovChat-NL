'use strict';
// Browsercontrole voor feedbacksuggesties (#442): een nagebootste chatpagina met de
// opbouw van LibreChat, de echte overlaymodule en een nep-API in plaats van LibreChat.
// Controleert dat de kaart verschijnt, dat er zonder klik niets wordt verzonden, dat
// verzenden één waardering oplevert en dat wegklikken blijft gelden.
// Gebruik: node tests/overlay/feedback-suggestion-browser.cjs [--shots <map>]
// Vereist Playwright met Chromium; geen account, netwerk of omgeving nodig.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://127.0.0.1:30098';
const CONVERSATION = '6f1c2a40-0000-4000-8000-000000000442';
const MESSAGES = [
  { messageId: 'm-1', isCreatedByUser: true, text: 'Hoe vraag ik een omgevingsvergunning aan voor een dakkapel?' },
  { messageId: 'm-2', isCreatedByUser: false, text: 'Een parkeervergunning vraag je aan via het digitale loket van de gemeente. De vergunning kost 120 euro per jaar en is één jaar geldig.' },
  { messageId: 'm-3', isCreatedByUser: true, text: 'Nee, ik bedoelde een vergunning voor een dakkapel, niet voor parkeren.' },
  { messageId: 'm-4', isCreatedByUser: false, text: 'Excuses. Voor een dakkapel kijk je eerst in het Omgevingsloket of je een vergunning nodig hebt. Aan de achterkant is een dakkapel vaak vergunningvrij; aan de voorkant meestal niet.' },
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
  main{flex:1;min-width:0;display:flex;flex-direction:column}header{height:52px;display:flex;align-items:center;padding:0 16px;font-weight:600;border-bottom:1px solid #eee}
  html.dark header{border-color:#2f2f2f}.thread{flex:1;overflow:auto;padding:24px 16px}.message-render{max-width:760px;margin:0 auto 24px;line-height:1.65;display:flex}
  .user-turn{margin-left:auto;max-width:85%}.agent-turn{flex:1}.who{font-weight:600;margin-bottom:4px}.user{background:#f4f4f4;border-radius:18px;padding:10px 16px}html.dark .user{background:#2f2f2f}
  .actions{color:#8e8e8e;font-size:14px;letter-spacing:6px}p{margin:0 0 6px}@media(max-width:700px){.side{display:none}}
</style></head><body><div id="root"><div class="app"><nav class="side">Vandaag<br><br>Vergunning dakkapel</nav><main>
<header>GovChat-NL</header><div class="thread">${MESSAGES.map(turn).join('')}</div></main></div></div>
<script type="module" src="/entry.js"></script></body></html>`;

function serve(page, state) {
  return page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) return route.abort();
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === `/c/${CONVERSATION}`) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML });
    if (url.pathname === '/entry.js') return route.fulfill({ contentType: 'text/javascript', body: 'import { initializeFeedbackSuggestions } from "/govchat-overlay/src/shared/feedback-suggestion.js"; initializeFeedbackSuggestions();' });
    if (url.pathname.startsWith('/govchat-overlay/src/shared/')) {
      const name = path.basename(url.pathname);
      if (!['feedback-suggestion.js', 'feedback-signals.js', 'feedback-suggestion.css', 'librechat-api.js'].includes(name)) return route.abort();
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: fs.readFileSync(path.join(root, 'overlay/src/shared', name), 'utf8') });
    }
    if (url.pathname === '/govchat-overlay/feedback-suggestions.json') return json(200, state.enabled ? { version: 1, enabled: true, maxPerConversation: 1 } : { version: 1, enabled: false });
    if (url.pathname === '/api/auth/refresh') return json(200, { token: 'nep-sessie' });
    if (url.pathname === `/api/messages/${CONVERSATION}` && request.method() === 'GET') { state.reads += 1; return json(200, MESSAGES); }
    const put = new RegExp(`^/api/messages/${CONVERSATION}/([^/]+)/feedback$`).exec(url.pathname);
    if (put && request.method() === 'PUT') {
      assert.equal(request.headers().authorization, 'Bearer nep-sessie');
      state.sent.push({ messageId: put[1], body: JSON.parse(request.postData()) });
      return json(200, { messageId: put[1], conversationId: CONVERSATION, feedback: JSON.parse(request.postData()).feedback });
    }
    return route.abort();
  });
}

async function open(browser, state, options = {}) {
  const context = await browser.newContext({ viewport: options.viewport || { width: 1280, height: 860 }, deviceScaleFactor: options.scale || 1, colorScheme: options.dark ? 'dark' : 'light', storageState: options.storage });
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
  const shot = async (page, name, locator) => { if (shots) await (locator || page).screenshot({ path: path.join(shots, name) }); };
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const scale = shots ? 2 : 1;
  try {
    // 1. Kaart verschijnt onder het antwoord dat niet aansloot; zonder klik niets verzonden.
    const state = { enabled: true, reads: 0, sent: [] };
    const { context, page } = await open(browser, state, { scale });
    const card = page.locator('[data-gc-feedback-suggestion="m-2"]');
    await card.waitFor({ timeout: 8000 });
    assert.equal(await page.locator('[data-gc-feedback-suggestion]').count(), 1);
    assert.equal(await card.locator('select').inputValue(), 'not_matched');
    assert.match(await card.locator('textarea').inputValue(), /begreep niet wat ik bedoelde/);
    await page.waitForTimeout(2500);
    assert.equal(state.sent.length, 0, 'zonder klik wordt niets verzonden');
    await shot(page, 'kaart.png');
    await card.locator('textarea').fill('De assistent gaf uitleg over een parkeervergunning terwijl ik naar een dakkapel vroeg.');
    await card.getByRole('button', { name: 'Feedback verzenden' }).click();
    await card.getByText('Bedankt, je feedback is verzonden.').waitFor();
    assert.deepEqual(state.sent, [{ messageId: 'm-2', body: { feedback: { rating: 'thumbsDown', tag: 'not_matched', text: 'De assistent gaf uitleg over een parkeervergunning terwijl ik naar een dakkapel vroeg.' } } }]);
    await shot(page, 'verzonden.png', page.locator('#m-2'));
    await context.close();

    // 2. Wegklikken: niets verzonden, en na herladen geen nieuwe kaart in dit gesprek.
    const second = { enabled: true, reads: 0, sent: [] };
    const first = await open(browser, second);
    await first.page.locator('[data-gc-feedback-suggestion]').waitFor({ timeout: 8000 });
    await first.page.getByRole('button', { name: 'Nee, bedankt' }).click();
    assert.equal(await first.page.locator('[data-gc-feedback-suggestion]').count(), 0);
    const storage = await first.context.storageState();
    await first.context.close();
    const again = await open(browser, second, { storage });
    await again.page.waitForTimeout(3500);
    assert.ok(second.reads >= 2, 'het gesprek is opnieuw bekeken');
    assert.equal(await again.page.locator('[data-gc-feedback-suggestion]').count(), 0, 'na wegklikken geen nieuwe kaart');
    assert.equal(second.sent.length, 0);
    await again.context.close();

    // 3. Uit: de module vraagt het gesprek niet eens op.
    const off = { enabled: false, reads: 0, sent: [] };
    const disabled = await open(browser, off);
    await disabled.page.waitForTimeout(3000);
    assert.equal(off.reads, 0);
    assert.equal(await disabled.page.locator('[data-gc-feedback-suggestion]').count(), 0);
    await disabled.context.close();

    if (shots) {
      for (const [name, options] of [['kaart-donker.png', { dark: true }], ['kaart-mobiel.png', { viewport: { width: 390, height: 844 } }]]) {
        const view = await open(browser, { enabled: true, reads: 0, sent: [] }, { ...options, scale });
        const box = view.page.locator('[data-gc-feedback-suggestion="m-2"]');
        await box.waitFor({ timeout: 8000 });
        await box.scrollIntoViewIfNeeded();
        await shot(view.page, name);
        await view.context.close();
      }
    }
    console.log('feedbacksuggesties: browsercontrole geslaagd');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
