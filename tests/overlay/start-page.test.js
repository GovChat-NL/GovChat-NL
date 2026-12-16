'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const html = fs.readFileSync(path.join(root, 'overlay/src/shared/html.js'), 'utf8').replace(/^export /gm, '');
const source = fs.readFileSync(path.join(root, 'overlay/src/apps/start/start.js'), 'utf8')
  .replace(/^import .*;\s*$/gm, '').replace('\nstart();', '\nglobalThis.ready = start();');

async function page({ loggedIn = true, apps = null, search = '', manualEnabled = false, hidden = [] } = {}) {
  const redirects = [];
  const manualCalls = [];
  const document = {
    title: 'GovChat-NL', body: { innerHTML: '' }, querySelectorAll: () => [],
    querySelector: () => null, getElementById: () => null,
  };
  const context = vm.createContext({
    document, URL, URLSearchParams,
    window: { location: { origin: 'https://govchat.example', search, replace: url => redirects.push(url) } },
    getLibreChatAuthToken: async () => { if (!loggedIn) throw new Error('Unauthenticated'); return 'synthetic-token'; },
    loadAppAccess: async () => ({ filter: list => (Array.isArray(list) ? list.filter(app => app && !hidden.includes(app.id)) : []) }),
    fetch: async url => ({ ok: true, json: async () => url === '/api/config' ? { appTitle: 'GovChat-NL' } : apps }),
    initializeManual: async options => { manualCalls.push(options); return { enabled: manualEnabled }; },
    scheduleManualAuto() { manualCalls.push('schedule'); }, openHelpModal() {}, applyLibreChatTheme() {},
  });
  vm.runInContext(html + '\n' + source, context);
  await context.ready;
  return { redirects, html: document.body.innerHTML, manualCalls };
}

test('start page requires a LibreChat session before rendering app tiles', async () => {
  const result = await page({ loggedIn: false });
  assert.equal(result.html, '');
  assert.deepEqual(result.manualCalls, []);
  assert.deepEqual(result.redirects, ['/login?redirect_to=' + encodeURIComponent('/c/new?app=start')]);
});

test('missing app configuration returns to the requested same-origin conversation', async () => {
  const result = await page({ search: '?chat=' + encodeURIComponent('/c/existing-case') });
  assert.deepEqual(result.redirects, ['/c/existing-case']);
});

test('a foreign chat URL cannot become an open redirect', async () => {
  const result = await page({ search: '?chat=' + encodeURIComponent('https://untrusted.example/c/new') });
  assert.deepEqual(result.redirects, ['/c/new']);
});

test('disabled landing and stale app IDs return to chat instead of an empty page', async () => {
  for (const landing of [{ enabled: false, apps: ['chat'] }, { enabled: true, apps: ['missing'] }]) {
    const result = await page({ apps: { landing, apps: [] } });
    assert.deepEqual(result.redirects, ['/c/new']);
    assert.equal(result.html, '');
  }
});

test('landing preserves tile order, existing chat context and escaped configuration', async () => {
  const result = await page({ search: '?chat=' + encodeURIComponent('/c/existing-case'), apps: {
    landing: { enabled: true, title: '<Welkom>', apps: ['policy', 'chat', 'modal'] },
    apps: [
      { id: 'chat', name: 'Chat', target: 'navigate', url: '/c/new' },
      { id: 'policy', name: '<Beleidskompas>', target: 'navigate', url: '/beleidskompas/' },
      { id: 'modal', name: 'Not a page', target: 'modal', url: '/modal/' },
    ],
  } });
  assert.deepEqual(result.redirects, []);
  assert.match(result.html, /&lt;Welkom&gt;/);
  assert.match(result.html, /&lt;Beleidskompas&gt;/);
  assert.match(result.html, /href="\/beleidskompas\/"/);
  assert.match(result.html, /href="\/c\/existing-case"/);
  assert.ok(result.html.indexOf('data-id="policy"') < result.html.indexOf('data-id="chat"'));
  assert.doesNotMatch(result.html, /Not a page/);
});

test('landing help is gated and shares post-login manual initialization without legacy assets', async () => {
  const apps = { landing: { enabled: true, apps: ['chat'] }, apps: [{ id: 'chat', name: 'Chat', target: 'navigate', url: '/c/new' }] };
  for (const enabled of [false, true]) {
    const result = await page({ apps, manualEnabled: enabled });
    assert.equal(result.html.includes('gc-landing-help-btn'), enabled);
    assert.equal(result.manualCalls[0].auto, false); assert.equal(result.manualCalls[1], 'schedule');
  }
  assert.doesNotMatch(source, /help-content\.json|govchat_help_dont_show/);
});

test('an app the user may not use gets no tile', async () => {
  const apps = { landing: { enabled: true, apps: ['chat', 'transcriptie'] }, apps: [
    { id: 'chat', name: 'Chat', target: 'navigate', url: '/c/new' },
    { id: 'transcriptie', name: 'Transcriptie', target: 'navigate', url: '/transcriptie/' },
  ] };
  assert.match((await page({ apps })).html, /data-id="transcriptie"/);
  const limited = await page({ apps, hidden: ['transcriptie'] });
  assert.doesNotMatch(limited.html, /transcriptie/);
  assert.match(limited.html, /data-id="chat"/);
});
