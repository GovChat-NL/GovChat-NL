'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { dom, settle } = require('./editor-dom-fixture');
const shared = path.join(__dirname, '../../overlay/src/shared');
const read = file => fs.readFileSync(path.join(shared, file), 'utf8').replace(/\r\n/g, '\n');

// Execute production dialog and safe renderer with the existing deterministic
// DOM double. Geometry/CSS assertions here are not a real browser layout test.
function harness(t, sourceDocument = fixture()) {
  const document = dom('<html><head></head><body><button>Open</button></body></html>');
  const create = document.createElement;
  const upgrade = element => {
    element.style = {}; element.inert = false;
    Object.defineProperty(element, 'tagName', { get: () => element.localName.toUpperCase() });
    const html = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'innerHTML');
    Object.defineProperty(element, 'innerHTML', { get: () => html.get.call(element), set(value) {
      html.set.call(element, value); for (const child of (element.content || element).childNodes) upgrade(child);
    } });
    Object.defineProperty(element, 'isConnected', { get: () => element === document || !!element.parentNode?.isConnected });
    element.appendChild = child => { element.append(child); return child; };
    element.contains = child => {
      for (let current = child; current; current = current.parentNode) if (current === element) return true;
      return false;
    };
    element.hasAttribute = key => element.getAttribute(key) !== null;
    const matches = element.matches.bind(element);
    element.matches = selector => {
      const attr = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selector);
      if (attr) return attr[2] === undefined ? element.hasAttribute(attr[1]) : element.getAttribute(attr[1]) === attr[2];
      return matches(selector);
    };
    const query = element.querySelectorAll.bind(element);
    element.querySelectorAll = selector => {
      if (selector.includes(',')) return selector.split(',').flatMap(part => element.querySelectorAll(part));
      if (selector.includes(' ')) {
        const [head, ...rest] = selector.split(' ');
        return element.querySelectorAll(head).flatMap(root => root.querySelectorAll(rest.join(' ')));
      }
      return query(selector);
    };
    element.removeEventListener = (type, fn) => { element.listeners[type] = (element.listeners[type] || []).filter(value => value !== fn); };
    element.click = () => { if (!element.disabled) element.dispatch('click', { stopPropagation() { element.propagationStopped = true; }, preventDefault() {} }); };
    const classes = () => new Set((element.className || '').split(/\s+/).filter(Boolean));
    element.classList = {
      contains: value => classes().has(value),
      add(value) { const all = classes(); all.add(value); element.className = [...all].join(' '); },
      remove(value) { const all = classes(); all.delete(value); element.className = [...all].join(' '); },
      toggle(value) { const on = !this.contains(value); if (on) this.add(value); else this.remove(value); return on; },
    };
    element.scrollTop = 0;
    element.focus = options => { element.focusOptions = options; document.activeElement = element; };
    element.getBoundingClientRect = () => ({ left: parseFloat(element.style.left) || 220, top: parseFloat(element.style.top) || 100, width: parseFloat(element.style.width) || 1000, height: parseFloat(element.style.height) || 800 });
    element.scrollIntoView = () => { element.scrolled = true; };
    element.getClientRects = () => [element.getBoundingClientRect()];
    element.setPointerCapture = id => { element.capture = id; };
    element.hasPointerCapture = id => element.capture === id;
    element.releasePointerCapture = () => { element.capture = null; };
    for (const child of element.childNodes) upgrade(child);
    if (element.content) upgrade(element.content);
    return element;
  };
  upgrade(document); document.createElement = name => upgrade(create(name));
  document.createElementNS = (_namespace, name) => document.createElement(name);
  document.documentElement = document.querySelector('html');
  document.head = document.querySelector('head');
  document.createDocumentFragment = () => document.createElement('fragment');
  document.activeElement = document.body.children[0]; const trigger = document.activeElement;
  const window = document.createElement('window');
  window.dispatchEvent = event => window.dispatch(event.type, event);
  Object.assign(window, { innerWidth: 1440, innerHeight: 1000, location: { pathname: '/c/new', search: '' }, print() { window.printed = document.getElementById('gc-manual-print').textContent; } });
  const calls = []; let response = sourceDocument;
  class ManualFailure extends Error { constructor(code) { super(code); this.code = code; } }
  const observers = [];
  const context = vm.createContext({ document, window, URL, setTimeout: () => 1, clearTimeout() {},
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
    MutationObserver: class { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} disconnect() { this.disconnected = true; } },
    ResizeObserver: class { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} disconnect() { this.disconnected = true; } },
    ManualFailure, parseManualHref: () => null, failureText: error => error?.code || 'Niet beschikbaar',
    cleanupManualEntrypoints() {}, syncManualEntrypoints() {}, manualAuthBootstrap: async () => 'owned-user',
    manualRequest: async (route, params) => {
      calls.push({ route, params });
      if (route === 'config') return { enabled: true, revision: 'r1', autoOpen: 'never' };
      if (route === 'get') return { revision: 'r1', passage: response.passages.find(passage => passage.id === params.id) };
      return response;
    },
  });
  const strip = source => source.replace(/^import .*;\n/gm, '').replace(/export (async )?function /g, '$1function ');
  for (const file of ['manual-resize.js', 'manual-handoff.js', 'manual-tools.js']) vm.runInContext(strip(read(file)), context);
  vm.runInContext(strip(read('manual-render.js')).replace(/import\.meta\.url/g, "'https://fixture.invalid/manual-render.js'"), context);
  const productionLoadStyles = context.loadManualStyles;
  vm.runInContext(strip(read('help.js')) + '\nloadManualStyles = () => {}; authenticated = true; identity = "owned-user"; config = {enabled:true, revision:"r1", autoOpen:"never"}; this.api = {openManual, closeHelpModal, navigate, printManual, browserDocument, renderNav, userSections};', context);
  t.after(() => context.api.closeHelpModal());
  return { ...context.api, productionLoadStyles, document, window, calls, trigger, observers, setResponse(value) { response = value; }, context };
}
function fixture() {
  return { enabled: true, revision: 'r1', title: 'Handleiding', subtitle: 'Intro',
    sections: [{ id: 'intro', title: 'Welkom', items: [{ id: 'topic', title: 'Onderwerp' }] }, { id: 'second', title: 'Tweede hoofdstuk', items: [] }],
    errorCategories: [{ id: 'errors', title: 'GEHEIME CATALOGUS', articles: [{ id: 'error', title: 'GEHEIM ARTIKEL' }] }],
    passages: [
      { id: 'intro', title: 'Welkom', kind: 'chapters', html: '<p>Veilige intro</p>', related: [{ id: 'error' }, { id: 'topic' }] },
      { id: 'topic', title: 'Onderwerp', kind: 'topics', html: '<p>Veilige tekst</p>' },
      { id: 'second', title: 'Tweede hoofdstuk', kind: 'chapters', html: '<p>Tweede tekst</p>' },
      { id: 'error', title: 'GEHEIM ARTIKEL', kind: 'articles', html: '<p>GEHEIME INHOUD</p>' },
    ],
  };
}

test('opening uses one fresh authorized document for navigation, tools and the first passage', async t => {
  const h = harness(t);
  await h.openManual();
  const reads = h.calls.map(call => call.route);
  console.info('manual opening request sequence:', reads.join(' -> '));
  assert.deepEqual(reads, ['config', 'document']);
  assert.match(h.document.querySelector('.gc-manual-pane').textContent, /Veilige intro/);
  await h.navigate('topic', 'r1');
  assert.equal(h.calls.at(-1).route, 'get');
  assert.match(h.document.querySelector('.gc-manual-pane').textContent, /Veilige tekst/);
});

test('chatbot notice can be dismissed without closing the manual and returns on the next opening', async t => {
  const h = harness(t); await h.openManual();
  const intro = h.document.querySelector('.gc-manual-intro');
  const dismiss = h.document.querySelector('.gc-manual-intro-dismiss');
  assert.equal(dismiss.textContent, '×');
  assert.equal(dismiss.getAttribute('aria-label'), 'Melding over de chatbot verbergen');
  dismiss.focus(); dismiss.click();
  assert.equal(intro.hidden, true);
  assert.equal(h.document.activeElement, h.document.getElementById('gc-manual-modal'));
  await h.navigate('topic', 'r1');
  assert.equal(h.document.querySelector('.gc-manual-intro'), intro);
  assert.equal(intro.hidden, true);
  h.closeHelpModal(); await h.openManual();
  assert.equal(h.document.querySelector('.gc-manual-intro').hidden, false);
  assert.match(read('manual.css'), /\.gc-manual-intro\[hidden\] \{ display:none; \}/);
});
test('manual UI upgrades an older stylesheet in place and uses the same version across entrypoints', t => {
  const h = harness(t);
  const link = h.document.createElement('link'); link.id = 'gc-manual-style'; link.setAttribute('href', 'https://fixture.invalid/manual.css?old');
  h.document.head.append(link); h.productionLoadStyles(); h.productionLoadStyles();
  assert.equal(h.document.getElementById('gc-manual-style'), link);
  assert.equal(h.document.head.children.filter(element => element.id === 'gc-manual-style').length, 1);
  assert.equal(link.getAttribute('href'), 'https://fixture.invalid/manual.css?v=20261216-leren');
  for (const file of ['../overlay.js', 'apps/start/start.js', 'apps/beleidskompas/page.js', 'apps/beleidskompas/panels/chat.js']) {
    const source = fs.readFileSync(path.join(shared, file.startsWith('../') ? file : '../' + file), 'utf8');
    assert.match(source, /help\.js\?v=20261216-leren/);
  }
});
test('toolbar icons retain labels, are decorative to assistive technology and update in fullscreen', async t => {
  const h = harness(t); await h.openManual();
  const full = h.document.querySelector('.gc-manual-full-toggle');
  const print = h.document.querySelector('.gc-manual-print-toggle');
  assert.equal(full.textContent, 'Volledig scherm'); assert.equal(print.textContent, 'Print / PDF');
  const tools = h.document.querySelector('.gc-manual-tools-toggle');
  assert.equal(tools.textContent, 'Beschikbare tools');
  for (const button of [full, print, tools]) {
    assert.equal(button.querySelector('svg').getAttribute('aria-hidden'), 'true');
    assert.equal(button.querySelector('svg').getAttribute('focusable'), 'false');
  }
  const expandPath = full.querySelector('path').getAttribute('d');
  full.click(); assert.equal(full.textContent, 'Vensterweergave');
  assert.notEqual(full.querySelector('path').getAttribute('d'), expandPath);
  full.click(); assert.equal(full.querySelector('path').getAttribute('d'), expandPath);
  const css = read('manual.css');
  assert.match(css, /\.gc-manual-tools-header \{ display:none; \}/);
  for (const marker of ['@media(max-width:760px)', '@container manual (max-width:760px)']) {
    assert.match(css.slice(css.indexOf(marker)), /\.gc-manual-tools-header \{[^\n]*display:flex/);
  }
});
test('unknown availability is not presented as an empty category and refresh updates that distinction', async t => {
  const response = fixture();
  response.tools = [{ id: 'nos', name: 'Nieuws', category: 'retrieval', status: 'unknown', passageId: 'toc' }];
  const h = harness(t, response);
  await h.openManual();
  const category = () => h.document.querySelector('[data-tool-category="retrieval"]');
  assert.match(category().textContent, /kon niet worden vastgesteld/);
  assert.doesNotMatch(category().textContent, /Geen tools beschikbaar/);
  response.tools[0].status = 'disabled';
  h.setResponse(response);
  await h.context.recheckManual(true, true);
  assert.match(category().textContent, /Geen tools beschikbaar/);
  assert.doesNotMatch(category().textContent, /kon niet worden vastgesteld/);
});
test('no search UI or requests; qualified chatbot introduction; compact chapter TOC follows active passage', async t => {
  const h = harness(t); await h.openManual();
  assert.equal(h.document.getElementById('gc-manual-search'), null);
  assert.match(h.document.querySelector('.gc-manual-intro').textContent, /ook je vraag aan de chatbot/);
  assert.match(h.document.querySelector('.gc-manual-intro').textContent, /alleen beschikbaar als/);
  let groups = h.document.querySelectorAll('.gc-manual-nav-group');
   assert.equal(groups.length, 2); assert.equal(groups[0].localName, 'div');
   assert.equal(groups[0].children[0].localName, 'h2'); assert.equal(groups[0].children[1].hidden, false); assert.equal(groups[1].children[1].hidden, true);
  await h.navigate('second', 'r1'); groups = h.document.querySelectorAll('.gc-manual-nav-group');
  assert.equal(groups[1].children[1].hidden, false);
  assert.equal(h.document.querySelectorAll('.gc-manual-chapter').length, 2);
  assert.equal(h.document.querySelector('.gc-manual-nav-toggle').textContent, 'Inhoudsopgave');
  assert.equal(h.document.getElementById('gc-manual-nav').getAttribute('aria-label'), 'Inhoudsopgave handleiding');
  assert.doesNotMatch(h.document.body.textContent, /Vorige|Volgende/);
  assert.equal(h.document.querySelector('.gc-manual-subtitle'), null);
  assert.ok(h.calls.every(call => call.route !== 'search'));
  assert.doesNotMatch(read('help.js'), /searchManual|searchOperation|manualRequest\('search'/);
});
test('mobile TOC selections and reselecting the current passage reveal and focus the reader', async t => {
  const h = harness(t); h.window.innerWidth = 390; await h.openManual();
  const toggle = h.document.querySelector('.gc-manual-nav-toggle');
  const modal = h.document.getElementById('gc-manual-modal');
  for (const id of ['intro', 'topic', 'topic', 'second', 'second']) {
    toggle.click(); assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    await h.navigate(id, 'r1');
    assert.equal(modal.classList.contains('gc-manual-show-nav'), false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(h.document.activeElement, h.document.querySelector('.gc-manual-pane'));
    assert.equal(h.document.querySelector('.gc-manual-pane').scrollTop, 0);
    assert.equal(h.document.querySelector('.gc-manual-article').getAttribute('data-manual-passage'), id);
  }
});
test('phone drawer and tools start collapsed; overlay closes via button/shade/Escape and restores focus', async t => {
  for (const width of [390, 760]) {
    const h = harness(t); h.window.innerWidth = width; await h.openManual();
    const modal = h.document.getElementById('gc-manual-modal');
    const toggle = h.document.querySelector('.gc-manual-nav-toggle');
    const close = h.document.querySelector('.gc-manual-nav-close');
    const shade = h.document.querySelector('.gc-manual-nav-shade');
    const reader = h.document.querySelector('.gc-manual-reader');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(shade.hidden, true);
    assert.equal(h.document.querySelector('.gc-manual-tools-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(h.document.querySelector('.gc-manual-tool-groups').hidden, true);
    for (const method of ['button', 'shade', 'Escape']) {
      toggle.click();
      assert.equal(modal.classList.contains('gc-manual-show-nav'), true);
      assert.equal(shade.hidden, false); assert.equal(reader.inert, true);
      assert.equal(h.document.querySelector('.gc-manual-header').inert, true);
      assert.equal(h.document.activeElement, close);
      if (method === 'button') close.click();
      else if (method === 'shade') shade.click();
      else h.document.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
      assert.equal(modal.classList.contains('gc-manual-show-nav'), false);
      assert.equal(shade.hidden, true); assert.equal(reader.inert, false);
      assert.equal(h.document.activeElement, toggle);
      assert.equal(h.document.getElementById('gc-manual-modal'), modal);
    }
    h.document.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(h.document.getElementById('gc-manual-modal'), null);
  }
});
test('desktop sidebar opens by default, does not block the reader and stays open after navigation or tool selection', async t => {
  const response = fixture(); response.tools = [{ id: 'a', category: 'action', status: 'available', name: 'Tool', passageId: 'topic' }];
  const h = harness(t, response); await h.openManual();
  const modal = h.document.getElementById('gc-manual-modal');
  const toggle = h.document.querySelector('.gc-manual-nav-toggle');
  const reader = h.document.querySelector('.gc-manual-reader');
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(modal.classList.contains('gc-manual-nav-overlay'), false);
  assert.equal(h.document.querySelector('.gc-manual-nav-shade').hidden, true);
  assert.equal(reader.inert, false);
  await h.navigate('topic', 'r1'); assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  h.document.querySelector('.gc-manual-tools-toggle').click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  h.document.querySelector('.gc-manual-tool button').click(); await settle();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  toggle.click(); assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  modal.style.width = '600px'; h.context.syncNavigationLayout();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  modal.style.width = '1000px'; h.context.syncNavigationLayout();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  toggle.click(); modal.style.width = '600px'; h.context.syncNavigationLayout();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  toggle.click(); assert.equal(reader.inert, true);
  modal.style.width = '1000px'; h.context.syncNavigationLayout();
  assert.equal(reader.inert, false); assert.equal(toggle.getAttribute('aria-expanded'), 'true');
});
test('drawer CSS overlays a partial-width left panel without hiding the reader and respects reduced motion', () => {
  const css = read('manual.css');
  assert.match(css, /width:min\(320px,85%\)/);
  assert.match(css, /inset:0 auto 0 0/);
  assert.match(css, /gc-manual-nav-enter/);
  assert.doesNotMatch(css, /gc-manual-show-nav \.gc-manual-reader \{ display:none/);
  assert.match(css, /prefers-reduced-motion:reduce[^\n]*animation:none/);
});
test('navigation header is outside its scrolling list; desktop columns animate and colors use LibreChat tokens', async t => {
  const h = harness(t); await h.openManual();
  const nav = h.document.getElementById('gc-manual-nav');
  const header = h.document.querySelector('.gc-manual-nav-header');
  const list = h.document.querySelector('.gc-manual-nav-list');
  assert.equal(header.parentNode, nav); assert.equal(list.parentNode, nav);
  assert.equal(list.contains(header), false);
  assert.equal(header.querySelector('h2').textContent, 'Onderwerpen');
  const css = read('manual.css');
  assert.match(css, /grid-template-columns:0px minmax\(0,1fr\)/);
  assert.match(css, /transition:grid-template-columns \.24s cubic-bezier/);
  assert.match(css, /\.gc-manual-nav-header \{ display:none; \}/);
  assert.doesNotMatch(css, /\.gc-manual-nav-header[^\n]*position:sticky/);
  for (const token of ['surface-dialog', 'text-primary', 'border-medium', 'surface-sidebar', 'surface-nav-selected', 'accent-primary']) {
    assert.ok(css.includes(`var(--${token},`));
  }
  assert.match(css, /\.gc-manual-nav-list \{[^\n]*overflow-y:auto/);
  assert.match(css, /prefers-reduced-motion:reduce[^\n]*transition:none/);
});
test('notice belongs to the reader before the item title and the mobile header has dedicated navigation/close rows', async t => {
  const h = harness(t); await h.openManual();
  const pane = h.document.querySelector('.gc-manual-pane');
  const intro = h.document.querySelector('.gc-manual-intro');
  assert.equal(pane.children[0], intro);
  assert.equal(pane.children[1], h.document.querySelector('.gc-manual-article'));
  await h.navigate('topic', 'r1'); assert.equal(pane.children[0], intro);
  const list = h.document.querySelector('.gc-manual-nav-list');
  assert.equal(list.getAttribute('tabindex'), '0');
  const css = read('manual.css');
  assert.match(css, /grid-template-areas:'nav close' 'title tools'/);
  assert.match(css, /gc-manual-full-toggle, #gc-manual-modal \.gc-manual-print-toggle \{ display:none/);
  assert.match(css, /\.gc-manual-nav-list \{[^\n]*flex:1 1 0[^\n]*touch-action:pan-y[^\n]*-webkit-overflow-scrolling:touch/);
});
test('tool and retrieval selections collapse overviews on every device, including the active passage', async t => {
  for (const width of [390, 760, 1000]) {
    const response = fixture();
    response.tools = [
      { id: 'action', name: 'Testtool', category: 'action', status: 'available', passageId: 'topic' },
      { id: 'retrieval', name: 'Testkoppeling', category: 'retrieval', status: 'available', passageId: 'intro' },
    ];
    const h = harness(t, response); await h.openManual();
    h.document.getElementById('gc-manual-modal').style.width = `${width}px`;
    const toggle = h.document.querySelector('.gc-manual-tools-toggle');
    const groups = h.document.querySelector('.gc-manual-tool-groups');
    for (const index of [0, 0, 1, 1]) {
      if (groups.hidden) toggle.click();
      h.document.querySelectorAll('.gc-manual-tool button')[index].click(); await settle();
      assert.equal(groups.hidden, true);
      assert.equal(toggle.getAttribute('aria-expanded'), 'false');
      assert.equal(h.document.activeElement, h.document.querySelector('.gc-manual-pane'));
      assert.equal(h.document.querySelector('.gc-manual-article').getAttribute('data-manual-passage'), index ? 'intro' : 'topic');
    }
  }
});
test('related passage buttons reveal the mobile reader and failed navigation is not hidden behind TOC', async t => {
  const h = harness(t); h.window.innerWidth = 390; await h.openManual();
  h.document.querySelector('.gc-manual-related button').click(); await settle();
  assert.equal(h.document.querySelector('.gc-manual-article').getAttribute('data-manual-passage'), 'topic');
  h.document.querySelector('.gc-manual-nav-toggle').click();
  await h.navigate('unknown', 'r1');
  assert.equal(h.document.getElementById('gc-manual-modal').classList.contains('gc-manual-show-nav'), false);
  assert.match(h.document.querySelector('.gc-manual-pane').textContent, /Passage niet beschikbaar/);
});
test('decorative blue bars are absent while keyboard focus remains visible and narrow questions stack', () => {
  const css = read('manual.css');
  assert.doesNotMatch(read('help.js'), /gc-manual-highlight/);
  assert.doesNotMatch(css, /gc-manual-highlight|border-left:4px solid #2188cc/);
  assert.match(css, /:focus-visible \{ outline:3px solid var\(--manual-accent\)/);
  for (const marker of ['@media(max-width:760px)', '@container manual (max-width:760px)']) {
    const block = css.slice(css.indexOf(marker));
    assert.match(block, /\.gc-manual-question \{ grid-template-columns:minmax\(0,1fr\); \}/);
  }
});
test('header groups left navigation with the title and keeps window actions separate; reader and form share a bounded column', async t => {
  const h = harness(t); await h.openManual();
  const leading = h.document.querySelector('.gc-manual-header-leading');
  const actions = h.document.querySelector('.gc-manual-actions');
  assert.equal(leading.children[0], h.document.querySelector('.gc-manual-nav-toggle'));
  assert.equal(leading.children[1], h.document.getElementById('gc-manual-title'));
  assert.equal(actions.contains(h.document.querySelector('.gc-manual-nav-toggle')), false);
  assert.equal(actions.children.length, 5);
  // The tour button sits with the window actions and stays hidden while the tour is not available.
  assert.equal(actions.children[2], h.document.querySelector('.gc-manual-tour-toggle'));
  assert.equal(actions.children[2].hidden, true);
  assert.equal(actions.children[3], h.document.querySelector('.gc-manual-tools'));
  assert.equal(actions.children[4], h.document.querySelector('.gc-manual-close'));
  assert.equal(h.document.querySelector('.gc-manual-close').textContent, '×');
  assert.equal(h.document.querySelector('.gc-manual-close').getAttribute('aria-label'), 'Handleiding sluiten');
  assert.equal(actions.contains(h.document.querySelector('.gc-manual-tools')), true);
  const css = read('manual.css');
  assert.match(css, /#gc-manual-backdrop \{[^\n]*align-items:center; justify-content:center/);
  assert.match(css, /--manual-content-width:760px/);
  assert.match(css, /width:min\(1040px,100%\)/);
  assert.match(css, /height:min\(720px,calc\(100dvh - 48px\)\)/);
  assert.match(css, /grid-template-columns:272px minmax\(0,1fr\)/);
  assert.match(css, /\.gc-manual-article \{[^\n]*max-width:var\(--manual-content-width\); margin-inline:auto/);
  assert.match(css, /\.gc-manual-question \{[^\n]*max-width:var\(--manual-content-width\)[^\n]*grid-template-columns:minmax\(0,1fr\) auto/);
});
test('catalog, category and direct article citations never render or request an article', async t => {
  const h = harness(t); await h.openManual();
  assert.doesNotMatch(h.document.body.textContent, /GEHEIM/);
  assert.equal(h.document.querySelector('.gc-manual-related').children.length, 1);
  for (const id of ['error', 'errors', 'unknown']) {
    await h.openManual({ id, revision: 'r1' });
    assert.doesNotMatch(h.document.body.textContent, /GEHEIM/);
    assert.equal(h.calls.some(call => call.route === 'get' && call.params.id === id), false);
  }
  const result = await h.browserDocument(); assert.equal(result.errorCategories.length, 0);
  assert.ok(result.passages.every(passage => passage.kind !== 'articles'));
});
test('article-kind masquerading as a topic, wrong exact ID, hidden passage and stale revision fail closed', async t => {
  for (const change of [passage => passage.kind = 'articles', passage => passage.kind = 'article', passage => passage.id = 'other', passage => passage.hiddenReasons = [], passage => delete passage.kind]) {
    const h = harness(t); await h.openManual(); const response = fixture();
    change(response.passages[1]);
    // TOC remains the previously validated snapshot; get returns malformed data.
    h.setResponse(response);
    if (response.passages[1].id === 'other') h.context.manualRequest = async () => ({ revision: 'r1', passage: response.passages[1] });
    await h.navigate('topic', 'r1');
    assert.equal(h.document.querySelector('.gc-manual-article'), null);
    assert.equal(h.document.querySelector('.gc-manual-pane').children[0].textContent, 'Passage niet beschikbaar');
  }
  const h = harness(t); await h.openManual(); await h.navigate('intro', 'old');
  assert.equal(h.document.querySelector('.gc-manual-article'), null);
});
test('print only includes permitted chapter/topic passages even with catalog IDs injected into sections', async t => {
  const response = fixture(); response.sections[0].items.push({ id: 'error', title: 'GEHEIM ARTIKEL' });
  response.sections.push({ id: 'errors', title: 'GEHEIME CATALOGUS', items: [] });
  response.passages.push({ id: 'orphan', kind: 'topics', title: 'ORPHAN', html: 'ORPHAN' });
  const h = harness(t, response); await h.openManual(); await h.printManual();
  assert.match(h.window.printed, /Veilige intro/); assert.match(h.window.printed, /Veilige tekst/);
  assert.doesNotMatch(h.window.printed, /GEHEIM|ORPHAN|Problemen en foutmeldingen/);
  h.window.dispatch('afterprint'); assert.equal(h.document.getElementById('gc-manual-print'), null);
});
test('eight edge handles, fullscreen restoration and observer/focus/inert cleanup', async t => {
  const h = harness(t); await h.openManual();
  const modal = h.document.getElementById('gc-manual-modal');
  assert.equal(h.trigger.inert, true); assert.equal(h.document.activeElement.localName, 'div');
  const handles = h.document.querySelectorAll('.gc-manual-resize'); assert.equal(handles.length, 8);
  assert.equal(h.document.querySelector('input[type="range"]'), null);
  const west = h.document.querySelector('.gc-manual-resize-w');
  west.dispatch('pointerdown', { button: 0, pointerId: 7, clientX: 220, clientY: 300, preventDefault() {} });
  west.dispatch('pointermove', { pointerId: 7, clientX: 320, clientY: 300 });
  assert.equal(modal.style.left, '320px'); assert.equal(modal.style.width, '900px');
  west.dispatch('pointercancel'); assert.equal(west.capture, null);
  const full = h.document.querySelector('.gc-manual-full-toggle'); full.click();
  assert.equal(full.getAttribute('aria-pressed'), 'true'); assert.ok(handles.every(handle => handle.hidden));
  full.click(); assert.ok(handles.every(handle => !handle.hidden)); assert.equal(modal.style.width, '900px');
  h.window.innerWidth = 390; h.window.innerHeight = 280; h.window.dispatch('resize');
  assert.ok(handles.every(handle => handle.hidden));
  h.closeHelpModal(); assert.equal(h.document.activeElement, h.trigger); assert.equal(h.trigger.inert, false);
  assert.ok(h.observers.every(observer => observer.disconnected)); assert.equal(h.window.listeners.resize.length, 0);
});
test('CSS provides eight cursor directions, viewport constraints, mobile and narrow-window reflow, isolated print', () => {
  const css = read('manual.css');
  assert.match(css, /cursor:ns-resize/); assert.match(css, /cursor:ew-resize/); assert.match(css, /cursor:nesw-resize/); assert.match(css, /cursor:nwse-resize/);
  assert.doesNotMatch(css, /resize:both|gc-manual-sizing/); assert.match(css, /max-width:calc\(100vw - 48px\)/);
  assert.match(css, /min-height:min\(320px,calc\(100dvh - 48px\)\)/);
  assert.match(css, /@container manual \(max-width:760px\)/);
  assert.match(css, /@media\(max-width:760px\)[\s\S]*?gc-manual-resize \{ display:none/);
  assert.match(css, /body > \*:not\(#gc-manual-print\)/);
  assert.doesNotMatch(css, /gc-manual-search|gc-manual-snippet/);
});
test('production renderer keeps safe HTML and rejects executable markup', async t => {
  const response = fixture(); response.passages[0].html = '<p onclick="bad()">Safe<script>BAD SCRIPT</script><img src=x onerror="bad()"><a href="javascript:bad()">Link</a></p>';
  const h = harness(t, response); await h.openManual();
  const article = h.document.querySelector('.gc-manual-article');
  assert.doesNotMatch(article.innerHTML, /onclick|onerror|javascript:|BAD SCRIPT|<script|<img/);
  await settle();
});
test('late get after closing cannot restore a dialog or article', async t => {
  const h = harness(t); await h.openManual();
  let resolve;
  h.context.manualRequest = () => new Promise(done => { resolve = done; });
  const pending = h.navigate('topic', 'r1'); h.closeHelpModal();
  resolve({ revision: 'r1', passage: fixture().passages[1] }); await pending;
  assert.equal(h.document.getElementById('gc-manual-modal'), null);
  assert.equal(h.document.querySelector('.gc-manual-article'), null);
  assert.equal(h.document.activeElement, h.trigger);
});
test('revision changes, account visibility refresh and logout clear formerly readable passages', async t => {
  const h = harness(t); await h.openManual(); await h.navigate('topic', 'r1');
  const response = fixture(); response.sections[0].items = []; response.passages = response.passages.filter(passage => passage.id !== 'topic');
  h.setResponse(response);
  await vm.runInContext('recheckManual(true, true)', h.context);
  assert.equal(h.document.querySelector('.gc-manual-article'), null);
  assert.equal(h.document.querySelectorAll('[data-manual-id]').some(button => button.getAttribute('data-manual-id') === 'topic'), false);
  h.context.manualRequest = async route => route === 'config' ? { enabled: true, revision: 'r2', autoOpen: 'never' } : { ...response, revision: 'r2' };
  await vm.runInContext('recheckManual(true)', h.context);
  await h.navigate('intro', 'r1'); assert.equal(h.document.querySelector('.gc-manual-article'), null);
  vm.runInContext('suspendManual()', h.context);
  assert.equal(h.document.getElementById('gc-manual-modal'), null); assert.equal(h.trigger.inert, false);
});
test('stale print document never gets mounted or printed', async t => {
  const h = harness(t); await h.openManual(); const response = fixture();
  response.revision = 'old'; h.setResponse(response); await h.printManual();
  assert.equal(h.document.getElementById('gc-manual-print'), null); assert.equal(h.window.printed, undefined);
});

test('deep-linked topic expands owning chapter, selects and scrolls topic; one chapter row opens body', async t => {
  const h = harness(t); await h.openManual({ id: 'topic', revision: 'r1' });
  const selected = h.document.querySelector('[aria-current="page"]');
  assert.equal(selected.getAttribute('data-manual-id'), 'topic'); assert.equal(selected.scrolled, undefined);
  assert.equal(h.document.querySelector('.gc-manual-pane').focusOptions.preventScroll, true);
  assert.equal(h.document.querySelector('.gc-manual-chapter').getAttribute('aria-expanded'), 'true');
  assert.equal(h.window.location.pathname, '/c/new'); assert.equal(h.window.location.search, '');
  h.document.querySelector('.gc-manual-chapter').click(); await settle();
  assert.equal(h.document.querySelector('[aria-current="page"]').getAttribute('data-manual-id'), 'intro');
  assert.equal(h.document.querySelector('.gc-manual-chapter').getAttribute('aria-expanded'), 'false');
});

test('authenticated tools menu lives in the header and navigates only available permitted IDs', async t => {
  const response = fixture(); response.tools = [
    { id: 'a', category: 'action', status: 'available', name: 'Handeling', passageId: 'topic' },
    { id: 'b', category: 'retrieval', status: 'disabled', name: 'Informatie', passageId: 'topic', sourceName: 'SECRET SOURCE', reason: 'SECRET REASON' },
    { id: 'c', category: 'action', status: 'available', name: 'Onzichtbaar', passageId: 'error' },
    { id: 'd', category: 'retrieval', status: 'unknown', name: 'Onbekende tool', passageId: 'topic' },
  ];
  const h = harness(t, response); await h.openManual();
  assert.equal(h.document.querySelector('.gc-manual-intro span').textContent, 'Je kunt ook je vraag aan de chatbot stellen. Antwoorden op basis van deze handleiding zijn alleen beschikbaar als de handleidingfunctie voor de chatbot is ingeschakeld.');
  const overview = h.document.querySelector('.gc-manual-tools');
  assert.match(overview.textContent, /Beschikbare tools/); assert.match(overview.textContent, /Tools/); assert.match(overview.textContent, /Informatie ophalen/);
  assert.doesNotMatch(overview.textContent, /SECRET|Handelingen uitvoeren/); assert.equal(overview.querySelectorAll('button').length, 3);
  assert.equal(overview.querySelectorAll('.gc-manual-tool button').length, 1);
  const groups = overview.querySelectorAll('.gc-manual-tool-group');
  assert.equal(groups.length, 2);
  assert.ok(groups.every(group => group.tagName === 'SECTION'));
  assert.equal(groups[0].querySelector('h3').textContent, 'Tools');
  assert.equal(groups[1].querySelector('h3').textContent, 'Informatie ophalen');
  assert.equal(overview.querySelector('.gc-manual-tools-toggle').textContent, 'Beschikbare tools');
  assert.doesNotMatch(overview.textContent, /niet beschikbaar|Uitgeschakeld|Onbekende tool|Onzichtbaar/);
  assert.equal(overview.querySelectorAll('.gc-manual-tool-status,.gc-manual-tool-count').length, 0);
  overview.querySelector('.gc-manual-tool button').click(); await settle();
  assert.equal(h.document.querySelector('[aria-current="page"]').getAttribute('data-manual-id'), 'topic');
});

test('tools popover closes via button, outside click, Escape or selection; arrow keys enter its permitted options', async t => {
  const response = fixture(); response.tools = [
    { id: 'a', category: 'action', status: 'available', name: 'Tool A', passageId: 'topic' },
    { id: 'b', category: 'retrieval', status: 'available', name: 'Tool B', passageId: 'intro' },
  ];
  const h = harness(t, response); await h.openManual();
  const toggle = h.document.querySelector('.gc-manual-tools-toggle');
  const panel = h.document.querySelector('.gc-manual-tool-groups');
  const closed = () => { assert.equal(panel.hidden, true); assert.equal(toggle.getAttribute('aria-expanded'), 'false'); };
  toggle.click(); assert.equal(panel.hidden, false);
  h.document.querySelector('.gc-manual-tools-close').click(); closed(); assert.equal(h.document.activeElement, toggle);
  toggle.click(); h.document.dispatch('click', { target: h.document.querySelector('.gc-manual-article') }); closed();
  toggle.click(); h.document.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} }); closed();
  assert.ok(h.document.getElementById('gc-manual-modal'));
  toggle.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
  const entries = h.document.querySelectorAll('.gc-manual-tool button');
  assert.equal(h.document.activeElement, entries[0]);
  panel.dispatch('keydown', { key: 'End', preventDefault() {} }); assert.equal(h.document.activeElement, entries[1]);
  entries[1].click(); await settle(); closed();
  assert.equal(h.document.querySelector('.gc-manual-article').getAttribute('data-manual-passage'), 'intro');
  assert.equal(h.document.activeElement, h.document.querySelector('.gc-manual-pane'));
});
test('resize keeps default dimensions until explicitly dragged and disconnects its layout observer', async t => {
  const h = harness(t); await h.openManual();
  const modal = h.document.getElementById('gc-manual-modal');
  assert.equal(modal.style.height, undefined); assert.equal(modal.style.position, undefined);
  const handle = h.document.querySelector('.gc-manual-resize-s');
  handle.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 500, clientY: 900, preventDefault() {} });
  handle.dispatch('pointermove', { pointerId: 1, clientX: 500, clientY: 850 });
  handle.dispatch('pointerup');
  assert.equal(modal.style.height, '750px'); assert.equal(modal.style.position, 'fixed');
  h.closeHelpModal(); assert.ok(h.observers.every(observer => observer.disconnected));
});
test('manual question explicit click sends once, preserves draft, and never routes', async t => {
  const h = harness(t); let draft = '  Existing draft\n ', epoch = 1, focused = false, sends = 0;
  const scope = Symbol();
  h.window.addEventListener('govchat:manual-composer', event => event.detail.accept({
    read: () => ({ userId: 'owned-user', scope, epoch, draft }),
    send(expected, prompt) { assert.equal(expected.epoch, epoch); assert.doesNotMatch(prompt, /Existing draft/); assert.match(prompt, /Hoe werkt dit/); sends++; epoch++; return true; },
    focus() { assert.equal(h.document.getElementById('gc-manual-backdrop'), null); assert.equal(h.trigger.inert, false); focused = true; },
  }));
  await h.openManual({ id: 'topic', revision: 'r1' });
  assert.equal(sends, 0);
  h.document.getElementById('gc-manual-question').value = 'Hoe werkt dit?';
  h.document.querySelector('.gc-manual-question button').click();
  h.document.querySelector('.gc-manual-question button').click(); await settle();
  assert.equal(draft, '  Existing draft\n '); assert.equal(sends, 1); assert.equal(focused, true);
  assert.equal(h.document.querySelector('.gc-manual-draft-decision'), null);
  assert.equal(h.window.location.search, ''); assert.equal(h.window.location.pathname, '/c/new');
  // Opening reuses its fresh document; handoff still performs its own get.
  assert.equal(h.calls.filter(call => call.route === 'get' && call.params.id === 'topic').length, 1);
});

test('current empty permission scope cannot authorize handoff despite previously readable passage', async t => {
  const h = harness(t); let commits = 0;
  h.window.addEventListener('govchat:manual-composer', event => event.detail.accept({
    read: () => ({ userId: 'owned-user', scope: 'existing-chat', epoch: 1, draft: '' }),
    send() { commits++; return true; }, focus() {},
  }));
  await h.openManual({ id: 'topic', revision: 'r1' });
  const response = fixture(); response.sections = []; response.passages = []; h.setResponse(response);
  h.document.getElementById('gc-manual-question').value = 'Question';
  h.document.querySelector('.gc-manual-question button').click(); await settle();
  assert.equal(commits, 0);
  // The current TOC denial prevents even a handoff get; opening needed none.
  assert.equal(h.calls.filter(call => call.route === 'get' && call.params.id === 'topic').length, 0);
  assert.equal(h.document.querySelector('.gc-manual-article'), null);
  assert.equal(h.document.querySelector('[aria-current="page"]'), null);
});

test('lost pointer capture and logout/close release an active resize', async t => {
  const h = harness(t); await h.openManual();
  const handle = h.document.querySelector('.gc-manual-resize-ne');
  const start = () => handle.dispatch('pointerdown', { button: 0, pointerId: 7, clientX: 1220, clientY: 100 });
  start(); handle.dispatch('lostpointercapture'); assert.equal(handle.capture, null);
  start(); vm.runInContext('suspendManual()', h.context);
  assert.equal(handle.capture, null); assert.equal(h.document.querySelector('.gc-manual-resize'), null);
  assert.equal(h.trigger.inert, false); assert.equal(h.window.listeners.resize.length, 0);
});

test('repeated navigation uses only local scrolling, keeps header/tools/root/URL stable and performs no auth or overview reads', async t => {
  const response = fixture(); response.tools = [{ id: 'a', category: 'action', status: 'available', name: 'Tool', passageId: 'topic' }];
  const h = harness(t, response); await h.openManual();
  const tools = h.document.querySelector('.gc-manual-tools'), header = h.document.querySelector('.gc-manual-header');
  const toggle = tools.querySelector('.gc-manual-tools-toggle'); toggle.click();
  const nav = h.document.querySelector('.gc-manual-nav-list'), pane = h.document.querySelector('.gc-manual-pane');
  nav.scrollTop = 120; h.document.documentElement.scrollTop = 47;
  let auth = 0; h.context.manualAuthBootstrap = async () => { auth++; return 'owned-user'; };
  const initialCalls = h.calls.length, headerBox = header.getBoundingClientRect();
  for (const id of ['topic', 'second', 'intro', 'topic', 'second', 'topic']) {
    await h.navigate(id, 'r1');
    assert.equal(h.document.querySelector('.gc-manual-tools'), tools);
    assert.equal(tools.querySelector('.gc-manual-tools-toggle'), toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(h.document.documentElement.scrollTop, 47); assert.equal(nav.scrollTop, 120); assert.equal(pane.scrollTop, 0);
    assert.deepEqual(header.getBoundingClientRect(), headerBox);
    assert.ok(h.document.querySelectorAll('[data-manual-id]').every(button => !button.scrolled));
  }
  const getCount = h.calls.length; await h.navigate('topic', 'r1'); assert.equal(h.calls.length, getCount);
  assert.equal(auth, 0); assert.ok(h.calls.slice(initialCalls).every(call => call.route === 'get'));
  assert.equal(h.window.location.pathname + h.window.location.search, '/c/new');
  assert.equal(h.document.querySelector('.gc-manual-status').classList.contains('gc-manual-status-quiet'), true);
  // An already visible selection leaves the sidebar alone; a hidden one moves
  // only nav.scrollTop, not the root or header.
  const selected = nav.querySelector('[aria-current="page"]');
  nav.getBoundingClientRect = () => ({ top: 100, bottom: 500 });
  selected.getBoundingClientRect = () => ({ top: 180, bottom: 220 });
  const source = read('help.js'); assert.doesNotMatch(source, /scrollIntoView|replaceState|location\.reload/);
});

test('access revalidation coalesces and retains exact HTML/nav/tools/expansion/scroll until verified; unchanged data does not rebuild', async t => {
  const response = fixture(); response.tools = [{ id: 'a', category: 'action', status: 'available', name: 'Tool', passageId: 'topic' }];
  const h = harness(t, response); await h.openManual({ id: 'topic', revision: 'r1' });
  const article = h.document.querySelector('.gc-manual-article'), nav = h.document.querySelector('.gc-manual-nav-list');
  const chapter = nav.querySelector('.gc-manual-chapter'), overview = h.document.querySelector('.gc-manual-tool-groups');
  const toggle = h.document.querySelector('.gc-manual-tools-toggle');
  toggle.click(); // An explicit expansion must survive access-only refreshes.
  const pane = h.document.querySelector('.gc-manual-pane'); pane.scrollTop = 251; nav.scrollTop = 72;
  let finish, documents = 0, configs = 0;
  h.context.manualRequest = async route => {
    if (route === 'config') { configs++; return { enabled: true, revision: 'r1', autoOpen: 'never' }; }
    if (route === 'document') { documents++; return new Promise(resolve => { finish = resolve; }); }
    throw new Error('Unnecessary request: ' + route);
  };
  const pending = vm.runInContext('recheckManual(true, true)', h.context);
  const duplicate = vm.runInContext('recheckManual(true, true)', h.context); await settle();
  assert.equal(h.document.getElementById('gc-manual-modal').getAttribute('aria-busy'), 'true');
  assert.equal(h.document.querySelector('.gc-manual-article'), article);
  assert.equal(nav.querySelector('.gc-manual-chapter'), chapter); assert.equal(chapter.disabled, true);
  assert.equal(h.document.querySelector('.gc-manual-tool-groups'), overview); assert.equal(pane.scrollTop, 251);
  await h.navigate('second', 'r1'); assert.equal(h.document.querySelector('.gc-manual-article'), article);
  finish(response); await Promise.all([pending, duplicate]);
  assert.equal(documents, 1); assert.equal(configs, 1);
  assert.equal(h.document.querySelector('.gc-manual-article'), article); assert.equal(nav.querySelector('.gc-manual-chapter'), chapter);
  assert.equal(h.document.querySelector('.gc-manual-tool-groups'), overview);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true'); assert.equal(chapter.getAttribute('aria-expanded'), 'true');
  assert.equal(pane.scrollTop, 251); assert.equal(nav.scrollTop, 72); assert.equal(chapter.disabled, false);
  assert.equal(h.document.getElementById('gc-manual-modal').getAttribute('aria-busy'), 'false');
});

test('account replacement during revalidation clears old authorized text and tools; late reads after logout cannot restore', async t => {
  const h = harness(t); await h.openManual();
  h.context.manualAuthBootstrap = async () => 'different-account';
  await vm.runInContext('recheckManual(true, true)', h.context);
  assert.equal(h.document.querySelector('.gc-manual-article'), null);
  assert.equal(h.document.querySelectorAll('[data-manual-id]').length, 0);
  assert.match(h.document.querySelector('.gc-manual-pane').textContent, /UNAUTHORIZED/);
});

test('plain list mode never renders health, status labels or counts even from older responses', async t => {
  const response = fixture(); response.tools = ['healthy', 'unhealthy', 'unknown'].map((state, i) => ({
    id: 'tool' + i, category: i ? 'retrieval' : 'action', status: 'available', name: 'Tool ' + i, passageId: 'topic',
    health: { state, label: 'Verified label', checkedAt: null, scope: 'Authenticated scope' },
  }));
  response.tools.push({ ...response.tools[0], id: 'unverified', health: { state: 'healthy', label: '<script>bad</script>', checkedAt: null } });
  const h = harness(t, response); await h.openManual();
  const overview = h.document.querySelector('.gc-manual-tools');
  assert.equal(overview.querySelectorAll('.gc-manual-tool-status,.gc-manual-tool-count').length, 0);
  assert.equal(overview.querySelectorAll('.gc-manual-tool button').length, 4);
  assert.doesNotMatch(overview.textContent, /Verified label|Authenticated scope|script|bad|Niet getest|Bronstatus/);
});

test('click back on visible passage cancels intervening read without clearing text or allowing late navigation', async t => {
  const h = harness(t); await h.openManual();
  const article = h.document.querySelector('.gc-manual-article');
  let finish;
  h.context.manualRequest = () => new Promise(resolve => { finish = resolve; });
  const pending = h.navigate('topic', 'r1');
  assert.equal(h.document.querySelector('.gc-manual-article'), article);
  await h.navigate('intro', 'r1'); finish({ revision: 'r1', passage: fixture().passages[1] }); await pending;
  assert.equal(h.document.querySelector('.gc-manual-article'), article);
  assert.equal(h.document.querySelector('[aria-current="page"]').getAttribute('data-manual-id'), 'intro');
  assert.equal(h.document.querySelector('.gc-manual-pane').getAttribute('aria-busy'), 'false');
});

test('coalesced focus/route content check upgrades a pending metadata-only check without duplicate requests', async t => {
  const h = harness(t); await h.openManual();
  let finish, configs = 0, documents = 0;
  h.context.manualRequest = async route => {
    if (route === 'config') { configs++; return new Promise(resolve => { finish = resolve; }); }
    if (route === 'document') { documents++; return fixture(); }
    throw new Error('Unnecessary request');
  };
  const metadata = vm.runInContext('recheckManual(true, false)', h.context);
  const content = vm.runInContext('recheckManual(true, true)', h.context);
  finish({ enabled: true, revision: 'r1', autoOpen: 'never' }); await Promise.all([metadata, content]);
  assert.equal(configs, 1); assert.equal(documents, 1);
  assert.equal(h.document.querySelector('.gc-manual-article').textContent, 'WelkomVeilige intro');
});
