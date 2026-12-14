'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createManualContext } = require('../../services/admin-overlay/admin/lib/manual-context');
const { createAuthority } = require('../../scripts/manual-request-authority');
const browserAgent = 'Mozilla/5.0 Chrome/140.0.0.0 GovChatManualTest/1.0';

function fixture(interfaceConfig, permissions = { USE: true, CREATE: true }, userAgent = browserAgent) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, headers: options.headers });
    let body = { id: 'owned-test-user', role: 'USER' };
    if (url.endsWith('/api/config')) body = { interface: interfaceConfig };
    if (url.endsWith('/api/roles/USER')) body = { name: 'USER', permissions: { PROMPTS: permissions } };
    if (url.endsWith('/api/files/config')) {
      if (options.headers['user-agent'] !== browserAgent) return { ok: true, text: async () => 'event: error\ndata: {"message":"Illegal request"}\n\n' };
      return { ok: true, text: async () => '' };
    }
    return { ok: true, text: async () => JSON.stringify(body) };
  };
  const context = createManualContext({ baseUrl: 'http://native.invalid', fetchImpl });
  const req = { get: name => ({ authorization: 'Bearer owned-test-token', 'user-agent': userAgent })[name.toLowerCase()] };
  return { context, req, requests };
}

test('sparse native interface uses verified prompt rights and preserves browser-gated file configuration', async () => {
  const { context, req, requests } = fixture({ modelSelect: true });
  const result = await context.user(req);
  assert.ok(result.capabilities.includes('prompts'));
  assert.ok(result.capabilities.includes('upload'));
  assert.ok(result.capabilities.includes('files'));
  assert.deepEqual(result.rights.sort(), ['prompts.create', 'prompts.edit', 'prompts.use']);
  assert.ok(requests.every(request => request.headers['user-agent'] === browserAgent));
});

test('explicit prompt disable and absent role permission remain closed despite browser metadata', async () => {
  for (const [ui, permission] of [[{ prompts: false }, { USE: true, CREATE: true }], [{}, {}]]) {
    const { context, req } = fixture(ui, permission);
    const result = await context.user(req);
    assert.ok(!result.capabilities.includes('prompts'));
    assert.deepEqual(result.rights, []);
  }
});

test('unrecognized or malformed browser transport cannot establish upload context or grant prompt rights', async () => {
  for (const userAgent of ['', 'x'.repeat(513), 'Chrome/140\r\nx-role: ADMIN']) {
    const { context, req, requests } = fixture({}, { USE: true, CREATE: true }, userAgent);
    const result = await context.user(req);
    assert.deepEqual(result.rights, []);
    assert.ok(!result.capabilities.includes('upload'));
    assert.ok(requests.every(request => request.headers['user-agent'] === undefined));
  }
});

test('request authority retains bounded original browser header privately for bind/resolve and never returns it', async () => {
  const seen = [];
  const context = { user: async req => { seen.push(req.get('user-agent')); return { userId: 'owned-test-user', capabilities: ['chat'], rights: [] }; } };
  const authority = createAuthority({ context, token: 'owned-service-token' });
  const res = new EventEmitter();
  const proof = await authority.issue({ user: { id: 'owned-test-user' }, headers: { authorization: 'Bearer owned-test-token', 'user-agent': browserAgent }, res });
  const binding = 'x'.repeat(43);
  assert.deepEqual(await authority.operate('bind', { ...proof, binding }, 'Bearer owned-service-token'), { ok: true });
  const result = await authority.operate('resolve', { ...proof, binding }, 'Bearer owned-service-token');
  assert.deepEqual(seen, [browserAgent, browserAgent, browserAgent]);
  assert.ok(!JSON.stringify({ proof, result }).includes(browserAgent));
  assert.ok(!JSON.stringify(result).includes('owned-test-token'));
  res.emit('close');
  assert.equal(await authority.operate('resolve', { ...proof, binding }, 'Bearer owned-service-token'), null);
});

test('native OpenID selectors retain the complete signed identity cookie on every trusted context read', async () => {
  const payload = Buffer.from(JSON.stringify({ id: '000000000000000000000001', iat: 1700000000, exp: 1700000300 })).toString('base64url');
  const signedIdentity = `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.${'s'.repeat(43)}`;
  assert.ok(signedIdentity.length > 100);
  const expected = `token_provider=openid; openid_user_id=${signedIdentity}`;
  const requests = [];
  const context = createManualContext({ baseUrl: 'http://native.invalid', fetchImpl: async (url, options) => {
    requests.push(options.headers);
    if (options.headers.cookie !== expected) return { ok: false };
    const body = url.endsWith('/api/user') ? { id: 'owned-test-user', role: 'USER' }
      : url.endsWith('/api/config') ? { interface: { prompts: true } }
        : url.endsWith('/api/roles/USER') ? { name: 'USER', permissions: { PROMPTS: { USE: true } } }
          : { disabled: false };
    return { ok: true, text: async () => JSON.stringify(body) };
  } });
  const headers = { authorization: 'Bearer delegated-test-token', cookie: `${expected}; refreshToken=private-provider-refresh; session=private-session; arbitrary=ignored`, 'user-agent': browserAgent };
  const trusted = await context.user({ get: name => headers[name] });
  assert.equal(trusted?.userId, 'owned-test-user');
  assert.ok(trusted.capabilities.includes('upload'));
  assert.ok(trusted.rights.includes('prompts.use'));
  assert.equal(requests.length, 5);
  for (const forwarded of requests) {
    assert.equal(forwarded.cookie, expected);
    assert.equal(forwarded.authorization, headers.authorization);
    assert.ok(!JSON.stringify(forwarded).includes('private-provider-refresh'));
    assert.ok(!JSON.stringify(forwarded).includes('private-session'));
  }
});

test('OpenID cookie forwarding remains bounded and native rejection or role changes never grant access', async () => {
  for (const cookie of ['openid_user_id=' + 'x'.repeat(2049), 'openid_user_id=bad\r\nx-role:ADMIN', 'refreshToken=secret; session=secret']) {
    const forwarded = [];
    const context = createManualContext({ baseUrl: 'http://native.invalid', fetchImpl: async (url, options) => {
      forwarded.push(options.headers);
      return { ok: false };
    } });
    assert.equal(await context.user({ get: name => ({ authorization: 'Bearer unverified', cookie })[name] }), null);
    assert.ok(forwarded.every(headers => headers.cookie === undefined));
  }
  let reads = 0;
  const context = createManualContext({ baseUrl: 'http://native.invalid', fetchImpl: async url => {
    const body = url.endsWith('/api/user') ? { id: 'owned-test-user', role: ++reads === 1 ? 'USER' : 'ADMIN' }
      : url.endsWith('/api/config') ? { interface: {} }
        : url.endsWith('/api/roles/USER') ? { name: 'USER', permissions: { PROMPTS: { USE: true } } } : {};
    return { ok: true, text: async () => JSON.stringify(body) };
  } });
  assert.equal(await context.user({ get: name => name === 'authorization' ? 'Bearer native-token' : undefined }), null);
});

test('OpenID request authority preserves signed selectors through issue, bind and resolve without leaking credentials', async () => {
  const payload = Buffer.from(JSON.stringify({ id: '000000000000000000000001', iat: 1700000000, exp: 1700000300 })).toString('base64url');
  const signedIdentity = `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${payload}.${'s'.repeat(43)}`;
  const selectedCookies = `token_provider=openid; openid_user_id=${signedIdentity}`;
  let revoked = false;
  const requests = [];
  const context = createManualContext({ baseUrl: 'http://native.invalid', fetchImpl: async (url, options) => {
    requests.push(options.headers);
    if (revoked || options.headers.cookie !== selectedCookies) return { ok: false };
    const body = url.endsWith('/api/user') ? { id: 'owned-test-user', role: 'USER' }
      : url.endsWith('/api/config') ? { interface: { prompts: true } }
        : url.endsWith('/api/roles/USER') ? { name: 'USER', permissions: { PROMPTS: { USE: true } } } : { disabled: false };
    return { ok: true, text: async () => JSON.stringify(body) };
  } });
  const authority = createAuthority({ context, token: 'owned-service-token' });
  const res = new EventEmitter();
  const proof = await authority.issue({ user: { id: 'owned-test-user' }, headers: {
    authorization: 'Bearer owned-delegated-token', cookie: `${selectedCookies}; refreshToken=private-refresh; session=private-session`, 'user-agent': browserAgent,
  }, res });
  assert.ok(proof);
  const request = { ...proof, binding: 'b'.repeat(43) };
  assert.deepEqual(await authority.operate('bind', request, 'Bearer owned-service-token'), { ok: true });
  const resolved = await authority.operate('resolve', request, 'Bearer owned-service-token');
  assert.equal(resolved?.context.userId, 'owned-test-user');
  assert.ok(resolved.context.rights.includes('prompts.use'));
  assert.equal(requests.length, 15);
  assert.ok(requests.every(headers => headers.cookie === selectedCookies));
  for (const secret of [signedIdentity, 'owned-delegated-token', 'private-refresh', 'private-session']) {
    assert.ok(!JSON.stringify({ proof, resolved }).includes(secret));
  }
  revoked = true;
  assert.equal(await authority.operate('resolve', request, 'Bearer owned-service-token'), null);
  assert.equal(authority.size(), 0);
  res.emit('close');
});
