'use strict';
// The service of Vergelijken with a simulated model and invented texts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createVergelijkenSettings } = require('../../services/admin-overlay/admin/lib/vergelijken-settings');
const { createVergelijkenService } = require('../../services/admin-overlay/admin/lib/vergelijken-service');
const { sampleWas, sampleWordt } = require('./fixtures');

const answer = content => Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
function model(calls = []) {
  return async (url, init) => {
    const body = JSON.parse(init.body); calls.push({ url: String(url), body, authorization: init.headers.Authorization || init.headers.authorization });
    if (/summary/.test(body.messages[0].content)) return answer('- Het tarief gaat omhoog.\n- Er komt een vrijstelling bij.');
    return answer(JSON.stringify({ changes: JSON.parse(body.messages[1].content).map(change => ({ id: change.id, toelichting: `Toelichting bij ${change.id}.`, aard: 'inhoudelijk' })) }));
  };
}
function make(t, { env = {}, fetchImpl = model(), ...rest } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vergelijken-service-'));
  const fullEnv = { VERGELIJKEN_ENABLED: 'true', LITELLM_API_KEY: 'synthetic-key', LITELLM_URL: 'http://litellm.test', ...env };
  const settings = createVergelijkenSettings({ dataDir, env: fullEnv });
  const service = createVergelijkenService({ dataDir, settings, env: fullEnv, fetchImpl, sleep: async () => {}, ...rest });
  t.after(() => { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { service, settings, dataDir, env: fullEnv };
}
async function settled(service, user, id) {
  for (let i = 0; i < 400; i++) { const record = service.get(user, id); if (!['queued', 'running'].includes(record.explanation.status)) return record; await new Promise(r => setTimeout(r, 5)); }
  throw new Error('explanation did not finish');
}
const code = expected => error => error.code === expected;

test('comparing needs no model: the table is stored for the user and nothing is fetched', t => {
  const calls = [];
  const { service, dataDir } = make(t, { fetchImpl: model(calls) });
  const record = service.create('alice', { was: sampleWas, wordt: sampleWordt, was_name: 'verordening-2025.docx', wordt_name: 'verordening-2026.docx' });
  assert.equal(record.explanation.status, 'none'); assert.ok(record.result.rows.length > 3); assert.equal(calls.length, 0);
  assert.equal(record.title, 'verordening-2026', 'named after the new version');
  assert.equal(service.list('alice').length, 1); assert.equal(service.list('bob').length, 0);
  assert.throws(() => service.get('bob', record.id), code('NOT_FOUND'), 'another user cannot open it');
  const stored = fs.readFileSync(path.join(dataDir, 'vergelijken-state.json'), 'utf8');
  assert.ok(!stored.includes('alice'), 'the owner is stored as a hash'); assert.equal(fs.statSync(path.join(dataDir, 'vergelijken-state.json')).mode & 0o777, 0o600);
  assert.ok(!('owner' in record));
});

test('the explanation by AI sends only the changes and stores notes and a summary', async t => {
  const calls = [];
  const { service } = make(t, { fetchImpl: model(calls) });
  const created = service.create('alice', { was: sampleWas, wordt: sampleWordt, explain: true });
  assert.equal(created.explanation.status, 'queued');
  const record = await settled(service, 'alice', created.id);
  assert.equal(record.explanation.status, 'completed'); assert.deepEqual(record.explanation.summary, ['Het tarief gaat omhoog.', 'Er komt een vrijstelling bij.']);
  const noted = record.result.rows.filter(row => row.note);
  assert.ok(noted.length > 0 && noted.every(row => row.note.source === 'ai' && row.note.text === `Toelichting bij ${row.id}.`));
  assert.ok(calls.every(call => call.url === 'http://litellm.test/v1/chat/completions' && call.body.model === 'govchat-default' && call.authorization === 'Bearer synthetic-key'));
  const sent = calls.map(call => call.body.messages[1].content).join('\n');
  assert.ok(sent.includes('92,50') && !sent.includes('zes weken bezwaar') && !sent.includes('De belasting wordt geheven van de houder'), 'unchanged text does not go to the model');
  assert.deepEqual(record.result.rows.map(({ note, kind, ...row }) => row), created.result.rows.map(({ note, kind, ...row }) => row), 'the model never changes was or wordt');
});

test('a note of the user wins over AI, and an empty note removes it', async t => {
  const { service } = make(t);
  const created = service.create('alice', { was: sampleWas, wordt: sampleWordt, explain: true });
  const record = await settled(service, 'alice', created.id);
  const target = record.result.rows.find(row => row.note);
  assert.equal(service.setNote('alice', record.id, target.id, target.note.text).note.source, 'ai', 'saving it unchanged keeps the label');
  assert.deepEqual(service.setNote('alice', record.id, target.id, '  Eigen  toelichting. ').note, { text: 'Eigen toelichting.', source: 'user' });
  assert.equal(service.setNote('alice', record.id, target.id, '').note, undefined);
  assert.throws(() => service.setNote('alice', record.id, 'r999', 'x'), code('NOT_FOUND'));
  assert.throws(() => service.setNote('alice', record.id, target.id, 'x'.repeat(1001)), code('INVALID_NOTE'));
  assert.throws(() => service.setNote('bob', record.id, target.id, 'x'), code('NOT_FOUND'));
});

test('a model that fails or answers nonsense leaves the table intact', async t => {
  const failures = [];
  const { service } = make(t, { fetchImpl: async () => answer('Ik weet het niet.'), onFailure: failure => { failures.push(failure); return 'REF-1'; } });
  const created = service.create('alice', { was: sampleWas, wordt: sampleWordt, explain: true });
  const record = await settled(service, 'alice', created.id);
  assert.equal(record.explanation.status, 'failed'); assert.equal(record.explanation.error.code, 'INVALID_MODEL_OUTPUT');
  assert.ok(record.result.rows.every(row => !row.note)); assert.equal(record.result.rows.length, created.result.rows.length);
  assert.ok(!JSON.stringify(failures).includes('Voorbeeldstad'), 'no document text in the failure record');
});

test('without a key or with AI switched off the comparison still works', async t => {
  const noKey = make(t, { env: { LITELLM_API_KEY: '' } }).service;
  assert.equal(noKey.publicConfig().ai.available, false);
  assert.equal(noKey.create('alice', { was: sampleWas, wordt: sampleWordt, explain: true }).explanation.error.code, 'MODEL_NOT_CONFIGURED');
  const { service, settings } = make(t);
  settings.save({ aiEnabled: false });
  const record = service.create('alice', { was: sampleWas, wordt: sampleWordt });
  assert.throws(() => service.startExplanation('alice', record.id), code('AI_DISABLED'));
  settings.save({ aiEnabled: true });
  const same = service.create('alice', { was: 'Gelijk.', wordt: 'Gelijk.' });
  assert.equal(same.result.identical, true); assert.throws(() => service.startExplanation('alice', same.id), code('NOTHING_TO_EXPLAIN'));
});

test('limits and switches from the settings apply at once', t => {
  let clock = Date.UTC(2026, 0, 5);
  const { service, settings } = make(t, { now: () => clock++ });
  settings.save({ maxChars: 1000, historyLimit: 2, labelOld: 'Huidige tekst', labelNew: 'Voorgestelde tekst' });
  assert.deepEqual(service.publicConfig().labels, { old: 'Huidige tekst', new: 'Voorgestelde tekst' }); assert.equal(service.publicConfig().maxCharacters, 1000);
  assert.throws(() => service.create('alice', { was: 'x'.repeat(1001), wordt: 'y' }), code('INPUT_TOO_LARGE'));
  for (const n of [1, 2, 3]) service.create('alice', { was: `Versie ${n} oud.`, wordt: `Versie ${n} nieuw.`, title: `Vergelijking ${n}` });
  assert.deepEqual(service.list('alice').map(item => item.title).sort(), ['Vergelijking 2', 'Vergelijking 3'], 'the oldest makes room');
  assert.ok(!/synthetic-key|litellm/i.test(JSON.stringify(service.publicConfig())));
  settings.save({ enabled: false });
  assert.throws(() => service.create('alice', { was: 'a', wordt: 'b' }), code('DISABLED'));
  assert.throws(() => service.publicConfig(), code('DISABLED'));
});

test('comparisons expire, can be renamed and removed, and take part in privacy requests', t => {
  let clock = Date.UTC(2026, 0, 5);
  const { service } = make(t, { now: () => clock });
  const record = service.create('alice', { was: 'De termijn is 6 weken.', wordt: 'De termijn is 8 weken.' });
  service.create('bob', { was: 'Oud.', wordt: 'Nieuw.' });
  assert.equal(record.expiresAt, clock + 30 * 86400000);
  assert.equal(service.rename('alice', record.id, '  Termijn verlengd ').title, 'Termijn verlengd');
  assert.throws(() => service.rename('alice', record.id, 'x'.repeat(161)), code('INVALID_TITLE'));
  assert.throws(() => service.rename('alice', record.id, ''), code('INVALID_TITLE'));
  assert.equal(service.privacyCount('alice'), 1);
  const exported = service.privacyExport('alice');
  assert.equal(exported.length, 1); assert.match(exported[0].data, /8 weken/);
  assert.equal(service.privacyRemove('alice'), 1); assert.equal(service.list('alice').length, 0); assert.equal(service.list('bob').length, 1);
  const kept = service.create('alice', { was: 'A oud.', wordt: 'A nieuw.' });
  service.remove('alice', kept.id); assert.throws(() => service.get('alice', kept.id), code('NOT_FOUND'));
});

test('an upload is read and returned, never stored', async t => {
  const { service, dataDir } = make(t);
  const upload = await service.extract('alice', Buffer.from('Artikel 1\nDe raad besluit.', 'utf8'), 'voorstel.txt');
  assert.deepEqual(upload, { filename: 'voorstel.txt', text: 'Artikel 1\nDe raad besluit.', characters: 26 });
  assert.ok(!fs.existsSync(path.join(dataDir, 'vergelijken-state.json')) || !fs.readFileSync(path.join(dataDir, 'vergelijken-state.json'), 'utf8').includes('De raad besluit'));
  await assert.rejects(service.extract('alice', Buffer.from('MZ'), 'programma.exe'), code('UNSUPPORTED_FORMAT'));
  await assert.rejects(service.extract('alice', Buffer.alloc(0), 'leeg.txt'), code('UPLOAD_TOO_LARGE'));
  await assert.rejects(service.extract('alice', Buffer.from('x'), '../../etc/passwd'), error => ['INVALID_FILENAME', 'UNSUPPORTED_FORMAT'].includes(error.code));
});

test('the Word file holds the table, with or without the explanations', async t => {
  const { service } = make(t);
  const record = service.create('alice', { was: sampleWas, wordt: sampleWordt, title: 'Hondenbelasting 2026' });
  service.setNote('alice', record.id, record.result.rows[0].id, 'Eigen toelichting bij de eerste wijziging.');
  const file = await service.exportDocx('alice', record.id);
  assert.equal(file.buffer.subarray(0, 2).toString(), 'PK'); assert.match(file.filename, /^was-wordt-.*\.docx$/);
  const without = await service.exportDocx('alice', record.id, { notes: false });
  assert.ok(without.buffer.length > 1000 && !without.buffer.equals(file.buffer));
  await assert.rejects(service.exportDocx('bob', record.id), code('NOT_FOUND'));
});
