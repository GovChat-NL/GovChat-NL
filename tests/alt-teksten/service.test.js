'use strict';
// The Alt-teksten service with a simulated model: Word, tagged PDF, PDF without
// tags and loose pictures, the review rules, failures and AVG requests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAltTekstenSettings } = require('../../services/admin-overlay/admin/lib/alt-teksten-settings');
const { createAltTekstenService } = require('../../services/admin-overlay/admin/lib/alt-teksten-service');
const docx = require('../../services/admin-overlay/admin/lib/alt-teksten-docx');
const pdf = require('../../services/admin-overlay/admin/lib/alt-teksten-pdf');
const { createDemo } = require('./ux-demo-server.cjs');
const { picture, sampleDocx, samplePdf } = require('./fixtures');

function demo(t, overrides) {
  const instance = createDemo({ origin: 'https://govchat.test', delay: 0, overrides });
  t.after(() => instance.close());
  return instance;
}
async function settled(service, user, id) {
  for (let i = 0; i < 1000; i++) {
    const record = service.getDocument(user, id);
    if (!['queued', 'running'].includes(record.status) && !record.images.some(image => image.status === 'wacht')) return record;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('timed out');
}
const code = expected => error => { assert.equal(error.code, expected); return true; };
const approveAll = (service, user, record) => service.decide(user, record.id, record.images.filter(image => image.status !== 'goedgekeurd').map(image => ({ id: image.id, status: 'goedgekeurd' })));

test('Word: proposals for pictures without a good text, existing good and decorative ones approved, texts written back', async t => {
  const { service, calls } = demo(t);
  const started = service.upload('alice', await sampleDocx(), encodeURIComponent('Nieuwsbrief december.docx'), { context: 'nieuwsbericht', note: 'Opening fietsbrug' });
  assert.equal(started.format, 'docx');
  assert.equal(started.title, 'Nieuwsbrief december');
  const record = await settled(service, 'alice', started.id);
  assert.equal(record.status, 'ready');
  assert.deepEqual(record.images.map(image => [image.label, image.status, image.origin]), [
    ['Afbeelding 1', 'voorstel', 'model'],
    ['Afbeelding 2', 'voorstel', 'model'],
    ['Afbeelding 3', 'goedgekeurd', 'bestaand'],
    ['Grafiek 1', 'voorstel', 'model'],
    ['Afbeelding 4 in de koptekst', 'goedgekeurd', 'bestaand'],
  ]);
  assert.equal(record.images[1].existingAlt, 'kaart.png', 'the weak text is kept next to the proposal');
  assert.equal(record.images[2].decorative, true);
  assert.match(record.images[3].long, /maandag: 1\.200/);
  assert.equal(calls.length, 3, 'only pictures that need a text go to the model');
  assert.ok(calls.every(call => call.model === 'govchat-default'));
  assert.ok(calls.every(call => /Nieuwsbericht/.test(call.messages[1].content[0].text) && /Opening fietsbrug/.test(call.messages[1].content[0].text)));
  const chartCall = calls.find(call => /grafiek uit een Word-document/.test(call.messages[1].content[0].text));
  assert.equal(chartCall.messages[1].content.length, 1, 'a chart goes as data');
  const photoCall = calls.find(call => call.messages[1].content[1]);
  assert.match(photoCall.messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.ok(service.preview('alice', record.id, record.images[0].id).subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));

  await assert.rejects(service.exportDocument('alice', record.id), code('OPEN_PROPOSALS'));
  service.decide('alice', record.id, [{ id: record.images[0].id, alt: 'Wethouder knipt het lint door bij de nieuwe fietsbrug.', status: 'goedgekeurd' }, { id: record.images[1].id, decorative: true, status: 'goedgekeurd' }]);
  approveAll(service, 'alice', service.getDocument('alice', record.id));
  const file = await service.exportDocument('alice', record.id);
  assert.equal(file.filename, 'Nieuwsbrief december (met alt-teksten).docx');
  assert.match(file.type, /wordprocessingml/);
  const written = docx.read(file.bytes).items;
  assert.deepEqual(written.map(item => [item.alt, item.decorative]), [
    ['Wethouder knipt het lint door bij de nieuwe fietsbrug.', false],
    ['', true],
    ['', true],
    ['Staafdiagram: op dinsdag fietsen meer mensen over de Kanaalbrug dan op maandag.', false],
    ['Logo van de gemeente Voorbeelddorp', false],
  ]);
  assert.match(service.texts('alice', record.id).text, /Grafiek 1\nAlt-tekst: Staafdiagram[\s\S]*Lange beschrijving:/);
});

test('tagged PDF: the figure with a file name as text gets a proposal, and the texts go into the PDF', async t => {
  const { service } = demo(t);
  const record = await settled(service, 'alice', service.upload('alice', await samplePdf({ tagged: true }), 'Rapport.pdf').id);
  assert.equal(record.tagged, true);
  assert.equal(record.pageCount, 2);
  assert.deepEqual(record.images.map(image => [image.label, image.status, image.existingAlt]), [['Figuur 1 op pagina 1', 'voorstel', 'foto.jpg'], ['Figuur 2 op pagina 2', 'voorstel', '']]);
  service.decide('alice', record.id, [{ id: record.images[0].id, alt: 'Opening van de fietsbrug.', status: 'goedgekeurd' }, { id: record.images[1].id, alt: 'Kaart van de fietsroute.', status: 'goedgekeurd' }]);
  const file = await service.exportDocument('alice', record.id);
  assert.equal(file.type, 'application/pdf');
  assert.deepEqual((await pdf.read(file.bytes)).items.map(item => item.alt), ['Opening van de fietsbrug.', 'Kaart van de fietsroute.']);
});

test('PDF without tags: proposals and a text list, but no PDF, with the reason', async t => {
  const { service } = demo(t);
  const record = await settled(service, 'alice', service.upload('alice', await samplePdf({ tagged: false }), 'Folder.pdf').id);
  assert.equal(record.tagged, false);
  assert.deepEqual(record.images.map(image => image.label), ['Afbeelding 1 op pagina 1', 'Afbeelding 2 op pagina 2']);
  approveAll(service, 'alice', record);
  await assert.rejects(service.exportDocument('alice', record.id), code('NOT_TAGGED'));
  assert.match(service.texts('alice', record.id).text, /Afbeelding 2 op pagina 2\nAlt-tekst: /);
});

test('loose pictures form one set; more can be added; a new proposal follows a new place', async t => {
  const { service, calls } = demo(t);
  const first = service.upload('alice', await picture('png'), 'brug.png', { context: 'social' });
  assert.equal(first.format, 'afbeeldingen');
  service.addPicture('alice', first.id, await picture('jpeg'), 'tweede.jpg');
  let record = await settled(service, 'alice', first.id);
  assert.deepEqual(record.images.map(image => [image.label, image.alt]), [['brug.png', 'Fietsers rijden over de nieuwe brug.'], ['tweede.jpg', 'Fietsers rijden over de nieuwe brug.']]);
  await assert.rejects(service.exportDocument('alice', first.id), code('NOT_IMAGE_SET'));
  assert.throws(() => service.addPicture('alice', first.id, Buffer.from('<svg/>'), 'x.svg'), code('UNSUPPORTED_FORMAT'));
  service.update('alice', first.id, { context: 'website' });
  service.repropose('alice', first.id, record.images[0].id);
  record = await settled(service, 'alice', first.id);
  assert.match(record.images[0].alt, /Wethouder knipt het lint door/);
  assert.match(calls.at(-1).messages[1].content[0].text, /Plek: Webpagina/);
});

test('review rules: an approved text needs words, a refused batch changes nothing, and others never see an upload', async t => {
  const { service } = demo(t);
  const record = await settled(service, 'alice', service.upload('alice', await picture('png'), 'brug.png').id);
  const [image] = record.images;
  assert.throws(() => service.decide('alice', record.id, [{ id: image.id, alt: 'Nieuwe tekst' }, { id: image.id, alt: '', status: 'goedgekeurd' }]), code('EMPTY_ALT'));
  assert.equal(service.getDocument('alice', record.id).images[0].alt, image.alt, 'nothing changed');
  assert.throws(() => service.decide('alice', record.id, [{ id: 'zz', status: 'goedgekeurd' }]), code('NOT_FOUND'));
  assert.throws(() => service.decide('alice', record.id, [{ id: image.id, owner: 'bob' }]), code('INVALID_INPUT'));
  const decorative = service.decide('alice', record.id, [{ id: image.id, decorative: true, status: 'goedgekeurd' }]).images[0];
  assert.deepEqual([decorative.alt, decorative.decorative, decorative.status, decorative.warnings], ['', true, 'goedgekeurd', []]);
  assert.throws(() => service.getDocument('bob', record.id), code('NOT_FOUND'));
  assert.throws(() => service.preview('bob', record.id, image.id), code('NOT_FOUND'));
  assert.deepEqual(service.documents('bob'), []);
});

test('uploads are checked on type, size, settings and the switch', async t => {
  const { service, settings } = demo(t, { ALT_TEKSTEN_MAX_UPLOAD_BYTES: '200000' });
  const png = await picture('png'), tagged = await samplePdf({ tagged: true });
  assert.throws(() => service.upload('alice', Buffer.from('<svg/>'), 'logo.svg'), code('UNSUPPORTED_FORMAT'));
  assert.throws(() => service.upload('alice', Buffer.from('%PDF-1.7'), 'stuk.docx'), code('UNSUPPORTED_FORMAT'), 'content and name must agree');
  assert.throws(() => service.upload('alice', Buffer.alloc(300000, 1), 'groot.png'), code('UPLOAD_TOO_LARGE'));
  assert.throws(() => service.upload('alice', png, '../brug.png'), code('INVALID_FILENAME'));
  assert.throws(() => service.upload('alice', png, 'brug.png', { context: 'billboard' }), code('INVALID_CONTEXT'));
  settings.save({ pdfEnabled: false });
  assert.throws(() => service.upload('alice', tagged, 'Rapport.pdf'), code('UNSUPPORTED_FORMAT'));
  assert.deepEqual(service.publicConfig().formats, ['png', 'jpg', 'gif', 'webp', 'docx']);
  settings.save({ enabled: false });
  assert.throws(() => service.upload('alice', png, 'brug.png'), code('DISABLED'));
});

test('a broken document fails with a code and a reference; a model that fails leaves the picture for the user', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alt-teksten-fail-'));
  const env = { ALT_TEKSTEN_ENABLED: 'true', LITELLM_API_KEY: 'synthetic', LITELLM_URL: 'http://model.invalid' };
  let answers = 0;
  const fetchImpl = async () => { answers++; return new Response('{"error":"provider detail"}', { status: 500 }); };
  const failures = [], finished = [];
  const service = createAltTekstenService({ dataDir, env, settings: createAltTekstenSettings({ dataDir, env }), fetchImpl, sleep: async () => {},
    onFailure: entry => { failures.push(entry); return 'REF-1'; }, onFinish: entry => finished.push(entry) });
  t.after(() => { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  const broken = await settled(service, 'alice', service.upload('alice', Buffer.from('%PDF-1.7\nkapot'), 'kapot.pdf').id);
  assert.equal(broken.status, 'failed');
  assert.deepEqual(broken.error, { code: 'UNREADABLE_DOCUMENT', reference: 'REF-1' });
  assert.deepEqual(failures, [{ part: 'alt-teksten', code: 'UNREADABLE_DOCUMENT' }]);

  const record = await settled(service, 'alice', service.upload('alice', await picture('png'), 'brug.png').id);
  assert.equal(record.status, 'ready');
  assert.equal(record.modelErrors, 1);
  assert.deepEqual([record.images[0].status, record.images[0].origin, record.images[0].error], ['voorstel', 'mislukt', 'MODEL_UNAVAILABLE']);
  assert.equal(answers, 3, 'two retries on a server error');
  assert.equal(JSON.stringify(record).includes('provider detail'), false, 'provider messages are never stored');
  assert.deepEqual(finished.map(entry => [entry.app, entry.ok]), [['alt-teksten', false], ['alt-teksten', true]]);
});

test('an answer in the wrong form is asked once more', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alt-teksten-form-'));
  const env = { ALT_TEKSTEN_ENABLED: 'true', LITELLM_API_KEY: 'synthetic' };
  const replies = ['Hier is een mooie beschrijving!', '{"soort":"foto","decoratief":false,"alt":"Fietsers op de brug.","lang":""}'];
  const fetchImpl = async () => Response.json({ choices: [{ message: { content: replies.shift() } }] });
  const service = createAltTekstenService({ dataDir, env, settings: createAltTekstenSettings({ dataDir, env }), fetchImpl, sleep: async () => {} });
  t.after(() => { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const record = await settled(service, 'alice', service.upload('alice', await picture('png'), 'brug.png').id);
  assert.equal(record.images[0].alt, 'Fietsers op de brug.');
  assert.equal(replies.length, 0);
});

test('AVG requests: count, export and remove everything of one user', async t => {
  const { service } = demo(t);
  const record = await settled(service, 'alice', service.upload('alice', await picture('png'), 'brug.png').id);
  await settled(service, 'bob', service.upload('bob', await picture('png'), 'brug.png').id);
  assert.equal(await service.privacyCount('alice'), 1);
  const exported = await service.privacyExport('alice');
  assert.ok(exported.some(entry => entry.name === `${record.id}/upload.json` && entry.data.includes('brug.png')));
  assert.equal(await service.privacyRemove('alice'), 1);
  assert.deepEqual(service.documents('alice'), []);
  assert.equal(service.documents('bob').length, 1);
});
