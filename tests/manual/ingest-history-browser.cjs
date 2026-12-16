"use strict";
// Run only inside a disposable container, using synthetic fixture state in /tmp.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startFixture } = require('./admin-navigation-fixture.cjs');
const jobs = require('./ingest-history-fixture.json');

(async () => {
  const fixture = await startFixture({ jobs });
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const base of fixture.bases) {
      const context = await browser.newContext();
      try {
        const page = await context.newPage(), errors = [], escaped = [], external = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('request', request => {
          const url = new URL(request.url());
          if (url.origin !== new URL(base).origin) external.push(request.url());
          else if (url.pathname !== '/favicon.ico' && !request.url().startsWith(base + '/')) escaped.push(url.pathname);
        });
        await page.goto(base + '/ingest-history');
        assert.equal(page.url(), base + '/login');
        await page.locator('input[name="password"]').fill('invalid-fixture-password');
        await page.locator('button[type="submit"]').click();
        await page.getByText('Onjuist wachtwoord. Probeer het opnieuw.').waitFor();
        await page.locator('input[name="password"]').fill(fixture.password);
        await page.locator('button[type="submit"]').click();
        await page.waitForURL(base + '/dashboard');
        const cookie = (await context.cookies()).find(c => c.name === 'session');
        assert(cookie && cookie.httpOnly && cookie.sameSite === 'Strict');
        await page.getByRole('navigation', { name: 'Beheer' }).getByRole('link', { name: 'Ingesthistorie', exact: true }).click();
        await page.waitForURL(base + '/ingest-history');
        await page.locator('#message').filter({ hasText: /Sessiehistorie/ }).waitFor();
        const rows = page.locator('#rows tr');
        assert.equal(await rows.count(), 7);
        assert.match(await rows.nth(0).innerText(), /inventarisatie \/ bronscan/);
        assert.match(await rows.nth(0).innerText(), /Terminale paginatie: nee/);
        assert.match(await rows.nth(0).innerText(), /page_budget/);
        assert.match(await rows.nth(1).innerText(), /Gemeten sessie: afgerond met fouten/);
        assert.match(await rows.nth(1).innerText(), /Taakuitkomsten: 6/);
        assert.match(await rows.nth(1).innerText(), /Pogingen: 7 \/ retries: 3/);
        const pdfWork = await rows.nth(1).locator('td').nth(5).innerText();
        for (const text of ['PDF-pagina’s in onderzochte documenten: 200',
          'Nieuw geëxtraheerde pagina’s: 10 / cachehergebruik: 150',
          'Pagina-pogingen: 12 / fouten: 2', 'Onderbroken batches: 1',
          'Geverifieerde pagina’s zonder herkenbare tekst: 3']) assert.ok(pdfWork.includes(text), text);
        assert.match(await rows.nth(1).innerText(), /dead_letter: 4/);
        assert.match(await rows.nth(2).innerText(), /opgesomd 5/);
        assert.match(await rows.nth(2).innerText(), /Bevestigde writes: 2/);
        assert.match(await rows.nth(2).innerText(), /uitgeschakeld \(buiten scope\)/);
        assert.match(await rows.nth(2).innerText(), /Scope compleet: ja/);
        assert.match(await rows.nth(2).innerText(), /Corpus: onbekend/);
        assert.match(await rows.nth(3).innerText(), /Einde: onbekend/);
        assert.match(await rows.nth(3).innerText(), /Duur: onbekend/);
        assert.match(await rows.nth(3).innerText(), /Stage-fouten: 1/);
        assert.match(await rows.nth(4).innerText(), /Start: onbekend/);
        assert.match(await rows.nth(4).innerText(), /Bevestigde writes: onbekend/);
        assert.match(await rows.nth(4).innerText(), /Scope compleet: onbekend/);
        assert.match(await rows.nth(4).innerText(), /Gemeten sessie: onbekend \(legacy status is geen meting\)/);
        // Assert visible cells, not hidden JSON details or API-only measurements.
        for (const index of [2, 3, 4]) {
          const work = await rows.nth(index).locator('td').nth(5).innerText();
          for (const label of ['Logische taakpogingen', 'Voltooide taakpogingen', 'Mislukte taakpogingen', 'Onafgeronde taakpogingen', 'Delivery-retries (geen werkpogingen)'])
            assert.ok(work.includes(label + ': onbekend'), 'unmeasured attempts stay unknown');
        }
        const measured = rows.nth(5).locator('td').nth(5);
        assert.equal(await measured.isVisible(), true);
        for (const text of ['Bevestigde writes: 4', 'Artikelen: 3 / bijlagen: 1', 'Logische taakpogingen: 6', 'Voltooide taakpogingen: 3', 'Mislukte taakpogingen: 2', 'Onafgeronde taakpogingen: 1', 'Delivery-retries (geen werkpogingen): 4', 'Stage-fouten: 5'])
          assert.ok((await measured.innerText()).includes(text), text);
        assert.equal(await rows.nth(5).locator('td').nth(4).innerText(), 'onbekend / onbekend / onbekend', 'writes are not mutation counts');
        const zero = await rows.nth(6).locator('td').nth(5).innerText();
        for (const text of ['Bevestigde writes: 0', 'Logische taakpogingen: 1', 'Voltooide taakpogingen: 1', 'Mislukte taakpogingen: 0', 'Onafgeronde taakpogingen: 0', 'Delivery-retries (geen werkpogingen): 0'])
          assert.ok(zero.includes(text), 'measured zero is not unknown: ' + text);
        assert.match(await page.locator('details.explain p').nth(0).textContent(), /herhaalde eventleveringen, geen nieuwe werkpogingen/);
        for (const index of [1, 2, 3]) await rows.nth(index).locator('summary').click();
        assert.match(await rows.nth(1).innerText(), /rate_limited/);
        assert.match(await rows.nth(3).innerText(), /attachment_extract/);
        assert.ok(!(await page.content()).includes('UNSAFE_HISTORY'));
        assert.equal(await rows.locator('img,script').count(), 0);
        const refreshed = page.waitForResponse(r => r.url().includes('/api/ingest-history'));
        await page.getByRole('button', { name: 'Vernieuwen', exact: true }).click();
        assert.equal((await refreshed).status(), 200);
        await page.route('**/api/ingest-history?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: 'UNSAFE_HISTORY invalid JSON' }));
        await page.getByRole('button', { name: 'Vernieuwen', exact: true }).click();
        await page.locator('#message').filter({ hasText: /Historie niet beschikbaar/ }).waitFor();
        assert.ok(!(await page.content()).includes('UNSAFE_HISTORY'), 'parse exceptions never render upstream content');
        await page.unroute('**/api/ingest-history?*');
        for (const route of ['dashboard', 'help-editor', 'apps-editor', 'crawler-editor', 'orchestrator-editor', 'beleidskompas-editor', 'ingest-history']) {
          const response = await page.goto(base + '/' + route + '/', { waitUntil: 'networkidle' });
          assert.equal(response.status(), 200);
          assert.equal(page.url(), base + '/' + route);
          for (const href of await page.locator('a[href]').evaluateAll(links => links.map(link => link.href)))
            if (new URL(href).origin === new URL(base).origin) assert(href.startsWith(base + '/'));
        }
        await page.getByRole('link', { name: 'Uitloggen', exact: true }).click();
        await page.waitForURL(base + '/login');
        await page.goto(base + '/ingest-history');
        assert.equal(page.url(), base + '/login');
        assert.deepEqual(errors, []);
        assert.deepEqual(escaped, []);
        assert.deepEqual(external, []);
        console.log('PASS synthetic truthful history rendering, sanitization, login/nav/logout: ' + (new URL(base).pathname || '/'));
      } finally { await context.close(); }
    }
  } finally { if (browser) await browser.close(); await fixture.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
