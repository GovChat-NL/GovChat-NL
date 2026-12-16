'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppAccess, createAppAccessStore, createTokenVerifier, membershipFromToken, AccessConfigError } = require('../../services/admin-overlay/admin/lib/app-access');

const GROUP = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-8888-7777-6666-555555555555';
const jwt = payload => `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.synthetic-signature`;
function storeIn(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-access-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return createAppAccessStore({ dataDir: root, publishDir: path.join(root, 'publish'), env });
}
const published = store => JSON.parse(fs.readFileSync(store.publicFilename, 'utf8'));

test('default: nothing is restricted and the published file says so', t => {
  const store = storeIn(t);
  assert.deepEqual(store.read(), { version: 1, source: 'default', claims: ['groups', 'roles'], groups: [], rules: {}, users: {}, restricted: [] });
  assert.deepEqual(published(store), { version: 1, restricted: [] });
});

test('environment sets the default; the admin panel wins; reset returns to the environment', t => {
  const store = storeIn(t, { GOVCHAT_APP_ACCESS_RULES: JSON.stringify({ transcriptie: [GROUP.toUpperCase()] }), GOVCHAT_APP_ACCESS_CLAIMS: 'groups' });
  assert.deepEqual(store.read(), { version: 1, source: 'environment', claims: ['groups'], groups: [], rules: { transcriptie: [GROUP] }, users: {}, restricted: ['transcriptie'] });
  const saved = store.save({ claims: ['roles'], groups: [{ id: 'GovChat.Vertaler', name: 'Vertalers' }], rules: { vertaler: ['GovChat.Vertaler'], versimpelaar: [] } });
  assert.equal(saved.source, 'admin');
  assert.deepEqual(saved.rules, { vertaler: ['GovChat.Vertaler'] });
  assert.deepEqual(published(store), { version: 1, restricted: ['vertaler'] });
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.equal(store.reset().source, 'environment');
  assert.deepEqual(published(store), { version: 1, restricted: ['transcriptie'] });
});

test('the published file never contains group ids or names', t => {
  const store = storeIn(t);
  store.save({ groups: [{ id: GROUP, name: 'Geheime projectgroep' }], rules: { transcriptie: [GROUP] } });
  const text = fs.readFileSync(store.publicFilename, 'utf8');
  assert.ok(!text.includes(GROUP) && !text.includes('Geheime'));
});

test('invalid settings are refused and nothing is saved', t => {
  const store = storeIn(t);
  for (const bad of [
    null, [], { extra: 1 }, { rules: [] }, { rules: { 'Bad App': [GROUP] } }, { rules: { transcriptie: 'x' } }, { rules: { transcriptie: ['has space'] } },
    { rules: { chat: [GROUP] } }, { rules: { start: [GROUP] } }, { claims: [] }, { claims: ['a.b'] }, { claims: ['__proto__x', '1bad'] },
    { groups: [{ id: GROUP, name: '<b>' }] }, { groups: [{ id: GROUP }, { id: GROUP.toUpperCase() }] }, { groups: [{ id: GROUP, role: 'admin' }] },
    { rules: { transcriptie: Array.from({ length: 51 }, (_, i) => 'g' + i) } },
    { users: [] }, { users: { transcriptie: ['geen-adres'] } }, { users: { transcriptie: ['a@b.example, c@d.example'] } }, { users: { chat: ['a@example.invalid'] } },
    { users: { transcriptie: ['<a@example.invalid>'] } }, { users: { 'Bad App': ['a@example.invalid'] } },
  ]) assert.throws(() => store.save(bad), AccessConfigError, JSON.stringify(bad));
  assert.equal(fs.existsSync(store.filename), false);
  assert.equal(store.read().source, 'default');
});

test('a broken environment value or stored file is an error, not an open door', t => {
  assert.throws(() => storeIn(t, { GOVCHAT_APP_ACCESS_RULES: '{not json' }).read(), /GOVCHAT_APP_ACCESS_RULES/);
  assert.throws(() => storeIn(t, { GOVCHAT_APP_ACCESS_RULES: '{"chat":["x"]}' }).read(), AccessConfigError);
  const store = storeIn(t);
  fs.mkdirSync(path.dirname(store.filename), { recursive: true }); fs.writeFileSync(store.filename, 'bad');
  assert.throws(() => store.read(), /reset vereist/);
  assert.equal(store.reset().source, 'default');
});

test('membership comes from the configured claims only; GUIDs ignore case', () => {
  const token = jwt({ groups: [GROUP.toUpperCase(), 42, 'has space'], roles: ['GovChat.Vertaler'], wids: ['directory-role'] });
  assert.deepEqual([...membershipFromToken(token, ['groups', 'roles']).ids].sort(), [GROUP, 'GovChat.Vertaler'].sort());
  assert.deepEqual([...membershipFromToken(token, ['roles']).ids], ['GovChat.Vertaler']);
  assert.deepEqual([...membershipFromToken(jwt({ roles: 'Single.Role' }), ['roles']).ids], ['Single.Role']);
  for (const junk of ['', 'opaque-token', 'a.b', 'a.!!!.c', jwt([GROUP])]) assert.equal(membershipFromToken(junk, ['groups']).ids.size, 0);
});

test('group overage gives no membership and is reported', () => {
  for (const payload of [{ hasgroups: true }, { _claim_names: { groups: 'src1' }, _claim_sources: { src1: { endpoint: 'https://graph.invalid' } } }]) {
    const result = membershipFromToken(jwt(payload), ['groups', 'roles']);
    assert.equal(result.ids.size, 0); assert.equal(result.overage, true);
  }
  assert.equal(membershipFromToken(jwt({ groups: [GROUP] }), ['groups']).overage, false);
});

function request(headers) { const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])); return { get: name => lower[name.toLowerCase()] }; }

test('the verifier asks LibreChat, forwards only the strategy cookies and caches briefly', async () => {
  const calls = []; let clock = 0, ok = true, banned = false;
  const verify = createTokenVerifier({ baseUrl: 'http://librechat.invalid/', now: () => clock, fetchImpl: async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (url.endsWith('/api/user')) return ok ? Response.json({ id: 'user-1', email: ' Jan@Example.invalid ' }) : new Response('', { status: 401 });
    return banned ? new Response('', { status: 403 }) : Response.json({});
  } });
  const token = jwt({ groups: [GROUP] });
  const req = request({ authorization: `Bearer ${token}`, cookie: 'refreshToken=secret; token_provider=openid; openid_user_id=aaa.bbb.ccc; session=admin' });
  assert.deepEqual(await verify(req), { id: 'user-1', email: 'jan@example.invalid', token });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(c => c.url).sort(), ['http://librechat.invalid/api/permissions/promptGroup/roles', 'http://librechat.invalid/api/user']);
  assert.equal(calls[0].headers.cookie, 'token_provider=openid; openid_user_id=aaa.bbb.ccc');
  assert.equal(calls[0].headers.authorization, `Bearer ${token}`);
  await verify(req); assert.equal(calls.length, 2, 'cached');
  clock = 60001; ok = false;
  assert.equal(await verify(req), null, 'a revoked token stops working after the cache time');
  ok = true; banned = true; clock = 200000;
  assert.equal(await verify(req), null, 'banned account');
  assert.equal(await verify(request({})), null);
  assert.equal(await verify(request({ authorization: 'Basic abc' })), null);
  assert.equal(await verify(request({ cookie: 'refreshToken=secret' })), null, 'a cookie alone is not enough for a restricted app');
});

test('decision: open app passes without login; restricted app needs a member', async t => {
  const store = storeIn(t);
  store.save({ groups: [{ id: GROUP, name: 'Griffie' }], rules: { transcriptie: [GROUP] } });
  let verified = 0;
  const verify = async req => { verified++; const token = req.get('authorization')?.slice(7); return token ? { id: 'u', token } : null; };
  const access = createAppAccess({ store, verify });
  assert.deepEqual(await access.check(request({}), 'vertaler'), { allowed: true, restricted: false });
  assert.equal(verified, 0, 'no request to LibreChat for an open app');
  assert.equal((await access.check(request({}), 'transcriptie')).status, 401);
  assert.deepEqual(await access.check(request({ authorization: `Bearer ${jwt({ groups: [GROUP] })}` }), 'transcriptie'), { allowed: true, restricted: true });
  const denied = await access.check(request({ authorization: `Bearer ${jwt({ groups: [OTHER] })}` }), 'transcriptie');
  assert.equal(denied.status, 403); assert.equal(denied.errorCode, 'APP_ACCESS_DENIED');
  assert.equal((await access.check(request({ authorization: `Bearer ${jwt({ hasgroups: true })}` }), 'transcriptie')).overage, true);
  assert.deepEqual(await access.overview(request({ authorization: `Bearer ${jwt({ groups: [GROUP] })}` })), { status: 200, restricted: ['transcriptie'], allowed: ['transcriptie'] });
  assert.deepEqual(await access.overview(request({ authorization: `Bearer ${jwt({ groups: [] })}` })), { status: 200, restricted: ['transcriptie'], allowed: [] });
  assert.equal((await access.overview(request({}))).status, 401);
});

test('decision: a broken configuration closes every guarded app', async t => {
  const store = storeIn(t, { GOVCHAT_APP_ACCESS_RULES: 'broken' });
  const access = createAppAccess({ store, verify: async () => ({ id: 'u', token: jwt({ groups: [GROUP] }) }) });
  assert.equal((await access.check(request({}), 'vertaler')).status, 503);
  assert.equal((await access.overview(request({}))).status, 503);
});

test('individual users: listed by e-mail address, case ignored, never published', async t => {
  const store = storeIn(t, { GOVCHAT_APP_ACCESS_USERS: JSON.stringify({ vertaler: ['Env.User@Example.invalid'] }) });
  assert.deepEqual(store.read().users, { vertaler: ['env.user@example.invalid'] });
  assert.equal(store.read().source, 'environment');
  const saved = store.save({ groups: [{ id: GROUP, name: 'Griffie' }], rules: { transcriptie: [GROUP] }, users: { transcriptie: [' Piet@Example.invalid ', 'piet@example.invalid'], vertaler: ['an@example.invalid'], versimpelaar: [] } });
  assert.deepEqual(saved.users, { transcriptie: ['piet@example.invalid'], vertaler: ['an@example.invalid'] });
  assert.deepEqual(saved.restricted, ['transcriptie', 'vertaler']);
  const text = fs.readFileSync(store.publicFilename, 'utf8');
  assert.deepEqual(JSON.parse(text), { version: 1, restricted: ['transcriptie', 'vertaler'] });
  assert.ok(!text.includes('example.invalid'));
  const as = (email, groups = []) => createAppAccess({ store, verify: async () => ({ id: 'u', email, token: jwt({ groups }) }) });
  assert.equal((await as('piet@example.invalid').check(request({}), 'transcriptie')).allowed, true, 'listed user without a group');
  assert.equal((await as('other@example.invalid', [GROUP]).check(request({}), 'transcriptie')).allowed, true, 'group member who is not listed');
  assert.equal((await as('other@example.invalid').check(request({}), 'transcriptie')).status, 403);
  assert.equal((await as('').check(request({}), 'vertaler')).status, 403, 'an account without e-mail address matches nobody');
  assert.equal((await as('piet@example.invalid').check(request({}), 'vertaler')).status, 403, 'listed for another app only');
  assert.deepEqual((await as('an@example.invalid').overview(request({}))).allowed, ['vertaler']);
});
