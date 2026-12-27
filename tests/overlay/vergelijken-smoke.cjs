'use strict';
// Browser smoke test of Vergelijken against the loopback demo (real page,
// routes, service and comparison; simulated model for the explanation;
// invented text). It touches no live deployment. Not part of the default CI
// suite: it needs Playwright.
//
//   NODE_PATH=<admin node_modules>:<playwright> node tests/overlay/vergelijken-smoke.cjs
//
// VERGELIJKEN_SCREENSHOTS sets the output folder (default: a temporary folder
// outside the repository).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createDemo, sampleWas, sampleWordt } = require('../vergelijken/ux-demo-server.cjs');

const out = process.env.VERGELIJKEN_SCREENSHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'vergelijken-smoke-'));
// 2 gives screenshots that are sharp enough to share.
const scale = Number(process.env.VERGELIJKEN_SCREENSHOT_SCALE || 1);
const PORT = 4531;
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const origin = `http://127.0.0.1:${PORT}`;
  const demo = createDemo({ origin, delay: 150 });
  const server = demo.app.listen(PORT, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
  const problems = [];
  const open = async (options, url = '/vergelijken/') => {
    const context = await browser.newContext({ deviceScaleFactor: scale, ...options });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const page = await context.newPage();
    page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text()); });
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
    await page.goto(origin + url);
    return page;
  };
  // From the top of the page, so every screenshot shows the header and where the user is.
  const shot = async (page, name, fullPage = false) => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(out, name), fullPage });
  };
  const compare = async (page, was, wordt) => {
    await page.fill('#was-text', was); await page.fill('#wordt-text', wordt);
    await page.click('#run'); await page.waitForSelector('#result:not([hidden])');
  };
  try {
    // Desktop: empty state, then the table without AI.
    const page = await open({ viewport: { width: 1440, height: 1000 } });
    await page.waitForSelector('#was-text:not([disabled])');
    assert.ok(await page.isDisabled('#run'), 'two versions are needed');
    assert.equal(await page.locator('[data-govchat-launcher-mount="vergelijken"] button').count(), 1, 'app launcher is mounted');
    await shot(page, '1-invoer.png');
    await compare(page, sampleWas, sampleWordt);
    await page.waitForSelector('#rows tr');
    const rows = await page.locator('#rows tr').count();
    assert.ok(rows >= 8, `rows: ${rows}`);
    const table = await page.textContent('#rows');
    assert.match(table, /Artikel 2, lid 2/); assert.match(table, /92,50/);
    assert.equal(await page.locator('#rows del').filter({ hasText: '85,00' }).count(), 1, 'the old amount is struck through');
    assert.equal(await page.locator('#rows ins').filter({ hasText: '92,50' }).count(), 1, 'the new amount is marked');
    assert.equal(await page.locator('#history .text-item').count(), 1);
    assert.ok(await page.isVisible('#ai-start'), 'the explanation is offered, not started');
    assert.equal(await page.locator('#rows textarea').evaluateAll(fields => fields.filter(field => field.value).length), 0, 'no explanation without asking');
    await shot(page, '2-was-wordt-tabel.png');
    // A note of the user is saved and comes back after a reload.
    await page.locator('#rows textarea').first().fill('De citeertitel krijgt het nieuwe jaartal.');
    await page.locator('#rows textarea').first().blur();
    await page.waitForFunction(() => /opgeslagen/i.test(document.getElementById('announcement').textContent));
    // The explanation by AI: asked for, labelled, with a summary.
    await page.click('#ai-start');
    await page.waitForSelector('#ai-summary:not([hidden])', { timeout: 30000 });
    assert.match(await page.textContent('#ai-summary'), /92,50/);
    assert.ok(await page.locator('#rows .badge, #rows .note-source').count() > 0, 'explanations of AI are labelled');
    assert.equal(await page.locator('#rows textarea').first().inputValue(), 'De citeertitel krijgt het nieuwe jaartal.', 'AI does not overwrite a note of the user');
    await shot(page, '3-toelichting-door-ai.png');
    // Side by side.
    await page.click('#view-side');
    await page.waitForSelector('#side:not([hidden])');
    assert.match(await page.textContent('#side'), /Artikel 8 Citeertitel/);
    await shot(page, '4-naast-elkaar.png');
    await page.click('#view-table');
    // Copy gives the table as text.
    await page.click('#copy');
    await page.waitForFunction(() => /Gekopieerd/.test(document.getElementById('copy').textContent));
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied.split('\n')[0], /^Plek\tWas\tWordt/); assert.equal(copied.split('\n').length, rows + 1);
    // The Word file downloads.
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
    assert.match(download.suggestedFilename(), /^was-wordt.*\.docx$/);
    assert.equal(fs.readFileSync(await download.path()).subarray(0, 2).toString(), 'PK');
    // Nothing of the text is kept in browser storage.
    const storage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    assert.ok(!/hondenbelasting|Voorbeeldstad|92,50/i.test(storage), 'no document text in browser storage');
    // Text from a document is text, never markup.
    const fresh = async () => { await page.click('#new'); if (await page.isVisible('#confirm-dialog')) await page.click('#confirm-ok'); await page.waitForFunction(() => !document.getElementById('was-text').value); };
    await fresh();
    await compare(page, 'Tekst <img src=x onerror="window.__xss=1"> en <b>vet</b>.', 'Tekst <img src=y onerror="window.__xss=1"> en <b>vetter</b>.');
    await page.waitForSelector('#rows tr');
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.equal(await page.locator('#rows img, #rows b, #side img').count(), 0);
    assert.match(await page.textContent('#rows'), /<img src=/);
    // Equal versions: a clear message, no table.
    await fresh();
    await compare(page, 'Dezelfde tekst.', 'Dezelfde tekst.');
    await page.waitForSelector('#identical:not([hidden])');
    assert.ok(await page.isHidden('#copy'));
    // History: reopen the first comparison after a reload.
    await page.reload(); await page.waitForSelector('#history .text-item');
    assert.equal(await page.locator('#history .text-item').count(), 3);
    await page.locator('#history .text-item').last().locator('button, a').first().click();
    await page.waitForSelector('#rows tr');
    assert.equal(await page.locator('#rows textarea').first().inputValue(), 'De citeertitel krijgt het nieuwe jaartal.');
    await page.context().close();
    // Keep only the regulation for the remaining screenshots.
    for (const item of demo.service.list('demo-user').slice(0, 2)) demo.service.remove('demo-user', item.id);

    // Dark theme.
    const dark = await open({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
    await dark.waitForSelector('#history .text-item');
    await dark.locator('#history .text-item').last().locator('button, a').first().click();
    await dark.waitForSelector('#rows tr');
    await shot(dark, '5-donker.png');
    await dark.context().close();

    // Mobile: the form and the table stay usable.
    const mobile = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mobile.waitForSelector('#was-text:not([disabled])');
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= 391), 'no horizontal scroll on the page');
    await shot(mobile, '6-mobiel-invoer.png');
    await compare(mobile, sampleWas, sampleWordt);
    await mobile.waitForSelector('#rows tr');
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= 391), 'the table scrolls inside its own region');
    await shot(mobile, '7-mobiel-tabel.png');
    await mobile.context().close();

    // Admin page: every setting with its source; saving changes the app at once.
    const admin = await open({ viewport: { width: 1280, height: 1000 } }, '/admin/vergelijken-editor');
    await admin.waitForSelector('#f-labelOld');
    assert.equal(await admin.inputValue('#f-labelOld'), 'Was');
    await shot(admin, '8-beheer.png', true);
    await admin.fill('#f-labelOld', 'Huidige tekst'); await admin.fill('#f-labelNew', 'Voorgestelde tekst');
    await admin.click('#form button[type="submit"], button[form="form"]');
    await admin.waitForFunction(() => /opgeslagen/i.test(document.body.textContent));
    assert.deepEqual(demo.service.publicConfig().labels, { old: 'Huidige tekst', new: 'Voorgestelde tekst' });
    await admin.context().close();
    const relabelled = await open({ viewport: { width: 1440, height: 1000 } });
    await relabelled.waitForSelector('#was-text:not([disabled])');
    await compare(relabelled, sampleWas, sampleWordt);
    assert.equal(await relabelled.textContent('#th-was'), 'Huidige tekst'); assert.equal(await relabelled.textContent('#th-wordt'), 'Voorgestelde tekst');
    await relabelled.context().close();

    assert.deepEqual(problems, [], 'no console or page errors');
    console.log(`Vergelijken smoke test geslaagd. Screenshots: ${out}`);
  } finally {
    await browser.close(); server.closeAllConnections(); server.close(); demo.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
