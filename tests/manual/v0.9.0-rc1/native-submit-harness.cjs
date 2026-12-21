'use strict';
// Patched production useSubmitMessage source supplied in memory; no network.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');
const compiled = ts.transpileModule(SOURCE, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }, reportDiagnostics: true });
assert.equal((compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
let draft = '  Exact native\ndraft  ', dirty = true, resets = 0, refused = false, unknown = false;
const attachments = [{ file_id: 'staged-private-file' }], quotes = ['staged quote'], skills = ['staged skill'];
const requests = [];
let notified = 0;
const methods = { reset() { resets++; draft = ''; dirty = false; }, getValues() { return draft; } };
const context = vm.createContext({ exports: {}, console, require(name) {
  if (name === 'react') return { useCallback: fn => fn };
  if (name === 'recoil') return { useRecoilValue: () => false, useSetRecoilState: () => () => {} };
  if (name === 'librechat-data-provider') return { replaceSpecialVars: ({ text }) => text };
  if (name === '~/Providers') return {
    useChatFormContext: () => methods, useAddedChatContext: () => ({ conversation: null }),
    useChatContext: () => ({ index: 0, getMessages: () => [], setMessages() {}, ask(input, options) {
      if (refused) return false;
      requests.push({ text: input.text, files: options.overrideFiles ?? attachments,
        quotes: options.overrideQuotes ?? quotes, skills: options.overrideManualSkills ?? skills, reasoning: options.overrideReasoning });
      if (unknown) throw new Error('Unknown network outcome');
    } }),
  };
  if (name === '~/hooks/Messages/useLatestMessage') return { useGetLatestMessage: () => () => null };
  if (name === '~/hooks/AuthContext') return { useAuthContext: () => ({ user: { id: 'owned' } }) };
  // v0.9.0-rc1 tells the autosave hook when an ordinary send consumed the draft.
  if (name === '~/utils/drafts') return { notifyDraftSubmission() { notified++; } };
  if (name === '~/common') return {};
  if (name === '~/store') return { default: { activePromptByIndex: () => null } };
  throw new Error('Unexpected native import: ' + name);
} });
vm.runInContext(compiled.outputText, context);
const { submitMessage } = context.exports.default();
assert.equal(requests.length, 0);
const detached = { text: 'Validated manual question', overrideFiles: [], overrideQuotes: [], overrideManualSkills: [], overrideReasoning: null, preserveComposer: true };
assert.notEqual(submitMessage(detached), false);
assert.equal(requests.length, 1); assert.equal(requests[0].text, detached.text);
assert.equal(requests[0].files.length, 0); assert.equal(requests[0].quotes.length, 0); assert.equal(requests[0].skills.length, 0);
assert.equal(draft, '  Exact native\ndraft  '); assert.equal(dirty, true); assert.equal(resets, 0);
assert.equal(attachments.length, 1); assert.equal(quotes.length, 1); assert.equal(skills.length, 1);
refused = true; assert.equal(submitMessage(detached), false); refused = false;
assert.equal(requests.length, 1); assert.equal(resets, 0);
unknown = true; assert.throws(() => submitMessage(detached), /Unknown network/); unknown = false;
assert.equal(requests.length, 2); assert.equal(resets, 0); // no internal retry
assert.equal(notified, 0); // a detached question never reports the draft as sent
// Existing native composer sends keep their old consume/reset behavior.
submitMessage({ text: draft }); assert.equal(resets, 1); assert.equal(draft, '');
assert.equal(notified, 1);
assert.equal(requests[2].files, attachments);
submitMessage({ text: 'Invalid retain request', preserveComposer: true }); assert.equal(resets, 2);
console.log('PASS patched native useSubmitMessage: explicit input, no staged attachments/quotes/skills, exact RHF draft/dirty retention, refused/unknown no retries, normal native behavior preserved');
