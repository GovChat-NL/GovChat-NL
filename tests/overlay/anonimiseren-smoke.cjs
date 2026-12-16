'use strict';
// Browser smoke test of the Anonimiseren app against the loopback demo (real
// page, routes and service; simulated model; synthetic document). It touches
// no live deployment. Not part of the default CI suite: it needs Playwright
// and a locally started detection service.
//
//   python tests/anonimiseren/make_sample_pdf.py /tmp/voorbeeld.pdf
//   (cd services/anonimiseren && uvicorn app:create_app --factory --port 8765)
//   ANONIMISEREN_SERVICE_URL=http://127.0.0.1:8765 ANONIMISEREN_SAMPLE_PDF=/tmp/voorbeeld.pdf \
//     NODE_PATH=<admin node_modules>:<playwright> node tests/overlay/anonimiseren-smoke.cjs
//
// ANONIMISEREN_SCREENSHOTS sets the output folder (default: a temporary folder
// outside the repository).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { createDemo } = require('../anonimiseren/ux-demo-server.cjs');

const serviceUrl = process.env.ANONIMISEREN_SERVICE_URL;
const sample = process.env.ANONIMISEREN_SAMPLE_PDF;
if (!serviceUrl || !sample) {
  console.error('Zet ANONIMISEREN_SERVICE_URL en ANONIMISEREN_SAMPLE_PDF; zie de kop van dit bestand.');
  process.exit(2);
}
const out = process.env.ANONIMISEREN_SCREENSHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'anonimiseren-smoke-'));
// 2 gives screenshots that are sharp enough to share.
const scale = Number(process.env.ANONIMISEREN_SCREENSHOT_SCALE || 1);
const port = 4531, origin = `http://127.0.0.1:${port}`;

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const demo = createDemo({ origin, serviceUrl, overrides: { ANONIMISEREN_LLM_ENABLED: 'true' } });
  const server = demo.app.listen(port, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
  const problems = [], missing = new Set();
  const open = async (options, url = '/anonimiseren/') => {
    const context = await browser.newContext({ deviceScaleFactor: scale, acceptDownloads: true, ...options });
    const page = await context.newPage();
    page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text()); });
    page.on('response', response => { if (response.status() >= 400 && response.status() !== 409) missing.add(new URL(response.url()).pathname); });
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
    await page.goto(origin + url);
    return page;
  };
  const shot = (page, name, fullPage = false) => page.screenshot({ path: path.join(out, name), fullPage });
  const top = page => page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('*').forEach(node => { if (node.scrollTop) node.scrollTop = 0; }); });
  const save = async (page, selector, name) => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click(selector)]);
    const target = path.join(out, name); await download.saveAs(target);
    return { name: download.suggestedFilename(), target };
  };
  try {
    // Desktop: empty state, upload, proposals from the local rules and the model.
    const page = await open({ viewport: { width: 1440, height: 900 } });
    await page.waitForSelector('#choose:not([disabled])');
    await shot(page, '1-start.png');
    await page.setInputFiles('#file', sample);
    await page.waitForSelector('#review:not([hidden])', { timeout: 60000 });
    await page.waitForSelector('.sheet img');
    await page.waitForTimeout(500);
    const proposals = await page.locator('.finding').count();
    assert.ok(proposals >= 15, `proposals for the sample document (${proposals})`);
    assert.ok(await page.locator('.box[data-status="voorstel"]').count() > 0, 'proposals are marked on the page');
    await shot(page, '2-voorstellen-beoordelen.png');

    // Nothing leaves the app while a proposal is still open.
    await page.click('#download');
    await page.waitForFunction(() => document.getElementById('error').textContent.trim().length > 0);
    assert.match(await page.textContent('#error'), /voorstel/i);
    await shot(page, '3-export-geweigerd-met-open-voorstellen.png');

    // One decision, the same text elsewhere, a drawn bar and a search.
    await page.click('.finding [data-set="lakken"]');
    await page.waitForFunction(() => Number(document.getElementById('count-lakken').textContent) >= 1);
    const sheet = await (await page.$('.sheet')).boundingBox();
    await page.mouse.move(sheet.x + sheet.width * 0.12, sheet.y + sheet.height * 0.42);
    await page.mouse.down();
    await page.mouse.move(sheet.x + sheet.width * 0.45, sheet.y + sheet.height * 0.46, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => Number(document.getElementById('count-lakken').textContent) >= 2);
    await page.fill('#search-text', 'Vergunningen');
    await page.click('#search-run');
    await page.waitForFunction(() => /keer/.test(document.getElementById('search-result').textContent));
    await top(page);
    await shot(page, '4-zelf-lakken-en-zoeken.png');

    // Decide the rest in one step, with a confirmation.
    await page.click('#accept-all');
    await page.waitForSelector('#confirm-dialog[open]');
    await shot(page, '5-bevestigen.png');
    await page.click('#confirm-ok');
    await page.waitForFunction(() => document.getElementById('count-voorstel').textContent.trim() === '0');
    await top(page);
    await shot(page, '6-alles-beoordeeld.png');

    // Export: the PDF holds no redacted text, the lists are CSV.
    const pdf = await save(page, '#download', 'gelakt.pdf');
    assert.match(pdf.name, /gelakt.*\.pdf$/i);
    const bytes = fs.readFileSync(pdf.target);
    assert.equal(bytes.subarray(0, 5).toString('latin1'), '%PDF-');
    for (const secret of ['111222333', 'NL91 ABNA', '06-12345678']) assert.ok(!bytes.includes(secret), `${secret} is not in the output`);
    const justification = await save(page, '#download-list', 'verantwoording.csv');
    assert.match(justification.name, /\.csv$/);
    assert.match(fs.readFileSync(justification.target, 'utf8'), /art\. 5\.1 lid 2 onder e Woo/);
    const inventory = await save(page, '#inventory', 'inventarislijst.csv');
    assert.match(inventory.name, /\.csv$/);
    // Nothing of the document is kept in browser storage.
    const storage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    assert.ok(!/Verbeek|Linden|111222333/.test(storage), 'no document text in browser storage');

    // Dark theme.
    await page.click('#theme');
    await top(page);
    await shot(page, '7-donker.png');
    await page.close();

    // Phone.
    const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.waitForSelector('#choose:not([disabled])');
    await shot(phone, '8-mobiel-start.png');
    await phone.close();

    // Admin page: service status, a changed setting applies without a restart.
    const admin = await open({ viewport: { width: 1440, height: 900 } }, '/admin/anonimiseren-editor');
    await admin.waitForSelector('#f-retentionDays');
    await shot(admin, '9-beheer.png', true);
    await admin.fill('#f-retentionDays', '7');
    await admin.click('#save'); await admin.waitForSelector('.toast.ok');
    assert.equal(demo.settings.current().retentionDays, 7);
    await admin.close();

    assert.deepEqual(problems, [], 'no console errors (the page runs under its Content-Security-Policy)');
    // The demo has no handleiding backend; nothing else may be missing.
    assert.deepEqual([...missing].filter(name => name !== '/govchat-api/manual/config'), []);
    console.log(`Anonimiseren smoke OK. Screenshots: ${out}`);
  } finally {
    await browser.close(); server.closeAllConnections(); server.close(); demo.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
