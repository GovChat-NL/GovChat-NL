'use strict';
// Browsercontrole voor Feedback en ideeën (docs/feedback-en-ideeen.md): een nagebootste
// chatpagina en app-pagina met de echte overlaymodules, en de echte routes, opslag en
// beheerpagina van GovChat Admin in dit proces. LibreChat is vervangen door een nep-sessie.
// Controleert de knop in de chat, de regel in het appmenu, versturen met en zonder
// toestemming voor contact, de foutmelding bij een te kort bericht, de beheerpagina en
// dat er niets te zien is als het uit staat. Alle teksten en personen zijn verzonnen.
// Gebruik: NODE_PATH=services/admin-overlay/admin/node_modules node tests/overlay/feedback-form-browser.cjs [--shots <map>]
// Vereist Playwright met Chromium; geen account, netwerk of omgeving nodig.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');

const root = path.resolve(__dirname, '../..');
const admin = path.join(root, 'services/admin-overlay/admin');
const { createFeedbackFormSettings } = require(path.join(admin, 'lib/feedback-form-settings'));
const { createFeedbackFormStore } = require(path.join(admin, 'lib/feedback-form-store'));
const { registerFeedbackFormRoutes } = require(path.join(admin, 'lib/feedback-form-routes'));
const { applyAdminShell } = require(path.join(admin, 'lib/admin-shell'));

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-feedback-browser-'));
const CHAT = '/c/6f1c2a40-0000-4000-8000-000000000471';
const STYLE = `
  html,body,#root{margin:0;height:100%;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#fff;color:#212121}
  html.dark,html.dark body,html.dark #root{background:#212121;color:#ececec}
  .app{display:flex;height:100%}.side{width:260px;background:#f7f7f8;border-right:1px solid #e5e5e5;padding:16px;box-sizing:border-box;font-size:14px;color:#555}
  html.dark .side{background:#171717;border-color:#2f2f2f;color:#aaa}
  main{flex:1;min-width:0;display:flex;flex-direction:column}header{height:52px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 16px;font-weight:600;border-bottom:1px solid #eee}
  html.dark header{border-color:#2f2f2f}.left{display:flex;align-items:center;gap:8px}.thread{flex:1;overflow:auto;padding:24px 16px}
  .turn{max-width:760px;margin:0 auto 24px;line-height:1.65}.user{background:#f4f4f4;border-radius:18px;padding:10px 16px;width:fit-content;margin-left:auto}html.dark .user{background:#2f2f2f}
  .inputbar{max-width:760px;width:calc(100% - 32px);margin:0 auto 20px;box-sizing:border-box}textarea[data-testid]{width:100%;box-sizing:border-box;border:1px solid #d9d9e3;border-radius:16px;padding:14px;font:inherit;resize:none}
  html.dark textarea[data-testid]{background:#2f2f2f;border-color:#444;color:#ececec}@media(max-width:700px){.side{display:none}}`;
const CHAT_HTML = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GovChat-NL</title><style>${STYLE}</style></head>
<body><div id="root"><div class="app"><nav class="side">Vandaag<br><br>Brief over afvalinzameling</nav><main>
<header><div class="left"><button data-testid="header-open-sidebar-button" aria-label="Zijbalk openen" type="button">☰</button><span>GovChat-NL</span></div></header>
<div class="thread"><div class="turn"><div class="user">Schrijf een korte brief aan bewoners over de nieuwe afvalinzameling.</div></div>
<div class="turn"><strong>Assistent</strong><p>Beste bewoner, vanaf 1 maart halen we het restafval om de week op. In deze brief leest u wat er voor u verandert.</p></div></div>
<div class="inputbar"><textarea data-testid="text-input" rows="2" aria-label="Bericht" placeholder="Stel een vraag"></textarea></div></main></div></div>
<script type="module">import { initializeFeedbackForm } from "/govchat-overlay/src/shared/feedback-form.js"; initializeFeedbackForm();</script></body></html>`;
const APP_HTML = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vertaler</title>
<link rel="stylesheet" href="/govchat-overlay/src/launcher.css"><style>${STYLE} header nav{display:flex;gap:8px}</style>
<script type="module" src="/govchat-overlay/src/overlay.js?minimal=1&amp;mount=vertaler"></script></head>
<body><div id="root"><main><header><span>Vertaler</span><nav aria-label="Appnavigatie"><span data-govchat-launcher-mount="vertaler"></span></nav></header>
<div class="thread"><div class="turn"><h1>Vertaler</h1><p>Plak een tekst en kies een taal.</p></div></div></main></div></body></html>`;

// Eén keer gelezen bij het starten; de routes hieronder lezen geen bestanden per verzoek.
const APPS_JSON = fs.readFileSync(path.join(root, 'overlay/defaults/apps.json'), 'utf8');
const ADMIN_PAGE = applyAdminShell(fs.readFileSync(path.join(admin, 'views/feedback.html'), 'utf8'), 'feedback.html', { version: 'test', account: { name: 'Bram Beheerder', roles: ['Volledig beheer'] } });

async function start({ enabled = true } = {}) {
  const publishDir = tmp();
  const settings = createFeedbackFormSettings({ dataDir: tmp(), publishDir, env: { GOVCHAT_FEEDBACK_FORM_ENABLED: String(enabled), GOVCHAT_FEEDBACK_FORM_INTRO: 'Een storing meld je bij de servicedesk; dat gaat sneller.' } });
  const store = createFeedbackFormStore({ dataDir: tmp() });
  settings.publish();
  const app = express();
  app.use(express.json());
  app.get(/^\/c\//, (req, res) => res.type('html').send(CHAT_HTML));
  app.get('/vertaler/', (req, res) => res.type('html').send(APP_HTML));
  app.use('/govchat-overlay/src', express.static(path.join(root, 'overlay/src')));
  app.get('/govchat-overlay/apps.json', (req, res) => res.type('json').send(APPS_JSON));
  app.use('/govchat-overlay', express.static(publishDir));
  app.post('/api/auth/refresh', (req, res) => res.json({ token: 'nep-sessie' }));
  // nginx zet /govchat-api/ om naar /api/ van GovChat Admin.
  app.use((req, res, next) => { if (req.url.startsWith('/govchat-api/')) req.url = req.url.replace('/govchat-api/', '/api/'); next(); });
  app.use('/admin-assets', express.static(path.join(admin, 'views/admin-assets')));
  registerFeedbackFormRoutes(app, {
    store, settings,
    requireUser: (req, res, next) => {
      if (req.get('authorization') !== 'Bearer nep-sessie') return res.status(401).json({ ok: false, error: { code: 'UNAUTHORIZED' } });
      req.librechatUser = { id: 'user-anna', name: 'Anna Voorbeeld', email: 'anna@example.org' };
      next();
    },
    requireAdmin: (req, res, next) => next(), isAuthenticated: () => true,
    sendView: res => res.type('html').send(ADMIN_PAGE),
  });
  app.use((req, res) => res.status(404).json({ ok: false }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, store, settings, close: () => new Promise(resolve => server.close(resolve)) };
}

async function main() {
  const shotsIndex = process.argv.indexOf('--shots');
  const shots = shotsIndex > 0 ? path.resolve(process.argv[shotsIndex + 1]) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const scale = shots ? 2 : 1;
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name) }); };
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const site = await start();
  const open = async (route, options = {}) => {
    const context = await browser.newContext({ viewport: options.viewport || { width: 1280, height: 860 }, deviceScaleFactor: scale, colorScheme: options.dark ? 'dark' : 'light' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto((options.site || site).origin + route);
    if (options.dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
    return { context, page, errors };
  };
  try {
    // 1. De chat: knop in de kopregel, formulier, foutmelding en versturen zonder naam.
    const chat = await open(CHAT);
    const button = chat.page.locator('#gc-feedback-btn');
    await button.waitFor({ timeout: 8000 });
    assert.equal(await button.getAttribute('aria-label'), 'Feedback en ideeën');
    await shot(chat.page, '1-knop-in-de-chat.png');
    await button.click();
    const dialog = chat.page.locator('dialog#gc-feedback-dialog[open]');
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('heading', { name: 'Feedback en ideeën' }).count(), 1);
    assert.equal(await dialog.locator('input[name="type"]').count(), 4);
    assert.equal(await dialog.locator('input[name="type"]:checked').getAttribute('value'), 'idee');
    assert.equal(await dialog.locator('#gc-feedback-part').inputValue(), 'chat', 'het onderdeel volgt de pagina');
    assert.match(await dialog.locator('.gc-feedback-form__intro').textContent(), /servicedesk/);
    await dialog.getByRole('button', { name: 'Versturen' }).click();
    assert.match(await dialog.getByRole('alert').textContent(), /minstens 10 tekens/);
    assert.equal(site.store.list().length, 0, 'een te kort bericht wordt niet verstuurd');
    await dialog.locator('#gc-feedback-text').fill('Een app die een vergaderverslag omzet in een actielijst met eigenaar en datum. Dat scheelt ons team elke week een uur.');
    await dialog.locator('#gc-feedback-part').selectOption('algemeen');
    await shot(chat.page, '2-formulier.png');
    await dialog.getByRole('button', { name: 'Versturen' }).click();
    await dialog.getByText('Bedankt, je bericht is verstuurd.').waitFor();
    assert.match(await dialog.textContent(), /zonder naam is verstuurd/);
    await shot(chat.page, '3-verstuurd.png');
    await dialog.getByRole('button', { name: 'Sluiten' }).first().click();
    await chat.page.locator('#gc-feedback-dialog').waitFor({ state: 'detached' });
    assert.equal(await chat.page.evaluate(() => document.activeElement?.id), 'gc-feedback-btn', 'de focus gaat terug naar de knop');
    assert.deepEqual(site.store.list().map(entry => [entry.type, entry.part, entry.contact]), [['idee', 'algemeen', null]]);

    // 2. Met toestemming voor contact, en sluiten met Escape.
    await button.click();
    await dialog.waitFor();
    await dialog.getByText('Er werkt iets niet goed').click();
    await dialog.locator('#gc-feedback-text').fill('De vertaling van een lange brief stopt halverwege, zonder melding.');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Versturen' }).click();
    await dialog.getByText('Bedankt, je bericht is verstuurd.').waitFor();
    assert.match(await dialog.textContent(), /nemen contact met je op/);
    await chat.page.keyboard.press('Escape');
    await chat.page.locator('#gc-feedback-dialog').waitFor({ state: 'detached' });
    assert.deepEqual(site.store.list()[0].contact, { name: 'Anna Voorbeeld', email: 'anna@example.org' });
    assert.deepEqual(chat.errors, []);
    await chat.context.close();

    // 3. Een app: geen knop in de kopregel, wel een regel in het appmenu die het formulier op "idee" opent.
    const app = await open('/vertaler/');
    await app.page.locator('#gc-launcher-btn').click({ timeout: 8000 });
    const line = app.page.locator('#gc-app-feedback');
    await line.waitFor();
    assert.match(await line.textContent(), /Mis je een app\? Deel je idee/);
    assert.equal(await app.page.locator('#gc-feedback-btn').count(), 0);
    await shot(app.page, '4-appmenu.png');
    await line.click();
    const appDialog = app.page.locator('dialog#gc-feedback-dialog[open]');
    await appDialog.waitFor();
    assert.equal(await app.page.locator('#gc-app-backdrop').count(), 0, 'het appmenu is dicht');
    assert.equal(await appDialog.locator('input[name="type"]:checked').getAttribute('value'), 'idee');
    assert.equal(await appDialog.locator('#gc-feedback-part').inputValue(), 'vertaler');
    await app.context.close();

    // 4. De beheerpagina: lijst, filter, status met notitie, en verwijderen.
    const panel = await open('/feedback', { viewport: { width: 1280, height: 1250 } });
    await panel.page.locator('.entry').first().waitFor({ timeout: 8000 });
    assert.equal(await panel.page.locator('.entry').count(), 2);
    assert.match(await panel.page.locator('.entry').first().textContent(), /Contact opnemen mag: Anna Voorbeeld/);
    assert.match(await panel.page.locator('.entry').nth(1).textContent(), /Zonder naam ingestuurd/);
    const first = panel.page.locator('.entry').first();
    await first.locator('select').selectOption('opgepakt');
    await first.locator('textarea').fill('Doorgezet naar de leverancier van de Vertaler.');
    await first.getByRole('button', { name: /opslaan/i }).click();
    await panel.page.locator('.entry .pill.opgepakt').waitFor();
    assert.deepEqual([site.store.list()[0].status, site.store.list()[0].note], ['opgepakt', 'Doorgezet naar de leverancier van de Vertaler.']);
    await panel.page.locator('#f-enabled').waitFor();
    await shot(panel.page, '5-beheerpagina.png');
    await panel.page.locator('#filter-type').selectOption('idee');
    await panel.page.getByText('1 bericht met dit filter.').waitFor();
    assert.match(await panel.page.locator('#export').getAttribute('href'), /export\.csv\?type=idee$/);
    panel.page.once('dialog', confirm => confirm.accept());
    await panel.page.locator('.entry').first().getByRole('button', { name: /verwijderen/i }).click();
    await panel.page.getByText('Geen berichten met dit filter.').waitFor();
    assert.equal(site.store.list().length, 1);
    assert.deepEqual(panel.errors, []);
    await panel.context.close();

    // 5. Staat het uit: geen knop, geen regel in het appmenu, en de server weigert.
    const off = await start({ enabled: false });
    try {
      const quiet = await open(CHAT, { site: off });
      await quiet.page.waitForTimeout(1200);
      assert.equal(await quiet.page.locator('#gc-feedback-btn').count(), 0);
      await quiet.context.close();
      const menu = await open('/vertaler/', { site: off });
      await menu.page.locator('#gc-launcher-btn').click({ timeout: 8000 });
      await menu.page.locator('#gc-app-backdrop[open]').waitFor();
      assert.equal(await menu.page.locator('#gc-app-feedback').count(), 0);
      await menu.context.close();
      const refused = await fetch(`${off.origin}/api/feedback`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nep-sessie' }, body: JSON.stringify({ type: 'idee', text: 'Een bericht dat niet aankomt.' }) });
      assert.equal(refused.status, 404);
    } finally { await off.close(); }

    if (shots) {
      for (const [name, options] of [['6-formulier-donker.png', { dark: true }], ['7-formulier-mobiel.png', { viewport: { width: 390, height: 844 } }]]) {
        const view = await open(CHAT, options);
        await view.page.locator('#gc-feedback-btn').click({ timeout: 8000 });
        await view.page.locator('dialog#gc-feedback-dialog[open]').waitFor();
        await view.page.locator('#gc-feedback-text').fill('Een app die een vergaderverslag omzet in een actielijst met eigenaar en datum.');
        await shot(view.page, name);
        await view.context.close();
      }
    }
    console.log('feedback en ideeën: browsercontrole geslaagd');
  } finally { await browser.close(); await site.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
