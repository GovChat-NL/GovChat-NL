'use strict';
// Regel onder een antwoord met het model dat Auto koos (#455): bij welk antwoord de regel
// hoort en wanneer juist niet. Draait de echte module zonder browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'overlay/src/shared/auto-model-note-core.js'), 'utf8').replace(/^export /gm, '');
const context = vm.createContext({ Object, Number, String, Array, Boolean, Date, JSON });
vm.runInContext(`${source}\nthis.api = { autoEnabled, targetMessage, acceptsChoice, noteText, rememberNote, SKEW_MS };`, context);
const api = context.api;
const plain = value => JSON.parse(JSON.stringify(value));

const asked = '2026-12-21T10:00:00.000Z';
const at = Date.parse(asked);
const user = (id, extra = {}) => ({ messageId: id, isCreatedByUser: true, createdAt: asked, text: 'Verzonnen vraag', ...extra });
const bot = (id, parent, extra = {}) => ({ messageId: id, parentMessageId: parent, isCreatedByUser: false, model: 'auto', text: 'Verzonnen antwoord', ...extra });

test('the line belongs to the last answer made with Auto, with the time of its question', () => {
  assert.deepEqual(plain(api.targetMessage([user('u1'), bot('a1', 'u1')])), { messageId: 'a1', askedAt: at });
  const later = '2026-12-21T10:05:00.000Z';
  assert.deepEqual(plain(api.targetMessage([user('u1'), bot('a1', 'u1'), user('u2', { createdAt: later }), bot('a2', 'u2')])), { messageId: 'a2', askedAt: Date.parse(later) });
  assert.deepEqual(plain(api.targetMessage([user('u1'), bot('a1', 'u1', { model: undefined })])), { messageId: 'a1', askedAt: at }, 'zonder modelveld beslist het tijdstip');
});

test('no line while the user is waiting, for a fixed choice, an unfinished answer or an error', () => {
  assert.equal(api.targetMessage([]), null);
  assert.equal(api.targetMessage([user('u1')]), null);
  assert.equal(api.targetMessage([user('u1'), bot('a1', 'u1', { model: 'sol' })]), null);
  assert.equal(api.targetMessage([user('u1'), bot('a1', 'u1', { unfinished: true })]), null);
  assert.equal(api.targetMessage([user('u1'), bot('a1', 'u1', { error: true })]), null);
  assert.equal(api.targetMessage([user('u1', { createdAt: 'onzin' }), bot('a1', 'u1')]), null);
});

test('a choice counts only when it was made after the question and names Luna, Terra or Sol', () => {
  const target = { messageId: 'a1', askedAt: at };
  assert.equal(api.acceptsChoice({ slot: 'terra', label: 'Terra', at: at + 800 }, target), true);
  assert.equal(api.acceptsChoice({ slot: 'terra', label: 'Terra', at: at - api.SKEW_MS + 1 }, target), true, 'kleine klokafwijking');
  assert.equal(api.acceptsChoice({ slot: 'terra', label: 'Terra', at: at - 60_000 }, target), false, 'keuze van een eerdere vraag');
  assert.equal(api.acceptsChoice({ slot: null }, target), false);
  assert.equal(api.acceptsChoice({ slot: 'mars', label: 'Mars', at }, target), false);
  assert.equal(api.acceptsChoice({ slot: 'sol', label: '', at }, target), false);
  assert.equal(api.acceptsChoice({ slot: 'sol', label: 'x'.repeat(41), at }, target), false);
  assert.equal(api.acceptsChoice({ slot: 'sol', label: 'Sol', at: 'nu' }, target), false);
  assert.equal(api.acceptsChoice({ slot: 'sol', label: 'Sol', at }, null), false);
});

test('the sentence names the model, and the browser remembers only message ids and names', () => {
  assert.equal(api.noteText(' Terra '), 'Auto koos Terra voor dit antwoord.');
  let state = {};
  for (let i = 0; i < 5; i++) state = plain(api.rememberNote(state, `a${i}`, 'Luna', 3));
  assert.deepEqual(state, { a2: 'Luna', a3: 'Luna', a4: 'Luna' });
  assert.deepEqual(plain(api.rememberNote({ a1: 'Luna', kapot: { x: 1 } }, 'a1', 'Sol')), { a1: 'Sol' });
});

test('nothing happens unless GovChat Admin published that Auto is on', () => {
  assert.equal(api.autoEnabled({ version: 1, enabled: true, default: false, label: 'Auto', description: '' }), true);
  assert.equal(api.autoEnabled({ version: 1, enabled: false }), false);
  assert.equal(api.autoEnabled(null), false);
  assert.equal(api.autoEnabled({ enabled: true }), false);
});

test('the overlay starts the line in the chat only, and the page escapes nothing itself', () => {
  const overlay = fs.readFileSync(path.join(root, 'overlay/src/overlay.js'), 'utf8');
  assert.match(overlay, /if \(!launcherMount\) void initializeAutoModelNote\(\);/);
  const page = fs.readFileSync(path.join(root, 'overlay/src/shared/auto-model-note.js'), 'utf8');
  assert.doesNotMatch(page, /innerHTML|insertAdjacentHTML/);
  assert.match(page, /line\.textContent = noteText\(label\)/);
});
