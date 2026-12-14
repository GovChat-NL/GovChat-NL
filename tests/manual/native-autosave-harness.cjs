'use strict';
// Execute the entire patched production autosave switch-effect body in memory.
const vm = require('node:vm');
const assert = require('node:assert/strict');
function harness({ saveDrafts = true, writable = true, owned = true, retained = true } = {}) {
  let draft = '  Exact draft\n ', dirty = true, files = new Map([['attachment', { file_id: 'attachment' }]]);
  let restores = 0, clears = 0;
  const storage = new Map(), records = new Map();
  const context = vm.createContext({ saveDrafts, conversationId: 'pending', currentConversationId: 'existing', pendingDraftId: 'pending',
    retainOnNextRun: { current: retained }, retainedRunDraft: { current: false }, prevConversationIdRef: { current: 'existing' }, pendingDestinationRef: { current: null },
    filesRef: { current: files }, textAreaRef: { current: { get value() { return draft; } } },
    getFilesDraft: id => records.get(id) || { fileIds: [], pendingPastes: {} },
    getDraft: id => storage.get(id),
    isFilesDraftOwnedByThisTab: () => owned, mayWriteComposerText: () => writable,
    isAskAnswerDraftId: () => false, isNewConversationDraftId: () => false,
    saveText: id => storage.set(id, draft), setDraft: ({ id, value }) => storage.set(id, value),
    migrateTextDraft(from, to) { storage.set(to, storage.get(from)); storage.delete(from); },
    migrateFilesDraft(from, to) { records.set(to, records.get(from)); records.delete(from); return to; },
    setCurrentConversationId: value => { context.currentConversationId = value; },
    setFiles: value => { files = value; if (value.size === 0) clears++; },
    setFilesDraft: (id, value) => records.set(id, value), isPastedTextFileMarked: () => false,
    restoreFiles(id) { const ids = records.get(id)?.fileIds || []; files = new Map(ids.map(id => [id, { file_id: id }])); return []; },
    restoreText(id) { restores++; draft = storage.get(id) || ''; }, console,
  });
  const run = () => vm.runInContext('(function() {\n' + SWITCH + '\n})();', context);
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
const ordinary = harness({ retained: false }); ordinary.run();
assert.equal(ordinary.state.restores, 1); assert.equal(ordinary.state.clears, 1);
const noStorage = harness({ saveDrafts: false }); noStorage.run();
assert.equal(noStorage.state.draft, '  Exact draft\n '); assert.equal(noStorage.state.files.size, 1);
assert.equal(noStorage.context.retainOnNextRun.current, false);
console.log('PASS patched native autosave: detached run start retains exact live text/dirty/attachments, native run-end migration respects concurrent edits, foreign ownership and save-disabled guards, ordinary transitions unchanged');
