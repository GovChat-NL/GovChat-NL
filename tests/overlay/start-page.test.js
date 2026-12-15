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

async function page({ loggedIn = true, apps = null, search = '', manualEnabled = false, responses = {} } = {}) {
  const redirects = [];
  const fetched = [];
  const manualCalls = [];
  const document = {
    title: 'GovChat-NL', body: { innerHTML: '' }, querySelectorAll: () => [],
    querySelector: () => null, getElementById: () => null,
  };
  const context = vm.createContext({
    document, URL, URLSearchParams,
    window: { location: { origin: 'https://govchat.example', search, replace: url => redirects.push(url) } },
    getLibreChatAuthToken: async () => { if (!loggedIn) throw new Error('Unauthenticated'); return 'synthetic-token'; },
    fetch: async (url, options) => {
      fetched.push({ url, authorization: options?.headers?.Authorization });
      if (url in responses) {
        if (responses[url] === 'offline') throw new Error('offline');
        return { ok: responses[url] !== 'denied', json: async () => responses[url] };
      }
      return { ok: true, json: async () => url === '/api/config' ? { appTitle: 'GovChat-NL' } : apps };
    },
    initializeManual: async options => { manualCalls.push(options); return { enabled: manualEnabled }; },
    scheduleManualAuto() { manualCalls.push('schedule'); }, openHelpModal() {}, applyLibreChatTheme() {},
  });
  vm.runInContext(html + '\n' + source, context);
  await context.ready;
  return { redirects, html: document.body.innerHTML, manualCalls, fetched, context };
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

const chat = { id: 'chat', name: 'Chat', icon: '💬', target: 'navigate', url: '/c/new' };
const pageApp = (id, extra = {}) => ({ id, name: id, target: 'navigate', url: `/${id}/`, ...extra });

test('the question field opens a new chat with the question and can be switched off', async () => {
  const apps = { landing: { enabled: true, apps: ['chat'] }, apps: [chat] };
  const on = await page({ apps });
  assert.match(on.html, /<form id="gc-landing-ask" action="\/c\/new" method="get">/);
  assert.match(on.html, /<textarea id="gc-landing-prompt" name="prompt"/);
  assert.match(on.html, /<input type="hidden" name="submit" value="true">/);
  assert.match(on.html, /<label class="gc-landing-sr" for="gc-landing-prompt">/);
  assert.match(on.html, /gc-landing-grid gc-landing-grid-compact/);

  const off = await page({ apps: { ...apps, landing: { ...apps.landing, prompt: false, suggestions: ['Niet tonen'] } } });
  assert.doesNotMatch(off.html, /gc-landing-ask|gc-landing-grid-compact|Niet tonen|Of kies een app/);
  assert.match(off.html, /data-id="chat"/);

  const { promptUrl } = on.context;
  assert.equal(promptUrl('  Wat is de Woo? & hoe werkt #1  '), '/c/new?prompt=' + encodeURIComponent('Wat is de Woo? & hoe werkt #1') + '&submit=true');
  assert.equal(promptUrl('   '), '', 'an empty field just opens the chat');
  assert.equal(promptUrl('é'.repeat(2000)), null, 'a text that does not fit in an address is refused, not cut off');
  assert.ok(promptUrl('a'.repeat(5000)).length <= 6000);
});

test('example questions are escaped, limited to six and only shown with the question field', async () => {
  const suggestions = ['Schrijf een e-mail over', 'Vat samen:', '<img src=x onerror=1>', '  ', 7, 'd', 'e', 'f', 'g'];
  const result = await page({ apps: { landing: { enabled: true, apps: ['chat'], suggestions }, apps: [chat] } });
  assert.equal((result.html.match(/data-suggestion=/g) || []).length, 6);
  assert.match(result.html, /data-suggestion="Vat samen:">Vat samen…</, 'the label drops the colon, the field gets the full text');
  assert.match(result.html, /&lt;img src=x onerror=1&gt;/);
  assert.doesNotMatch(result.html, /<img/);
  assert.doesNotMatch((await page({ apps: { landing: { enabled: true, apps: ['chat'] }, apps: [chat] } })).html, /gc-landing-suggestions/);
});

test('recent work comes from the offered apps only, newest first, and never blocks the page', async () => {
  const now = Date.now(), hour = 3600000;
  const responses = {
    '/api/convos?limit=10': { conversations: [
      { conversationId: 'c-1', title: 'Conceptbrief', updatedAt: new Date(now - hour).toISOString(), endpoint: 'agents' },
      { conversationId: 'c-2', title: 'Casus', updatedAt: new Date(now).toISOString(), endpoint: 'govchat-beleidskompas' },
      { conversationId: 'c-3', title: 'Oud', updatedAt: new Date(now - 90 * 24 * hour).toISOString() },
      { title: 'Zonder id', updatedAt: new Date(now).toISOString() },
    ] },
    '/govchat-api/versimpelaar/history': { ok: true, history: [{ id: 'v-1', title: '<b>Brief</b>', createdAt: now - 5 * hour, updatedAt: now - 2 * hour }, { id: 'v-2', title: '', createdAt: now - 3 * hour }] },
    '/govchat-api/vertaler/history': 'offline',
    '/govchat-api/transcriptie/sessions': { ok: true, sessions: [{ id: 's_1', title: 'Overleg', updatedAt: new Date(now - 4 * hour).toISOString() }, { id: 's_2', title: 'Zonder datum' }], shared: [{ id: 's_9', title: 'Van een collega', updatedAt: new Date(now).toISOString() }] },
  };
  const all = [chat, pageApp('versimpelaar', { icon: '🔤', name: 'Versimpelaar' }), pageApp('vertaler'), pageApp('transcriptie'), pageApp('beleidskompas')];
  const result = await page({ apps: { landing: { enabled: true, apps: ['chat'] }, apps: all }, responses });
  const { loadRecent, recentHTML } = result.context;
  const items = await loadRecent(all);
  assert.deepEqual(Array.from(items, item => item.href), ['/c/c-1', '/versimpelaar/#open=v-1', '/versimpelaar/#open=v-2', '/transcriptie/#s=s_1', '/c/c-3']);
  assert.deepEqual(Array.from(items, item => item.app.id), ['chat', 'versimpelaar', 'versimpelaar', 'transcriptie', 'chat']);
  const html = recentHTML(items, new Date(now));
  assert.match(html, /&lt;b&gt;Brief&lt;\/b&gt;/);
  assert.match(html, /Zonder titel/);
  assert.match(html, /Versimpelaar · vandaag/);
  assert.doesNotMatch(html, /<b>|Casus|Van een collega/);
  // Every request carries the user's own session, so each service returns only their items.
  const recent = result.fetched.filter(call => call.url in responses);
  assert.ok(recent.length >= 4 && recent.every(call => call.authorization === 'Bearer synthetic-token'));

  // Only apps that are offered are asked, and at most five items are shown.
  const many = { '/api/convos?limit=10': { conversations: Array.from({ length: 9 }, (_, i) => ({ conversationId: `c-${i}`, title: `Gesprek ${i}`, updatedAt: new Date(now - i * hour).toISOString() })) } };
  const chatOnly = await page({ apps: { landing: { enabled: true, apps: ['chat'] }, apps: [chat] }, responses: many });
  assert.equal((await chatOnly.context.loadRecent([chat])).length, 5);
  assert.deepEqual([...new Set(chatOnly.fetched.map(call => call.url).filter(url => url.startsWith('/govchat-api/')))], []);
  assert.equal((await chatOnly.context.loadRecent([pageApp('extern', { target: 'blank' })])).length, 0);

  // Switched off: the block is not asked for at all.
  const off = await page({ apps: { landing: { enabled: true, apps: ['chat'], recent: false }, apps: all }, responses });
  assert.deepEqual(off.fetched.filter(call => call.url in responses), []);
  assert.match(off.html, /id="gc-landing-recent"[^>]*hidden/);
});

test('dates of recent work read as vandaag, gisteren, a weekday or a date', async () => {
  const { dayLabel } = (await page({ apps: { landing: { enabled: true, apps: ['chat'] }, apps: [chat] } })).context;
  const now = new Date(2026, 11, 15, 9, 0);
  assert.equal(dayLabel(new Date(2026, 11, 15, 0, 5), now), 'vandaag');
  assert.equal(dayLabel(new Date(2026, 11, 14, 23, 55), now), 'gisteren');
  assert.equal(dayLabel(new Date(2026, 11, 12, 12, 0), now), 'zaterdag');
  assert.equal(dayLabel(new Date(2026, 11, 1, 12, 0), now), '1 december');
  assert.equal(dayLabel(new Date(2025, 11, 1, 12, 0), now), '1 december 2025');
  assert.equal(dayLabel('geen datum', now), '');
});

test('saved prompts are off by default, come from the prompt library and put the user\'s own first', async () => {
  const url = '/api/prompts/groups?pageSize=30';
  const responses = { [url]: { promptGroups: [
    { _id: 'g1', name: 'Gedeeld: raadsvoorstel', oneliner: 'Opzet voor een raadsvoorstel', productionPrompt: { prompt: 'Schrijf een raadsvoorstel over {{onderwerp}} voor {{gemeente}}.' }, isPublic: true },
    { _id: 'g2', name: '<i>Eigen</i> samenvatting', productionPrompt: { prompt: 'Vat   samen\nin vijf punten: "tekst"' } },
    { _id: 'g3', name: 'Zonder tekst', productionPrompt: null },
    { _id: 'g4', name: 'Te lang', productionPrompt: { prompt: 'é'.repeat(3000) } },
    { _id: 'g5', name: '', productionPrompt: { prompt: 'Naamloos' } },
    ...Array.from({ length: 8 }, (_, i) => ({ _id: `e${i}`, name: `Eigen ${i}`, productionPrompt: { prompt: `Opdracht ${i}` } })),
  ] } };
  const apps = { landing: { enabled: true, apps: ['chat'] }, apps: [chat] };

  const off = await page({ apps, responses });
  assert.doesNotMatch(off.html, /gc-landing-saved/);
  assert.deepEqual(off.fetched.filter(call => call.url === url), []);

  const on = await page({ apps: { ...apps, landing: { ...apps.landing, savedPrompts: true } }, responses });
  assert.match(on.html, /<section id="gc-landing-saved"[^>]*hidden>/, 'hidden until there is something to show');
  assert.equal(on.fetched.filter(call => call.url === url)[0].authorization, 'Bearer synthetic-token');
  const { loadSavedPrompts, savedPromptsHTML, firstVariable } = on.context;
  const items = await loadSavedPrompts();
  assert.deepEqual(Array.from(items, item => item.name), ['<i>Eigen</i> samenvatting', 'Eigen 0', 'Eigen 1', 'Eigen 2', 'Eigen 3', 'Eigen 4']);
  const html = savedPromptsHTML(items);
  assert.match(html, /&lt;i&gt;Eigen&lt;\/i&gt; samenvatting/);
  assert.match(html, /data-saved-prompt="Vat   samen\nin vijf punten: &quot;tekst&quot;"/, 'the field gets the prompt as saved');
  assert.match(html, /gc-landing-saved-desc">Vat samen in vijf punten: "tekst"</, 'without a one-liner the card shows the start of the prompt');
  assert.doesNotMatch(html, /<i>/);

  const few = await page({ apps: { ...apps, landing: { ...apps.landing, savedPrompts: true } }, responses: { [url]: { promptGroups: responses[url].promptGroups.slice(0, 2) } } });
  assert.deepEqual(Array.from(await few.context.loadSavedPrompts(), item => item.name), ['<i>Eigen</i> samenvatting', 'Gedeeld: raadsvoorstel']);
  const variable = firstVariable('Schrijf over {{onderwerp}} voor {{gemeente}}.');
  assert.equal('Schrijf over {{onderwerp}} voor {{gemeente}}.'.slice(variable.start, variable.end), '{{onderwerp}}');
  assert.equal(firstVariable('Geen variabele { hier }'), null);

  // Without the question field there is nothing to fill, so the library is not asked.
  const noField = await page({ apps: { ...apps, landing: { ...apps.landing, savedPrompts: true, prompt: false } }, responses });
  assert.doesNotMatch(noField.html, /gc-landing-saved/);
  assert.deepEqual(noField.fetched.filter(call => call.url === url), []);
  for (const failure of ['denied', 'offline']) {
    const failing = await page({ apps: { ...apps, landing: { ...apps.landing, savedPrompts: true } }, responses: { [url]: failure } });
    assert.match(failing.html, /id="gc-landing-ask"/, 'the page renders without the library');
  }
});
