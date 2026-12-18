'use strict';
// Offline browser check for the tour for new users: a synthetic chat page with the
// native markers the tour points at, the real tour module and stylesheet, and fixtures
// for the published setting and the signed-in user.
// Usage: node tests/overlay/tour-browser.cjs
// Requires Playwright with Chromium; no account, network or deployment is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const ORIGIN = 'http://127.0.0.1:30098';
const FILES = ['tour.js', 'tour.css', 'tour-content.js', 'tour-features.js', 'app-access.js', 'librechat-api.js', 'learning-links.js'];
const HTML = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Voorbeeldchat</title>
<style>
  html,body{margin:0;height:100%;font-family:system-ui,sans-serif}.app{display:flex;height:100%}
  aside{width:300px;border-right:1px solid #ddd;padding:8px;box-sizing:border-box;display:flex;flex-direction:column;gap:8px}
  main{flex:1;display:flex;flex-direction:column}header{display:flex;gap:8px;padding:8px}header .space{flex:1}
  form{margin:auto 40px 40px;border:1px solid #ccc;border-radius:16px;padding:12px}textarea{width:100%;box-sizing:border-box}
  button,a.button{min-width:36px;height:36px}.account-settings-popover{position:fixed;left:8px;bottom:50px;border:1px solid #ccc;background:#fff;padding:6px;width:220px}
  .select-item{padding:6px;cursor:pointer}@media(max-width:700px){aside{display:none}}
</style></head><body><div id="root"><div class="app">
<aside><a class="button" data-testid="new-chat-button" href="/c/new" aria-label="Nieuwe chat">+</a>
  <div role="region" aria-label="Chatgeschiedenis" style="flex:1"><button data-testid="chat-filter-menu">Filter</button><p>Gesprek over een verzonnen onderwerp</p></div>
  <button data-testid="nav-user" id="nav-user" aria-label="Accountinstellingen">TG</button></aside>
<main><header><button data-testid="model-selector-button">Luna</button><span class="space"></span>
  <button id="gc-header-manual-btn" aria-label="Open handleiding">H</button><button id="gc-launcher-btn" aria-label="Apps openen" hidden>A</button></header>
  <form><textarea id="prompt-textarea" data-testid="text-input" rows="2"></textarea><button type="button" id="attach-file-button">B</button></form></main>
</div></div>
<script type="module" src="/govchat-overlay/src/shared/tour-entry.js"></script></body></html>`;
// What overlay.js does once the chat is active, plus a stand-in for the native account menu.
const ENTRY = `import { initializeTour, scheduleTourAuto, suspendTour, isTourActive } from "./tour.js";
window.__tour = { suspendTour, isTourActive };
document.getElementById('nav-user').addEventListener('click', () => {
  if (document.querySelector('.account-settings-popover')) return;
  const menu = document.createElement('div');
  // LibreChat v0.8.8 marks the account menu with a class; v0.8.9 does not (?v089 in the address).
  if (!location.search.includes('v089')) menu.className = 'account-settings-popover';
  menu.setAttribute('role', 'menu');
  for (const [label, id] of [['Instellingen', 'nav-settings'], ['Uitloggen', '']]) {
    const item = document.createElement('div'); item.setAttribute('role', 'menuitem'); item.className = 'select-item text-sm'; item.tabIndex = -1;
    if (id) item.setAttribute('data-testid', id); item.textContent = label; menu.append(item);
  }
  menu.addEventListener('keydown', event => { if (event.key === 'Escape') menu.remove(); });
  document.body.append(menu);
});
window.__starts = await initializeTour();
if (window.__starts) scheduleTourAuto();
window.__ready = true;`;

function fulfill(route, options, requests) {
  const url = new URL(route.request().url());
  if (url.origin !== ORIGIN) return route.abort();
  requests.push(`${route.request().method()} ${url.pathname}`);
  const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (url.pathname === '/c/new') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: options.html || HTML });
  if (url.pathname === '/govchat-overlay/src/shared/tour-entry.js') return route.fulfill({ contentType: 'text/javascript', body: ENTRY });
  if (url.pathname.startsWith('/govchat-overlay/src/shared/')) {
    const name = path.basename(url.pathname);
    if (!FILES.includes(name)) return route.abort();
    return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: fs.readFileSync(path.join(root, 'overlay/src/shared', name), 'utf8') });
  }
  if (url.pathname === '/govchat-overlay/tour.json') return options.config ? json(200, options.config) : json(404, {});
  if (url.pathname === '/govchat-overlay/learning-links.json') return options.learning ? json(200, { version: 1, links: options.learning, source: 'admin' }) : json(404, {});
  // What is on at this installation (options.features): the files the admin panel publishes.
  const features = options.features || {};
  if (url.pathname === '/govchat-overlay/orchestrator-config.json') return features.tools ? json(200, { tools: features.tools }) : json(404, {});
  if (url.pathname === '/govchat-overlay/office-config.json') return features.office ? json(200, { schemaVersion: 1, ...features.office }) : json(404, {});
  if (url.pathname === '/govchat-overlay/apps.json') return features.apps ? json(200, { title: 'Apps', enabled: true, apps: features.apps.map(id => ({ id, name: id })) }) : json(404, {});
  if (url.pathname === '/govchat-overlay/app-access.json') return json(200, { restricted: features.restricted || [] });
  if (url.pathname === '/govchat-api/apps/access') return json(200, { restricted: features.restricted || [], allowed: features.allowed || [] });
  if (url.pathname === '/api/auth/refresh') return json(200, { token: 'synthetic-session' });
  if (url.pathname === '/api/user') return json(200, { id: options.user || 'user-1', name: 'Test Gebruiker', email: 'test@example.org' });
  // The admin service, when options.server is given: remembers progress per user and only adds to it.
  if (url.pathname === '/govchat-api/tour-progress' && options.server) {
    const user = options.user || 'user-1';
    const current = options.server[user] || { done: false, seen: [] };
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      options.server[user] = { done: current.done || body.done === true, seen: [...new Set([...current.seen, ...(body.seen || [])])].sort() };
    }
    return json(200, { version: 1, ...(options.server[user] || current) });
  }
  return json(404, {});
}

const config = (mode, quiz = true, whatsNew = true) => ({ version: 1, mode, quiz, whatsNew, sources: { mode: 'default', quiz: 'default', whatsNew: 'default' } });
const ALL_STEPS = ['account', 'apps', 'bijlage', 'gesprekken', 'handleiding', 'invoer', 'klaar', 'microfoon', 'model', 'nieuw', 'welkom'];
const shot = async (page, name) => {
  if (!process.env.TOUR_SCREENSHOTS) return;
  await page.locator('#gc-tour-dialog').evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(process.env.TOUR_SCREENSHOTS, name) });
};

async function main() {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const open = async (options, viewport = { width: 1280, height: 800 }) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: process.env.TOUR_SCREENSHOTS ? 2 : 1, colorScheme: options.dark ? 'dark' : 'light' });
    const requests = [], errors = [];
    await context.route('**/*', route => fulfill(route, options, requests));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(ORIGIN + '/c/new' + (options.query || ''));
    if (options.dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.waitForFunction(() => window.__ready === true);
    return { context, page, requests, errors };
  };
  const title = page => page.locator('#gc-tour-title').textContent();
  const next = page => page.locator('.gc-tour-primary').click();
  try {
    // First use: the tour starts by itself, walks past the visible parts and ends with the questions.
    const server = {};
    let { context, page, requests, errors } = await open({ config: config('first-use'), server });
    await page.locator('#gc-tour-dialog').waitFor();
    assert.equal(await title(page), 'Welkom bij Voorbeeldchat');
    assert.equal(await page.locator('#gc-tour-dialog').getAttribute('aria-modal'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'gc-tour-dialog');
    // No microphone on this page and the apps button is hidden: those steps are left out.
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'Stap 1 van 9');
    const seen = [];
    for (let index = 0; index < 8; index++) { await next(page); seen.push(await title(page)); }
    assert.deepEqual(seen, ['Stel hier je vraag', 'Bestanden toevoegen', 'Model kiezen', 'Nieuw gesprek', 'Eerdere gesprekken', 'Handleiding', 'Account en instellingen', 'Hoe komt de assistent aan een antwoord?']);
    // The page underneath cannot be used during the tour, and Tab stays inside the window.
    assert.equal(await page.evaluate(() => document.elementFromPoint(60, 30).closest('#gc-tour') !== null), true);
    for (let index = 0; index < 8; index++) { await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => !!document.activeElement.closest('#gc-tour-dialog')), true); }
    // A question only lets you go on after the right answer; a wrong one explains why.
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'Vraag 1 van 4');
    assert.equal(await page.locator('.gc-tour-primary').isDisabled(), true);
    await page.locator('.gc-tour-answer').nth(0).click();
    assert.match(await page.locator('.gc-tour-feedback').textContent(), /^Nee\./);
    assert.equal(await page.locator('.gc-tour-primary').isDisabled(), true);
    await page.locator('.gc-tour-answer').nth(1).click();
    assert.match(await page.locator('.gc-tour-feedback').textContent(), /^Klopt\./);
    await next(page);
    for (const right of [2, 0, 1]) { await page.locator('.gc-tour-answer').nth(right).click(); await next(page); }
    assert.equal(await title(page), 'Je bent er klaar voor');
    assert.match(await page.locator('.gc-tour-score').textContent(), /3 van de 4 vragen in één keer goed/);
    // Without learning links nothing is said about courses.
    assert.equal(await page.locator('.gc-tour-learning').count(), 0);
    // Going back shows the earlier answer again.
    await page.getByRole('button', { name: 'Vorige' }).click();
    assert.equal(await page.locator('.gc-tour-answer input:checked').count(), 1);
    assert.equal(await page.locator('.gc-tour-primary').isDisabled(), false);
    await next(page);
    await page.getByRole('button', { name: 'Afronden' }).click();
    assert.equal(await page.locator('#gc-tour').count(), 0);
    // Only a digest key with the steps that were had is stored: no name, address or answers.
    // The microphone and the apps are not on this page, so those steps stay unseen.
    const had = { done: true, seen: ['account', 'bijlage', 'gesprekken', 'handleiding', 'invoer', 'klaar', 'model', 'nieuw', 'welkom'] };
    const stored = await page.evaluate(() => Object.entries(localStorage));
    assert.equal(stored.length, 1);
    assert.match(stored[0][0], /^gc_tour_v1_[0-9a-f]{64}$/);
    assert.deepEqual(JSON.parse(stored[0][1]), had);
    // The server remembers the same for this user.
    for (let tries = 0; tries < 20 && !server['user-1']?.done; tries++) await page.waitForTimeout(50);
    assert.deepEqual(server['user-1'], had);
    assert.deepEqual(requests.filter(item => !item.startsWith('GET /govchat-overlay/src/')).sort(), ['GET /api/user', 'GET /c/new', 'GET /govchat-api/tour-progress', 'GET /govchat-overlay/app-access.json', 'GET /govchat-overlay/apps.json', 'GET /govchat-overlay/learning-links.json', 'GET /govchat-overlay/office-config.json', 'GET /govchat-overlay/orchestrator-config.json', 'GET /govchat-overlay/tour.json', 'POST /api/auth/refresh', 'POST /govchat-api/tour-progress']);
    // It does not come back by itself, but the account menu starts it again.
    await page.reload();
    await page.waitForFunction(() => window.__ready === true);
    assert.equal(await page.evaluate(() => window.__starts), false);
    await page.waitForTimeout(700);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    await page.locator('#nav-user').click();
    const entry = page.locator('#gc-tour-menu-item');
    await entry.waitFor();
    assert.equal(await entry.textContent(), 'Rondleiding');
    assert.equal(await entry.getAttribute('role'), 'menuitem');
    assert.equal(await page.evaluate(() => document.querySelector('[data-testid="nav-settings"]').nextElementSibling.id), 'gc-tour-menu-item');
    await entry.focus();
    await page.keyboard.press('Enter');
    await page.locator('#gc-tour-dialog').waitFor();
    assert.equal(await page.locator('.account-settings-popover').count(), 0);
    // Escape is the same as skipping.
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#gc-tour').count(), 0);
    // Signing out removes everything the tour added.
    await page.locator('#nav-user').click();
    await page.locator('#gc-tour-menu-item').waitFor();
    await page.evaluate(() => window.__tour.suspendTour());
    assert.equal(await page.locator('#gc-tour-menu-item').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();

    // Sidebar folded in (LibreChat v0.8.8): the list of conversations stays on the page, transparent and
    // aria-hidden, next to the narrow bar. The step points at the conversations button in the bar instead.
    const folded = HTML.replace(/<aside>[\s\S]*?<\/aside>/, `<aside style="width:52px;padding:0;overflow:hidden;flex-direction:row;gap:0">
  <div style="display:flex;flex-direction:column;gap:8px;padding:8px;flex-shrink:0"><a class="button" data-testid="new-chat-button" href="/c/new" aria-label="Nieuwe chat">+</a>
    <button data-testid="nav-panel-conversations" aria-label="Gesprekken" aria-pressed="true">G</button><button data-testid="nav-user" id="nav-user" aria-label="Accountinstellingen">TG</button></div>
  <div aria-hidden="true" style="opacity:0;pointer-events:none;width:248px;flex-shrink:0"><div role="region" aria-label="Chatgeschiedenis"><button data-testid="chat-filter-menu">Filter</button></div></div></aside>`);
    ({ context, page, errors } = await open({ config: config('on-request', false), html: folded }));
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('govchat:tour-start')));
    await page.locator('#gc-tour-dialog').waitFor();
    while ((await title(page)) !== 'Eerdere gesprekken') await next(page);
    await page.locator('.gc-tour-spot').evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
    const button = await page.locator('[data-testid="nav-panel-conversations"]').boundingBox();
    const spot = await page.locator('.gc-tour-spot').boundingBox();
    assert.ok(Math.abs(spot.x + 6 - button.x) < 1 && Math.abs(spot.y + 6 - button.y) < 1 && Math.abs(spot.width - 12 - button.width) < 1, JSON.stringify({ spot, button }));
    await shot(page, '7-zijbalk-ingeklapt.png');
    assert.deepEqual(errors, []);
    await context.close();

    // Another browser or device: the server knows this user had the tour, so it does not start.
    ({ context, page, errors } = await open({ config: config('first-use'), server }));
    assert.equal(await page.evaluate(() => window.__starts), false);
    await page.waitForTimeout(3200);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    assert.deepEqual(JSON.parse(await page.evaluate(() => Object.values(localStorage)[0])), had);
    assert.deepEqual(errors, []);
    await context.close();

    // A feature that is switched on later for this user (here: the apps): only that step is shown.
    ({ context, page, errors } = await open({ config: config('first-use'), server, html: HTML.replace('aria-label="Apps openen" hidden', 'aria-label="Apps openen"') }));
    assert.equal(await page.evaluate(() => window.__starts), false);
    await page.locator('#gc-tour-dialog').waitFor({ timeout: 6000 });
    assert.equal(await title(page), 'Apps');
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'Nieuw');
    assert.equal(await page.getByRole('button', { name: 'Overslaan' }).count(), 0);
    await page.getByRole('button', { name: 'Begrepen' }).click();
    assert.equal(await page.locator('#gc-tour').count(), 0);
    for (let tries = 0; tries < 20 && !server['user-1'].seen.includes('apps'); tries++) await page.waitForTimeout(50);
    assert.deepEqual(server['user-1'], { done: true, seen: [...had.seen, 'apps'].sort() });
    await page.reload();
    await page.waitForFunction(() => window.__ready === true);
    await page.waitForTimeout(3200);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();

    // On request only: a step that is new for this user does not start by itself either.
    ({ context, page, errors } = await open({ config: config('on-request'), server: { 'user-1': { done: true, seen: ['invoer'] } } }));
    await page.waitForTimeout(3200);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();

    // Several new steps at once come as one short tour; skipping it counts for all of them.
    const partly = { 'user-1': { done: true, seen: ['welkom', 'invoer', 'nieuw', 'gesprekken', 'account', 'klaar'] } };
    ({ context, page, errors } = await open({ config: config('first-use'), server: partly }));
    await page.locator('#gc-tour-dialog').waitFor({ timeout: 6000 });
    assert.equal(await title(page), 'Bestanden toevoegen');
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'NieuwStap 1 van 3');
    await next(page);
    assert.equal(await title(page), 'Model kiezen');
    await page.getByRole('button', { name: 'Overslaan' }).click();
    for (let tries = 0; tries < 20 && !partly['user-1'].seen.includes('handleiding'); tries++) await page.waitForTimeout(50);
    assert.deepEqual(partly['user-1'].seen, ['account', 'bijlage', 'gesprekken', 'handleiding', 'invoer', 'klaar', 'model', 'nieuw', 'welkom']);
    assert.deepEqual(errors, []);
    await context.close();

    // What is new after an update: only the functions that are on for this user, with an example
    // question that goes into the message box with one click and is never sent.
    const on = { tools: { wetten: true, chart: true, diagram: false }, office: { word: { enabled: true }, excel: { enabled: true } }, apps: ['chat', 'anonimiseren', 'vertaler'], restricted: ['vertaler'], allowed: [] };
    const updated = { 'user-1': { done: true, seen: ALL_STEPS } };
    const withApps = HTML.replace('aria-label="Apps openen" hidden', 'aria-label="Apps openen"');
    ({ context, page, requests, errors } = await open({ config: config('first-use'), server: updated, features: on, html: withApps }));
    assert.equal(await page.evaluate(() => window.__starts), false);
    await page.locator('#gc-tour-dialog').waitFor({ timeout: 6000 });
    assert.equal(await title(page), 'Wat is er nieuw in Voorbeeldchat');
    // Diagrams are off and the Vertaler is limited to groups this user is not in: four items and the opening page.
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'NieuwStap 1 van 5');
    await shot(page, '1-wat-is-er-nieuw.png');
    await next(page);
    assert.equal(await title(page), 'Wetten en regelingen opzoeken');
    assert.equal(await page.locator('.gc-tour-example-text').textContent(), 'Wat zegt artikel 5.1 van de Woo?');
    assert.equal(await page.locator('.gc-tour-spot-none').count(), 0, 'the message box is lit up');
    await shot(page, '2-voorbeeldvraag-wetten.png');
    const posted = requests.filter(item => item.startsWith('POST')).length;
    await page.getByRole('button', { name: 'Zet in het invoerveld' }).click();
    assert.equal(await page.locator('#gc-tour').count(), 0);
    assert.equal(await page.locator('#prompt-textarea').inputValue(), 'Wat zegt artikel 5.1 van de Woo?');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'prompt-textarea');
    if (process.env.TOUR_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.TOUR_SCREENSHOTS, '3-vraag-in-invoerveld.png') });
    // Only the progress is sent: the question is not.
    for (let tries = 0; tries < 20 && !updated['user-1'].seen.includes('nieuw-wetten'); tries++) await page.waitForTimeout(50);
    assert.deepEqual(requests.filter(item => item.startsWith('POST')).slice(posted), ['POST /govchat-api/tour-progress']);
    assert.deepEqual(updated['user-1'].seen, [...ALL_STEPS, 'nieuw-wetten'].sort());
    assert.deepEqual(errors, []);
    await context.close();
    // The items not yet seen come on the next visit; an app item points at the apps button.
    ({ context, page, errors } = await open({ config: config('first-use'), server: updated, features: on, html: withApps }));
    await page.locator('#gc-tour-dialog').waitFor({ timeout: 6000 });
    assert.equal(await title(page), 'Wat is er nieuw in Voorbeeldchat');
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'NieuwStap 1 van 4');
    await next(page); assert.equal(await title(page), 'Grafieken in de chat');
    await next(page); assert.equal(await title(page), 'Word-documenten laten maken');
    await next(page); assert.equal(await title(page), 'Documenten lakken voor de Woo');
    assert.equal(await page.locator('.gc-tour-example').count(), 0, 'an app has no example question');
    await shot(page, '4-app-anonimiseren.png');
    await page.getByRole('button', { name: 'Afronden' }).click();
    for (let tries = 0; tries < 20 && !updated['user-1'].seen.includes('nieuw-anonimiseren'); tries++) await page.waitForTimeout(50);
    assert.deepEqual(updated['user-1'].seen, [...ALL_STEPS, 'nieuw-anonimiseren', 'nieuw-grafieken', 'nieuw-wetten', 'nieuw-word-documenten'].sort());
    await page.reload();
    await page.waitForFunction(() => window.__ready === true);
    await page.waitForTimeout(3200);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
    // A single new item needs no opening page. Dark theme and a phone.
    for (const [viewport, dark, name] of [[{ width: 1280, height: 800 }, true, '5-donker.png'], [{ width: 390, height: 780 }, false, '6-mobiel.png']]) {
      const single = { 'user-1': { done: true, seen: [...ALL_STEPS, 'nieuw-wetten', 'nieuw-word-documenten', 'nieuw-anonimiseren'] } };
      ({ context, page, errors } = await open({ config: config('first-use'), server: single, features: on, dark }, viewport));
      await page.locator('#gc-tour-dialog').waitFor({ timeout: 6000 });
      assert.equal(await title(page), 'Grafieken in de chat');
      assert.equal(await page.locator('.gc-tour-counter').textContent(), 'Nieuw');
      const box = await page.locator('#gc-tour-dialog').boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, JSON.stringify(box));
      await shot(page, name);
      await page.getByRole('button', { name: 'Begrepen' }).click();
      assert.equal(await page.locator('#prompt-textarea').inputValue(), '', 'closing does not fill the message box');
      assert.deepEqual(errors, []);
      await context.close();
    }
    // Switched off: no items, also not when they are new.
    ({ context, page, errors } = await open({ config: config('first-use', true, false), server: { 'user-1': { done: true, seen: ALL_STEPS } }, features: on }));
    await page.waitForTimeout(3200);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
    // A new user gets the normal tour; what is on now counts as seen afterwards, what is off does not.
    const fresh = {};
    ({ context, page, errors } = await open({ config: config('first-use', false), server: fresh, features: on, user: 'user-3' }));
    await page.locator('#gc-tour-dialog').waitFor();
    assert.equal(await title(page), 'Welkom bij Voorbeeldchat');
    await page.getByRole('button', { name: 'Overslaan' }).click();
    for (let tries = 0; tries < 20 && !fresh['user-3']?.done; tries++) await page.waitForTimeout(50);
    for (const id of ['nieuw-wetten', 'nieuw-grafieken', 'nieuw-word-documenten', 'nieuw-anonimiseren']) assert.ok(fresh['user-3'].seen.includes(id), id);
    for (const id of ['nieuw-diagrammen', 'nieuw-vertaler']) assert.ok(!fresh['user-3'].seen.includes(id), id);
    assert.deepEqual(errors, []);
    await context.close();

    // Learning links chosen by the organisation follow the questions on the closing page. They open in a
    // new tab without a referrer; an address that is not http(s) is left out.
    ({ context, page, errors } = await open({ config: config('on-request', false), learning: [
      { title: 'Leerplatform voor de overheid', description: 'Gratis e-learnings over AI en data.', url: 'https://leren.example.org/ai' },
      { title: 'Niet toegestaan', url: 'javascript:alert(1)' },
    ] }));
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('govchat:tour-start')));
    await page.locator('#gc-tour-dialog').waitFor();
    while ((await page.locator('.gc-tour-primary').textContent()) !== 'Afronden') await next(page);
    assert.equal(await page.locator('#gc-tour-learning-title').textContent(), 'Meer leren over AI');
    const learningLinks = page.locator('.gc-tour-learning-list a');
    assert.equal(await learningLinks.count(), 1);
    assert.equal(await learningLinks.getAttribute('href'), 'https://leren.example.org/ai');
    assert.equal(await learningLinks.getAttribute('target'), '_blank');
    assert.equal(await learningLinks.getAttribute('rel'), 'noopener noreferrer');
    assert.match(await learningLinks.textContent(), /opent in een nieuw tabblad/);
    assert.equal(await page.locator('.gc-tour-learning-description').textContent(), 'Gratis e-learnings over AI en data.');
    if (process.env.TOUR_SCREENSHOT) await page.screenshot({ path: process.env.TOUR_SCREENSHOT });
    assert.deepEqual(errors, []);
    await context.close();

    // Another user on the same browser gets their own first tour; skipping counts as done.
    // Without a reachable server the browser alone remembers it.
    ({ context, page, errors } = await open({ config: config('first-use', false), user: 'user-2' }));
    await page.locator('#gc-tour-dialog').waitFor();
    assert.doesNotMatch(await page.locator('#gc-tour-body').textContent(), /vragen/);
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'Stap 1 van 9');
    await page.getByRole('button', { name: 'Overslaan' }).click();
    assert.equal(await page.locator('#gc-tour').count(), 0);
    assert.equal(JSON.parse(await page.evaluate(() => Object.values(localStorage)[0])).done, true);
    assert.deepEqual(errors, []);
    await context.close();

    // The tour waits for another window, such as the terms for a new account, to close.
    ({ context, page, errors } = await open({ config: config('first-use'), html: HTML.replace('<div id="root">', '<div role="dialog" id="terms" style="position:fixed;inset:20%;background:#fff;border:1px solid">Voorwaarden</div><div id="root">') }));
    await page.waitForTimeout(900);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    await page.evaluate(() => document.getElementById('terms').remove());
    await page.locator('#gc-tour-dialog').waitFor({ timeout: 4000 });
    assert.deepEqual(errors, []);
    await context.close();

    // LibreChat v0.8.9: the account menu has no class of its own; the entry is still added.
    // The manual starts the tour with an event, and sees from <html> whether it may offer it.
    ({ context, page, errors } = await open({ config: config('on-request'), query: '?v089' }));
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-gc-tour')), 'available');
    await page.locator('#nav-user').click();
    await page.locator('#gc-tour-menu-item').waitFor();
    assert.equal(await page.evaluate(() => document.querySelector('[data-testid="nav-settings"]').nextElementSibling.id), 'gc-tour-menu-item');
    await page.locator('#gc-tour-menu-item').click();
    await page.locator('#gc-tour-dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('govchat:tour-start')));
    await page.locator('#gc-tour-dialog').waitFor();
    assert.equal(await title(page), 'Welkom bij Voorbeeldchat');
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__tour.suspendTour());
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-gc-tour')), false);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('govchat:tour-start')));
    await page.waitForTimeout(400);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();

    // On request only: nothing starts, the menu entry is there.
    ({ context, page, errors } = await open({ config: config('on-request') }));
    assert.equal(await page.evaluate(() => window.__starts), false);
    await page.waitForTimeout(700);
    assert.equal(await page.locator('#gc-tour').count(), 0);
    await page.locator('#nav-user').click();
    await page.locator('#gc-tour-menu-item').click();
    await page.locator('#gc-tour-dialog').waitFor();
    assert.deepEqual(errors, []);
    await context.close();

    // Off, a missing publication and an invalid one: no tour and no menu entry.
    for (const value of [config('off'), null, { version: 1, mode: 'always', quiz: true }]) {
      ({ context, page, errors } = await open({ config: value }));
      assert.equal(await page.evaluate(() => window.__starts), false);
      await page.locator('#nav-user').click();
      await page.waitForTimeout(500);
      assert.equal(await page.locator('#gc-tour').count(), 0);
      assert.equal(await page.locator('#gc-tour-menu-item').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-gc-tour')), false);
      assert.deepEqual(errors, []);
      await context.close();
    }

    // Own texts and questions from the admin panel replace the defaults; markup in them stays text.
    const { DEFAULT_CONTENT } = require('../../services/admin-overlay/admin/lib/tour-content');
    const own = JSON.parse(JSON.stringify(DEFAULT_CONTENT));
    own.steps.welkom = { title: 'Hallo bij {{APP_NAME}}', text: 'Eigen welkomsttekst <img src=x onerror="window.__injected=true">.' };
    own.quizIntro = 'Daarna één eigen vraag.';
    own.questions = [{ question: 'Eigen vraag?', answers: [{ text: 'Fout antwoord', correct: false, why: 'Nee, dat klopt niet.' }, { text: 'Goed antwoord', correct: true, why: 'Klopt, zo is het afgesproken.' }] }];
    own.done = { title: 'Eigen slot', text: 'Eigen slottekst.' };
    ({ context, page, errors } = await open({ config: { ...config('first-use'), content: own } }));
    await page.locator('#gc-tour-dialog').waitFor();
    assert.equal(await title(page), 'Hallo bij Voorbeeldchat');
    assert.equal(await page.locator('#gc-tour-body').textContent(), 'Eigen welkomsttekst <img src=x onerror="window.__injected=true">. Daarna één eigen vraag.');
    assert.equal(await page.locator('#gc-tour-dialog img').count(), 0);
    for (let index = 0; index < 8; index++) await next(page);
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'Vraag 1 van 1');
    assert.equal(await title(page), 'Eigen vraag?');
    assert.equal(await page.locator('.gc-tour-answer').count(), 2);
    await page.locator('.gc-tour-answer').nth(1).click();
    assert.equal(await page.locator('.gc-tour-feedback').textContent(), 'Klopt, zo is het afgesproken.');
    await next(page);
    assert.equal(await title(page), 'Eigen slot');
    assert.match(await page.locator('.gc-tour-score').textContent(), /1 van de 1 vragen/);
    assert.equal(await page.evaluate(() => window.__injected), undefined);
    assert.deepEqual(errors, []);
    await context.close();
    // Incomplete own texts are ignored as a whole.
    ({ context, page, errors } = await open({ config: { ...config('first-use'), content: { ...own, questions: [] } } }));
    await page.locator('#gc-tour-dialog').waitFor();
    assert.equal(await title(page), 'Welkom bij Voorbeeldchat');
    assert.deepEqual(errors, []);
    await context.close();

    // Phone: the sidebar is not shown, so its steps are left out and the window stays in view.
    ({ context, page, errors } = await open({ config: config('first-use') }, { width: 390, height: 780 }));
    await page.locator('#gc-tour-dialog').waitFor();
    assert.equal(await page.locator('.gc-tour-counter').textContent(), 'Stap 1 van 6');
    for (let index = 0; index < 9; index++) {
      await page.locator('#gc-tour-dialog').evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
      const box = await page.locator('#gc-tour-dialog').boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 780, JSON.stringify(box));
      if (await page.locator('.gc-tour-primary').isDisabled()) {
        for (let answer = 0; answer < 3 && await page.locator('.gc-tour-primary').isDisabled(); answer++) await page.locator('.gc-tour-answer').nth(answer).click();
      }
      await next(page);
    }
    assert.equal(await title(page), 'Je bent er klaar voor');
    await next(page);
    // The parts that are only missing because of the small screen count as had, so they do not
    // come back as "new" on a computer.
    const phone = JSON.parse(await page.evaluate(() => Object.values(localStorage)[0]));
    for (const id of ['nieuw', 'gesprekken', 'account']) assert.ok(phone.seen.includes(id), id);
    assert.ok(!phone.seen.includes('microfoon'));
    assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); }
  console.log('tour-browser: OK');
}
if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
