const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createVersimpelaarService, configuration, createRateLimiter, estimateTokens } = require('../../services/admin-overlay/admin/lib/versimpelaar-service');
const { createVersimpelaarCore } = require('../../services/admin-overlay/admin/lib/versimpelaar-core');
const core = createVersimpelaarCore();
const response = (text, level = 'B1') => ({ ok: true, text, level, status: 'unchanged', changes: [], warnings: ['Ongewijzigd'], checks: { numbers: true, terminology: true, legal_references: true, factual_equivalence: true } });
const wait = async (predicate) => { for (let i = 0; i < 100; i++) { if (predicate()) return; await new Promise(r => setTimeout(r, 10)); } throw new Error('Timed out'); };
function setup(t, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'versimpelaar-'));
  const env = { VERSIMPELAAR_WEBHOOK_TOKEN: 'secret', JWT_SECRET: 'a'.repeat(32), ...options.env };
  const fetchImpl = options.fetchImpl || (async (url, init) => { const body = JSON.parse(init.body); return Response.json(response(body.text, body.level)); });
  const service = createVersimpelaarService({ dataDir, env, fetchImpl, now: options.now });
  t.after(() => { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { service, dataDir, env, fetchImpl };
}
test('administrator preserved terms are configurable, bounded and deduplicated', () => {
  assert.ok(configuration({}).defaultPreservedWords.includes('Provinciale Staten'));
  assert.deepEqual(configuration({ VERSIMPELAAR_DEFAULT_PRESERVED_WORDS: '[]' }).defaultPreservedWords, []);
  assert.deepEqual(configuration({ VERSIMPELAAR_DEFAULT_PRESERVED_WORDS: '[" Awb ","Awb"]' }).defaultPreservedWords, ['Awb']);
  for (const value of ['invalid', '{}', '[""]', '[1]', JSON.stringify(['x'.repeat(121)])]) {
    assert.throws(() => configuration({ VERSIMPELAAR_DEFAULT_PRESERVED_WORDS: value }), /Invalid VERSIMPELAAR_DEFAULT_PRESERVED_WORDS/);
  }
});
test('server-created IDs, isolated CRUD, progress and private persistence', async t => {
  const { service, dataDir } = setup(t);
  const job = service.createJob('alice', { text: 'Uw rechten', level: 'B2', title: 'Mijn tekst' });
  assert.equal(job.status, 'queued'); assert.ok(!job.owner);
  assert.throws(() => service.getJob('bob', job.id), { status: 404 });
  assert.throws(() => service.cancel('bob', job.id), { status: 404 });
  assert.throws(() => service.remove('bob', job.id, 'job'), { status: 404 });
  assert.equal(service.history('bob').length, 0);
  await wait(() => service.getJob('alice', job.id).status === 'completed');
  const done = service.getHistory('alice', job.id);
  assert.equal(done.result.text, 'Uw rechten'); assert.equal(done.progress.percent, 100);
  assert.ok(!service.history('alice')[0].input); assert.ok(!service.history('alice')[0].result);
  assert.equal(service.rename('alice', job.id, 'Nieuwe titel').title, 'Nieuwe titel');
  assert.equal(fs.statSync(path.join(dataDir, 'versimpelaar-state.json')).mode & 0o777, 0o600);
  service.remove('alice', job.id, 'job'); assert.equal(service.history('alice').length, 0);
});
test('cancellation stops queued work and prevents late success even when upstream ignores abort', async t => {
  const resolves = [];
  const { service } = setup(t, { env: { VERSIMPELAAR_CONCURRENCY: '1' }, fetchImpl: async (url, init) => new Promise(resolve => resolves.push(() => resolve(Response.json(response(JSON.parse(init.body).text))))) });
  const first = service.createJob('alice', { text: 'Eerste tekst' });
  const second = service.createJob('alice', { text: 'Tweede tekst' });
  assert.throws(() => service.createJob('alice', { text: 'Derde' }), { status: 429 });
  await wait(() => resolves.length === 1);
  service.cancel('alice', second.id); service.cancel('alice', first.id); resolves[0]();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(resolves.length, 1); assert.equal(service.getJob('alice', first.id).status, 'cancelled'); assert.equal(service.history('alice').length, 0);
});
test('explicit upstream errors, unverified output and factual drift produce failed jobs without result', async t => {
  for (const output of [{ ok: false, error: { code: 'FACT_CHECK_FAILED' } }, { text: 'Origineel' }, { ...response('Er zijn 3 dagen.'), status: 'simplified' }]) {
    const { service } = setup(t, { fetchImpl: async () => Response.json(output) });
    const job = service.createJob('alice', { text: 'Er zijn 2 dagen.' });
    await wait(() => service.getJob('alice', job.id).status === 'failed');
    assert.ok(!service.getJob('alice', job.id).result); assert.equal(service.history('alice').length, 0);
  }
});
test('chunked jobs report progress and preserve numbers across verified chunks', async t => {
  let calls = 0;
  const { service } = setup(t, { env: { VERSIMPELAAR_CHUNK_CHARS: '500' }, fetchImpl: async (url, init) => { calls++; const input = JSON.parse(init.body); assert.ok(input.text.length <= 500); return Response.json(response(input.text)); } });
  const text = ('Een korte zin.\n\n').repeat(100);
  const job = service.createJob('alice', { text });
  await wait(() => service.getJob('alice', job.id).status === 'completed');
  assert.equal(calls, core.chunk(text.trim(), 500).length); assert.equal(service.getJob('alice', job.id).progress.totalChunks, calls);
  assert.equal(service.getJob('alice', job.id).result.text, text.trim());
  assert.equal(service.getJob('alice', job.id).result.status, 'unchanged');
});
test('restart recovery, corruption fail-closed, bounded history and retention', async t => {
  let time = Date.now();
  const { service, dataDir, env, fetchImpl } = setup(t, { now: () => time, env: { VERSIMPELAAR_HISTORY_LIMIT: '1' } });
  const first = service.createJob('alice', { text: 'Eerste' }); await wait(() => service.getJob('alice', first.id).status === 'completed');
  const second = service.createJob('alice', { text: 'Tweede' }); await wait(() => service.getJob('alice', second.id).status === 'completed');
  assert.throws(() => service.getJob('alice', first.id), { status: 404 });
  service.close();
  const file = path.join(dataDir, 'versimpelaar-state.json'); const state = JSON.parse(fs.readFileSync(file)); state.records[0].status = 'running'; fs.writeFileSync(file, JSON.stringify(state));
  const reopened = createVersimpelaarService({ dataDir, env, fetchImpl, now: () => time }); t.after(() => reopened.close());
  assert.equal(reopened.getJob('alice', second.id).error.code, 'SERVER_RESTARTED');
  time += 31 * 86400000; assert.equal(reopened.jobs('alice').length, 0);
  reopened.close(); fs.writeFileSync(file, '{broken');
  assert.throws(() => createVersimpelaarService({ dataDir, env }));
  fs.writeFileSync(file, JSON.stringify({ version: 1, records: [{}] }));
  assert.throws(() => createVersimpelaarService({ dataDir, env }), /Invalid Versimpelaar history record/);
});
test('all five formats use shared multipart extraction with short-lived authenticated JWT; user isolation', async t => {
  const { service } = setup(t, { fetchImpl: async (url, init) => {
    assert.equal(url, 'http://govchat-upload-extractor:8000/text');
    const token = init.headers.Authorization.slice(7); const parts = token.split('.');
    assert.equal(parts[2], crypto.createHmac('sha256', 'a'.repeat(32)).update(parts.slice(0, 2).join('.')).digest('base64url'));
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url')); assert.equal(claims.id, 'alice'); assert.equal(claims.exp - claims.iat, 300); assert.ok(!claims.scope);
    assert.ok(init.body.get('file_id')); assert.ok(init.body.get('file'));
    return Response.json({ text: 'Een leesbare tekst.' });
  } });
  for (const ext of ['pdf', 'docx', 'doc', 'odt', 'txt', 'rtf']) {
    const upload = await service.upload('alice', Buffer.from('file'), `document.${ext}`, 'application/octet-stream');
    assert.equal(upload.text, 'Een leesbare tekst.'); assert.ok(!upload.owner);
    assert.throws(() => service.createJob('bob', { uploadId: upload.id }), { status: 404 });
    assert.throws(() => service.remove('bob', upload.id, 'upload'), { status: 404 });
  }
  assert.equal(service.uploads('bob').length, 0); assert.ok(!service.uploads('alice')[0].text);
});
test('an OpenDocument text file is sent to the extractor with its own MIME type', async t => {
  let sent;
  const { service } = setup(t, { fetchImpl: async (url, init) => { sent = init.body.get('file'); return Response.json({ text: 'Tekst uit een ODT-bestand.' }); } });
  const upload = await service.upload('alice', Buffer.from('file'), 'Brief.ODT', 'application/vnd.oasis.opendocument.text');
  assert.equal(upload.filename, 'Brief.ODT'); assert.equal(upload.text, 'Tekst uit een ODT-bestand.');
  assert.equal(sent.type, 'application/vnd.oasis.opendocument.text');
});
test('upload size, MIME, unsupported files, extraction failure and empty/oversized output are explicit', async t => {
  const { service } = setup(t);
  for (const [bytes, name, mime, code] of [[Buffer.alloc(0), 'a.txt', 'text/plain', 'UPLOAD_TOO_LARGE'], [Buffer.from('x'), '../a.pdf', 'application/pdf', 'INVALID_FILENAME'], [Buffer.from('x'), 'a.exe', 'application/octet-stream', 'UNSUPPORTED_FORMAT'], [Buffer.from('x'), 'a.pdf', 'text/plain', 'MIME_MISMATCH'], [Buffer.from('x'), 'a.odt', 'application/pdf', 'MIME_MISMATCH']]) await assert.rejects(service.upload('alice', bytes, name, mime), { code });
  for (const upstream of [Response.json({ detail: 'encrypted_document' }, { status: 422 }), Response.json({ text: '' }), Response.json({ text: 'a'.repeat(100001) })]) {
    const { service: failing } = setup(t, { fetchImpl: async () => upstream });
    await assert.rejects(failing.upload('alice', Buffer.from('x'), 'a.txt', 'text/plain'));
    assert.equal(failing.uploads('alice').length, 0);
  }
});
test('shared layout boundaries normalize without losing Unicode, table cells or page text; other controls still fail', async t => {
  const source = 'Pagina één — café, naïef, €125.\r\nNaam\tBedrag\fPagina twee\vArtikel 4: Provinciale Staten.';
  const expected = 'Pagina één — café, naïef, €125.\nNaam\tBedrag\n\nPagina twee\nArtikel 4: Provinciale Staten.';
  const { service } = setup(t, { fetchImpl: async () => Response.json({ text: source }) });
  assert.equal((await service.upload('alice', Buffer.from('synthetic'), 'table.pdf', 'application/pdf')).text, expected);
  for (const control of ['\x00', '\x01', '\x08', '\x0e', '\x1f']) {
    const { service: invalid } = setup(t, { fetchImpl: async () => Response.json({ text: `Leesbare tekst${control}maar ongeldig.` }) });
    await assert.rejects(invalid.upload('alice', Buffer.from('x'), 'a.pdf', 'application/pdf'), { code: 'INVALID_EXTRACTION', status: 422 });
    assert.equal(invalid.uploads('alice').length, 0);
  }
});
test('raw and normalized extraction limits never truncate; error reasons are allowlisted and bounded', async t => {
  for (const text of [' '.repeat(100001) + 'Tekst', 'a'.repeat(99999) + '\fb']) {
    const { service } = setup(t, { fetchImpl: async () => Response.json({ text }) });
    await assert.rejects(service.upload('alice', Buffer.from('x'), 'a.pdf', 'application/pdf'), { code: 'INPUT_TOO_LARGE' });
    assert.equal(service.uploads('alice').length, 0);
  }
  for (const [detail, code] of [['encrypted_document', 'ENCRYPTED_DOCUMENT'], ['unreadable_extraction', 'UNREADABLE_EXTRACTION'], ['pdf_page_count_mismatch', 'INCOMPLETE_EXTRACTION'], ['tika_partial_or_failed', 'INCOMPLETE_EXTRACTION'], ['extracted_text_limit', 'INPUT_TOO_LARGE'], ['extraction_deadline_exhausted', 'EXTRACTION_TIMEOUT'], ['extractor_busy', 'EXTRACTOR_BUSY'], ['private parser content', 'EXTRACTION_FAILED']]) {
    const { service } = setup(t, { fetchImpl: async () => Response.json({ detail, text: 'Never accept partial text.' }, { status: 422 }) });
    await assert.rejects(service.upload('alice', Buffer.from('x'), 'a.pdf', 'application/pdf'), e => e.code === code && !e.message.includes(detail));
    assert.equal(service.uploads('alice').length, 0);
  }
  const { service } = setup(t, { fetchImpl: async () => { throw new DOMException('secret', 'TimeoutError'); } });
  await assert.rejects(service.upload('alice', Buffer.from('x'), 'a.pdf', 'application/pdf'), { status: 504, code: 'EXTRACTION_TIMEOUT' });
});
test('a failing chunk is retried once and then kept original; the document is still delivered as partial', async t => {
  const calls = new Map();
  const { service } = setup(t, { env: { VERSIMPELAAR_CHUNK_CHARS: '500' }, fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body); calls.set(body.text, (calls.get(body.text) || 0) + 1);
    if (body.text.startsWith('Moeilijk')) return Response.json({ ok: false, error: { code: 'FACT_CHECK_FAILED', message: 'x' } }, { status: 502 });
    return Response.json({ ...response('Makkelijk.'), status: 'simplified', warnings: [] });
  } });
  const text = 'Eenvoudig deel. '.repeat(20).trim() + '\n\n' + 'Moeilijk deel. '.repeat(20).trim();
  const job = service.createJob('alice', { text });
  await wait(() => ['completed', 'failed'].includes(service.getJob('alice', job.id).status));
  const done = service.getJob('alice', job.id);
  assert.equal(done.status, 'completed'); assert.equal(done.result.status, 'partial');
  assert.ok(done.result.text.endsWith('Moeilijk deel. '.repeat(20).trim()));
  assert.ok(done.result.warnings.some(w => /Deel 2: .*niet vereenvoudigd/.test(w)));
  assert.deepEqual(done.result.chunk_report.map(r => r.outcome), ['verified', 'original']);
  assert.equal(calls.get('Moeilijk deel. '.repeat(20).trim()), 2);
});
test('a total outage still fails the job with a clear code', async t => {
  const { service } = setup(t, { fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  const job = service.createJob('alice', { text: 'Tekst.' });
  await wait(() => service.getJob('alice', job.id).status === 'failed');
  assert.equal(service.getJob('alice', job.id).error.code, 'WORKFLOW_UNAVAILABLE');
});
test('parts of one document run in parallel within the bound and keep their order', async t => {
  let active = 0, peak = 0, calls = 0;
  const { service } = setup(t, { env: { VERSIMPELAAR_CHUNK_CHARS: '500', VERSIMPELAAR_CHUNK_CONCURRENCY: '3' }, fetchImpl: async (url, init) => {
    const input = JSON.parse(init.body); active++; calls++; peak = Math.max(peak, active);
    // Later parts finish first, so order must come from the index, not completion.
    await new Promise(r => setTimeout(r, 60 - Math.min(50, calls * 5)));
    active--; return Response.json(response(input.text));
  } });
  const text = Array.from({ length: 8 }, (_, i) => `Alinea ${i + 1}. ` + 'Dit is een zin met woorden. '.repeat(12)).join('\n\n');
  const job = service.createJob('alice', { text, level: 'B1' });
  await wait(() => service.getJob('alice', job.id).status === 'completed');
  const done = service.getHistory('alice', job.id);
  assert.ok(peak > 1 && peak <= 3, `peak ${peak}`);
  assert.equal(done.result.text.replace(/\s+/g, ' ').trim(), text.replace(/\s+/g, ' ').trim());
  assert.equal(done.progress.completedChunks, done.progress.totalChunks);
  assert.equal(configuration({}).chunkConcurrency, 4);
  assert.throws(() => configuration({ VERSIMPELAAR_CHUNK_CONCURRENCY: '9' }));
});
test('rate limiter keeps a shared one-minute budget at 80% of tpm/rpm and honours pauses', async () => {
  let time = 0; const slept = [];
  const limiter = createRateLimiter({ now: () => time, sleep: async ms => { slept.push(ms); time += ms; } });
  assert.equal(limiter.known, false);
  limiter.set({ tpm: 10000, rpm: null }); assert.equal(limiter.known, true);
  await limiter.reserve(4000, 4); await limiter.reserve(4000, 4); // 8000 = 80%
  assert.equal(slept.length, 0);
  await limiter.reserve(4000, 4); // must wait until the first reservation leaves the window
  assert.ok(time >= 60000, `waited until ${time}`);
  limiter.set({ tpm: null, rpm: 10 }); time += 61000; slept.length = 0;
  await limiter.reserve(1, 4); await limiter.reserve(1, 4); assert.equal(slept.length, 0);
  const before = time; await limiter.reserve(1, 4); assert.ok(time > before);
  // A single request larger than the budget still runs when the window is empty.
  limiter.set({ tpm: 100 }); time += 61000; slept.length = 0; await limiter.reserve(5000, 4); assert.equal(slept.length, 0);
  time += 61000; limiter.pause(15000); const paused = time; await limiter.reserve(1, 1); assert.ok(time >= paused + 15000);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(limiter.reserve(1, 1, controller.signal));
  assert.ok(estimateTokens(4000) > 4000 && estimateTokens(4000) < 20000);
});
test('tpm/rpm are read from LiteLLM model info and allow more parts in parallel', async t => {
  let active = 0, peak = 0, infoCalls = 0;
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith('/model/info')) {
      infoCalls++; assert.equal(init.headers.Authorization, 'Bearer litellm-key');
      return Response.json({ data: [
        { model_name: 'govchat-versimpelaar', litellm_params: { tpm: 600000, rpm: 3000 } },
        { model_name: 'govchat-versimpelaar', litellm_params: { tpm: 400000, rpm: 2000 } },
        { model_name: 'other', litellm_params: { tpm: 1 } } ] });
    }
    const input = JSON.parse(init.body); active++; peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, 40)); active--; return Response.json(response(input.text));
  };
  const { service } = setup(t, { fetchImpl, env: { LITELLM_URL: 'http://litellm:4000/v1', LITELLM_API_KEY: 'litellm-key', VERSIMPELAAR_CHUNK_CHARS: '500', VERSIMPELAAR_CHUNK_CONCURRENCY: '2' } });
  const text = Array.from({ length: 10 }, (_, i) => `Alinea ${i + 1}. ` + 'Dit is een zin met woorden. '.repeat(12)).join('\n\n');
  const job = service.createJob('alice', { text, level: 'B1' });
  await wait(() => service.getJob('alice', job.id).status === 'completed');
  assert.equal(infoCalls, 1);
  assert.ok(peak > 2, `peak ${peak} should exceed the fixed fallback of 2`);
  // Without LiteLLM limits the fixed concurrency stays the bound.
  peak = 0;
  const { service: fixed } = setup(t, { fetchImpl: async (url, init) => { const input = JSON.parse(init.body); active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 20)); active--; return Response.json(response(input.text)); }, env: { VERSIMPELAAR_CHUNK_CHARS: '500', VERSIMPELAAR_CHUNK_CONCURRENCY: '2' } });
  const second = fixed.createJob('alice', { text, level: 'B1' });
  await wait(() => fixed.getJob('alice', second.id).status === 'completed');
  assert.ok(peak <= 2);
  assert.throws(() => configuration({ VERSIMPELAAR_TPM: '-1' }));
  assert.equal(configuration({ VERSIMPELAAR_TPM: '90000' }).tpm, 90000);
});
test('a text file in another encoding gets a message that says what to do', async t => {
  const { service } = setup(t, { fetchImpl: async () => Response.json({ detail: 'invalid_text_encoding' }, { status: 422 }) });
  await assert.rejects(service.upload('alice', Buffer.from([0x63, 0x61, 0x66, 0xe9]), 'notitie.txt', 'text/plain'), { status: 422, code: 'TEXT_ENCODING', message: /UTF-8/ });
  assert.equal(service.uploads('alice').length, 0);
});
