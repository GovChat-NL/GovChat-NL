'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const shared = path.join(__dirname, '../../overlay/src/shared');
function load(file, names, extra = {}) {
  const source = fs.readFileSync(path.join(shared, file), 'utf8').replace(/\r\n/g, '\n').replace(/export (async )?function /g, '$1function ');
  const context = vm.createContext({ ...extra });
  vm.runInContext(source + `\nthis.api = {${names}};`, context);
  return context.api;
}
const { resizeGeometry } = load('manual-resize.js', 'resizeGeometry');
const viewport = { width: 1440, height: 1000 };
const box = { left: 220, top: 100, width: 1000, height: 800 };
test('all eight directions anchor opposite edges with minimum and viewport maximum geometry', () => {
  for (const direction of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
    for (const delta of [-10000, -100, 100, 10000]) {
      const result = resizeGeometry(box, direction, delta, delta, viewport);
      assert.ok(result.left >= 24 && result.top >= 24);
      assert.ok(result.left + result.width <= 1416 && result.top + result.height <= 976);
      assert.ok(result.width >= 360 && result.height >= 320);
      if (direction.includes('w')) assert.equal(result.left + result.width, box.left + box.width);
      else assert.equal(result.left, box.left);
      if (direction.includes('n')) assert.equal(result.top + result.height, box.top + box.height);
      else assert.equal(result.top, box.top);
    }
  }
});
const handoff = load('manual-handoff.js', 'captureManualComposer,sameManualComposer,manualQuestionContext,prepareManualHandoff', {
  CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
});
function composer(draft = '') {
  let state = { userId: 'owned', scope: Symbol(), epoch: 1, draft };
  const calls = [];
  const adapter = {
    read: () => state && { ...state },
    send(expected, prompt) {
      if (!state || state.epoch !== expected.epoch || state.draft !== expected.draft) return false;
      calls.push('send'); calls.push(prompt); state.epoch++;
      return true;
    }, focus() { calls.push('focus'); },
  };
  return { session: { adapter, snapshot: adapter.read() }, calls, change(values) { state = values === null ? null : { ...state, ...values }; }, get state() { return state; } };
}
const passage = { id: 'topic', kind: 'topics', title: 'Onderwerp', html: 'NEVER INCLUDED' };
function options(c, overrides = {}) {
  return { session: c.session, userId: 'owned', id: 'topic', revision: 'r1', question: 'Hoe werkt dit?', validate: async () => passage,
    current: () => true, mode: 'prepare', close() { c.calls.push('close'); }, ...overrides };
}
test('first-party bridge requires exactly one adapter, a nonempty authenticated identity and scope', () => {
  const c = composer();
  for (const adapters of [[], [c.session.adapter, c.session.adapter], [{ read: () => ({ userId: '', draft: '', scope: '', epoch: 0 }), commit() {}, focus() {} }]]) {
    assert.equal(handoff.captureManualComposer({ dispatchEvent(event) { adapters.forEach(event.detail.accept); } }), null);
  }
  assert.ok(handoff.captureManualComposer({ dispatchEvent(event) { event.detail.accept(c.session.adapter); } }));
});
test('explicit send closes/releases modal only after accepted native submission', async () => {
  const c = composer(); assert.equal(await handoff.prepareManualHandoff(options(c)), true);
  assert.deepEqual([c.calls[0], ...c.calls.slice(2)], ['send', 'close', 'focus']);
  assert.match(c.calls[1], /Hoe werkt dit\?/); assert.match(c.calls[1], /\/c\/new\?manual=topic&manualRevision=r1/);
  assert.doesNotMatch(c.calls[1], /NEVER INCLUDED|autoSubmit/); assert.equal(c.state.draft, '');
});
test('explicit send preserves exact existing draft and never includes it in question', async () => {
  const c = composer('  Existing\nprivate draft  '), original = c.state.draft;
  assert.deepEqual(c.calls, []);
  assert.equal(await handoff.prepareManualHandoff(options(c)), true); assert.equal(c.state.draft, original);
  assert.doesNotMatch(c.calls[1], /Existing|private draft/);
  assert.equal(await handoff.prepareManualHandoff(options(c)), false);
  assert.equal(c.calls.filter(call => call === 'send').length, 1);
});
test('draft/account/scope/epoch changes during validation, logout, disabled and revision changes abort', async () => {
  const alreadyChanged = composer(); alreadyChanged.change({ epoch: 2 }); let validations = 0;
  assert.equal(await handoff.prepareManualHandoff(options(alreadyChanged, { validate: async () => { validations++; return passage; } })), false);
  assert.equal(validations, 0); // capture belongs to dialog opening, not CTA click
  for (const change of [{ draft: 'changed' }, { userId: 'other' }, { scope: Symbol() }, { epoch: 2 }, null]) {
    const c = composer('draft');
    const result = await handoff.prepareManualHandoff(options(c, { mode: 'append', validate: async () => { c.change(change); return passage; } }));
    assert.equal(result, false); assert.deepEqual(c.calls, []);
  }
  for (const error of ['UNAUTHORIZED', 'MANUAL_DISABLED', 'REVISION_CHANGED', 'PASSAGE_NOT_FOUND']) {
    const c = composer(); await assert.rejects(handoff.prepareManualHandoff(options(c, { validate: async () => { throw new Error(error); } })), new RegExp(error));
    assert.deepEqual(c.calls, []);
  }
  const c = composer(); let valid = true;
  assert.equal(await handoff.prepareManualHandoff(options(c, { current: () => valid, validate: async () => { valid = false; return passage; } })), false);
});
test('context rejects raw HTML titles, hidden/catalog passages, wrong IDs and arbitrary hrefs', async () => {
  for (const invalid of [{ ...passage, title: '<img onerror=x>' }, { ...passage, kind: 'articles' }, { ...passage, hiddenReasons: [] }, { ...passage, id: '../topic' }, { ...passage, title: '' }]) {
    assert.equal(handoff.manualQuestionContext(invalid, 'r1', 'Question'), null);
  }
  assert.equal(handoff.manualQuestionContext(passage, 'r1&autoSubmit=true', 'Question'), null);
  const safe = handoff.manualQuestionContext({ ...passage, href: 'javascript:bad()' }, 'r1', 'Question');
  assert.doesNotMatch(safe, /javascript/);
  const c = composer(); assert.equal(await handoff.prepareManualHandoff(options(c, { validate: async () => ({ ...passage, id: 'wrong' }) })), false);
});
test('tool projection is closed without authenticated document contract and without permitted scope', () => {
  const { projectManualTools: project } = load('manual-tools.js', 'projectManualTools', { Set });
  const tool = { id: 'a', category: 'action', name: 'Generic tool', status: 'available', passageId: 'topic', sourceName: 'DO NOT RENDER', reason: 'SECRET' };
  for (const document of [null, {}, { enabled: false, revision: 'r1', tools: [tool] }, { enabled: true, revision: 'r1' }]) assert.equal(project(document, new Set(['topic'])), null);
  const document = { enabled: true, revision: 'r1', tools: [tool, { ...tool, id: 'b', category: 'retrieval', status: 'unknown' }, { ...tool, id: 'c', status: 'disabled' }, { ...tool, id: 'd', status: 'denied' }] };
  assert.ok(project(document, new Set()).every(tool => !tool.navigable));
  const projected = project(document, new Set(['topic'])); assert.equal(projected[0].navigable, true);
  assert.ok(projected.slice(1).every(tool => !tool.navigable)); assert.doesNotMatch(JSON.stringify(projected), /SECRET|DO NOT RENDER/);
  for (const invalid of [{ ...tool, status: 'enabled' }, { ...tool, category: 'private' }, { ...tool, name: '<b>Private</b>' }, { ...tool, passageId: '' }, { ...tool, id: '' }]) {
    assert.equal(project({ ...document, tools: [tool, invalid] }, new Set(['topic'])), null);
  }
  assert.equal(project({ ...document, enabled: 'true' }, new Set(['topic'])), null);
});
