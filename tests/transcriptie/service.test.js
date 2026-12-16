'use strict';
// Unit tests for the transcription backend with a fake LiteLLM.
// Run: node --test tests/transcriptie
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const lib = path.resolve(__dirname, '../../services/admin-overlay/admin/lib');
const { createTranscriptieService, dedupeOverlap, isHallucination, pickJob } = require(path.join(lib, 'transcriptie-service.js'));
const audio = require(path.join(lib, 'transcriptie-audio.js'));
const { exportSession, markdownBlocks } = require(path.join(lib, 'transcriptie-export.js'));

function tone(seconds, { amp = 0.3, silenceEvery = 0 } = {}) {
  const n = Math.round(seconds * audio.SAMPLE_RATE);
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / audio.SAMPLE_RATE;
    const quiet = silenceEvery && (t % silenceEvery) > silenceEvery - 0.8;
    pcm.writeInt16LE(Math.round((quiet ? 0.0005 : amp) * Math.sin(2 * Math.PI * 220 * t) * 32767), i * 2);
  }
  return Buffer.concat([audio.wavHeader(pcm.length), pcm]);
}

function fakeLiteLLM({ failTimes = 0, text = idx => `dit is fragment ${idx}` } = {}) {
  const calls = { stt: 0, chat: 0, chatBodies: [] };
  let failures = failTimes;
  const fetch = async (url, init) => {
    if (url.endsWith('/v1/audio/transcriptions')) {
      calls.stt++;
      if (failures > 0) { failures--; return new Response('busy', { status: 503 }); }
      const n = calls.stt;
      return Response.json({ text: text(n), segments: [{ start: 0.2, end: 2.5, text: ` ${text(n)}`, no_speech_prob: 0.01, avg_logprob: -0.2 }, { start: 3, end: 3.4, text: ' Ondertiteling door de Amara.org gemeenschap', no_speech_prob: 0.01, avg_logprob: -0.2 }] });
    }
    if (url.endsWith('/v1/chat/completions')) {
      calls.chat++;
      const body = JSON.parse(init.body); calls.chatBodies.push(body);
      const sys = body.messages[0].content;
      const answer = /titel/i.test(sys) ? 'Overleg over de begroting' : '## Besluiten\n1. Akkoord\n\n## Actiepunten\n| Nr | Actie | Eigenaar | Deadline |\n|---|---|---|---|\n| 1 | **Mail** sturen | Piet | vrijdag |';
      return Response.json({ choices: [{ message: { content: answer } }] });
    }
    return new Response('nope', { status: 404 });
  };
  return { fetch, calls };
}

async function waitFor(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise(r => setTimeout(r, 10)); }
  throw new Error('timeout waiting for condition');
}

function setup(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcriptie-'));
  const fake = fakeLiteLLM(opts);
  const svc = createTranscriptieService({ dataDir: dir, fetch: fake.fetch, fastRetry: true, logger: { error() {}, log() {} }, ...opts.service });
  svc.start();
  return { dir, svc, fake, cleanup: async () => { await svc.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('live chunks are transcribed in order, filtered, and audio is deleted', async t => {
  const { dir, svc, fake, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('user1', { source: 'mic', attendees: 'Piet, Anna' });
  svc.putChunk('user1', s.id, 1, tone(3), { startMs: 20000, durationMs: 3000 });
  svc.putChunk('user1', s.id, 0, tone(3), { startMs: 0, durationMs: 3000 });
  await waitFor(() => svc.get('user1', s.id).chunks.done === 2);
  const full = svc.get('user1', s.id);
  assert.equal(full.segments.length, 2, 'hallucinated subtitle line is dropped');
  assert.ok(full.segments[0].start < full.segments[1].start);
  assert.equal(full.segments[1].start, 20200);
  assert.equal(fs.readdirSync(path.join(dir, 'transcriptie', 'user1', s.id, 'audio')).length, 0, 'audio removed after transcription');
  // Duplicate upload of an already transcribed chunk is accepted without work.
  const dup = svc.putChunk('user1', s.id, 0, tone(3), { startMs: 0, durationMs: 3000 });
  assert.equal(dup.duplicate, true);
  assert.equal(fake.calls.stt, 2);
});

test('failing STT is retried and then succeeds', async t => {
  const { svc, fake, cleanup } = setup({ failTimes: 2 }); t.after(cleanup);
  const s = svc.create('u2', {});
  svc.putChunk('u2', s.id, 0, tone(2), { startMs: 0, durationMs: 2000 });
  await waitFor(() => svc.get('u2', s.id).chunks.done === 1);
  assert.equal(fake.calls.stt, 3);
});

test('chunk that keeps failing is marked failed and can be retried', async t => {
  const { svc, cleanup } = setup({ failTimes: 5 }); t.after(cleanup);
  const s = svc.create('u3', {});
  svc.putChunk('u3', s.id, 0, tone(2), { startMs: 0, durationMs: 2000 });
  await waitFor(() => svc.get('u3', s.id).chunks.failed === 1);
  svc.finish('u3', s.id, { durationMs: 2000 });
  assert.equal(svc.get('u3', s.id).status, 'attention');
  const r = svc.retryFailed('u3', s.id);
  assert.equal(r.requeued, 1);
  await waitFor(() => svc.get('u3', s.id).status === 'ready');
});

test('users cannot see each others sessions', async t => {
  const { svc, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('alice', {});
  assert.throws(() => svc.get('bob', s.id), /niet gevonden/);
  assert.equal(svc.list('bob').length, 0);
  assert.throws(() => svc.get('../alice', s.id), /Niet ingelogd/);
  assert.throws(() => svc.get('alice', '../../etc'), /niet gevonden/);
});

test('rejects non-wav and oversized chunks', async t => {
  const { svc, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('u4', {});
  assert.throws(() => svc.putChunk('u4', s.id, 0, Buffer.alloc(5000, 1), {}), /WAV/);
  assert.throws(() => svc.putChunk('u4', s.id, 0, Buffer.alloc(8 * 1024 * 1024), {}), /te groot/);
});

test('outputs use the template, meeting info, and Q&A history; title is generated', async t => {
  const { svc, fake, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('u5', { attendees: 'Piet', agenda: '1. Begroting' });
  svc.putChunk('u5', s.id, 0, tone(2), { startMs: 0, durationMs: 2000 });
  await waitFor(() => svc.get('u5', s.id).chunks.done === 1);
  svc.finish('u5', s.id, {});
  await waitFor(() => svc.get('u5', s.id).title === 'Overleg over de begroting');
  svc.saveUserSettings('u5', { templates: { notulen: { instruction: 'MIJN EIGEN NOTULENFORMAT' } } });
  svc.requestOutput('u5', s.id, 'notulen');
  await waitFor(() => svc.get('u5', s.id).outputs.notulen?.status === 'done');
  const body = fake.calls.chatBodies.at(-1);
  assert.match(body.messages[0].content, /MIJN EIGEN NOTULENFORMAT/);
  assert.match(body.messages[1].content, /Aanwezigen.*Piet/);
  assert.match(body.messages[1].content, /Begroting/);
  svc.requestOutput('u5', s.id, 'vraag', { question: 'Wat moet Piet doen?' });
  await waitFor(() => svc.get('u5', s.id).qa.length === 1);
  svc.requestOutput('u5', s.id, 'vraag', { question: 'En wanneer?' });
  await waitFor(() => svc.get('u5', s.id).qa.length === 2);
  assert.match(fake.calls.chatBodies.at(-1).messages[1].content, /Eerdere vragen.*Wat moet Piet doen/s);
});

test('long transcripts are condensed per part first', async t => {
  const { svc, fake, cleanup } = setup({ service: { llmPartChars: 10000 }, text: n => `${'woord '.repeat(400)}${n}` }); t.after(cleanup);
  const s = svc.create('u6', {});
  for (let i = 0; i < 12; i++) svc.putChunk('u6', s.id, i, tone(1), { startMs: i * 30000, durationMs: 1000 });
  await waitFor(() => svc.get('u6', s.id).chunks.done === 12);
  const before = fake.calls.chat;
  svc.requestOutput('u6', s.id, 'samenvatting');
  await waitFor(() => svc.get('u6', s.id).outputs.samenvatting?.status === 'done');
  assert.ok(fake.calls.chat - before >= 3, 'map + reduce calls');
});

test('admin settings set defaults; user retention capped at admin max', async t => {
  const { svc, cleanup } = setup(); t.after(cleanup);
  assert.equal(svc.userSettings('u7').retentionDays, 30);
  svc.saveAdminSettings({ retentionDaysDefault: 14, retentionDaysMax: 60, templates: [{ id: 'besluiten', label: 'Besluitenlijst', instruction: 'ADMIN', enabled: true }, { id: 'sprekers', label: 'Sprekers', instruction: 'x', enabled: false }] });
  const u = svc.userSettings('u7');
  assert.equal(u.retentionDays, 14);
  assert.equal(u.templates.find(t => t.id === 'besluiten').instruction, 'ADMIN');
  assert.ok(!u.templates.some(t => t.id === 'sprekers'), 'disabled template hidden');
  assert.equal(svc.saveUserSettings('u7', { retentionDays: 400 }).retentionDays, 60);
  const own = svc.saveUserSettings('u7', { customTemplates: [{ label: 'Mijn format', instruction: 'Doe X' }] });
  assert.ok(own.templates.some(t => t.own && t.label === 'Mijn format' && /^c-/.test(t.id)));
});

test('retention removes old sessions', async t => {
  const { dir, svc, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('u8', {});
  svc.finish('u8', s.id, {});
  const file = path.join(dir, 'transcriptie', 'u8', s.id, 'session.json');
  await svc.flush();
  const json = JSON.parse(fs.readFileSync(file, 'utf8')); json.createdAt = Date.now() - 40 * 86400000; json.updatedAt = json.createdAt;
  fs.writeFileSync(file, JSON.stringify(json));
  await svc.stop();
  const svc2 = createTranscriptieService({ dataDir: dir, fetch: async () => new Response('', { status: 500 }), logger: { error() {} } });
  svc2.start();
  await waitFor(() => !fs.existsSync(file));
  await svc2.stop();
});

test('restart requeues chunks that were waiting', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcriptie-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let release; const gate = new Promise(r => { release = r; });
  const slow = createTranscriptieService({ dataDir: dir, sttConcurrency: 1, fetch: async () => { await gate; return Response.json({ text: 'x' }); }, logger: { error() {} } });
  slow.start();
  const s = slow.create('u9', {});
  slow.putChunk('u9', s.id, 0, tone(1), { startMs: 0 });
  slow.putChunk('u9', s.id, 1, tone(1), { startMs: 1000 });
  await slow.stop();
  const fake = fakeLiteLLM();
  const svc = createTranscriptieService({ dataDir: dir, fetch: fake.fetch, logger: { error() {} } });
  svc.start();
  await waitFor(() => svc.get('u9', s.id).chunks.done === 2);
  await svc.stop(); release();
});

test('helpers: overlap dedupe, hallucinations, cut points', () => {
  assert.equal(dedupeOverlap('we gaan nu naar het volgende punt', 'naar het volgende punt op de agenda'), 'op de agenda');
  assert.equal(dedupeOverlap('iets anders', 'naar het volgende punt'), 'naar het volgende punt');
  assert.ok(isHallucination('Ondertiteling door de Amara.org gemeenschap'));
  assert.ok(!isHallucination('Ondertekening van het contract volgt morgen'));
  const wav = tone(130, { silenceEvery: 9 });
  const info = audio.parseWav(wav);
  const energies = audio.frameEnergies(wav.subarray(info.dataOffset), 20);
  const cuts = audio.chooseCuts(energies, { frameMs: 20 });
  assert.ok(cuts.length >= 2);
  let prev = 0;
  for (const c of [...cuts, energies.length]) { const sec = (c - prev) * 0.02; assert.ok(sec <= 40.01, `piece ${sec}s too long`); prev = c; }
  for (const c of cuts) assert.ok(energies[c] < 0.01, 'cut lands in a pause');
});

test('exports: markdown, srt, docx', async () => {
  const session = { title: 'Test', createdAt: Date.now(), durationMs: 65000, speakers: { S1: 'Anna' },
    segments: [{ start: 0, end: 2000, text: 'Hallo', speaker: 'S1' }, { start: 61000, end: 63000, text: 'Tot ziens' }],
    outputs: { notulen: { status: 'done', label: 'Notulen', text: '## Besluiten\n1. Ja\n| a | b |\n|---|---|\n| 1 | 2 |' } } };
  const md = (await exportSession(session, 'md')).body.toString();
  assert.match(md, /### Besluiten/);
  assert.match(md, /\[01:01\] Tot ziens/);
  assert.match(md, /Anna: Hallo/);
  const srt = (await exportSession(session, 'srt')).body.toString();
  assert.match(srt, /00:01:01,000 --> 00:01:03,000/);
  const docx = await exportSession(session, 'docx');
  assert.equal(docx.body.subarray(0, 2).toString(), 'PK');
  assert.ok(markdownBlocks('# a\n- b\n| x |\n|--|\n| y |', 1).length >= 3);
  assert.equal(await exportSession(session, 'exe'), null);
});

test('markers are stored, passed to the model, and found by search', async t => {
  const { svc, fake, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('user1', { source: 'mic' });
  svc.putChunk('user1', s.id, 0, tone(3), { startMs: 0, durationMs: 3000 });
  await waitFor(() => svc.get('user1', s.id).chunks.done === 1);
  const patched = svc.patch('user1', s.id, { markers: [{ atMs: 65000, kind: 'besluit', note: 'Begroting akkoord' }, { atMs: 1000, kind: 'raar' }] });
  assert.equal(patched.markers.length, 2);
  assert.equal(patched.markers[0].kind, 'belangrijk', 'unknown kind falls back');
  assert.equal(patched.markers[1].atMs, 65000, 'sorted by time');
  svc.requestOutput('user1', s.id, 'notulen');
  await waitFor(() => svc.get('user1', s.id).outputs.notulen.status === 'done');
  const prompt = fake.calls.chatBodies.find(b => /Transcriptie:/.test(b.messages[1].content)).messages[1].content;
  assert.match(prompt, /\[01:05\] Besluit: Begroting akkoord/);
  const hits = svc.list('user1', { q: 'fragment' });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].match.where, 'transcript');
  assert.match(hits[0].match.snippet, /fragment/);
  assert.equal(svc.list('user1', { q: 'begroting akkoord' })[0].match.where, 'marker');
  assert.equal(svc.list('user1', { q: 'niet aanwezig' }).length, 0);
});

test('translations of an output and of the transcript', async t => {
  const { svc, fake, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('user1', { source: 'mic' });
  svc.putChunk('user1', s.id, 0, tone(3), { startMs: 0, durationMs: 3000 });
  await waitFor(() => svc.get('user1', s.id).chunks.done === 1);
  assert.throws(() => svc.requestOutput('user1', s.id, 'vertaal_notulen_en'), /eerst/);
  assert.throws(() => svc.requestOutput('user1', s.id, 'vertaal_notulen_xx'), /Onbekend/);
  svc.requestOutput('user1', s.id, 'notulen');
  await waitFor(() => svc.get('user1', s.id).outputs.notulen.status === 'done');
  svc.requestOutput('user1', s.id, 'vertaal_notulen_en');
  svc.requestOutput('user1', s.id, 'vertaal_transcript_de');
  await waitFor(() => ['vertaal_notulen_en', 'vertaal_transcript_de'].every(k => svc.get('user1', s.id).outputs[k]?.status === 'done'));
  const out = svc.get('user1', s.id).outputs;
  assert.equal(out.vertaal_notulen_en.label, 'Notulen (Engels)');
  assert.equal(out.vertaal_transcript_de.label, 'Transcriptie (Duits)');
  const sys = fake.calls.chatBodies.filter(b => /Translate the user's text/.test(b.messages[0].content));
  assert.equal(sys.length, 2);
  assert.ok(sys.some(b => /\[00:00\]/.test(b.messages[1].content)), 'transcript translation keeps timestamps in the source');
});

test('sharing: private by default, read-only for named colleagues or everyone, audited', async t => {
  const { dir, svc, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('owner1', { source: 'mic' });
  svc.putChunk('owner1', s.id, 0, tone(3), { startMs: 0, durationMs: 3000 });
  await waitFor(() => svc.get('owner1', s.id).chunks.done === 1);
  svc.requestOutput('owner1', s.id, 'notulen');
  svc.requestOutput('owner1', s.id, 'vraag', { question: 'geheim?' });
  await waitFor(() => ['notulen', 'vraag'].every(k => svc.get('owner1', s.id).outputs[k]?.status === 'done'));

  assert.equal(svc.canRead('user2', s.id), false, 'private by default');
  assert.throws(() => svc.getShared('user2', s.id), /niet gevonden/);
  assert.deepEqual(svc.listShared('user2'), []);
  assert.throws(() => svc.get('user2', s.id), /niet gevonden/, 'other users cannot load it as their own');
  assert.throws(() => svc.setShares('user2', s.id, { public: true }), /niet gevonden/, 'only the owner can share');

  const shared = svc.setShares('owner1', s.id, { users: [{ id: 'user2', name: 'Twee' }, { id: 'owner1' }, { id: '../x' }], scope: 'all' }, { name: 'Eigenaar Een' });
  assert.deepEqual(shared.shares.users.map(u => u.id), ['user2'], 'owner and invalid ids are dropped');
  assert.equal(svc.canRead('user2', s.id), true);
  assert.equal(svc.canRead('user3', s.id), false);
  const view = svc.getShared('user2', s.id).view;
  assert.equal(view.access, 'viewer');
  assert.equal(view.sharedBy, 'Eigenaar Een');
  assert.equal(view.qa.length, 0, 'questions are never shared');
  assert.equal(view.outputs.vraag, undefined);
  assert.ok(view.outputs.notulen.text);
  assert.equal(view.shares, undefined, 'who else it is shared with stays private');
  assert.equal(view.segments.length, 1);
  assert.equal(svc.listShared('user2').length, 1);
  assert.equal(svc.list('user2').length, 0, 'shared items are not in the own list');
  assert.equal(svc.list('owner1')[0].shared, true);

  svc.setShares('owner1', s.id, { users: [{ id: 'user2' }], scope: 'outputs' });
  const limited = svc.getShared('user2', s.id).view;
  assert.equal(limited.segments.length, 0, 'transcript hidden when only outputs are shared');
  assert.equal(svc.listShared('user2')[0].preview, '');
  assert.equal(svc.listShared('user2', { q: 'fragment' }).length, 0, 'search does not reveal the hidden transcript');

  svc.setShares('owner1', s.id, { public: true, users: [] });
  assert.equal(svc.canRead('user3', s.id), true, 'shared with everyone');
  svc.setShares('owner1', s.id, { public: false, users: [] });
  assert.equal(svc.canRead('user3', s.id), false, 'unshared');
  assert.equal(svc.canRead('user2', s.id), false);

  const lines = fs.readFileSync(path.join(dir, 'transcriptie', 'audit.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.ok(lines.some(l => l.action === 'share' && l.added?.includes('user2')));
  assert.ok(lines.some(l => l.action === 'view' && l.actor === 'user2' && l.owner === 'owner1'));
  assert.ok(lines.some(l => l.action === 'share' && l.removed?.includes('user2')));

  svc.setShares('owner1', s.id, { users: [{ id: 'user2' }] });
  await svc.remove('owner1', s.id);
  assert.equal(svc.canRead('user2', s.id), false, 'deleted sessions disappear for colleagues');
});

test('share index survives a restart', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcriptie-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fake = fakeLiteLLM();
  const a = createTranscriptieService({ dataDir: dir, fetch: fake.fetch, fastRetry: true, logger: { error() {}, log() {} } });
  a.start();
  const s = a.create('owner1', { source: 'mic' });
  a.setShares('owner1', s.id, { users: [{ id: 'user2' }] });
  await a.stop();
  const b = createTranscriptieService({ dataDir: dir, fetch: fake.fetch, fastRetry: true, logger: { error() {}, log() {} } });
  b.start(); t.after(() => b.stop());
  assert.equal(b.canRead('user2', s.id), true);
});

test('sharing only outputs hides everything that reproduces the transcript', async t => {
  const { svc, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('owner1', { source: 'mic', attendees: 'Anna (anna@example.nl)', agenda: 'Begroting' });
  svc.putChunk('owner1', s.id, 0, tone(3), { startMs: 0, durationMs: 3000 });
  await waitFor(() => svc.get('owner1', s.id).chunks.done === 1);
  for (const k of ['notulen', 'sprekers', 'vertaal_transcript_en']) svc.requestOutput('owner1', s.id, k);
  await waitFor(() => ['notulen', 'sprekers', 'vertaal_transcript_en'].every(k => svc.get('owner1', s.id).outputs[k]?.status === 'done'));
  svc.requestOutput('owner1', s.id, 'vertaal_sprekers_de');
  svc.requestOutput('owner1', s.id, 'vertaal_notulen_en');
  await waitFor(() => ['vertaal_sprekers_de', 'vertaal_notulen_en'].every(k => svc.get('owner1', s.id).outputs[k]?.status === 'done'));

  svc.setShares('owner1', s.id, { users: [{ id: 'user2' }], scope: 'all' });
  assert.ok(svc.getShared('user2', s.id).view.outputs.vertaal_transcript_en, 'full share includes the translated transcript');

  svc.setShares('owner1', s.id, { users: [{ id: 'user2' }], scope: 'outputs' });
  const view = svc.getShared('user2', s.id, { action: 'export' }).view;
  assert.deepEqual(Object.keys(view.outputs).sort(), ['notulen', 'vertaal_notulen_en']);
  assert.equal(view.attendees, '');
  assert.equal(view.agenda, '');
  assert.deepEqual(view.speakers, {});
  assert.equal(svc.listShared('user2', { q: 'fragment' }).length, 0, 'search finds nothing in hidden copies of the transcript');
  assert.deepEqual(Object.keys(svc.listShared('user2')[0].outputs).sort(), ['notulen', 'vertaal_notulen_en'], 'the list does not name hidden outputs');
});

test('quota: duration from the audio, queue and daily limits', async t => {
  const { dir, svc, cleanup } = setup({ service: { dailyAudioMinutes: 10, dailyOutputs: 10, maxQueuedOutputsPerUser: 1, maxChunksPerSession: 100 } });
  t.after(cleanup);
  const s = svc.create('user1', { source: 'mic' });
  svc.putChunk('user1', s.id, 0, tone(3), { startMs: 0, durationMs: 0 });
  await waitFor(() => svc.get('user1', s.id).chunks.done === 1);
  assert.equal(svc.get('user1', s.id).chunkList[0].durationMs, 3000, 'the header cannot shrink the length');
  assert.throws(() => svc.putChunk('user1', s.id, 100, tone(3), { startMs: 6000 }), /opnameduur/, 'chunk index is capped');

  const big = svc.create('user1', { source: 'mic' });
  for (let i = 0; i < 9; i++) svc.putChunk('user1', big.id, i, tone(60), { startMs: i * 60000 });
  assert.throws(() => svc.putChunk('user1', big.id, 9, tone(60), { startMs: 540000 }), e => e.code === 'DAILY_QUOTA' && e.status === 403);

  const before = JSON.parse(fs.readFileSync(path.join(dir, 'transcriptie', 'user1', 'quota.json'), 'utf8')).outputs || 0;
  assert.throws(() => svc.requestOutput('user1', s.id, 'vertaal_notulen_en'), /eerst/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'transcriptie', 'user1', 'quota.json'), 'utf8')).outputs || 0, before, 'a refused request does not count');
  svc.requestOutput('user1', s.id, 'notulen');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'transcriptie', 'user1', 'quota.json'), 'utf8')).outputs, before + 1, 'an accepted request counts');
  assert.throws(() => svc.requestOutput('user1', s.id, 'actielijst'), e => e.code === 'QUEUE_FULL');
});

test('quota: the daily limit on AI work-outs is enforced', async t => {
  const { svc, cleanup } = setup({ service: { dailyOutputs: 10, maxQueuedOutputsPerUser: 50 } });
  t.after(cleanup);
  const s = svc.create('user1', { source: 'mic' });
  svc.putChunk('user1', s.id, 0, tone(3), { startMs: 0, durationMs: 3000 });
  await waitFor(() => svc.get('user1', s.id).chunks.done === 1);
  for (let i = 0; i < 10; i++) {
    svc.requestOutput('user1', s.id, 'vraag', { question: `Vraag ${i}` });
    await waitFor(() => svc.get('user1', s.id).outputs.vraag?.status === 'done');
  }
  assert.throws(() => svc.requestOutput('user1', s.id, 'vraag', { question: 'Nog een' }), e => e.code === 'DAILY_QUOTA' && e.status === 403);
});

test('scheduler: live before uploads, uploads keep one slot free, fair per user', () => {
  const q = [
    { user: 'a', live: false, idx: 1 }, { user: 'a', live: false, idx: 2 },
    { user: 'b', live: true, idx: 1 }, { user: 'c', live: true, idx: 1 }, { user: 'b', live: true, idx: 2 },
  ];
  const running = new Set();
  const order = [];
  for (let i = 0; i < 3; i++) { const j = pickJob(q, running, { uploadSlots: 1 }); order.push(`${j.user}${j.idx}${j.live ? 'L' : 'U'}`); running.add(j); }
  assert.deepEqual(order, ['b1L', 'c1L', 'b2L'], 'live jobs first, user c before b\'s second chunk');
  const up = pickJob(q, running, { uploadSlots: 1 }); running.add(up);
  assert.equal(up.idx, 1, 'then an upload');
  assert.equal(pickJob(q, running, { uploadSlots: 1 }), null, 'a second upload waits while one runs');
});

test('deletes are audited, also by retention', async t => {
  const { dir, svc, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('user1', { source: 'mic' });
  await svc.remove('user1', s.id);
  const lines = fs.readFileSync(path.join(dir, 'transcriptie', 'audit.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.ok(lines.some(l => l.action === 'delete' && l.session === s.id && l.actor === 'user1'));
});

test('a finished recording can be continued after the existing audio', async t => {
  const { svc, cleanup } = setup(); t.after(cleanup);
  const s = svc.create('user1', { source: 'mic' });
  svc.putChunk('user1', s.id, 0, tone(3), { startMs: 0 });
  svc.putChunk('user1', s.id, 1, tone(3), { startMs: 3000 });
  await waitFor(() => svc.get('user1', s.id).chunks.done === 2);
  svc.finish('user1', s.id, { durationMs: 6400 });
  await waitFor(() => svc.get('user1', s.id).status === 'ready');
  assert.throws(() => svc.resume('user2', s.id), e => e.status === 404, 'only the owner can continue');
  const r = svc.resume('user1', s.id);
  assert.equal(r.offsetMs, 7000, 'rounded up to a whole second after the existing audio');
  assert.equal(r.nextIndex, 2);
  assert.equal(r.session.status, 'recording');
  assert.equal(r.session.resumes.length, 1);
  svc.putChunk('user1', s.id, 2, tone(3), { startMs: r.offsetMs });
  await waitFor(() => svc.get('user1', s.id).chunks.done === 3);
  svc.finish('user1', s.id, { durationMs: 10000 });
  await waitFor(() => svc.get('user1', s.id).status === 'ready');
  const full = svc.get('user1', s.id);
  assert.equal(full.segments.length, 3);
  assert.ok(full.segments[2].start >= 7000);
  assert.equal(full.durationMs, 10000);
});

test('cutting on silence: env defaults, admin override within limits', async t => {
  const { svc, cleanup } = setup({ service: { chunkMinMs: '5000', chunkPauseMs: '400' } }); t.after(cleanup);
  assert.equal(svc.adminSettings().chunkMinMs, 5000);
  assert.equal(svc.adminSettings().chunkPauseMs, 400);
  const saved = svc.saveAdminSettings({ ...svc.adminSettings(), chunkMinMs: 3000, chunkPauseMs: 99999 });
  assert.equal(saved.chunkMinMs, 3000);
  assert.equal(saved.chunkPauseMs, 2000, 'clamped to the maximum');
});

test('AI label: from APP_TITLE, TRANSCRIPTIE_AI_LABEL or admin, used in exports', async t => {
  const { svc, cleanup } = setup({ service: { appTitle: 'LAICA' } }); t.after(cleanup);
  assert.equal(svc.adminSettings().aiLabel, 'LAICA');
  assert.equal(svc.saveAdminSettings({ ...svc.adminSettings(), aiLabel: 'Notulist' }).aiLabel, 'Notulist');
  assert.equal(svc.saveAdminSettings({ ...svc.adminSettings(), aiLabel: '' }).aiLabel, 'LAICA', 'empty follows the default');
  const own = setup({ service: { appTitle: 'LAICA', aiLabel: 'Provincie AI' } }); t.after(own.cleanup);
  assert.equal(own.svc.adminSettings().aiLabel, 'Provincie AI');
  const session = { title: 'T', createdAt: Date.now(), durationMs: 1000, segments: [{ start: 0, end: 900, text: 'Hoi' }], outputs: {} };
  assert.match((await exportSession(session, 'md', { aiLabel: 'LAICA' })).body.toString(), /_Gemaakt door LAICA\. Controleer/);
  assert.match((await exportSession(session, 'txt', { aiLabel: 'LAICA' })).body.toString(), /\(Gemaakt door LAICA\./);
});

test('live preview: off by default, env and admin can turn on on-device only', async t => {
  const a = setup(); t.after(a.cleanup);
  assert.equal(a.svc.adminSettings().livePreview, 'off');
  assert.equal(a.svc.saveAdminSettings({ ...a.svc.adminSettings(), livePreview: 'local' }).livePreview, 'local');
  assert.equal(a.svc.saveAdminSettings({ ...a.svc.adminSettings(), livePreview: 'cloud' }).livePreview, 'local', 'unknown values are ignored');
  const b = setup({ service: { livePreview: 'local' } }); t.after(b.cleanup);
  assert.equal(b.svc.adminSettings().livePreview, 'local');
  assert.equal(b.svc.adminSettings().livePreviewDefault, 'local');
  assert.equal(b.svc.saveAdminSettings({ ...b.svc.adminSettings(), livePreview: 'off' }).livePreview, 'off', 'admin goes before env');
  const c = setup({ service: { livePreview: 'cloud' } }); t.after(c.cleanup);
  assert.equal(c.svc.adminSettings().livePreview, 'off');
});
