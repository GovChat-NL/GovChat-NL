'use strict';
// Referentiecode in de foutmeldingen van de apps en de chat. Geen browser
// nodig: de modules worden los geladen met nagemaakte antwoorden.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const load = file => { const [name, query] = file.split('?'); return import(pathToFileURL(path.join(root, name)).href + (query ? `?${query}` : '')); };
const response = (status, headers = {}, body = { ok: false, error: { code: 'MODEL_UNAVAILABLE' } }) => ({
  status, ok: status < 400,
  headers: { get: name => headers[name.toLowerCase()] ?? null },
  json: async () => body,
});

test('the shared helper reads the header and shows the code only for server errors', async () => {
  const shared = await load('overlay/src/shared/error-reference.js');
  shared.setReferenceEnabled(true);
  assert.equal(shared.referenceFrom(response(503, { 'x-request-id': '3F9A1C07BE' })), '3f9a1c07be');
  assert.equal(shared.referenceFrom(response(503, { 'x-request-id': '<b>x</b>' })), '');
  assert.equal(shared.referenceFrom(null), '');
  const sentence = 'Referentiecode: 3f9a1c07be. Noem deze code bij een melding.';
  assert.equal(shared.withReference('Mislukt.', { status: 503, reference: '3f9a1c07be' }), `Mislukt. ${sentence}`);
  assert.equal(shared.withReference('Mislukt.', { reference: '3f9a1c07be' }), `Mislukt. ${sentence}`, 'a failed task has no HTTP status');
  for (const status of [400, 401, 404, 413, 429]) assert.equal(shared.withReference('Mislukt.', { status, reference: '3f9a1c07be' }), 'Mislukt.');
  assert.equal(shared.withReference('Mislukt.', { status: 503 }), 'Mislukt.');
  shared.setReferenceEnabled(false);
  assert.equal(shared.withReference('Mislukt.', { status: 503, reference: '3f9a1c07be' }), 'Mislukt.');
  shared.setReferenceEnabled(true);
});

test('the admin panel can turn the code off through the published file', async () => {
  const shared = await load('overlay/src/shared/error-reference.js?off');
  const asked = [];
  await shared.loadReferenceSetting(async url => { asked.push(url); return response(200, {}, { version: 1, enabled: false }); });
  assert.deepEqual(asked, ['/govchat-overlay/error-reference.json']);
  assert.equal(shared.withReference('Mislukt.', { status: 503, reference: '3f9a1c07be' }), 'Mislukt.');
  const broken = await load('overlay/src/shared/error-reference.js?broken');
  await broken.loadReferenceSetting(async () => { throw new TypeError('offline'); });
  assert.match(broken.withReference('Mislukt.', { status: 503, reference: '3f9a1c07be' }), /3f9a1c07be/, 'without the file the code is shown');
});

test('a chat report carries only code, part and status', async () => {
  const shared = await load('overlay/src/shared/error-reference.js');
  const sent = [];
  await shared.reportReference(async (url, init) => { sent.push([url, JSON.parse(init.body)]); }, { reference: '3f9a1c07be', part: 'chat', status: 200 });
  await shared.reportReference(async () => { throw new Error('should not be called'); }, { reference: 'nope', part: 'chat' });
  assert.deepEqual(sent, [['/govchat-api/error-references', { reference: '3f9a1c07be', part: 'chat', status: 200 }]]);
});

for (const app of ['vertaler', 'versimpelaar', 'anonimiseren']) {
  test(`${app}: a server error and a failed task show the code, an input error does not`, async () => {
    const api = await load(`overlay/src/apps/${app}/api.js`);
    const client = api.createApi(async () => response(503, { 'x-request-id': '3f9a1c07be' }), async () => 'token');
    const error = await client.config().then(() => null, e => e);
    assert.equal(error.reference, '3f9a1c07be');
    assert.match(api.errorMessage(error), /Referentiecode: 3f9a1c07be\. Noem deze code bij een melding\.$/);
    assert.match(api.errorMessage({ code: 'SERVER_RESTARTED', reference: 'abcdef0123' }), /abcdef0123/);
    const input = await api.createApi(async () => response(400, { 'x-request-id': '3f9a1c07be' }, { ok: false, error: { code: 'INVALID_INPUT' } }), async () => 'token').config().then(() => null, e => e);
    assert.doesNotMatch(api.errorMessage(input), /Referentiecode/);
  });
}

test('transcriptie: the code also follows a server message', async () => {
  const api = await load('overlay/src/apps/transcriptie/api.js');
  const error = new api.ApiError(503, 'EXTRACTION_UNAVAILABLE', 'Documenten uitlezen is tijdelijk niet beschikbaar.', '3f9a1c07be');
  assert.equal(api.errorMessage(error), 'Documenten uitlezen is tijdelijk niet beschikbaar. Referentiecode: 3f9a1c07be. Noem deze code bij een melding.');
  assert.doesNotMatch(api.errorMessage(new api.ApiError(0, 'NETWORK')), /Referentiecode/);
});

test('chat: only chat requests count, and only for a short while', async () => {
  const chat = await load('overlay/src/shared/chat-error-reference.js');
  assert.equal(chat.isChatRequest('POST', '/api/agents/chat/govchat'), true);
  assert.equal(chat.isChatRequest('GET', '/api/agents/chat/stream/abc'), true);
  assert.equal(chat.isChatRequest('GET', '/api/messages/abc'), false, 'opening an old conversation is not a new request');
  assert.equal(chat.isChatRequest('POST', '/api/convos/update'), false);
  let clock = 0;
  const tracker = chat.createTracker({ now: () => clock });
  tracker.seen('GET', '/api/messages/x', '1111111111', 200);
  assert.equal(tracker.current(), null);
  tracker.seen('POST', '/api/agents/chat/govchat', '3f9a1c07be', 200);
  clock = chat.WINDOW_MS - 1;
  assert.deepEqual(tracker.current(), { reference: '3f9a1c07be', status: 200, at: 0 });
  tracker.touch('GET', '/api/agents/chat/stream/abc');
  clock += chat.WINDOW_MS;
  assert.equal(tracker.current().reference, '3f9a1c07be', 'a stream that ran long still counts');
  clock += chat.WINDOW_MS + 1;
  assert.equal(tracker.current(), null);
});

test('chat: the code goes under the error box once and is reported once', async () => {
  const chat = await load('overlay/src/shared/chat-error-reference.js');
  const children = [];
  const box = {
    ownerDocument: { createElement: () => ({ dataset: {}, style: {} }) },
    querySelector: () => children.find(child => child.dataset.gcErrorRef) || null,
    append: child => children.push(child),
  };
  const reports = [];
  assert.equal(chat.decorate(box, { reference: '3f9a1c07be', status: 200 }, found => reports.push(found)), true);
  assert.equal(chat.decorate(box, { reference: '3f9a1c07be', status: 200 }, found => reports.push(found)), false);
  assert.equal(chat.decorate({ ...box, querySelector: () => null }, null), false);
  assert.equal(children.length, 1);
  assert.equal(children[0].textContent, 'Referentiecode: 3f9a1c07be. Noem deze code bij een melding.');
  assert.equal(reports.length, 1);
});

test('the chat overlay loads the module and app pages load a fresh page script', () => {
  const overlay = read('overlay/src/overlay.js');
  assert.match(overlay, /import \{ initializeChatErrorReferences \} from "\.\/shared\/chat-error-reference\.js\?v=/);
  assert.match(overlay, /if \(!launcherMount\) initializeChatErrorReferences\(\);/);
  for (const app of ['vertaler', 'versimpelaar', 'anonimiseren', 'transcriptie']) {
    assert.match(read(`overlay/src/apps/${app}/api.js`), /from "\.\.\/\.\.\/shared\/error-reference\.js"/);
  }
  assert.match(read('overlay/src/apps/beleidskompas/beleidskompas-api.js'), /reportReference\(librechatFetch, \{ reference, part: "beleidskompas"/);
});
