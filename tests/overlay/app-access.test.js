'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'overlay/src/shared/app-access.js'), 'utf8')
  .replace(/^import .*;\s*$/gm, '').replace(/^export /gm, '');

function load({ publicFile, api, token = async () => 'synthetic-token' }) {
  const calls = [];
  const context = vm.createContext({ getLibreChatAuthToken: token });
  vm.runInContext(source + '\nglobalThis.api = { loadAppAccess, createAccess };', context);
  const fetcher = async (url, init = {}) => {
    calls.push({ url, authorization: init.headers?.Authorization });
    const answer = url === '/govchat-overlay/app-access.json' ? publicFile : api(calls.filter(c => c.url === url).length);
    if (answer instanceof Error) throw answer;
    return { ok: answer.status === 200, status: answer.status, json: async () => answer.body };
  };
  return { access: context.api.loadAppAccess({ fetcher, getToken: token, fresh: true }), calls };
}
const apps = [{ id: 'chat' }, { id: 'vertaler' }, { id: 'transcriptie' }, null];
const ids = list => list.map(app => app.id);

test('nothing restricted: every app is shown and the server is not asked', async () => {
  for (const publicFile of [{ status: 200, body: { version: 1, restricted: [] } }, { status: 404, body: null }, new Error('offline'), { status: 200, body: { restricted: 'transcriptie' } }]) {
    const { access, calls } = load({ publicFile });
    const result = await access;
    assert.deepEqual(ids(result.filter(apps)), ['chat', 'vertaler', 'transcriptie']);
    assert.equal(result.canUse('transcriptie'), true);
    assert.deepEqual({ ...(await result.headers('transcriptie')) }, {});
    assert.equal(calls.length, 1);
  }
});

test('restricted apps are shown only when the server allows them for this user', async () => {
  const publicFile = { status: 200, body: { version: 1, restricted: ['transcriptie', 'vertaler'] } };
  const { access, calls } = load({ publicFile, api: () => ({ status: 200, body: { ok: true, restricted: ['transcriptie', 'vertaler'], allowed: ['vertaler'] } }) });
  const result = await access;
  assert.deepEqual(ids(result.filter(apps)), ['chat', 'vertaler']);
  assert.equal(result.canUse('transcriptie'), false);
  assert.equal(result.canUse('chat'), true);
  assert.equal(calls[1].authorization, 'Bearer synthetic-token');
  assert.deepEqual({ ...(await result.headers('vertaler')) }, { Authorization: 'Bearer synthetic-token' });
  assert.deepEqual({ ...(await result.headers('chat')) }, {});
});

test('an expired token is refreshed once', async () => {
  const tokens = [];
  const { access, calls } = load({
    publicFile: { status: 200, body: { restricted: ['transcriptie'] } },
    token: async force => { tokens.push(Boolean(force)); return force ? 'fresh' : 'stale'; },
    api: attempt => attempt === 1 ? { status: 401, body: {} } : { status: 200, body: { restricted: ['transcriptie'], allowed: ['transcriptie'] } },
  });
  assert.equal((await access).canUse('transcriptie'), true);
  assert.deepEqual(tokens, [false, true]);
  assert.equal(calls[2].authorization, 'Bearer fresh');
});

test('when the server cannot answer, restricted apps stay hidden', async () => {
  const publicFile = { status: 200, body: { restricted: ['transcriptie'] } };
  for (const api of [() => ({ status: 503, body: {} }), () => new Error('offline'), () => ({ status: 401, body: {} }), () => ({ status: 200, body: null })]) {
    const result = await load({ publicFile, api }).access;
    assert.deepEqual(ids(result.filter(apps)), ['chat', 'vertaler']);
  }
  const noLogin = await load({ publicFile, api: () => ({ status: 200, body: {} }), token: async () => { throw new Error('Unauthenticated'); } }).access;
  assert.equal(noLogin.canUse('transcriptie'), false);
  assert.deepEqual({ ...(await noLogin.headers('transcriptie')) }, {});
});

test('every app page loads the access guard with its own app id', () => {
  for (const app of ['versimpelaar', 'vertaler', 'transcriptie', 'beleidskompas']) {
    const html = fs.readFileSync(path.join(root, `overlay/src/apps/${app}/index.html`), 'utf8');
    assert.match(html, new RegExp(`shared/app-access-guard\\.js\\?app=${app}&amp;`), app);
  }
});
