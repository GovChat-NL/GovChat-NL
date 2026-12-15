'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createVertalerSettings } = require('../../services/admin-overlay/admin/lib/vertaler-settings');
const { createVertalerService } = require('../../services/admin-overlay/admin/lib/vertaler-service');

const completion = (content, extra = {}) => Response.json({ choices: [{ finish_reason: 'stop', message: { content }, ...extra }] });
const wait = async predicate => { for (let i = 0; i < 300; i++) { if (predicate()) return; await new Promise(r => setTimeout(r, 10)); } throw new Error('Timed out'); };
function setup(t, options = {}) {
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'vertaler-'));
  const env = { LITELLM_API_KEY: 'synthetic-key', LITELLM_URL: 'http://litellm.test/v1', JWT_SECRET: 'a'.repeat(32), ...options.env };
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return (options.fetchImpl || (async (u, i) => completion('EN: ' + JSON.parse(i.body).messages[1].content)))(url, init); };
  const settings = createVertalerSettings({ dataDir, env });
  const service = createVertalerService({ dataDir, settings, env, fetchImpl, now: options.now, sleep: async () => {} });
  t.after(() => { service.close(); if (!options.dataDir) fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { service, settings, dataDir, calls };
}
const done = (service, user, id) => wait(() => !['queued', 'running'].includes(service.getJob(user, id).status));

test('a job is translated through LiteLLM with the configured model, stored per user and never shared', async t => {
  const { service, dataDir, calls } = setup(t, { env: { VERTALER_MODEL: 'synthetic-model' } });
  const job = service.createJob('alice', { text: 'Goedemorgen', target_language: 'en', title: 'Mijn brief' });
  assert.equal(job.status, 'queued'); assert.ok(!('owner' in job));
  await done(service, 'alice', job.id);
  const finished = service.getJob('alice', job.id);
  assert.equal(finished.status, 'completed'); assert.equal(finished.result.text, 'EN: Goedemorgen'); assert.equal(finished.result.status, 'translated');
  assert.equal(calls[0].url, 'http://litellm.test/v1/chat/completions');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer synthetic-key');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'synthetic-model'); assert.equal(body.messages[1].content, 'Goedemorgen'); assert.match(body.messages[0].content, /into English/);
  assert.throws(() => service.getJob('bob', job.id), e => e.status === 404);
  assert.deepEqual(service.history('bob'), []);
  const [summary] = service.history('alice');
  assert.deepEqual([summary.title, summary.targetLanguage, summary.resultStatus, summary.needsReview], ['Mijn brief', 'en', 'translated', false]);
  assert.ok(!('input' in summary) && !('result' in summary));
  const stored = fs.readFileSync(path.join(dataDir, 'vertaler-state.json'), 'utf8');
  assert.ok(!stored.includes('alice') && !stored.includes('synthetic-key'));
  assert.equal(fs.statSync(path.join(dataDir, 'vertaler-state.json')).mode & 0o077, 0);
  assert.equal(service.rename('alice', job.id, ' Nieuwe naam ').title, 'Nieuwe naam');
  assert.throws(() => service.rename('alice', job.id, ''), e => e.code === 'INVALID_TITLE');
  service.remove('alice', job.id, 'job'); assert.deepEqual(service.jobs('alice'), []);
});

test('requests are checked against the current settings; admin changes apply without a restart', async t => {
  const { service, settings } = setup(t);
  const code = body => { try { service.createJob('alice', body); } catch (e) { return [e.status, e.code]; } return null; };
  assert.deepEqual(code({ text: 'x', target_language: 'ja' }), [400, 'INVALID_LANGUAGE']);
  assert.deepEqual(code({ text: 'x', target_language: 'en', source_language: 'en' }), [400, 'SAME_LANGUAGE']);
  assert.deepEqual(code({ text: 'x', target_language: 'en', owner: 'bob' }), [400, 'INVALID_INPUT']);
  assert.deepEqual(code({ text: 'x', target_language: 'en', title: '' }), [400, 'INVALID_TITLE']);
  settings.save({ languages: ['nl', 'en', 'ja'], maxChars: 100 });
  assert.equal(service.publicConfig().languages.length, 3); assert.equal(service.publicConfig().sourceLanguages[0].code, 'auto');
  assert.deepEqual(code({ text: 'x'.repeat(101), target_language: 'ja' }), [413, 'INPUT_TOO_LARGE']);
  assert.equal(service.createJob('alice', { text: 'x', target_language: 'ja' }).input.target_language, 'ja');
  settings.save({ enabled: false });
  assert.deepEqual(code({ text: 'x', target_language: 'en' }), [404, 'DISABLED']);
  assert.throws(() => service.publicConfig(), e => e.code === 'DISABLED');
});

test('without a model key nothing is queued; provider failures give a coded error and no stored provider text', async t => {
  const none = setup(t, { env: { LITELLM_API_KEY: '' } });
  assert.throws(() => none.service.createJob('alice', { text: 'x', target_language: 'en' }), e => e.status === 503 && e.code === 'MODEL_NOT_CONFIGURED');
  assert.equal(none.service.state().modelConfigured, false);
  const down = setup(t, { fetchImpl: async () => new Response('upstream secret detail', { status: 500 }) });
  const job = down.service.createJob('alice', { text: 'Hallo', target_language: 'en' });
  await done(down.service, 'alice', job.id);
  const failed = down.service.getJob('alice', job.id);
  assert.deepEqual([failed.status, failed.error], ['failed', { code: 'MODEL_UNAVAILABLE' }]);
  assert.ok(!JSON.stringify(failed).includes('secret detail'));
});

test('rate limits are retried, a filtered or cut-off answer keeps the original text with a warning', async t => {
  let n = 0;
  const limited = setup(t, { fetchImpl: async () => ++n < 3 ? new Response('{}', { status: 429, headers: { 'retry-after': '1' } }) : completion('Hello') });
  const first = limited.service.createJob('alice', { text: 'Hallo', target_language: 'en' });
  await done(limited.service, 'alice', first.id);
  assert.equal(limited.service.getJob('alice', first.id).result.text, 'Hello'); assert.equal(n, 3);
  for (const fetchImpl of [async () => Response.json({ choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }), async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: 'Hel' } }] }), async () => new Response('{"error":{"code":"content_filter"}}', { status: 400 })]) {
    const { service } = setup(t, { fetchImpl });
    const job = service.createJob('alice', { text: 'Hallo', target_language: 'en' });
    await done(service, 'alice', job.id);
    const { result } = service.getJob('alice', job.id);
    assert.deepEqual([result.status, result.text, result.chunk_report[0].outcome], ['unchanged', 'Hallo', 'original']);
    assert.match(result.warnings[0], /niet vertaald/);
  }
});

test('cancel stops storing a result; at most two active jobs per user; the history limit removes the oldest', async t => {
  let release; const gate = new Promise(r => { release = r; });
  const { service, settings } = setup(t, { fetchImpl: async (url, init) => { await gate; return completion('ok ' + JSON.parse(init.body).messages[1].content); } });
  const a = service.createJob('alice', { text: 'een', target_language: 'en' });
  service.createJob('alice', { text: 'twee', target_language: 'en' });
  assert.throws(() => service.createJob('alice', { text: 'drie', target_language: 'en' }), e => e.status === 429 && e.code === 'QUEUE_FULL');
  assert.equal(service.cancel('alice', a.id).status, 'cancelled');
  release();
  await wait(() => service.jobs('alice').every(job => !['queued', 'running'].includes(job.status)));
  assert.equal(service.getJob('alice', a.id).status, 'cancelled'); assert.equal(service.getJob('alice', a.id).result, undefined);
  settings.save({ historyLimit: 2 });
  const c = service.createJob('alice', { text: 'drie', target_language: 'en' });
  await done(service, 'alice', c.id);
  assert.equal(service.jobs('alice').length, 2);
  assert.ok(service.jobs('alice').some(job => job.id === c.id));
});

test('records expire after the retention period and an interrupted job is marked after a restart', async t => {
  let clock = 1_000_000;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertaler-restart-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let release; const gate = new Promise(r => { release = r; });
  const first = setup(t, { dataDir, now: () => clock, env: { VERTALER_RETENTION_DAYS: '1' }, fetchImpl: async () => { await gate; return completion('Hello'); } });
  const job = first.service.createJob('alice', { text: 'Hallo', target_language: 'en' });
  await wait(() => first.service.getJob('alice', job.id).status === 'running');
  first.service.close(); release();
  const second = setup(t, { dataDir, now: () => clock, env: { VERTALER_RETENTION_DAYS: '1' } });
  assert.deepEqual(second.service.getJob('alice', job.id).error, { code: 'SERVER_RESTARTED' });
  clock += 86400000 + 1;
  assert.throws(() => second.service.getJob('alice', job.id), e => e.status === 404);
});

test('uploads keep only the text: plain files are read here, office files by the extractor, limits are enforced', async t => {
  const { service, calls, settings } = setup(t, { fetchImpl: async url => url.endsWith('/text') ? Response.json({ text: 'Tekst uit Word' }) : completion('x') });
  const plain = await service.upload('alice', Buffer.from('Regel een\r\nRegel twee'), encodeURIComponent('notitie.txt'));
  assert.equal(plain.text, 'Regel een\nRegel twee'); assert.equal(plain.filename, 'notitie.txt'); assert.equal(calls.length, 0);
  const word = await service.upload('alice', Buffer.from('PK synthetic'), 'brief.docx');
  assert.equal(word.text, 'Tekst uit Word'); assert.match(calls[0].init.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(service.uploads('alice').map(upload => 'text' in upload), [false, false]);
  assert.deepEqual(service.uploads('bob'), []);
  const code = async (bytes, name) => { try { await service.upload('alice', bytes, name); } catch (e) { return e.code; } return null; };
  assert.equal(await code(Buffer.from('x'), 'macro.xlsm'), 'UNSUPPORTED_FORMAT');
  assert.equal(await code(Buffer.from('x'), '../evil.txt'), 'INVALID_FILENAME');
  assert.equal(await code(Buffer.alloc(0), 'leeg.txt'), 'UPLOAD_TOO_LARGE');
  settings.save({ maxUploadBytes: 1024, maxChars: 100 });
  assert.equal(await code(Buffer.alloc(1025, 97), 'groot.txt'), 'UPLOAD_TOO_LARGE');
  assert.equal(await code(Buffer.alloc(500, 97), 'lang.txt'), 'INPUT_TOO_LARGE');
  service.remove('alice', plain.id, 'upload'); assert.equal(service.uploads('alice').length, 1);
  // Without the extractor secret only plain text formats are offered.
  const bare = setup(t, { env: { JWT_SECRET: '' } });
  assert.deepEqual(bare.service.publicConfig().formats, ['txt', 'md']);
});
