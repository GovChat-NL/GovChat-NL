'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLiveUserCheck } = require('../../services/admin-overlay/admin/lib/live-user');

const request = (authorization) => ({ headers: authorization ? { authorization } : {} });

test('a refresh cookie alone is never enough; LibreChat is asked about the bearer token', async () => {
  const asked = [];
  const check = createLiveUserCheck({ resolveUser: async (req) => { asked.push(req.headers.authorization); return { id: 'alice' }; } });
  assert.equal(await check({ headers: { cookie: 'refreshToken=signed' } }), null);
  assert.equal(await check(request('Basic abc')), null);
  assert.deepEqual(asked, []);
  assert.deepEqual(await check(request('Bearer synthetic-access-token-0001')), { id: 'alice' });
  assert.equal(asked.length, 1);
});

test('an answer is cached briefly per token; a refused token is never cached', async () => {
  let clock = 0; let allowed = true; let calls = 0;
  const check = createLiveUserCheck({ ttlMs: 60000, now: () => clock, resolveUser: async () => { calls++; return allowed ? { id: 'alice' } : null; } });
  const req = request('Bearer synthetic-access-token-0001');
  await check(req); await check(req);
  assert.equal(calls, 1);
  // After a logout or a ban LibreChat refuses; within the cache time the old answer stands, after it no longer.
  allowed = false; clock = 60001;
  assert.equal(await check(req), null);
  assert.equal(await check(req), null);
  assert.equal(calls, 3);
});

test('the cache stays bounded', async () => {
  const check = createLiveUserCheck({ maxEntries: 2, resolveUser: async () => ({ id: 'u' }) });
  for (let i = 0; i < 10; i++) assert.deepEqual(await check(request('Bearer token-' + i)), { id: 'u' });
});
