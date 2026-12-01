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
