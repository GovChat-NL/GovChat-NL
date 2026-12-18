const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const http = require('node:http');
test('integrated admin server asks LibreChat about the access token and isolates the API per user', { skip: process.env.VERSIMPELAAR_TEST_SERVER_RUNTIME !== 'true' }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'versimpelaar-server-'));
  const listener = net.createServer().listen(0, '127.0.0.1');
  await new Promise(r => listener.once('listening', r)); const port = listener.address().port;
  await new Promise(r => listener.close(r));
  const secret = crypto.randomBytes(32).toString('hex');
  // Synthetic LibreChat: knows two access tokens; a logged-out or banned user gets 401.
  const sessions = new Map([['synthetic-access-token-alice-0001', 'alice'], ['synthetic-access-token-bob-00000001', 'bob']]);
  // After an OpenID login with OPENID_REUSE_TOKENS the access token is Entra's
  // own (with group claims often longer than 4 KB). LibreChat only accepts it
  // together with the cookie token_provider=openid, as in its requireJwtAuth.
  const openidToken = 'synthetic-entra-token-' + 'g'.repeat(5000);
  const seenCookies = [];
  const librechat = http.createServer((req, res) => {
    const presented = String(req.headers.authorization || '').replace(/^Bearer /, '');
    seenCookies.push(String(req.headers.cookie || ''));
    const openid = /(^|; )token_provider=openid(;|$)/.test(String(req.headers.cookie || ''));
    const id = openid ? (presented === openidToken ? 'carol' : undefined) : sessions.get(presented);
    if (!id) { res.writeHead(401); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(req.url === '/api/user' ? JSON.stringify({ id }) : '[]');
  }).listen(0, '127.0.0.1');
  await new Promise(r => librechat.once('listening', r));
  t.after(() => librechat.close());
  const serverFile = path.resolve(__dirname, '../../services/admin-overlay/admin/server.js');
  const child = spawn(process.execPath, [serverFile], {
    cwd: path.dirname(serverFile), env: { ...process.env, PORT: String(port), DATA_DIR: path.join(root, 'private'), PUBLISH_DIR: path.join(root, 'public'), PUBLIC_BASE_URL: 'https://govchat.test', JWT_REFRESH_SECRET: secret, JWT_SECRET: secret, VERSIMPELAAR_WEBHOOK_TOKEN: 'synthetic-webhook-token', LIBRECHAT_INTERNAL_URL: `http://127.0.0.1:${librechat.address().port}`, VERSIMPELAAR_WEBHOOK_URL: 'http://127.0.0.1:1/webhook/versimpelaar', VERSIMPELAAR_EXTRACTOR_URL: 'http://127.0.0.1:1/text' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; child.stdout.on('data', data => { logs += data; }); child.stderr.on('data', data => { logs += data; });
  t.after(async () => { child.kill(); if (child.exitCode === null && child.signalCode === null) await new Promise(r => child.once('exit', r)); fs.rmSync(root, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) assert.fail('Server startup failed: ' + logs);
    if (logs.includes('Running on')) break;
    await new Promise(r => setTimeout(r, 25));
  }
  assert.match(logs, /Running on/);
  const cookie = id => {
    const encode = v => Buffer.from(JSON.stringify(v)).toString('base64url');
    const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ id, exp: Math.floor(Date.now() / 1000) + 300 })}`;
    return 'refreshToken=' + unsigned + '.' + crypto.createHmac('sha256', secret).update(unsigned).digest('base64url');
  };
  const bearer = id => ({ authorization: 'Bearer ' + [...sessions].find(([, user]) => user === id)[0] });
  assert.equal((await fetch(base + '/api/versimpelaar/config')).status, 401);
  // A validly signed refresh cookie alone no longer opens the user's texts.
  assert.equal((await fetch(base + '/api/versimpelaar/config', { headers: { cookie: cookie('alice') } })).status, 401);
  assert.equal((await fetch(base + '/api/versimpelaar/config', { headers: bearer('alice') })).status, 200);
  assert.equal((await fetch(base + '/api/vertaler/config', { headers: { cookie: cookie('alice') } })).status, 401);
  assert.equal((await fetch(base + '/api/vertaler/config', { headers: bearer('alice') })).status, 200);
  assert.equal((await fetch(base + '/api/versimpelaar/config', { headers: { 'x-user-id': 'alice', 'x-govchat-token': 'synthetic-webhook-token' } })).status, 401);
  const created = await fetch(base + '/api/versimpelaar/jobs', { method: 'POST', headers: { ...bearer('alice'), origin: 'https://govchat.test', 'content-type': 'application/json' }, body: '{"text":"Mijn rechten","level":"B2"}' });
  assert.equal(created.status, 202); const { job } = await created.json();
  assert.equal((await fetch(base + '/api/versimpelaar/jobs/' + job.id, { headers: bearer('bob') })).status, 404);
  assert.equal((await fetch(base + '/api/versimpelaar/config', { headers: { authorization: 'Bearer synthetic-access-token-unknown-01' } })).status, 401);
  // OpenID login: the strategy cookies go along to LibreChat, the refresh token never does.
  const openidHeaders = { authorization: 'Bearer ' + openidToken, cookie: 'refreshToken=synthetic-refresh; token_provider=openid; openid_user_id=aaa.bbb.ccc' };
  assert.equal((await fetch(base + '/api/versimpelaar/config', { headers: openidHeaders })).status, 200);
  assert.equal((await fetch(base + '/api/vertaler/config', { headers: openidHeaders })).status, 200);
  assert.equal((await fetch(base + '/api/transcriptie/config', { headers: openidHeaders })).status, 200);
  assert.ok(seenCookies.includes('token_provider=openid; openid_user_id=aaa.bbb.ccc'));
  assert.ok(!seenCookies.some(c => c.includes('refreshToken')), 'the refresh token stays with the browser');
  assert.equal((await fetch(base + '/api/transcriptie/config', { headers: { authorization: 'Bearer ' + openidToken } })).status, 401);
  // The old transcript sessions route was removed together with the built-in live transcription view.
  assert.equal((await fetch(base + '/api/transcript-sessions', { headers: { cookie: cookie('alice') } })).status, 404);
  assert.equal((await fetch(base + '/api/realtime-stt')).status, 404);
  const extracted = await fetch(base + '/api/versimpelaar/uploads', { method: 'POST', headers: { ...bearer('alice'), origin: 'https://govchat.test', 'x-filename': 'test.txt', 'content-type': 'text/plain' }, body: 'Text' });
  assert.equal(extracted.status, 502); assert.equal((await extracted.json()).error.code, 'EXTRACTION_UNAVAILABLE');
  // Chat-tool results are stored for the bridge-authenticated user and opened via a link.
  const result = { ok: true, text: 'U heeft rechten.', level: 'B1', status: 'simplified', changes: [], warnings: [], checks: { numbers: true, terminology: true, legal_references: true, factual_equivalence: true } };
  const importBody = JSON.stringify({ userId: 'alice', request: { text: 'Mijn rechten', level: 'B1', preserved_words: [] }, result });
  const internal = base + '/api/internal/versimpelaar/import';
  assert.equal((await fetch(internal, { method: 'POST', headers: { 'content-type': 'application/json' }, body: importBody })).status, 401);
  assert.equal((await fetch(internal, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer wrong-token-xxxxxxx' }, body: importBody })).status, 401);
  assert.equal((await fetch(internal, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer synthetic-webhook-token', cookie: cookie('bob') }, body: JSON.stringify({ userId: 'alice', request: { text: 'Er zijn 2 dagen.' }, result: { ...result, text: 'Er zijn 3 dagen.' } }) })).status, 400);
  const imported = await fetch(internal, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer synthetic-webhook-token' }, body: importBody });
  assert.equal(imported.status, 201); const link = await imported.json(); assert.match(link.url, /^\/versimpelaar\/#open=[0-9a-f-]{36}$/);
  const entry = await fetch(base + '/api/versimpelaar/history/' + link.id, { headers: bearer('alice') });
  assert.equal(entry.status, 200); const stored = (await entry.json()).entry; assert.equal(stored.result.text, 'U heeft rechten.'); assert.equal(stored.source.kind, 'chat');
  assert.equal((await fetch(base + '/api/versimpelaar/history/' + link.id, { headers: bearer('bob') })).status, 404);
});
