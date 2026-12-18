'use strict';
// Browser smoke test of the Alt-teksten app against the loopback demo (real
// page, routes and service; simulated model; made-up documents from
// tests/alt-teksten/fixtures.js). It touches no live deployment. Not part of
// the default CI suite: it needs Playwright.
//
//   NODE_PATH=<admin node_modules>:<playwright> node tests/overlay/alt-teksten-smoke.cjs
//
// ALT_TEKSTEN_SCREENSHOTS sets the output folder (default: a temporary folder
// outside the repository); ALT_TEKSTEN_SCREENSHOT_SCALE=2 gives sharper images.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createDemo } = require('../alt-teksten/ux-demo-server.cjs');
const { scene, sampleDocx, samplePdf } = require('../alt-teksten/fixtures');
const docx = require('../../services/admin-overlay/admin/lib/alt-teksten-docx');
const pdf = require('../../services/admin-overlay/admin/lib/alt-teksten-pdf');

const out = process.env.ALT_TEKSTEN_SCREENSHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'alt-teksten-smoke-'));
const scale = Number(process.env.ALT_TEKSTEN_SCREENSHOT_SCALE || 1);
const port = 4532, origin = `http://127.0.0.1:${port}`;

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const input = fs.mkdtempSync(path.join(os.tmpdir(), 'alt-teksten-input-'));
  const files = {
    docx: path.join(input, 'Nieuwsbrief fietsbrug.docx'), tagged: path.join(input, 'Rapport fietsroute.pdf'), untagged: path.join(input, 'Folder fietsroute.pdf'),
    brug: path.join(input, 'brug.jpg'), kaart: path.join(input, 'kaart.png'),
  };
  fs.writeFileSync(files.docx, await sampleDocx());
  fs.writeFileSync(files.tagged, await samplePdf({ tagged: true }));
  fs.writeFileSync(files.untagged, await samplePdf({ tagged: false }));
  fs.writeFileSync(files.brug, await scene('brug', 'jpeg'));
  fs.writeFileSync(files.kaart, await scene('kaart'));

  const demo = createDemo({ origin, delay: 1500, overrides: { ALT_TEKSTEN_IMAGE_CONCURRENCY: '1' } });
  const server = demo.app.listen(port, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
  const problems = [], missing = new Set();
  // Optional files of the full overlay that the demo does not serve.
  const OPTIONAL = /\/(announcement|error-reference|app-access|manual-config|tour|office-config|learning-links)\.json$|\/manual\/config$|\/govchat-api\/tour-progress$/;
  const open = async (options, url = '/alt-teksten/') => {
    const context = await browser.newContext({ deviceScaleFactor: scale, acceptDownloads: true, ...options });
    const page = await context.newPage();
    page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text()); });
    page.on('response', response => { const where = new URL(response.url()).pathname; if (response.status() >= 400 && response.status() !== 409 && !OPTIONAL.test(where)) missing.add(where); });
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
    await page.goto(origin + url);
    return page;
  };
  const shot = (page, name, fullPage = false) => page.screenshot({ path: path.join(out, name), fullPage });
  const save = async (page, selector, name) => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click(selector)]);
    const target = path.join(out, name); await download.saveAs(target);
    return { name: download.suggestedFilename(), target };
  };
  const reviewReady = page => page.waitForFunction(() => {
    const review = document.getElementById('review');
    return review && !review.hidden && !document.querySelector('.image-card[data-status="wacht"]') && document.querySelectorAll('.image-card').length > 0;
  }, null, { timeout: 60000 });
  const newUpload = async page => { await page.click('#new'); await page.waitForSelector('#start:not([hidden])'); };
  try {
    // Start screen with the warning about an external model.
    const page = await open({ viewport: { width: 1440, height: 900 } });
    await page.waitForSelector('#choose:not([disabled])');
    assert.equal(await page.isVisible('#external-warning'), true, 'the warning about an external model is shown');
    await shot(page, '1-start.png');

    // Word: proposals, existing texts, a chart with a long description.
    await page.check('input[name="place"][value="nieuwsbericht"]');
    await page.fill('#note', 'Opening van de nieuwe fietsbrug');
    await page.setInputFiles('#file', files.docx);
    // The review opens as soon as the pictures are found; proposals appear one by one.
    await page.waitForSelector('#review:not([hidden]) .image-card[data-status="wacht"]', { timeout: 30000 });
    await shot(page, '2a-ai-schrijft.png');
    await reviewReady(page);
    assert.equal(await page.locator('.image-card').count(), 5);
    assert.equal(await page.locator('.image-card[data-status="goedgekeurd"]').count(), 2, 'decorative line and logo with a good text');
    await page.waitForFunction(() => [...document.querySelectorAll('.image-card img')].filter(img => img.complete && img.naturalWidth > 0).length >= 3);
    await shot(page, '2-word-voorstellen.png');
    await shot(page, '2-word-voorstellen-hele-pagina.png', true);
    // Download is refused while proposals are open; approve them one by one.
    await page.click('#download');
    await page.waitForSelector('#error:not([hidden])');
    assert.match(await page.textContent('#error'), /Er staan nog 3 afbeeldingen open. Keur ze eerst goed/);
    const first = page.locator('.image-card').first();
    await first.locator('[data-field="alt"]').fill('Wethouder knipt het lint door bij de opening van de nieuwe fietsbrug.');
    for (let i = 0; i < 5 && await page.locator('.image-card[data-status="voorstel"] [data-approve]').count(); i++) {
      await page.locator('.image-card[data-status="voorstel"] [data-approve]').first().click();
      await page.waitForTimeout(300);
    }
    await page.waitForFunction(() => !document.querySelector('.image-card[data-status="voorstel"]'));
    await shot(page, '3-word-goedgekeurd.png');
    const word = await save(page, '#download', 'nieuwsbrief-met-alt-teksten.docx');
    assert.equal(word.name, 'Nieuwsbrief fietsbrug (met alt-teksten).docx');
    const written = docx.read(fs.readFileSync(word.target)).items;
    assert.equal(written[0].alt, 'Wethouder knipt het lint door bij de opening van de nieuwe fietsbrug.');
    assert.deepEqual(written.map(item => Boolean(item.alt) || item.decorative), [true, true, true, true, true], 'every picture has a text or is decorative');

    // Tagged PDF: texts go into the PDF.
    await newUpload(page);
    await page.setInputFiles('#file', files.tagged);
    await reviewReady(page);
    assert.equal(await page.isVisible('#download'), true);
    for (let i = 0; i < 3 && await page.locator('.image-card[data-status="voorstel"] [data-approve]').count(); i++) {
      await page.locator('.image-card[data-status="voorstel"] [data-approve]').first().click();
      await page.waitForTimeout(300);
    }
    await page.waitForFunction(() => !document.querySelector('.image-card[data-status="voorstel"]'));
    const tagged = await save(page, '#download', 'rapport-met-alt-teksten.pdf');
    assert.ok((await pdf.read(fs.readFileSync(tagged.target))).items.every(item => item.alt));

    // PDF without tags: notice, no PDF download, a text list.
    await newUpload(page);
    await page.setInputFiles('#file', files.untagged);
    await reviewReady(page);
    assert.equal(await page.isVisible('#doc-notice'), true);
    assert.match(await page.textContent('#doc-notice'), /Deze PDF heeft geen tags/);
    assert.equal(await page.isVisible('#download'), false);
    await shot(page, '4-pdf-zonder-tags.png');
    const list = await save(page, '#download-texts', 'folder-alt-teksten.txt');
    assert.match(fs.readFileSync(list.target, 'utf8'), /^Alt-teksten: Folder fietsroute/);

    // Loose pictures for social media, in dark mode.
    await page.close();
    const dark = await open({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await dark.waitForSelector('#choose:not([disabled])');
    await dark.check('input[name="place"][value="social"]');
    await dark.setInputFiles('#file', [files.brug, files.kaart]);
    await reviewReady(dark);
    await dark.waitForFunction(() => document.querySelectorAll('.image-card').length === 2 && !document.querySelector('.image-card[data-status="wacht"]'));
    assert.equal(await dark.locator('.image-card').count(), 2);
    await dark.waitForFunction(() => [...document.querySelectorAll('.image-card img')].every(img => img.complete && img.naturalWidth > 0));
    await shot(dark, '5-afbeeldingen-donker.png');
    await dark.close();

    // Phone.
    const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.waitForSelector('#choose:not([disabled])');
    await shot(phone, '6-mobiel-start.png');
    await phone.setInputFiles('#file', files.docx);
    await reviewReady(phone);
    await shot(phone, '7-mobiel-voorstellen.png');
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal scrolling on a phone (${overflow}px)`);
    await phone.close();

    // Admin panel.
    const admin = await open({ viewport: { width: 1440, height: 900 } }, '/admin/alt-teksten-editor');
    await admin.waitForSelector('text=Alt-teksten is beschikbaar voor gebruikers');
    await shot(admin, '8-beheer.png', true);
    await admin.close();

    assert.deepEqual(problems, []);
    assert.deepEqual([...missing], []);
    console.log(`Alt-teksten smoke: ok. Schermafbeeldingen in ${out}`);
  } finally {
    await browser.close();
    server.close(); demo.close();
    fs.rmSync(input, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
