'use strict';
// The announcement bar: what the browser accepts, when it shows, and that the
// text is placed as text. Runs the real module against a small stand-in DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('overlay/src/shared/announcement.js').replace(/^export /gm, '').replace(/import\.meta\.url/g, '"https://chat.example/govchat-overlay/src/shared/announcement.js"');

function element(tag) {
  const node = {
    tagName: tag.toUpperCase(), children: [], dataset: {}, attributes: {}, listeners: {}, className: '', textContent: '', parent: null,
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    append(...items) { for (const item of items) { const child = typeof item === 'string' ? { text: item } : item; child.parent = this; this.children.push(child); } },
    prepend(item) { item.parent = this; this.children.unshift(item); },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    getBoundingClientRect() { return { height: 40.2 }; },
  };
  return node;
}
const flatten = node => [node, ...(node.children || []).flatMap(flatten)];
function page({ announcement, status = 200, now = Date.parse('2027-01-15T12:00:00Z'), stored = null } = {}) {
  const body = element('body'), head = element('head');
  const classes = new Set(), properties = new Map(), storage = new Map(stored ? [['gc_announcement_dismissed', stored]] : []);
  const timers = [];
  const document = {
    readyState: 'complete', body, head, visibilityState: 'visible',
    documentElement: { classList: { add: name => classes.add(name), remove: name => classes.delete(name) }, style: { setProperty: (key, value) => properties.set(key, value), removeProperty: key => properties.delete(key) } },
    createElement: element, createTextNode: text => ({ text }),
    getElementById: id => flatten(body).find(node => node.id === id) || null,
    querySelector: selector => (selector === 'link[data-gc-announcement]' ? head.children.find(node => node.attributes?.['data-gc-announcement'] !== undefined) || null : null),
    addEventListener() {},
  };
  const requests = [];
  const context = vm.createContext({
    document, URL, Object, Number, Math, JSON,
    Date: class extends Date { static now() { return now; } },
    window: { localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }, addEventListener() {} },
    fetch: async (url, options) => { requests.push({ url, options }); return { ok: status === 200, json: async () => announcement }; },
    setTimeout: (handler, ms) => { timers.push({ handler, ms }); return timers.length; }, clearTimeout() {}, setInterval() {},
  });
  vm.runInContext(source, context);
  const bar = () => document.getElementById('gc-announcement');
  return { context, body, head, classes, properties, storage, timers, requests, bar, settle: () => new Promise(resolve => setImmediate(resolve)) };
}
const shown = extra => ({ version: 1, enabled: true, id: '0123456789abcdef', text: 'Vanavond onderhoud.', level: 'waarschuwing', link: null, startsAt: null, endsAt: null, dismissible: true, ...extra });
const textOf = node => flatten(node).map(item => item.text ?? (item.children?.length ? '' : item.textContent) ?? '').join('');

test('the browser accepts only the published form', () => {
  const { context } = page({ announcement: { version: 1, enabled: false } });
  const valid = value => context.validAnnouncement(value);
  assert.equal(valid(shown()).text, 'Vanavond onderhoud.');
  assert.equal(valid(shown({ link: { url: '/start/', label: 'Lees meer' } })).link.internal, true);
  assert.equal(valid(shown({ link: { url: 'https://example.org/status', label: 'Status' } })).link.internal, false);
  for (const broken of [null, [], 'x', { version: 1, enabled: false }, shown({ version: 2 }), shown({ id: 'niet-hex' }), shown({ text: '' }), shown({ text: 'x'.repeat(401) }), shown({ text: 5 }),
    shown({ level: 'rood' }), shown({ level: 'constructor' }), shown({ startsAt: 'morgen' }), shown({ endsAt: 12 }),
    shown({ link: { url: 'javascript:alert(1)', label: 'x' } }), shown({ link: { url: 'http://example.org', label: 'x' } }), shown({ link: { url: '//example.org', label: 'x' } }),
    shown({ link: { url: '/start/', label: '' } }), shown({ link: { url: '/start/' } })]) {
    assert.equal(valid(broken), null, JSON.stringify(broken));
  }
});

test('visibility follows the start, the end and a dismissal of exactly this announcement', () => {
  const { context } = page({ announcement: null });
  const item = context.validAnnouncement(shown({ startsAt: '2027-01-15T10:00:00Z', endsAt: '2027-01-15T18:00:00Z' }));
  const at = (time, dismissed = null, value = item) => ({ ...context.visibility(value, Date.parse(time), dismissed) });
  assert.deepEqual(at('2027-01-15T09:00:00Z'), { visible: false, next: Date.parse('2027-01-15T10:00:00Z') });
  assert.deepEqual(at('2027-01-15T12:00:00Z'), { visible: true, next: Date.parse('2027-01-15T18:00:00Z') });
  assert.deepEqual(at('2027-01-15T18:00:00Z'), { visible: false, next: null });
  assert.equal(at('2027-01-15T12:00:00Z', '0123456789abcdef').visible, false);
  assert.equal(at('2027-01-15T12:00:00Z', 'een-eerdere-mededeling').visible, true);
  // Not dismissible: an old dismissal with the same id does not hide it.
  assert.equal(at('2027-01-15T12:00:00Z', '0123456789abcdef', context.validAnnouncement(shown({ dismissible: false }))).visible, true);
  assert.deepEqual(at('2027-01-15T12:00:00Z', null, null), { visible: false, next: null });
});

test('a valid announcement becomes a bar with plain text, a label and room on the page', async () => {
  const view = page({ announcement: shown({ text: '<img src=x onerror=alert(1)> Vanavond onderhoud.', endsAt: '2027-01-15T18:00:00Z' }) });
  await view.settle();
  assert.equal(view.requests[0].url, '/govchat-overlay/announcement.json');
  assert.deepEqual({ ...view.requests[0].options }, { cache: 'no-cache', credentials: 'omit' });
  const bar = view.bar();
  assert.equal(view.body.children[0], bar);
  assert.equal(bar.className, 'gc-announcement gc-announcement--waarschuwing');
  assert.equal(bar.getAttribute('role'), 'status');
  // The text is a text node: markup in it is shown, not built.
  assert.equal(textOf(bar.children[0]), 'Let op: <img src=x onerror=alert(1)> Vanavond onderhoud.');
  assert.ok(!flatten(bar).some(node => node.tagName === 'IMG' || node.tagName === 'SCRIPT'));
  assert.ok(view.classes.has('gc-has-announcement'));
  assert.equal(view.properties.get('--gc-announcement-height'), '41px');
  assert.match(view.head.children[0].href, /\/govchat-overlay\/src\/shared\/announcement\.css\?v=/);
  // The bar leaves at the end time without a reload.
  assert.equal(view.timers.at(-1).ms, 6 * 3600 * 1000);
});

test('storing is announced at once; links open safely; closing is remembered for this announcement only', async () => {
  const view = page({ announcement: shown({ level: 'storing', link: { url: 'https://status.example.org/', label: 'Bekijk de status' } }) });
  await view.settle();
  const bar = view.bar();
  assert.equal(bar.getAttribute('role'), 'alert');
  const link = flatten(bar).find(node => node.tagName === 'A');
  assert.deepEqual([link.href, link.target, link.rel, link.textContent], ['https://status.example.org/', '_blank', 'noopener noreferrer', 'Bekijk de status']);
  const close = flatten(bar).find(node => node.tagName === 'BUTTON');
  assert.equal(close.getAttribute('aria-label'), 'Mededeling sluiten');
  close.listeners.click();
  assert.equal(view.bar(), null);
  assert.equal(view.storage.get('gc_announcement_dismissed'), '0123456789abcdef');
  assert.ok(!view.classes.has('gc-has-announcement'));
  assert.equal(view.properties.has('--gc-announcement-height'), false);

  const internal = page({ announcement: shown({ link: { url: '/start/', label: 'Naar start' } }) });
  await internal.settle();
  const own = flatten(internal.bar()).find(node => node.tagName === 'A');
  assert.deepEqual([own.href, own.target], ['/start/', undefined]);
});

test('nothing is shown when off, dismissed, not yet started, unreachable or malformed', async () => {
  for (const options of [{ announcement: { version: 1, enabled: false } }, { announcement: shown(), stored: '0123456789abcdef' },
    { announcement: shown({ startsAt: '2027-01-16T08:00:00Z' }) }, { announcement: shown({ endsAt: '2027-01-15T11:00:00Z' }) },
    { announcement: shown(), status: 404 }, { announcement: shown({ level: 'rood' }) }, { announcement: '<html>' }]) {
    const view = page(options);
    await view.settle();
    assert.equal(view.bar(), null, JSON.stringify(options));
    assert.ok(!view.classes.has('gc-has-announcement'));
  }
  const fixed = page({ announcement: shown({ dismissible: false }), stored: '0123456789abcdef' });
  await fixed.settle();
  assert.ok(fixed.bar());
  assert.ok(!flatten(fixed.bar()).some(node => node.tagName === 'BUTTON'));
});

test('the bar is wired into the chat, the apps and the start page, and styled for both themes', () => {
  assert.match(read('overlay/src/overlay.js'), /import "\.\/shared\/announcement\.js\?v=/);
  assert.match(read('overlay/src/apps/start/start.js'), /import "\.\.\/\.\.\/shared\/announcement\.js\?v=/);
  for (const app of ['versimpelaar', 'vertaler', 'transcriptie']) assert.match(read(`overlay/src/apps/${app}/index.html`), /\/govchat-overlay\/src\/overlay\.js\?/, app);
  const module = read('overlay/src/shared/announcement.js');
  assert.doesNotMatch(module, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  assert.doesNotMatch(module, /https?:\/\//);
  const css = read('overlay/src/shared/announcement.css');
  for (const level of ['info', 'waarschuwing', 'storing']) {
    assert.ok(css.includes(`.gc-announcement--${level} {`), level);
    assert.ok(css.includes(`html.dark .gc-announcement--${level} {`), level);
  }
  assert.match(css, /html\.gc-has-announcement #root \{ height: calc\(100dvh - var\(--gc-announcement-height/);
  assert.match(css, /@media print \{ \.gc-announcement \{ display: none; \}/);
  // The admin preview uses the same light colours as the bar.
  const admin = read('services/admin-overlay/admin/views/mededeling-editor.html');
  for (const colour of ['#eff6ff', '#fffbeb', '#fef2f2']) assert.ok(css.includes(colour) && admin.includes(colour), colour);
  // ... and the same word in front of the text.
  for (const label of ['info: "Mededeling"', 'waarschuwing: "Let op"', 'storing: "Storing"']) assert.ok(module.includes(label) && admin.includes(label), label);
});
