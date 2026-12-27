'use strict';
/**
 * Browsertest op de draaiende teststack, met Playwright en Chromium: wat een
 * gebruiker na het inloggen ziet. Controleert het inloggen via het formulier,
 * het startscherm, de rondleiding vanuit het accountmenu en de bestandskaart
 * van een Word-document dat de assistent (het nepmodel) heeft gemaakt, en de
 * voorgestelde feedback onder een antwoord dat de gebruiker verbeterde.
 * Elke stap levert een schermafbeelding op in de rapportmap.
 */
const fs = require('node:fs');
const path = require('node:path');

// Adressen waarvan elk antwoord 200 of 304 moet zijn: de overlay, de app-pagina's en de bestanden.
const WATCHED = /^\/(?:govchat-overlay\/|start\/|anonimiseren\/|alt-teksten\/|vergelijken\/|vertaler\/|versimpelaar\/|transcriptie\/|beleidskompas\/|govchat-api\/office\/files\/)/;

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    throw new Error('Playwright ontbreekt. Draai eerst: npm ci --prefix tests/e2e && npx --prefix tests/e2e playwright install chromium');
  }
}

async function runBrowser({ baseUrl, email, password, outputDir, officeConversation, feedbackConversation }) {
  const { chromium } = loadPlaywright();
  const shots = path.join(outputDir, 'browser');
  fs.mkdirSync(shots, { recursive: true, mode: 0o700 });
  const checks = [];
  const failedResponses = [];
  const pageErrors = [];
  const otherFailures = [];
  const consoleErrors = [];
  const browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: baseUrl, viewport: { width: 1280, height: 800 }, locale: 'nl-NL' });
  const page = await context.newPage();
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === new URL(baseUrl).origin && WATCHED.test(url.pathname) && ![200, 204, 206, 304].includes(response.status())) {
      failedResponses.push(`${url.pathname} → ${response.status()}`);
    } else if (response.status() >= 400) {
      otherFailures.push(`${url.pathname} → ${response.status()}`);
    }
  });
  page.on('requestfailed', (request) => otherFailures.push(`${new URL(request.url()).pathname} → ${request.failure() ? request.failure().errorText : 'mislukt'}`));
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 200)); });
  page.on('pageerror', (error) => pageErrors.push(String(error.message).slice(0, 200)));

  let shotIndex = 0;
  const shot = async (name) => {
    shotIndex += 1;
    await page.screenshot({ path: path.join(shots, `${String(shotIndex).padStart(2, '0')}-${name}.png`) }).catch(() => {});
  };
  const step = async (name, fn) => {
    try {
      const detail = await fn();
      checks.push({ check: name, ok: true, detail: detail || '' });
      return true;
    } catch (error) {
      // Waar de pagina stond en welke velden er waren: de schermafbeelding zit in het artefact,
      // maar dit staat ook in het verslag zelf.
      const where = await page.evaluate(() => ({
        path: location.pathname,
        inputs: [...document.querySelectorAll('input,textarea')].slice(0, 8).map((el) => `${el.tagName.toLowerCase()}#${el.id || '-'}[${el.name || el.type}]`),
        buttons: [...document.querySelectorAll('button')].slice(0, 8).map((el) => (el.getAttribute('data-testid') || el.textContent || '').trim().slice(0, 30)),
        body: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 120),
        root: document.getElementById('root') ? document.getElementById('root').childElementCount : -1,
      })).catch(() => null);
      const context = where ? ` (pagina ${where.path}; velden ${where.inputs.join(', ') || 'geen'}; knoppen ${where.buttons.join(', ') || 'geen'}; #root-kinderen ${where.root}; tekst "${where.body}"`
        + `; mislukte verzoeken ${[...new Set(otherFailures)].slice(0, 6).join(', ') || 'geen'}; consolefouten ${[...new Set(consoleErrors)].slice(0, 3).join(' / ') || 'geen'})` : '';
      checks.push({ check: name, ok: false, detail: `${String(error.message).split('\n')[0].slice(0, 300)}${context}` });
      await shot(`mislukt-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`);
      return false;
    }
  };

  try {
    const loggedIn = await step('inloggen via het formulier', async () => {
      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.locator('input[name="email"], #email').first().fill(email);
      await page.locator('input[name="password"], #password').first().fill(password);
      await shot('inlogscherm');
      await page.locator('button[type="submit"]').first().click();
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30000 });
    });

    if (loggedIn) {
      await step('startscherm na het inloggen', async () => {
        await page.waitForURL((url) => url.pathname === '/start/', { timeout: 30000 });
        await page.locator('#gc-landing-title').waitFor({ state: 'visible', timeout: 30000 });
        await shot('startscherm');
        return await page.locator('#gc-landing-title').innerText();
      });

      await step('overlay actief in de chat', async () => {
        await page.goto('/c/new', { waitUntil: 'domcontentloaded' });
        await page.locator('[data-testid="nav-user"]').waitFor({ state: 'visible', timeout: 60000 });
        await page.waitForFunction(() => window.__govchatOverlayInitialized === true, null, { timeout: 30000 });
        await shot('chat');
      });

      await step('rondleiding vanuit het accountmenu', async () => {
        // Bij de eerste keer start de rondleiding na een korte wachttijd vanzelf. Wacht daarop
        // en sluit hem, zodat hij de klik op het accountmenu niet onderschept.
        const automatic = page.locator('#gc-tour');
        const started = await automatic.waitFor({ state: 'attached', timeout: 8000 }).then(() => true, () => false);
        if (started) {
          await shot('rondleiding-automatisch');
          await page.keyboard.press('Escape');
          await automatic.waitFor({ state: 'detached', timeout: 10000 });
        }
        await page.locator('[data-testid="nav-user"]').click();
        const item = page.locator('#gc-tour-menu-item');
        await item.waitFor({ state: 'visible', timeout: 15000 });
        await shot('accountmenu');
        await item.click();
        await page.locator('#gc-tour-dialog').waitFor({ state: 'visible', timeout: 15000 });
        await shot('rondleiding');
        const title = await page.locator('#gc-tour-title').innerText();
        await page.keyboard.press('Escape');
        return `${title}${started ? ' (startte ook vanzelf)' : ''}`;
      });

      if (officeConversation) {
        await step('bestandskaart van een gemaakt Word-document', async () => {
          await page.goto(`/c/${officeConversation}`, { waitUntil: 'domcontentloaded' });
          const link = page.locator('a[href^="/govchat-api/office/files/"]').first();
          await link.waitFor({ state: 'visible', timeout: 60000 });
          await shot('bestandskaart');
          const href = await link.getAttribute('href');
          const download = await page.request.get(href);
          if (download.status() !== 200) throw new Error(`downloaden gaf ${download.status()}`);
          const bytes = await download.body();
          if (bytes.subarray(0, 2).toString() !== 'PK') throw new Error('download is geen Office-bestand');
          await link.click();
          await page.locator('#gc-file-preview').waitFor({ state: 'visible', timeout: 15000 });
          const preview = await page.request.get(`${href.split('?')[0]}?view=preview`);
          if (preview.status() !== 200) throw new Error(`voorbeeld gaf ${preview.status()}`);
          await page.waitForTimeout(1500);
          await shot('voorbeeld');
          return `${bytes.length} bytes`;
        });
      }

      if (feedbackConversation) {
        await step('feedbacksuggestie verschijnt en wordt pas na een klik verzonden', async () => {
          const sent = [];
          const watch = (request) => { if (request.method() === 'PUT' && /\/api\/messages\/[^/]+\/[^/]+\/feedback$/.test(new URL(request.url()).pathname)) sent.push(request); };
          page.on('request', watch);
          try {
            await page.goto(`/c/${feedbackConversation}`, { waitUntil: 'domcontentloaded' });
            const card = page.locator('section[data-gc-feedback-suggestion]');
            await card.waitFor({ state: 'visible', timeout: 60000 });
            await card.scrollIntoViewIfNeeded();
            await page.waitForTimeout(2000);
            await shot('feedbacksuggestie');
            if (sent.length) throw new Error('er is feedback verzonden zonder klik');
            const messageId = await card.getAttribute('data-gc-feedback-suggestion');
            const answer = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().includes(`/${messageId}/feedback`), { timeout: 30000 });
            await card.getByRole('button', { name: 'Feedback verzenden' }).click();
            const response = await answer;
            if (response.status() !== 200) throw new Error(`verzenden gaf ${response.status()}`);
            const stored = await response.json();
            if (stored?.feedback?.rating !== 'thumbsDown' || !stored.feedback.text) throw new Error('LibreChat bewaarde geen duim omlaag met toelichting');
            await card.getByText('Bedankt, je feedback is verzonden.').waitFor({ timeout: 10000 });
            await shot('feedbacksuggestie-verzonden');
            if (sent.length !== 1) throw new Error(`${sent.length} verzoeken in plaats van één`);
            return `${stored.feedback.tag}`;
          } finally { page.off('request', watch); }
        });
      }
    }
  } finally {
    checks.push({ check: 'overlay, app-pagina\'s en bestanden zonder foutstatus', ok: !failedResponses.length, detail: [...new Set(failedResponses)].slice(0, 15).join('; ') });
    checks.push({ check: 'geen JavaScript-fouten op de pagina (ter informatie)', ok: true, detail: [...new Set(pageErrors)].slice(0, 5).join('; ') });
    await browser.close();
  }
  return checks;
}

module.exports = { WATCHED, loadPlaywright, runBrowser };
