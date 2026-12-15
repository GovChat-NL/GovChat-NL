'use strict';
// Browser smoke test of the Vertaler against the loopback demo (real page,
// routes, service and checks; simulated model; synthetic text). It touches no
// live deployment. Not part of the default CI suite: it needs Playwright.
//
//   NODE_PATH=<admin node_modules>:<playwright> node tests/overlay/vertaler-smoke.cjs
//
// VERTALER_SCREENSHOTS sets the output folder (default: a temporary folder
// outside the repository).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createDemo, sampleText } = require('../vertaler/ux-demo-server.cjs');

const out = process.env.VERTALER_SCREENSHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'vertaler-smoke-'));
// 2 gives screenshots that are sharp enough to share.
const scale = Number(process.env.VERTALER_SCREENSHOT_SCALE || 1);
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const demo = createDemo({ origin: 'http://127.0.0.1:4522', delay: 250 });
  const server = demo.app.listen(4522, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:4522';
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
  const problems = [], missing = new Set();
  const open = async (options, url = '/vertaler/') => {
    const context = await browser.newContext({ deviceScaleFactor: scale, ...options });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const page = await context.newPage();
    page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text()); });
    page.on('response', response => { if (response.status() >= 400) missing.add(new URL(response.url()).pathname); });
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
    await page.goto(origin + url);
    return page;
  };
  const shot = (page, name, fullPage = false) => page.screenshot({ path: path.join(out, name), fullPage });
  try {
    // Desktop: empty state, languages from the server, protected word, translation with an attention point.
    const page = await open({ viewport: { width: 1440, height: 900 } });
    await page.waitForSelector('#source:not([disabled])');
    assert.equal(await page.inputValue('#target-language'), 'en');
    assert.equal(await page.inputValue('#source-language'), 'auto');
    assert.equal(await page.locator('#target-language option').count(), 10);
    assert.ok(await page.isDisabled('#run'), 'no text, no translation');
    assert.equal(await page.locator('[data-govchat-launcher-mount="vertaler"] button').count(), 1, 'app launcher is mounted');
    await shot(page, '1-nieuw.png');
    await page.fill('#source', sampleText);
    await page.click('.terms summary');
    await page.fill('#term-input', 'Omgevingsloket'); await page.press('#term-input', 'Enter');
    assert.equal(await page.locator('.term-chip.present').count(), 1);
    await shot(page, '2-woorden-die-blijven-staan.png');
    await page.click('.terms summary');
    await page.click('#run');
    await page.waitForSelector('#progress:not([hidden])');
    await page.waitForSelector('#output:not([hidden])', { timeout: 30000 });
    const output = await page.textContent('#output');
    assert.match(output, /Dear Mr De Vries/); assert.match(output, /Omgevingsloket/);
    assert.equal(await page.getAttribute('#output', 'lang'), 'en');
    assert.match(await page.textContent('#result-status'), /controleer aandachtspunten/);
    assert.match(await page.textContent('#warnings'), /1250/);
    assert.equal(await page.locator('#history .text-item').count(), 1);
    assert.equal(await page.locator('a[download], [id*="download"]').count(), 0, 'copy only');
    await page.click('#copy');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), output);
    await shot(page, '3-vertaling-met-aandachtspunten.png', true);
    // Nothing of the text is kept in browser storage.
    const storage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    assert.ok(!/Vries|Omgevingsloket|Groene Daken/.test(storage), 'no text or terms in browser storage');
    // Model output is text, never markup.
    const fresh = async () => { await page.click('#new'); if (await page.isVisible('#confirm-dialog')) await page.click('#confirm-ok'); await page.waitForFunction(() => !document.getElementById('source').value); };
    await fresh();
    await page.fill('#source', '<img src=x onerror="window.__xss=1"> <b>vet</b>');
    await page.click('#run'); await page.waitForSelector('#output:not([hidden])', { timeout: 30000 });
    assert.equal(await page.locator('#output img, #output b').count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    // A refused part keeps the original text and says so.
    await fresh();
    await page.fill('#source', 'Dit deel wordt geblokkeerd door het filter.');
    await page.selectOption('#target-language', 'de'); await page.selectOption('#tone', 'formeel');
    await page.click('#run'); await page.waitForSelector('#output:not([hidden])', { timeout: 30000 });
    assert.match(await page.textContent('#result-notice'), /niet vertaald/);
    assert.match(await page.textContent('#warnings'), /filter van de AI-aanbieder/);
    // Swap: the target becomes the source.
    await page.click('#swap');
    assert.equal(await page.inputValue('#source-language'), 'de');
    // Upload a text file: only the text arrives in the workspace.
    await fresh();
    await page.setInputFiles('#file', { name: 'brief.txt', mimeType: 'text/plain', buffer: Buffer.from('Geachte mevrouw Jansen,\n\nUw afspraak is op 12 mei.') });
    await page.waitForFunction(() => document.getElementById('source').value.includes('Jansen'));
    assert.match(await page.textContent('#upload-status'), /brief\.txt/);
    await page.close();

    // Dark theme and an earlier translation opened from the list.
    const dark = await open({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await dark.waitForSelector('#history .record-open');
    await dark.locator('#history .text-item', { hasText: 'Besluit op uw aanvraag' }).locator('.record-open').click();
    await dark.waitForSelector('#output:not([hidden])');
    await shot(dark, '4-donker-uit-mijn-vertalingen.png');
    await dark.close();

    // Phone: stacked panels, the list is a drawer.
    const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.waitForSelector('#source:not([disabled])');
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal overflow on a phone');
    await shot(phone, '5-mobiel.png');
    await phone.click('#menu'); await phone.waitForSelector('body.sidebar-open');
    await shot(phone, '6-mobiel-mijn-vertalingen.png');
    await phone.close();

    // Admin page: a saved value wins over the server value and applies at once.
    const admin = await open({ viewport: { width: 1280, height: 900 } }, '/admin/vertaler-editor');
    await admin.waitForSelector('#f-retentionDays');
    await shot(admin, '7-beheer.png', true);
    await admin.fill('#f-retentionDays', '14');
    await admin.uncheck('input[name="f-languages"][value="ar"]');
    await admin.click('#save'); await admin.waitForSelector('.toast.ok');
    assert.equal(demo.settings.current().retentionDays, 14);
    assert.ok(!demo.settings.current().languages.includes('ar'));
    assert.equal(await admin.locator('.badge.admin').count(), 2);
    await shot(admin, '8-beheer-opgeslagen.png', true);
    await admin.close();
    const after = await open({ viewport: { width: 1440, height: 900 } });
    await after.waitForSelector('#source:not([disabled])');
    assert.equal(await after.locator('#target-language option').count(), 9);
    assert.match(await after.textContent('#retention'), /14 dagen/);
    await after.close();

    assert.deepEqual(problems, [], 'no console errors (the page runs under its Content-Security-Policy)');
    // The demo has no handleiding backend; nothing else may be missing.
    assert.deepEqual([...missing], ['/govchat-api/manual/config']);
    console.log(`Vertaler smoke OK. Screenshots: ${out}`);
  } finally {
    await browser.close(); server.closeAllConnections(); server.close(); demo.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
