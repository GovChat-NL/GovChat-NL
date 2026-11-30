'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function harness(fetch) {
  const source = fs.readFileSync(path.join(__dirname, '../../overlay/src/shared/librechat-api.js'), 'utf8')
    .replace(/export (async )?function /g, '$1function ');
  const context = vm.createContext({ fetch, Date });
  vm.runInContext(source + '\nthis.api = {getLibreChatAuthToken, librechatFetch};', context);
  return context.api;
}
test('shared auth refresh coalesces concurrent bootstrap/forced requests and reuses a valid token', async () => {
  let requests = 0, finish;
  const api = harness(async (url, options) => {
    assert.equal(url, '/api/auth/refresh'); assert.equal(options.method, 'POST'); requests++;
    return new Promise(resolve => { finish = token => resolve({ ok: true, json: async () => ({ token }) }); });
  });
  const first = api.getLibreChatAuthToken(false), second = api.getLibreChatAuthToken(true), third = api.getLibreChatAuthToken(false);
  assert.equal(requests, 1); finish('owned-token');
  assert.deepEqual(await Promise.all([first, second, third]), ['owned-token', 'owned-token', 'owned-token']);
  assert.equal(await api.getLibreChatAuthToken(false), 'owned-token'); assert.equal(requests, 1);
  const forced = api.getLibreChatAuthToken(true), parallel = api.getLibreChatAuthToken(true);
  assert.equal(requests, 2); finish('next-token'); assert.deepEqual(await Promise.all([forced, parallel]), ['next-token', 'next-token']);
});
test('failed auth clears cached credentials and fails clearly without background retry/reload loops', async () => {
  let requests = 0, failed = false;
  const api = harness(async () => { requests++; return failed ? { ok: false, status: 401 } : { ok: true, json: async () => ({ token: 'owned-token' }) }; });
  await api.getLibreChatAuthToken(false); failed = true;
  await assert.rejects(api.getLibreChatAuthToken(true), /Log opnieuw in/);
  assert.equal(requests, 2);
  await assert.rejects(api.getLibreChatAuthToken(false), /Log opnieuw in/); assert.equal(requests, 3);
});
