'use strict';
// Browsertest voor "Persoonsgegevens verbergen in de chat": een nagemaakte chatpagina
// met het echte overlaymodule, een nepmodel dat alleen ziet wat de browser verstuurt
// en een stand-in voor de herkenning van namen. Alle namen en nummers zijn verzonnen.
// Gebruik: node tests/overlay/chat-mask-browser.cjs
// Met CHAT_MASK_SCREENSHOTS=<map> worden er schermafbeeldingen gemaakt.
// Vraagt Playwright met Chromium; er gaat niets over het netwerk.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://127.0.0.1:30099';
const SHARED = ['chat-mask.js', 'chat-mask-core.js', 'chat-mask.css', 'librechat-api.js'];
// De namen die de stand-in van de detectieservice kent.
const NAMES = ['Sanne Verbeek', 'Bram Smit'];

// Lijkt in grote lijnen op LibreChat: zijbalk, berichten en een invoerveld in een form.
// Een bericht gaat met XMLHttpRequest of fetch naar /api/agents/chat/..., net als in LibreChat;
// daarna toont de pagina het bericht zoals de server het opsloeg en het antwoord, woord voor woord.
const HTML = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nieuwe chat</title>
<style>
  *{box-sizing:border-box}html,body{margin:0;height:100%;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#0d0d0d;background:#fff}
  .app{display:flex;height:100%}aside{width:260px;background:#f9f9f9;border-right:1px solid #ececec;padding:12px;display:flex;flex-direction:column;gap:6px;font-size:14px}
  aside .new{border:1px solid #e3e3e3;border-radius:10px;padding:8px 10px;background:#fff}aside .item{padding:8px 10px;border-radius:8px;color:#333;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}aside .item.active{background:#ececec}
  main{flex:1;display:flex;flex-direction:column;min-width:0}header{height:52px;display:flex;align-items:center;padding:0 16px;font-weight:600;border-bottom:1px solid #f0f0f0}
  #messages{flex:1;overflow:auto;padding:24px 16px}.turn{max-width:760px;margin:0 auto 18px}.user{display:flex;justify-content:flex-end}.user .bubble{background:#f4f4f4;border-radius:18px;padding:10px 16px;max-width:80%;white-space:pre-wrap}
  .assistant .who{font-weight:600;font-size:14px;margin-bottom:4px}.assistant .markdown{white-space:pre-wrap;line-height:1.6}.copy{margin-top:6px;font-size:12px;border:0;background:none;color:#666;cursor:pointer}
  .composer{max-width:760px;width:100%;margin:0 auto;padding:0 16px 18px}form{border:1px solid #e3e3e3;border-radius:24px;padding:10px 12px;display:flex;gap:8px;align-items:flex-end;box-shadow:0 1px 3px rgba(0,0,0,.05)}
  textarea{flex:1;border:0;resize:none;font:inherit;outline:none;min-height:48px}form button{width:36px;height:36px;border-radius:50%;border:0;background:#0d0d0d;color:#fff}
  .footer{text-align:center;font-size:12px;color:#666;padding:6px 0 0}
  html.dark body{background:#212121;color:#ececec}html.dark aside{background:#171717;border-color:#2f2f2f}html.dark aside .new{background:#2f2f2f;border-color:#3a3a3a}html.dark aside .item{color:#ddd}html.dark aside .item.active{background:#2f2f2f}
  html.dark header{border-color:#2f2f2f}html.dark .user .bubble{background:#2f2f2f}html.dark form{border-color:#3a3a3a;background:#2f2f2f}html.dark textarea{background:transparent;color:#ececec}html.dark form button{background:#ececec;color:#0d0d0d}
  @media(max-width:700px){aside{display:none}}
</style></head><body><div id="root"><div class="app">
<aside><div class="new">+ Nieuwe chat</div><div class="item active" id="title">Nieuwe chat</div><div class="item">Subsidieregeling verduurzaming</div><div class="item">Notitie over de begroting</div></aside>
<main><header>GovChat</header><div id="messages"></div>
<div class="composer"><form id="form"><textarea id="prompt-textarea" data-testid="text-input" rows="2" placeholder="Stel een vraag"></textarea><button type="submit" data-testid="send-button" aria-label="Versturen">↑</button></form>
<div class="footer">GovChat kan fouten maken. Controleer belangrijke informatie.</div></div></main></div></div>
<script type="module">
  import { initializeChatMask } from "/govchat-overlay/src/shared/chat-mask.js?v=1";
  window.__mask = initializeChatMask();
  const messages = document.getElementById('messages');
  let useFetch = false;
  window.__useFetch = value => { useFetch = value; };
  function post(body) {
    if (useFetch) return fetch('/api/agents/chat/agents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).then(r => r.json());
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/agents/chat/agents');
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = () => resolve(JSON.parse(xhr.responseText)); xhr.onerror = reject;
      xhr.send(body);
    });
  }
  document.getElementById('form').addEventListener('submit', async event => {
    event.preventDefault();
    const field = document.getElementById('prompt-textarea');
    const text = field.value; field.value = '';
    const turn = document.createElement('div'); turn.className = 'turn user';
    const bubble = document.createElement('div'); bubble.className = 'bubble'; bubble.textContent = text; turn.append(bubble); messages.append(turn);
    const answer = await post(JSON.stringify({ text, files: [], conversationId: null }));
    // Zoals LibreChat: het bericht zoals de server het opsloeg vervangt het eigen bericht.
    bubble.firstChild.nodeValue = answer.stored;
    document.getElementById('title').textContent = answer.title;
    const reply = document.createElement('div'); reply.className = 'turn assistant';
    reply.innerHTML = '<div class="who">GovChat</div><div class="markdown"></div><button class="copy" type="button">Kopiëren</button>';
    messages.append(reply);
    const node = document.createTextNode(''); reply.querySelector('.markdown').append(node);
    const words = answer.text.split(/(?<= )/);
    for (let i = 1; i <= words.length; i++) { node.nodeValue = words.slice(0, i).join(''); await new Promise(r => setTimeout(r, 5)); }
    reply.querySelector('.copy').addEventListener('click', () => navigator.clipboard.writeText(answer.text));
    window.__answered = (window.__answered || 0) + 1;
  });
</script></body></html>`;

// Wat het nepmodel van een bericht maakt: het gebruikt de placeholders die het kreeg.
function modelAnswer(text) {
  const tokens = [...new Set(text.match(/\[[A-Z]+_\d+\]/g) || [])];
  const person = tokens.find(token => token.startsWith('[PERSOON')) || 'mevrouw';
  const other = tokens.filter(token => token !== person);
  return {
    text: `Beste ${person},\n\nDank voor uw melding over de kapotte lantaarnpaal. Collega ${tokens.find(t => t.startsWith('[PERSOON') && t !== person) || 'van de buitendienst'} neemt deze week contact met u op${other.length ? ` via ${other.filter(t => !t.startsWith('[PERSOON')).join(' of ')}` : ''}.\n\nMet vriendelijke groet,\nTeam Openbare Ruimte`,
    title: `Reactie aan ${person}`,
  };
}

function handler(state) {
  return async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) return route.abort();
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === '/c/new') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML });
    if (url.pathname.startsWith('/govchat-overlay/src/shared/')) {
      const name = path.basename(url.pathname);
      if (!SHARED.includes(name)) return route.abort();
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: fs.readFileSync(path.join(root, 'overlay/src/shared', name), 'utf8') });
    }
    if (url.pathname === '/govchat-overlay/chat-mask.json') return state.config ? json(200, state.config) : json(404, {});
    if (url.pathname === '/api/auth/refresh') return json(200, { token: 'synthetic-session' });
    if (url.pathname === '/govchat-api/chat-mask/status') return json(200, { ok: true, names: state.service });
    if (url.pathname === '/govchat-api/chat-mask/detect') {
      state.detected.push(request.postDataJSON().text);
      if (!state.service) return json(503, { ok: false, error: { code: 'SERVICE_UNAVAILABLE' } });
      const text = request.postDataJSON().text;
      const hits = [];
      for (const name of NAMES) for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) hits.push({ start: at, end: at + name.length, kind: 'naam' });
      return json(200, { ok: true, hits });
    }
    if (url.pathname === '/api/agents/chat/agents' && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.model.push(body.text);
      return json(200, { stored: body.text, ...modelAnswer(body.text) });
    }
    return json(404, {});
  };
}

const MESSAGE = 'Schrijf een korte reactie aan Sanne Verbeek (sanne.verbeek@example.com, 06-12345678) over haar melding van de kapotte lantaarnpaal. Collega Bram Smit pakt het op.';

async function open(browser, state, { dark = false, mobile = false } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 780 } : { width: 1280, height: 800 }, deviceScaleFactor: process.env.CHAT_MASK_SCREENSHOTS ? 2 : 1, colorScheme: dark ? 'dark' : 'light' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await context.route('**/*', handler(state));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (dark) await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark')));
  await page.goto(`${ORIGIN}/c/new`);
  return { context, page, errors };
}
async function send(page, text) {
  const before = await page.evaluate(() => window.__answered || 0);
  await page.fill('#prompt-textarea', text);
  await page.click('[data-testid="send-button"]');
  await page.waitForFunction(count => (window.__answered || 0) > count, before);
}
const shot = async (page, name) => {
  if (!process.env.CHAT_MASK_SCREENSHOTS) return;
  fs.mkdirSync(process.env.CHAT_MASK_SCREENSHOTS, { recursive: true });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(process.env.CHAT_MASK_SCREENSHOTS, name) });
};

async function main() {
  const browser = await chromium.launch();
  try {
    // Uit in het beheerpaneel: geen schakelaar, het bericht gaat ongewijzigd.
    {
      const state = { config: null, service: true, detected: [], model: [] };
      const { context, page, errors } = await open(browser, state);
      await send(page, MESSAGE);
      assert.equal(await page.locator('#gc-mask-bar').count(), 0);
      assert.deepEqual(state.model, [MESSAGE]);
      assert.deepEqual(state.detected, [], 'nothing is sent for detection while the feature is off');
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Aan: het model ziet placeholders, de gebruiker de echte waarden.
    {
      const state = { config: { version: 1, enabled: true, defaultOn: true }, service: true, detected: [], model: [] };
      const { context, page, errors } = await open(browser, state);
      await page.locator('#gc-mask-bar').waitFor();
      assert.equal(await page.locator('.gc-mask-switch').getAttribute('aria-checked'), 'true');
      await page.fill('#prompt-textarea', MESSAGE);
      await shot(page, '1-schakelaar-aan.png');
      await page.click('[data-testid="send-button"]');
      await page.waitForFunction(() => window.__answered === 1);
      const sent = state.model[0];
      assert.equal(sent, 'Schrijf een korte reactie aan [PERSOON_1] ([EMAIL_1], [TELEFOON_1]) over haar melding van de kapotte lantaarnpaal. Collega [PERSOON_2] pakt het op.');
      for (const value of ['Sanne', 'Verbeek', 'example.com', '12345678', 'Bram']) assert.ok(!sent.includes(value), `${value} does not reach the model`);
      const shown = await page.locator('#messages').innerText();
      assert.ok(shown.includes(MESSAGE), 'the own message shows the real values');
      assert.match(shown, /Beste Sanne Verbeek,/);
      assert.match(shown, /Collega Bram Smit neemt deze week contact met u op via sanne\.verbeek@example\.com of 06-12345678/);
      assert.doesNotMatch(shown, /\[(PERSOON|EMAIL|TELEFOON)_\d\]/);
      assert.equal(await page.locator('#title').innerText(), 'Reactie aan Sanne Verbeek');
      assert.match(await page.locator('.gc-mask-status').innerText(), /4 gegevens verborgen in je laatste bericht: 2 namen, 1 e-mailadres en 1 telefoonnummer\./);
      await page.click('.gc-mask-more');
      assert.match(await page.locator('.gc-mask-list').innerText(), /Sanne Verbeek\s*→\s*\[PERSOON_1\]/);
      await shot(page, '2-antwoord-met-echte-waarden.png');
      // Kopiëren met de knop: de opgeslagen tekst heeft placeholders, het klembord de echte waarden.
      await page.click('.copy');
      assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Beste Sanne Verbeek,/);
      // Hetzelfde gegeven in een volgend bericht (nu met fetch) krijgt dezelfde placeholder.
      await page.evaluate(() => window.__useFetch(true));
      await send(page, 'Zet er ook in dat Sanne Verbeek kan bellen met 14 043.');
      assert.equal(state.model[1], 'Zet er ook in dat [PERSOON_1] kan bellen met 14 043.');
      // Een bericht bewerken: in het invoervak de echte waarden.
      await page.evaluate(() => { const field = document.getElementById('prompt-textarea'); field.value = 'Herschrijf: [PERSOON_2] belt.'; field.blur(); });
      await page.focus('#prompt-textarea');
      assert.equal(await page.inputValue('#prompt-textarea'), 'Herschrijf: Bram Smit belt.');
      // Zelf uitzetten: geen herkenning meer, de keuze blijft na herladen.
      await page.click('.gc-mask-switch');
      assert.equal(await page.locator('.gc-mask-switch').getAttribute('aria-checked'), 'false');
      const asked = state.detected.length;
      await send(page, 'Bel Sanne Verbeek.');
      assert.equal(state.model.at(-1), 'Bel Sanne Verbeek.');
      assert.equal(state.detected.length, asked);
      await page.reload();
      await page.locator('#gc-mask-bar').waitFor();
      assert.equal(await page.locator('.gc-mask-switch').getAttribute('aria-checked'), 'false');
      assert.equal(await page.evaluate(() => Object.keys(localStorage).map(key => key + '=' + localStorage.getItem(key)).join(';')), 'gc_chat_mask=uit', 'only on or off is stored, never a value');
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Altijd aan: een eerdere eigen keuze telt niet en de schakelaar gaat niet uit.
    {
      const state = { config: { version: 1, enabled: true, defaultOn: false, alwaysOn: true }, service: true, detected: [], model: [] };
      const { context, page, errors } = await open(browser, state);
      await page.evaluate(() => localStorage.setItem('gc_chat_mask', 'uit'));
      await page.reload();
      await page.locator('.gc-mask-bar.is-locked').waitFor();
      const toggle = page.locator('.gc-mask-switch');
      assert.equal(await toggle.getAttribute('aria-checked'), 'true');
      assert.equal(await toggle.getAttribute('aria-disabled'), 'true');
      assert.match(await page.locator('.gc-mask-status').innerText(), /^Staat altijd aan \(ingesteld door de beheerder\)\./);
      await page.fill('#prompt-textarea', MESSAGE);
      await shot(page, '5-altijd-aan.png');
      await toggle.click({ force: true });
      assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'clicking does not switch it off');
      await toggle.focus();
      await page.keyboard.press('Space');
      assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'neither does the keyboard');
      await page.click('[data-testid="send-button"]');
      await page.waitForFunction(() => window.__answered === 1);
      assert.ok(state.model[0].startsWith('Schrijf een korte reactie aan [PERSOON_1]'), 'the message is masked');
      assert.equal(await page.evaluate(() => localStorage.getItem('gc_chat_mask')), 'uit', 'the own choice is kept for when the policy changes');
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Detectieservice onbereikbaar: waarschuwing vooraf, vaste vormen worden toch verborgen.
    {
      const state = { config: { version: 1, enabled: true, defaultOn: true }, service: false, detected: [], model: [] };
      const { context, page, errors } = await open(browser, state, { dark: true });
      await page.locator('.gc-mask-bar.is-warning').waitFor();
      assert.match(await page.locator('.gc-mask-status').innerText(), /namen worden nu niet herkend/);
      await shot(page, '3-zonder-detectieservice-donker.png');
      await send(page, MESSAGE);
      assert.equal(state.model[0], 'Schrijf een korte reactie aan Sanne Verbeek ([EMAIL_1], [TELEFOON_1]) over haar melding van de kapotte lantaarnpaal. Collega Bram Smit pakt het op.');
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Telefoon: de schakelaar past boven het invoerveld.
    {
      const state = { config: { version: 1, enabled: true, defaultOn: true }, service: true, detected: [], model: [] };
      const { context, page, errors } = await open(browser, state, { mobile: true });
      await send(page, MESSAGE);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(width <= 390, `no horizontal scrolling (${width})`);
      await shot(page, '4-telefoon.png');
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('chat-mask-browser: ok');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
