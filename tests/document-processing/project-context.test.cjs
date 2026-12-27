'use strict';
// Installed native helpers of the image (v0.8.9 and later); fixture-only model
// dependencies, no live auth/DB. From v0.9.0 a project can be shared: the context names
// each file with the person who added it, and the handlers ask an access grant.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const api = createRequire('/app/package.json')('@librechat/api');
const shared = typeof api.projectReaderFor === 'function';
const fileIds = (context) => shared ? context.files.map((file) => file.file_id) : context.file_ids;

function fixture() {
  const project = { _id: 'project-a', user: 'user-a', instructions: 'Respond with AMBER guidance.',
    contextRevision: 1, file_ids: ['file-a'] };
  return { project, deps: {
    getConvo: async () => null,
    getChatProject: async (user, id) => user === 'user-a' && id === 'project-a' ? project : null,
    getProjectFiles: async () => [],
  } };
}

test('native project guidance reflects persisted fixture updates on a fresh turn', async () => {
  const { project, deps } = fixture();
  const params = { userId: 'user-a', requestedProjectId: 'project-a', includeResources: false };
  const first = await api.resolveChatProjectContext(params, deps);
  assert.ok(api.formatChatProjectInstructions(first).includes('AMBER guidance'));
  project.instructions = 'Respond with VIOLET guidance.';
  project.contextRevision++;
  const next = await api.resolveChatProjectContext(params, deps);
  assert.ok(api.formatChatProjectInstructions(next).includes('VIOLET guidance'));
  assert.ok(!api.formatChatProjectInstructions(next).includes('AMBER guidance'));
  assert.deepEqual(fileIds(next), ['file-a']);
  if (shared) assert.deepEqual(next.files, [{ file_id: 'file-a', user: 'user-a' }]);
});

test('existing conversation membership wins over client project substitution', async () => {
  const { deps } = fixture();
  const context = await api.resolveChatProjectContext({ userId: 'user-a',
    requestedProjectId: 'project-b', conversationId: 'conversation-a', includeResources: false,
    resolvedConversation: { conversationId: 'conversation-a', chatProjectId: 'project-a' } }, deps);
  assert.equal(context.projectId, 'project-a');
  assert.deepEqual(fileIds(context), ['file-a']);
});

test('foreign owner and tenant cannot obtain project guidance', async () => {
  const { deps } = fixture();
  await assert.rejects(api.resolveChatProjectContext({ userId: 'user-b',
    requestedProjectId: 'project-a', includeResources: false }, deps), /Project context unavailable/);
  await assert.rejects(api.resolveChatProjectContext({ userId: 'user-a', tenantId: 'foreign-tenant',
    requestedProjectId: 'project-a', includeResources: false }, deps), /Project context unavailable/);
});

test('unscoped existing conversation does not inherit requested project instructions', async () => {
  const { deps } = fixture();
  const context = await api.resolveChatProjectContext({ userId: 'user-a',
    requestedProjectId: 'project-a', conversationId: 'conversation-a',
    resolvedConversation: { conversationId: 'conversation-a', chatProjectId: null } }, deps);
  assert.equal(context, null);
});

test('installed project handler saves/reloads instructions and enforces revision and length', async () => {
  const id = '000000000000000000000001';
  const saved = { _id: id, user: 'user-a', name: 'Synthetic project', instructions: '', contextRevision: 0, file_ids: [] };
  const deps = {
    getChatProject: async (user, projectId) => user === 'user-a' && projectId === id ? structuredClone(saved) : null,
    updateChatProject: async (user, projectId, input) => {
      if (user !== 'user-a' || projectId !== id) return null;
      if (input.contextRevision !== saved.contextRevision) throw new Error('Project revision conflict');
      Object.assign(saved, input, { contextRevision: saved.contextRevision + 1 });
      return structuredClone(saved);
    },
    // v0.9.0: the owner holds every permission bit; nobody else has a grant.
    getChatProjectGrant: async (viewer, projectId) => viewer?.id === 'user-a' && projectId === id
      ? { project: structuredClone(saved), owner: true, permissions: 15 } : null,
    countChatProjectShares: async () => 0,
    releaseLostChats: async () => {},
    getUserNames: async () => new Map(),
  };
  const handlers = api.createProjectHandlers(deps);
  const response = () => ({ statusCode: 0, body: null,
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } });
  const req = { user: { id: 'user-a' }, params: { projectId: id },
    body: { instructions: 'Use SAVED guidance.', contextRevision: 0 },
    config: { projects: { maxInstructionsLength: 100 } } };
  const written = response(); await handlers.updateProject(req, written);
  assert.equal(written.statusCode, 200);
  const reloaded = response(); await handlers.getProject(req, reloaded);
  assert.equal(reloaded.body.instructions, 'Use SAVED guidance.');
  const context = await api.resolveChatProjectContext({ userId: 'user-a', requestedProjectId: id,
    includeResources: false }, { ...deps, getConvo: async () => null, getProjectFiles: async () => [] });
  assert.ok(api.formatChatProjectInstructions(context).includes('SAVED guidance'));
  const stale = response(); await handlers.updateProject(req, stale);
  assert.equal(stale.statusCode, 409);
  const oversized = response(); await handlers.updateProject({ ...req,
    body: { instructions: 'x'.repeat(101), contextRevision: 1 } }, oversized);
  assert.equal(oversized.statusCode, 400);
  assert.equal(saved.instructions, 'Use SAVED guidance.');
});
