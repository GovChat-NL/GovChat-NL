'use strict';
// Execute the entire patched production autosave switch-effect body in memory.
const vm = require('node:vm');
const assert = require('node:assert/strict');
// v0.9.0 keeps TypeScript syntax (non-null assertions) inside the effect body. Compared with
// v0.8.9 the effect tracks the words carried into a run, hands the live text to the
// migration itself and treats a temporary chat separately.
const ts = require('typescript');
const SWITCH_JS = ts.transpileModule('(function() {\n' + SWITCH + '\n})();', { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
function harness({ saveDrafts = true, writable = true, owned = true, retained = true } = {}) {
  let draft = '  Exact draft\n ', dirty = true, files = new Map([['attachment', { file_id: 'attachment' }]]);
  let restores = 0, clears = 0;
  const storage = new Map(), records = new Map();
  const context = vm.createContext({ saveDrafts, conversationId: 'pending', currentConversationId: 'existing', _conversationId: 'existing-conversation', conversationDraftId: 'existing', index: 0, currentDraft: { id: 'existing', conversationId: 'existing-conversation' }, pendingDraftId: 'pending',
    retainOnNextRun: { current: retained }, retainedRunDraft: { current: null }, prevConversationIdRef: { current: 'existing' }, pendingDestinationRef: { current: null }, pendingOwnerRef: { current: null }, preservedTextRef: { current: null }, Constants: { NEW_CONVO: 'new' }, captureComposerDraft: () => Object.assign(() => true, { conversationId: () => 'existing-conversation' }),
    filesRef: { current: files }, textAreaRef: { current: { get value() { return draft; } } },
    getFilesDraft: id => records.get(id) || { fileIds: [], pendingPastes: {} },
    getDraft: id => storage.get(id),
    isFilesDraftOwnedByThisTab: () => owned, mayWriteComposerText: () => writable,
    isAskAnswerDraftId: id => id === 'answer', isNewConversationDraftId: id => id === 'new', isPendingDraftId: id => id === 'pending',
    saveText: id => storage.set(id, draft), setDraft: ({ id, value }) => storage.set(id, value),
    migrateTextDraft(from, to, newer) { const value = newer || storage.get(from); storage.delete(from); if (value) storage.set(to, value); return Boolean(value); },
    carriedRef: { current: new Map() }, temporary: false,
    readTextToSave: id => context.preservedTextRef.current?.id === id ? context.preservedTextRef.current.text : draft,
    keepDraft: ({ id, value }) => storage.set(id, value), clearDraft: id => storage.delete(id),
    setValue: (name, value) => { if (name === 'text') draft = value; },
    migrateFilesDraft(from, to) { records.set(to, records.get(from)); records.delete(from); return to; },
    setCurrentDraft: value => { context.currentDraft = typeof value === 'function' ? value(context.currentDraft) : value; context.currentConversationId = context.currentDraft.id; },
    setFiles: value => { files = typeof value === 'function' ? value(files) : value; if (files.size === 0) clears++; },
    setFilesDraft: (id, value) => records.set(id, value), isPastedTextFileMarked: () => false,
    restoreFiles(id) { const ids = records.get(id)?.fileIds || []; files = new Map(ids.map(id => [id, { file_id: id }])); return []; },
    restoreText(id) { restores++; draft = storage.get(id) || ''; }, console: { error(error) { throw error; } },
  });
  const run = () => vm.runInContext(SWITCH_JS, context);
  return { run, context, storage, records, edit(value) { draft = value; }, get state() { return { draft, dirty, files, restores, clears }; } };
}
for (const writable of [true, false]) {
  const h = harness({ writable }); h.run();
  assert.equal(h.state.draft, '  Exact draft\n '); assert.equal(h.state.dirty, true);
  assert.equal(h.state.files.size, 1); assert.equal(h.state.restores, 0); assert.equal(h.state.clears, 0);
  assert.equal(h.context.retainOnNextRun.current, false); assert.equal(h.context.currentConversationId, 'pending');
  assert.equal(h.storage.has('pending'), writable);
  // Simulate the unchanged native attachment-save effect and a user edit while
  // running. Run-end uses current live text, never an old manual snapshot.
  h.records.set('pending', { fileIds: ['attachment'], pendingPastes: {} });
  h.edit('Concurrent edit');
  h.context.conversationId = 'existing-conversation'; h.run();
  assert.equal(h.state.draft, 'Concurrent edit'); assert.equal(h.state.restores, 0); assert.equal(h.state.clears, 0);
  assert.equal(h.state.files.size, 1);
}
const emptied = harness(); emptied.run(); emptied.edit(''); emptied.context.conversationId = 'existing-conversation'; emptied.run();
assert.equal(emptied.state.draft, ''); assert.equal(emptied.state.files.size, 1); assert.equal(emptied.state.restores, 0);
// v0.9.0 keeps attachments across its own pending<->conversation phase switch; an
// ordinary transition is a switch to an unrelated conversation draft.
const ordinary = harness({ retained: false }); ordinary.context.conversationDraftId = 'other'; ordinary.run();
assert.equal(ordinary.state.restores, 1); assert.equal(ordinary.state.clears, 1);
const noStorage = harness({ saveDrafts: false }); noStorage.run();
assert.equal(noStorage.state.draft, '  Exact draft\n '); assert.equal(noStorage.state.files.size, 1);
assert.equal(noStorage.context.retainOnNextRun.current, false);
const foreign = harness({ owned: false }); foreign.run();
assert.equal(foreign.storage.size, 0); assert.equal(foreign.state.files.size, 1);
foreign.context.conversationId = 'existing-conversation'; foreign.run();
assert.equal(foreign.state.draft, '  Exact draft\n '); assert.equal(foreign.state.files.size, 1);
const visit = harness(); visit.run(); visit.context._conversationId = 'unrelated'; visit.context.conversationId = 'unrelated'; visit.run();
assert.equal(visit.context.retainedRunDraft.current, null); assert.equal(visit.state.restores, 1);
const answer = harness(); answer.run(); answer.context.conversationId = 'answer'; answer.run();
assert.equal(answer.state.restores, 1); assert.equal(answer.context.retainedRunDraft.current, null);
console.log('PASS patched native autosave: detached run start retains exact live text/dirty/attachments, native run-end migration respects concurrent edits, foreign ownership and save-disabled guards, ordinary transitions unchanged');
