'use strict';
// Offline browser check for clickable kennisbank sources: a synthetic chat page,
// the real overlay module and stylesheet, and a fixture instead of the gateway.
// Usage: node tests/overlay/source-links-browser.cjs [--shots <directory>]
// Requires Playwright with Chromium; no account, network or deployment is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://127.0.0.1:30099';
const DOC = '11111111-1111-4111-8111-111111111111', VERSION = '22222222-2222-4222-8222-222222222222';
const NOTE = '33333333-3333-4333-8333-333333333333', NOTE_VERSION = '44444444-4444-4444-8444-444444444444';
const GONE = '55555555-5555-4555-8555-555555555555';
const DOCUMENTS = {
  [DOC]: { title: 'Thuiswerkbeleid 2026', filename: 'thuiswerkbeleid-2026.pdf', mime: 'application/pdf', version: VERSION, passages: 30 },
  [NOTE]: { title: 'Handreiking reiskosten', filename: 'handreiking-reiskosten.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', version: NOTE_VERSION, passages: 3 },
};
const SENTENCES = [
  'Medewerkers werken in overleg met hun leidinggevende gemiddeld twee dagen per week thuis.',
  'Voor elke thuiswerkdag geldt een vaste vergoeding; voor die dag vervalt de reiskostenvergoeding woon-werkverkeer.',
  'De organisatie stelt een beeldscherm, toetsenbord en bureaustoel in bruikleen beschikbaar.',
  'Afspraken over bereikbaarheid legt het team vast in het teamplan en evalueert het elk halfjaar.',
];
// Fixed-size passages cut text mid-sentence, as the real library does.
const passageText = (title, ordinal) => `${ordinal === 0 ? title + '\n\n' : ''}${ordinal + 1}. ${SENTENCES[ordinal % SENTENCES.length]} ${SENTENCES[(ordinal + 1) % SENTENCES.length]}\n\nDit voorbeeld is verzonnen voor de test en beschrijft geen bestaand beleid. De tekst loopt door over de grens van de pas`;
const link = (id, version, ordinal) => `#kennisbank/${id}/${version}` + (ordinal === undefined ? '' : `/${ordinal}`);
const HTML = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GovChat-NL</title>
<style>
  html,body,#root{margin:0;height:100%;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#fff;color:#212121}
  html.dark,html.dark body,html.dark #root{background:#212121;color:#ececec}
  .app{display:flex;height:100%}.side{width:260px;background:#f7f7f8;border-right:1px solid #e5e5e5;padding:16px;box-sizing:border-box;font-size:14px;color:#555}
  html.dark .side{background:#171717;border-color:#2f2f2f;color:#aaa}
  main{flex:1;min-width:0;display:flex;flex-direction:column}header{height:52px;display:flex;align-items:center;padding:0 16px;font-weight:600;border-bottom:1px solid #eee}
  html.dark header{border-color:#2f2f2f}.thread{flex:1;overflow:auto;padding:24px 16px}.turn{max-width:760px;margin:0 auto 28px;line-height:1.7}
  .who{font-weight:600;margin-bottom:4px}.user{background:#f4f4f4;border-radius:18px;padding:10px 16px;display:inline-block}html.dark .user{background:#2f2f2f}
  .markdown a{color:#2563eb;text-decoration:underline}@media(max-width:700px){.side{display:none}}
</style></head><body><div id="root"><div class="app"><nav class="side">Vandaag<br><br>Thuiswerken en reiskosten</nav><main>
<header data-testid="chat-header">LAICA</header><div class="thread">
<div class="turn"><div class="who">Jij</div><div class="user">Wat zegt ons thuiswerkbeleid over de reiskostenvergoeding? Geef de bron erbij.</div></div>
<div class="turn"><div class="who">LAICA</div><div class="markdown" id="answer">
<p>Op een thuiswerkdag krijg je een vaste thuiswerkvergoeding en vervalt voor die dag de reiskostenvergoeding woon-werkverkeer <a href="${link(DOC, VERSION, 9)}" target="_new">Thuiswerkbeleid 2026</a>. Hoe je de dagen doorgeeft staat in de <a href="${link(NOTE, NOTE_VERSION, 1)}" target="_new">Handreiking reiskosten</a>.</p>
<p>Bronnen:</p><ul><li><a href="${link(DOC, VERSION, 9)}" target="_new">Thuiswerkbeleid 2026</a></li><li><a href="${link(NOTE, NOTE_VERSION, 1)}" target="_new">Handreiking reiskosten</a></li><li><a id="gone" href="${link(GONE, VERSION, 0)}" target="_new">Regeling thuiswerken 2019</a></li></ul>
<p>Meer achtergrond vind je op <a id="plain" href="https://example.org/" target="_new">example.org</a>.</p></div></div>
</div></main></div></div>
<script type="module" src="/govchat-overlay/src/shared/source-links-entry.js"></script></body></html>`;

// A fictitious policy document, printed to a real PDF by the test browser.
const PDF_HTML = `<!doctype html><html lang="nl"><meta charset="utf-8"><style>body{font-family:Georgia,serif;margin:48px;color:#1f2937;line-height:1.6}h1{font-size:28px;color:#1a365d;border-bottom:3px solid #e65100;padding-bottom:8px}h2{font-size:17px;color:#1a365d;margin-top:28px}small{color:#64748b}table{border-collapse:collapse;margin-top:8px}td,th{border:1px solid #cbd5e1;padding:6px 12px;text-align:left;font-size:14px}</style>
<small>Voorbeeldorganisatie · verzonnen document voor de test</small><h1>Thuiswerkbeleid 2026</h1>
<h2>1. Uitgangspunten</h2><p>${SENTENCES[0]} ${SENTENCES[3]}</p>
<h2>2. Vergoedingen</h2><p>${SENTENCES[1]}</p><table><tr><th>Soort dag</th><th>Vergoeding</th></tr><tr><td>Thuiswerkdag</td><td>Vaste thuiswerkvergoeding</td></tr><tr><td>Kantoordag</td><td>Reiskosten woon-werkverkeer</td></tr></table>
<h2>3. Werkplek</h2><p>${SENTENCES[2]}</p></html>`;
let pdf = null;

function fulfill(route, requests, options = {}) {
  const url = new URL(route.request().url());
  if (url.origin !== ORIGIN) return route.abort();
  const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (url.pathname === '/c/new') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML });
  if (url.pathname === '/govchat-overlay/src/shared/source-links-entry.js') return route.fulfill({ contentType: 'text/javascript', body: 'import { initializeSourceLinks } from "./source-links.js"; initializeSourceLinks();' });
  if (url.pathname.startsWith('/govchat-overlay/src/shared/')) {
    const name = path.basename(url.pathname);
    if (!['source-links.js', 'source-links.css', 'librechat-api.js'].includes(name)) return route.abort();
    return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: fs.readFileSync(path.join(root, 'overlay/src/shared', name), 'utf8') });
  }
  if (url.pathname === '/api/auth/refresh') return json(200, { token: 'synthetic-session' });
  const match = /^\/govchat-api\/document-library\/documents\/([0-9a-f-]+)\/content$/.exec(url.pathname);
  if (match) {
    requests.push(url.pathname + url.search);
    assert.equal(route.request().headers().authorization, 'Bearer synthetic-session');
    const document = DOCUMENTS[match[1]];
    if (!document) return json(404, { ok: false, error: { code: 'document_not_published' } });
    if (url.searchParams.get('version_id') !== document.version) return json(409, { ok: false, error: { code: 'stale_version' } });
    const offset = Number(url.searchParams.get('offset') || 0), limit = Number(url.searchParams.get('limit') || 3);
    const passages = [];
    for (let ordinal = offset; ordinal < Math.min(offset + limit, document.passages); ordinal++) passages.push({ version_id: document.version, passage_id: `${document.version}:${ordinal}`, ordinal, text: passageText(document.title, ordinal) + (ordinal === 9 ? ' <img src=x onerror="window.__injected=true">' : '') });
    return json(200, { id: match[1], version_id: document.version, passages, next_offset: offset + limit < document.passages ? offset + limit : null, title: document.title, filename: document.filename, mime: document.mime, original: options.originals !== false });
  }
  const original = /^\/govchat-api\/document-library\/documents\/([0-9a-f-]+)\/original$/.exec(url.pathname);
  if (original) {
    requests.push(url.pathname + url.search);
    assert.equal(route.request().headers().authorization, 'Bearer synthetic-session');
    const document = DOCUMENTS[original[1]];
    if (!document || options.originals === false) return json(403, { ok: false, error: { code: 'ORIGINAL_DISABLED' } });
    const isPdf = document.filename.endsWith('.pdf');
    return route.fulfill({ status: 200, contentType: isPdf ? 'application/pdf' : document.mime, headers: { 'Content-Disposition': `${isPdf ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(document.filename)}` }, body: isPdf ? pdf : Buffer.from('verzonnen testbestand') });
  }
  return route.abort();
}

async function main() {
  const shots = process.argv.includes('--shots') ? path.resolve(process.argv[process.argv.indexOf('--shots') + 1]) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const { chromium } = require('playwright');
  // The full browser (new headless) has the built-in PDF viewer; the headless shell does not.
  const browser = await chromium.launch(shots ? { channel: 'chromium' } : {});
  try {
    const printer = await browser.newPage();
    await printer.setContent(PDF_HTML);
    pdf = await printer.pdf({ format: 'A4' });
    await printer.close();
    for (const [name, viewport, dark, originals] of [['desktop', { width: 1440, height: 900 }, false, true], ['mobiel', { width: 390, height: 844 }, false, true], ['donker', { width: 1440, height: 900 }, true, false]]) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true });
      const requests = [], errors = [];
      await context.route('**/*', route => fulfill(route, requests, { originals }));
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(String(error)));
      await page.goto(ORIGIN + '/c/new');
      if (dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
      const chip = page.locator(`#answer a[href="${link(DOC, VERSION, 9)}"]`).first();
      await page.waitForFunction(() => document.querySelector('#answer a')?.dataset.gcSourceKind === 'pdf');
      assert.equal(await chip.getAttribute('target'), null);
      assert.equal(await chip.getAttribute('role'), 'button');
      assert.equal(await page.locator('#answer li a').nth(1).getAttribute('data-gc-source-kind'), 'word');
      assert.equal(await page.locator('#gone').getAttribute('data-gc-source-kind'), 'document');
      assert.equal(await page.locator('#plain').getAttribute('class'), null);
      // One description request per document, however often it is cited.
      assert.equal(requests.filter(item => item.includes(DOC) && item.includes('limit=1')).length, 1);
      if (shots) await page.screenshot({ path: path.join(shots, `1-bronnen-in-antwoord-${name}.png`) });

      await chip.click();
      const panel = page.locator('.gc-source-panel');
      await panel.locator('.gc-source-cited').waitFor({ state: 'attached' });
      assert.equal(page.url(), ORIGIN + '/c/new');
      if (originals) {
        // The real PDF is the first view; the cited passage is one tab away.
        const frame = panel.locator('iframe.gc-source-frame');
        await frame.waitFor();
        assert.match(await frame.getAttribute('src'), /^blob:http:\/\/127\.0\.0\.1:30099\//);
        assert.equal(await panel.getByRole('tab', { name: 'Document' }).getAttribute('aria-selected'), 'true');
        assert.equal(await panel.locator('.gc-source-body').isHidden(), true);
        assert.equal(requests.filter(item => item.includes('/original')).length, 1);
        await panel.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
        if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: path.join(shots, `2-echte-pdf-${name}.png`) }); }
        const [download] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Downloaden' }).click()]);
        assert.equal(download.suggestedFilename(), 'thuiswerkbeleid-2026.pdf');
        assert.equal(requests.filter(item => item.includes('/original')).length, 1);
        await panel.getByRole('tab', { name: 'Aangehaalde passage' }).click();
      } else {
        assert.equal(await panel.locator('.gc-source-tabs').isHidden(), true);
        assert.equal(await panel.getByRole('button', { name: 'Downloaden' }).count(), 0);
        assert.equal(requests.filter(item => item.includes('/original')).length, 0);
      }
      await panel.locator('.gc-source-cited').waitFor();
      assert.equal(await panel.locator('.gc-source-title').textContent(), 'Thuiswerkbeleid 2026');
      assert.match(await panel.locator('.gc-source-subtitle').textContent(), /thuiswerkbeleid-2026\.pdf · PDF uit de kennisbank/);
      assert.equal(await panel.locator('.gc-source-cited').getAttribute('data-ordinal'), '9');
      assert.equal(await panel.locator('.gc-source-cited').count(), 1);
      // Untrusted document text stays text.
      assert.match(await panel.locator('.gc-source-cited').textContent(), /<img src=x/);
      assert.equal(await panel.locator('img').count(), 0);
      assert.equal(await page.evaluate(() => window.__injected), undefined);
      assert.ok(await panel.locator('.gc-source-cited').evaluate(node => { const box = node.getBoundingClientRect(), body = node.closest('.gc-source-body').getBoundingClientRect(); return box.top >= body.top - 1 && box.top < body.bottom; }));
      await panel.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
      if (shots) await page.screenshot({ path: path.join(shots, `3-aangehaalde-passage-${name}.png`) });

      const earlier = panel.getByRole('button', { name: 'Eerdere tekst tonen' });
      await earlier.click();
      await page.waitForFunction(() => document.querySelector('.gc-source-passage')?.dataset.ordinal === '0');
      assert.equal(await earlier.isHidden(), true);
      await panel.getByRole('button', { name: 'Meer tekst tonen' }).click();
      await page.waitForFunction(() => document.querySelectorAll('.gc-source-passage').length === 27);
      assert.deepEqual(await panel.locator('.gc-source-passage').evaluateAll(nodes => nodes.map(node => Number(node.dataset.ordinal))), Array.from({ length: 27 }, (_, index) => index));

      await page.keyboard.press('Escape');
      assert.equal(await panel.count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Thuiswerkbeleid 2026');

      await page.locator('#gone').click();
      await page.locator('.gc-source-error').waitFor();
      assert.match(await page.locator('.gc-source-error').textContent(), /niet meer beschikbaar/);
      await page.locator('.gc-source-panel').evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
      if (shots && name === 'desktop') await page.screenshot({ path: path.join(shots, '4-bron-niet-beschikbaar.png') });
      await page.getByRole('button', { name: 'Document sluiten' }).click();

      // A source opened in a new tab shows the same document.
      const tab = await context.newPage();
      await tab.goto(ORIGIN + '/c/new' + link(NOTE, NOTE_VERSION, 1));
      await tab.locator('.gc-source-cited').waitFor();
      assert.equal(await tab.locator('.gc-source-title').textContent(), 'Handreiking reiskosten');
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
  console.log('source-links-browser: OK');
}
if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
module.exports = { ORIGIN, DOC, VERSION, PDF_HTML, link, fulfill, setPdf: value => { pdf = value; } };
