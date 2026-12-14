'use strict';
// SOURCE is provided in memory by browser-ux.py; no writes in the live container.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');
const compiled = ts.transpileModule(SOURCE, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }, reportDiagnostics: true });
assert.equal((compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
let refs = [], cursor = 0, cleanup, listener, draft = 'Existing draft', enabled = true;
let auth = { user: { id: 'owned' }, isAuthenticated: true }, setCalls = 0, focusCalls = 0, sendCalls = 0, revision = 'r1', refusal = false, unknown = false;
const submitQuestion = text => { assert.equal(text, 'Question'); sendCalls++; if (unknown) throw new Error('Unknown request result'); if (refusal) return false; };
const methods = { control: {}, getValues: () => draft,
  setValue(field, value, options) { assert.equal(field, 'text'); assert.equal(options.shouldDirty, true); draft = value; setCalls++; render(); } };
const textAreaRef = { current: { isConnected: true, disabled: false, focus() { focusCalls++; } } };
const context = vm.createContext({ exports: {}, document: { documentElement: { getAttribute: name => name === 'data-govchat-manual-revision' ? revision : enabled ? 'true' : 'false' } },
  window: { addEventListener(type, fn) { assert.equal(type, 'govchat:manual-composer'); listener = fn; }, removeEventListener() { listener = null; } },
  require(name) {
    if (name === 'react') return { useRef(value) { const i = cursor++; return refs[i] || (refs[i] = { current: value }); }, useEffect(fn) { if (!cleanup) cleanup = fn(); } };
    if (name === 'react-hook-form') return { useWatch({ control, name }) { assert.equal(control, methods.control); assert.equal(name, 'text'); return draft; } };
    if (name === '~/hooks') return { useAuthContext: () => auth };
    if (name === '~/Providers') return { useChatFormContext: () => methods };
    throw new Error('Unexpected native dependency');
  },
});
vm.runInContext(compiled.outputText, context);
function render(changes = {}) { cursor = 0; context.exports.useManualComposer({ index: 0, conversationId: 'existing-conversation', textAreaRef, enabled: true, blocked: false, contextKey: 'stable-context', submitQuestion, ...changes }); }
function adapter() { let result; listener?.({ detail: { accept(value) { result = value; } } }); return result; }
render(); const native = adapter(), initial = native.read(); assert.ok(initial.scope); assert.equal(initial.userId, 'owned');
assert.equal(sendCalls, 0);
assert.equal(native.send(initial, 'Question'), true); assert.equal(draft, 'Existing draft'); assert.equal(setCalls, 0);
assert.equal(native.send(initial, 'Question'), false); assert.equal(sendCalls, 1);
let sendSnapshot = native.read(); revision = 'r2'; assert.equal(native.send(sendSnapshot, 'Question'), false); revision = 'r1';
const revisionSnapshot = native.read(); revision = 'r2'; assert.equal(native.commit(revisionSnapshot, 'Question', 'append'), false); revision = 'r1';
sendSnapshot = native.read(); render({ contextKey: 'changed-config-or-files' }); assert.equal(native.send(sendSnapshot, 'Question'), false); render();
sendSnapshot = native.read(); refusal = true; assert.equal(native.send(sendSnapshot, 'Question'), false); refusal = false;
assert.equal(native.send(sendSnapshot, 'Question'), false); assert.equal(sendCalls, 2);
sendSnapshot = native.read(); unknown = true; assert.throws(() => native.send(sendSnapshot, 'Question'), /Unknown request/); unknown = false;
assert.equal(native.send(sendSnapshot, 'Question'), false); assert.equal(sendCalls, 3); assert.equal(draft, 'Existing draft');
const commitSnapshot = native.read();
assert.equal(native.commit(initial, 'Question', 'prepare'), false); assert.equal(draft, 'Existing draft');
assert.equal(native.commit(commitSnapshot, 'Question', 'append'), true); assert.equal(draft, 'Existing draft\n\nQuestion');
assert.equal(setCalls, 1); assert.equal(focusCalls, 0); native.focus(); assert.equal(focusCalls, 1);
assert.equal(native.commit(initial, 'Question', 'append'), false);
let snapshot = native.read(); draft = 'Changed'; render(); draft = snapshot.draft; render();
assert.equal(native.commit(snapshot, 'Question', 'append'), false); // changed then reverted still invalid
snapshot = native.read(); auth = { user: { id: 'other' }, isAuthenticated: true }; render();
assert.equal(native.commit(snapshot, 'Question', 'append'), false);
snapshot = native.read(); render({ conversationId: 'other-conversation' }); assert.equal(native.commit(snapshot, 'Question', 'append'), false);
render({ blocked: true }); assert.equal(native.read(), null); render(); enabled = false; assert.equal(native.read(), null); enabled = true;
auth = { user: undefined, isAuthenticated: false }; render(); assert.equal(native.read(), null);
cleanup(); assert.equal(native.read(), null); assert.equal(listener, null);
assert.equal(setCalls, 1);
console.log('PASS native hook: explicit send once, exact draft retention, no unsolicited send/retry, refusal/unknown/revision/context/edit/revert/account/conversation/logout/disabled/run guards');
