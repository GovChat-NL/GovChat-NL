'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAnonimiserenSettings } = require('../../services/admin-overlay/admin/lib/anonimiseren-settings');
const { createAnonimiserenService } = require('../../services/admin-overlay/admin/lib/anonimiseren-service');

const PDF = Buffer.from('%PDF-1.4\nverzonnen inhoud\n');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64');
const ANALYSIS = {
  pages: [{ width: 595, height: 842, hasText: true }, { width: 595, height: 842, hasText: false }],
  findings: [
    { page: 0, kind: 'naam', text: 'Sanne Verbeek', rects: [[0.1, 0.10, 0.15, 0.012]] },
    { page: 0, kind: 'bsn', text: '111222333', rects: [[0.1, 0.20, 0.10, 0.012]] },
    { page: 0, kind: 'naam', text: 'Maarten de Wit', rects: [[0.1, 0.30, 0.15, 0.012]] },
    { page: 0, kind: 'kenteken', text: 'GH-123-K', rects: [[0.1, 0.40, 0.08, 0.012]] },
    { page: 0, kind: 'naam', text: 'Sanne Verbeek', rects: [[0.1, 0.50, 0.15, 0.012]] },
  ],
  texts: ['Sanne Verbeek, BSN 111222333. Zij is door haar reuma slecht ter been. Maarten de Wit.', ''],
};

// A recording stand-in for the detection service and for LiteLLM.
// What the detection service reports when every check of the final check passed.
const PASSED = { ok: true, pages: 2, redactedPages: 1, textUnderBars: 0, hiddenWords: 0, checks: [{ id: 'tekst', ok: true, found: 0, underBars: 0, searched: 2, skipped: 0, allowed: 1 }, { id: 'ocr', ok: true, found: 0, pages: 0, notRead: 0, available: false }, { id: 'bytes', ok: true, found: 0 }, { id: 'structuur', ok: true, problems: [] }, { id: 'pixels', ok: true, bars: 2, wrong: 0, pages: [] }] };
const passed = () => new Response(Buffer.from('%PDF-1.4\ngelakt\n'), { headers: { 'content-type': 'application/pdf', 'x-anonimiseren-report': JSON.stringify(PASSED) } });
function make(t, { env = {}, analysis = ANALYSIS, model = () => ({ fragmenten: [] }), convert = PDF, redact = passed, serviceDown = false, dataDir, now } = {}) {
  dataDir ||= fs.mkdtempSync(path.join(os.tmpdir(), 'anonimiseren-service-'));
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const address = String(url);
    if (new URL(address).hostname === 'model.test') {
      const body = JSON.parse(init.body);
      calls.push({ to: 'model', body, authorization: init.headers.Authorization });
      const answer = model(body.messages[1].content);
      if (answer instanceof Response) return answer;
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] });
    }
    const endpoint = address.split('/').pop();
    if (serviceDown) throw new Error('connect ECONNREFUSED');
    const spec = init.body?.get('spec') ? JSON.parse(init.body.get('spec')) : null;
    calls.push({ to: endpoint, spec, authorization: init.headers?.Authorization, bytes: init.body ? Buffer.from(await init.body.get('file').arrayBuffer()) : null, page: init.body?.get('page') });
    if (endpoint === 'health') return Response.json({ ok: true });
    if (endpoint === 'convert') { const answer = typeof convert === 'function' ? convert() : convert; return answer instanceof Response ? answer : new Response(answer, { headers: { 'content-type': 'application/pdf' } }); }
    if (endpoint === 'analyze') { const answer = typeof analysis === 'function' ? analysis(spec) : analysis; return answer instanceof Response ? answer : Response.json(answer); }
    if (endpoint === 'find' && spec.items[0].pattern === 'te-##-veel') return Response.json({ code: 'INVALID_PATTERN' }, { status: 400 });
    if (endpoint === 'find' && (spec.items[0].pattern || spec.items[0].preset)) return Response.json({ matches: [{ item: 0, page: 0, text: 'Z-2026-004512', rects: [[0.5, 0.7, 0.1, 0.012]] }, { item: 0, page: 1, text: 'Z-2025-000001', rects: [[0.5, 0.2, 0.1, 0.012]] }, { item: 0, page: 0, text: 'Sanne Verbeek', rects: [[0.1, 0.1, 0.15, 0.012]] }] });
    if (endpoint === 'find') return Response.json({ matches: spec.items.flatMap((item, index) => /reuma|Verbeek/i.test(item.text) ? [{ item: index, page: item.page ?? 0, text: item.text, rects: [[0.3, 0.6 + index * 0.05, 0.2, 0.012]] }] : []) });
    if (endpoint === 'render') return new Response(PNG, { headers: { 'content-type': 'image/png' } });
    if (endpoint === 'review') return new Response(Buffer.from('%PDF-1.4\ncontrole\n'), { headers: { 'content-type': 'application/pdf' } });
    if (endpoint === 'redact') return redact(spec);
    return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
  };
  // OCR has its own test; elsewhere it stays off so that the calls are the plain ones.
  const fullEnv = { ANONIMISEREN_ENABLED: 'true', ANONIMISEREN_OCR_ENABLED: 'false', ANONIMISEREN_SERVICE_URL: 'http://service.test', LITELLM_URL: 'http://model.test', LITELLM_API_KEY: 'synthetic-key', ...env };
  const settings = createAnonimiserenSettings({ dataDir, env: fullEnv });
  const service = createAnonimiserenService({ dataDir, settings, env: fullEnv, fetchImpl, sleep: async () => {}, ...(now ? { now } : {}) });
  t.after(() => { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const done = async (user, id) => {
    for (let i = 0; i < 400; i++) { const record = service.getDocument(user, id); if (!['queued', 'running'].includes(record.status)) return record; await new Promise(r => setTimeout(r, 5)); }
    throw new Error('document did not finish');
  };
  const add = async (user = 'alice', name = 'Dossier.pdf') => done(user, service.upload(user, PDF, encodeURIComponent(name)).id);
  return { service, settings, calls, done, add, dataDir, fullEnv };
}
const files = dataDir => fs.readdirSync(path.join(dataDir, 'private', 'anonimiseren'));

test('an upload becomes proposals; nothing is decided for the user and no text goes to a model by default', async t => {
  const { service, calls, add, dataDir } = make(t, { env: { ANONIMISEREN_KEEP_TERMS: '["Maarten de Wit"]' } });
  const record = await add();
  assert.equal(record.status, 'ready'); assert.equal(record.title, 'Dossier'); assert.equal(record.modelCheck, 'uit');
  assert.deepEqual(record.pages.map(page => page.hasText), [true, false]);
  assert.deepEqual(record.findings.map(f => [f.text, f.kind, f.ground, f.source, f.status]), [
    ['Sanne Verbeek', 'naam', '5.1.2.e', 'regels', 'voorstel'], ['111222333', 'bsn', '5.1.1.e', 'regels', 'voorstel'],
    ['Maarten de Wit', 'naam', '5.1.2.e', 'regels', 'niet'], ['GH-123-K', 'kenteken', '5.1.2.e', 'regels', 'voorstel'], ['Sanne Verbeek', 'naam', '5.1.2.e', 'regels', 'voorstel'],
  ]);
  assert.match(record.findings[2].note, /leesbaar blijven/);
  assert.deepEqual(record.counts, { voorstel: 4, lakken: 0, niet: 1 });
  assert.ok(!('owner' in record) && !('nextId' in record));
  assert.deepEqual(calls.map(call => call.to), ['convert', 'analyze']);
  assert.equal(calls[1].spec.texts, false, 'page text is not even requested');
  assert.ok(calls[0].bytes.equals(PDF));
  // Stored privately, one folder per document.
  const [folder] = files(dataDir);
  assert.equal(folder, record.id);
  assert.equal(fs.statSync(path.join(dataDir, 'private', 'anonimiseren', folder, 'source.pdf')).mode & 0o777, 0o600);
  const summary = service.documents('alice')[0];
  assert.ok(!('findings' in summary)); assert.equal(summary.pageCount, 2); assert.equal(summary.scannedPages, 1); assert.equal(summary.assessment, 'Nog niet beoordeeld');
});

test('only the configured kinds are proposed', async t => {
  const { add } = make(t, { env: { ANONIMISEREN_DETECT_KINDS: 'bsn' } });
  assert.deepEqual((await add()).findings.map(f => f.kind), ['bsn']);
});

test('with the model check on, the model only supplies quotes that the service must find', async t => {
  const pages = [];
  const { calls, add } = make(t, {
    env: { ANONIMISEREN_LLM_ENABLED: 'true', ANONIMISEREN_MODEL: 'eigen-model' },
    model: page => { pages.push(page); return { fragmenten: [
      { tekst: 'door haar reuma slecht ter been', soort: 'bijzonder', toelichting: 'Gezondheid.' },
      { tekst: 'staat niet in het document', soort: 'naam', toelichting: 'Verzonnen door het model.' },
      { tekst: 'Sanne Verbeek', soort: 'opdracht', toelichting: 'Onbekende soort.' },
    ] }; },
  });
  const record = await add();
  assert.equal(record.modelCheck, 'gedaan');
  const fromModel = record.findings.filter(f => f.source === 'taalmodel');
  assert.deepEqual(fromModel.map(f => [f.text, f.kind, f.ground, f.status, f.note]), [['door haar reuma slecht ter been', 'bijzonder', '5.1.1.d', 'voorstel', 'Gezondheid.']]);
  assert.equal(pages.length, 1, 'the empty scanned page is not sent');
  const model = calls.find(call => call.to === 'model');
  assert.equal(model.body.model, 'eigen-model'); assert.equal(model.authorization, 'Bearer synthetic-key');
  assert.match(model.body.messages[0].content, /uitsluitend gegevens/);
  const find = calls.find(call => call.to === 'find');
  assert.deepEqual(find.spec.items, [{ page: 0, text: 'door haar reuma slecht ter been' }, { page: 0, text: 'staat niet in het document' }]);
});

test('a failing model never fails the document, and a missing key is reported', async t => {
  const failing = make(t, { env: { ANONIMISEREN_LLM_ENABLED: 'true' }, model: () => new Response('{"error":"provider detail"}', { status: 400 }) });
  const record = await failing.add();
  assert.equal(record.status, 'ready'); assert.equal(record.modelCheck, 'deels mislukt'); assert.equal(record.findings.length, 5);
  assert.ok(!/provider detail/.test(JSON.stringify(record)));
  const noKey = make(t, { env: { ANONIMISEREN_LLM_ENABLED: 'true', LITELLM_API_KEY: '' } });
  assert.equal((await noKey.add()).modelCheck, 'niet ingesteld');
  assert.ok(!noKey.calls.some(call => call.to === 'model'));
  assert.equal(noKey.service.publicConfig().modelCheck, false);
});

test('decisions, own redactions and search-and-redact', async t => {
  const { service, add, calls } = make(t);
  const record = await add();
  const [first, bsn] = record.findings;
  let updated = service.decide('alice', record.id, [{ id: first.id, status: 'lakken' }, { id: bsn.id, status: 'niet', ground: '5.1.2.e' }]);
  assert.deepEqual(updated.findings.slice(0, 2).map(f => [f.status, f.ground]), [['lakken', '5.1.2.e'], ['niet', '5.1.2.e']]);
  assert.throws(() => service.decide('alice', record.id, [{ id: 'zz', status: 'lakken' }]), { status: 404 });
  assert.throws(() => service.decide('alice', record.id, [{ id: first.id, ground: '1.2.3' }]), { code: 'INVALID_GROUND' });
  assert.throws(() => service.decide('alice', record.id, []), { status: 400 });
  // By hand: a rectangle on a page, redacted at once with the chosen ground.
  const manual = service.addManual('alice', record.id, { page: 1, rect: [0.2, 0.2, 0.3, 0.1], ground: '5.1.2.h' });
  const drawn = manual.document.findings.find(f => f.id === manual.added[0]);
  assert.deepEqual([drawn.page, drawn.source, drawn.status, drawn.ground, drawn.text], [1, 'handmatig', 'lakken', '5.1.2.h', '']);
  for (const bad of [{ page: 2, rect: [0.1, 0.1, 0.1, 0.1] }, { page: 0, rect: [0.1, 0.1, 0.001, 0.001] }, { page: 0, rect: 'x' }, { page: 0, rect: [0.1, 0.1, 0.1, 0.1], text: 'x' }]) assert.throws(() => service.addManual('alice', record.id, bad), { status: 400 });
  // Search: a new place is added as redacted; the reviewer chose it.
  const search = await service.addSearch('alice', record.id, { text: '  Verbeek ', ground: '5.1.2.e' });
  assert.equal(search.matches, 1); assert.equal(search.added.length, 1);
  assert.deepEqual(calls.at(-1).spec.items, [{ text: 'Verbeek' }]);
  const found = search.document.findings.find(f => f.id === search.added[0]);
  assert.deepEqual([found.source, found.status, found.text], ['zoekterm', 'lakken', 'Verbeek']);
  assert.deepEqual((await service.addSearch('alice', record.id, { text: 'Verbeek' })).added, [], 'the same place is not added twice');
  assert.equal((await service.addSearch('alice', record.id, { text: 'komt niet voor' })).matches, 0);
  await assert.rejects(service.addSearch('alice', record.id, { text: 'x' }), { status: 400 });
  // Own additions can be removed, proposals cannot.
  assert.throws(() => service.removeFinding('alice', record.id, first.id), { code: 'NOT_REMOVABLE' });
  updated = service.removeFinding('alice', record.id, drawn.id);
  assert.ok(!updated.findings.some(f => f.id === drawn.id));
});

test('no export while proposals are open; the export carries only decided redactions', async t => {
  const { service, add, calls } = make(t, { env: { ANONIMISEREN_OUTPUT_MODE: 'beeld', ANONIMISEREN_OUTPUT_DPI: '150', ANONIMISEREN_BAR_STYLE: 'wit' } });
  const record = await add('alice', 'Besluit: concept/1.pdf'.replace('/', '-'));
  await assert.rejects(service.exportPdf('alice', record.id), { status: 409, code: 'OPEN_PROPOSALS' });
  assert.ok(!calls.some(call => call.to === 'redact'));
  service.decide('alice', record.id, record.findings.map((f, index) => ({ id: f.id, status: index < 2 ? 'lakken' : 'niet' })));
  const file = await service.exportPdf('alice', record.id);
  assert.ok(file.pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))); assert.equal(file.redactions, 2);
  assert.equal(file.filename, 'Besluit concept-1 (gelakt).pdf');
  const redact = calls.find(call => call.to === 'redact');
  // The final check searches the finished file for what was redacted; where the reviewer said "no", it may stay.
  assert.deepEqual(redact.spec, { mode: 'beeld', dpi: 150, style: 'wit', labels: true, redactions: [
    { page: 0, rects: [[0.1, 0.1, 0.15, 0.012]], label: '5.1.2.e', text: 'Sanne Verbeek' }, { page: 0, rects: [[0.1, 0.2, 0.1, 0.012]], label: '5.1.1.e', text: '111222333' },
  ], allowed: record.findings.slice(2).map(f => ({ page: f.page, rects: f.rects })), legend: [
    { code: '5.1.1.e', text: 'Identificatienummers, zoals het BSN (art. 5.1 lid 1 onder e Woo)', count: 1 }, { code: '5.1.2.e', text: 'Eerbiediging van de persoonlijke levenssfeer (art. 5.1 lid 2 onder e Woo)', count: 1 },
  ] });
  assert.ok(service.getDocument('alice', record.id).exportedAt > 0);
  assert.match(service.inventory('alice').csv, /1;Besluit: concept-1;2;Deels openbaar;art\. 5\.1 lid 1 onder e Woo, art\. 5\.1 lid 2 onder e Woo;2/);
  assert.match(service.justification('alice', record.id).csv, /BSN;1/);
});

test('page images are rendered once and kept with the document', async t => {
  const { service, add, calls, dataDir } = make(t);
  const record = await add();
  const [a, b] = await Promise.all([service.pageImage('alice', record.id, '1'), service.pageImage('alice', record.id, 1)]);
  assert.ok(a.equals(PNG) && b.equals(PNG));
  assert.ok((await service.pageImage('alice', record.id, 1)).equals(PNG));
  assert.equal(calls.filter(call => call.to === 'render').length, 1);
  assert.equal(calls.find(call => call.to === 'render').page, '1');
  assert.ok(fs.existsSync(path.join(dataDir, 'private', 'anonimiseren', record.id, 'page-1.png')));
  for (const page of ['2', '-1', 'x', '../source.pdf']) await assert.rejects(service.pageImage('alice', record.id, page), { status: 404 });
});

test('documents belong to one user; deleting removes the files', async t => {
  const { service, add, dataDir } = make(t);
  const record = await add();
  for (const call of [() => service.getDocument('bob', record.id), () => service.decide('bob', record.id, [{ id: '1', status: 'lakken' }]), () => service.remove('bob', record.id), () => service.getDocument('alice', '../' + record.id), () => service.getDocument('alice', undefined)]) assert.throws(call, { status: 404 });
  await assert.rejects(service.exportPdf('bob', record.id), { status: 404 });
  await assert.rejects(service.pageImage('bob', record.id, 0), { status: 404 });
  assert.deepEqual(service.documents('bob'), []);
  assert.equal(service.rename('alice', record.id, ' Besluit 12 ').title, 'Besluit 12');
  assert.throws(() => service.rename('alice', record.id, ''), { code: 'INVALID_TITLE' });
  await service.pageImage('alice', record.id, 0);
  service.remove('alice', record.id);
  assert.deepEqual(files(dataDir), []);
  assert.deepEqual(service.documents('alice'), []);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'anonimiseren-state.json'), 'utf8').includes('Sanne'));
});

test('uploads are checked: PDF only, limits, and the app can be off', async t => {
  const { service, add } = make(t, { env: { ANONIMISEREN_MAX_UPLOAD_BYTES: '2048', ANONIMISEREN_HISTORY_LIMIT: '2' } });
  assert.throws(() => service.upload('alice', Buffer.from('PK\u0003\u0004 docx'), 'brief.pdf'), { status: 415, code: 'UNSUPPORTED_FORMAT' });
  assert.throws(() => service.upload('alice', PDF, 'brief.docx'), { status: 415 });
  assert.throws(() => service.upload('alice', Buffer.concat([PDF, Buffer.alloc(3000)]), 'groot.pdf'), { status: 413 });
  assert.throws(() => service.upload('alice', Buffer.alloc(0), 'leeg.pdf'), { status: 413 });
  for (const name of ['', '..%2Fx.pdf', '%E0%A4%A.pdf', 'a%00.pdf']) assert.throws(() => service.upload('alice', PDF, name), { code: 'INVALID_FILENAME' });
  await add(); await add();
  assert.throws(() => service.upload('alice', PDF, 'derde.pdf'), { status: 429, code: 'HISTORY_FULL' });
  const off = make(t, { env: { ANONIMISEREN_ENABLED: 'false' } });
  assert.throws(() => off.service.upload('alice', PDF, 'a.pdf'), { status: 404, code: 'DISABLED' });
  assert.throws(() => off.service.publicConfig(), { code: 'DISABLED' });
});

test('service problems are reported as codes, and a document can be retried', async t => {
  const down = make(t, { serviceDown: true });
  let record = await down.add();
  assert.equal(record.status, 'failed'); assert.deepEqual(record.error, { code: 'SERVICE_UNAVAILABLE' });
  assert.equal((await down.service.state()).serviceReachable, false);
  const locked = make(t, { analysis: Response.json({ code: 'ENCRYPTED_DOCUMENT' }, { status: 422 }) });
  assert.deepEqual((await locked.add()).error, { code: 'ENCRYPTED_DOCUMENT' });
  const odd = make(t, { analysis: Response.json({ code: 'Traceback (most recent call last)' }, { status: 500 }) });
  record = await odd.add();
  assert.deepEqual(record.error, { code: 'SERVICE_UNAVAILABLE' }, 'unknown service text is not passed on');
  assert.throws(() => odd.service.decide('alice', record.id, [{ id: '1', status: 'lakken' }]), { code: 'NOT_READY' });
  assert.equal(odd.service.retry('alice', record.id).status, 'queued');
});

test('documents expire, and a restart keeps decisions but fails unfinished work', async t => {
  let clock = Date.parse('2026-01-01T00:00:00Z');
  const first = make(t, { now: () => clock, env: { ANONIMISEREN_RETENTION_DAYS: '2' } });
  const record = await first.add();
  first.service.decide('alice', record.id, [{ id: record.findings[0].id, status: 'lakken' }]);
  assert.equal(record.expiresAt, clock + 2 * 86400000);
  first.service.close();
  // Simulate a crash in the middle of another upload.
  const state = JSON.parse(fs.readFileSync(path.join(first.dataDir, 'anonimiseren-state.json'), 'utf8'));
  state.records.push({ ...state.records[0], id: '11111111-1111-4111-8111-111111111111', status: 'running', findings: [] });
  fs.writeFileSync(path.join(first.dataDir, 'anonimiseren-state.json'), JSON.stringify(state));
  fs.mkdirSync(path.join(first.dataDir, 'private', 'anonimiseren', 'weesmap'));
  const second = make(t, { now: () => clock, dataDir: first.dataDir });
  assert.equal(second.service.getDocument('alice', record.id).findings[0].status, 'lakken');
  assert.deepEqual(second.service.getDocument('alice', '11111111-1111-4111-8111-111111111111').error, { code: 'SERVER_RESTARTED' });
  assert.ok(!files(first.dataDir).includes('weesmap'), 'files without a record are removed');
  clock += 2 * 86400000 + 1;
  assert.deepEqual(second.service.documents('alice'), []);
  assert.deepEqual(files(first.dataDir), []);
});

test('the service token is sent when configured, and never appears in what users get', async t => {
  const { service, add, calls } = make(t, { env: { ANONIMISEREN_SERVICE_TOKEN: 'synthetic-token' } });
  const record = await add();
  assert.equal(calls[0].authorization, 'Bearer synthetic-token');
  const visible = JSON.stringify([service.publicConfig(), record, service.documents('alice'), await service.state()]);
  assert.ok(!/synthetic-token|synthetic-key|service\.test|model\.test/.test(visible));
});

test('scans and pictures are read by OCR in small batches, and later calls read the document the same way', async t => {
  const pages = [
    { width: 595, height: 842, hasText: true, hiddenWords: 0, images: false, ocr: '' },
    { width: 595, height: 842, hasText: false, hiddenWords: 0, images: true, ocr: '' },
    { width: 595, height: 842, hasText: true, hiddenWords: 0, images: true, ocr: '' },
    { width: 595, height: 842, hasText: false, hiddenWords: 0, images: false, ocr: '' },
    { width: 595, height: 842, hasText: false, hiddenWords: 0, images: false, ocr: '' },
  ];
  const analysis = spec => {
    if (!spec.pages) return { pages, findings: [{ page: 0, kind: 'naam', text: 'Sanne Verbeek', rects: [[0.1, 0.1, 0.15, 0.012]] }], texts: spec.texts ? ['Sanne Verbeek', '', 'Zie de bijlage', '', ''] : null };
    // Page 4 is a blank sheet: OCR finds nothing there.
    const read = { 1: 'pagina', 2: 'afbeeldingen', 3: 'pagina', 4: '' };
    return {
      pages: pages.map((page, index) => (spec.pages.includes(index) ? { ...page, ocr: read[index] } : { width: 595, height: 842, skipped: true })),
      findings: spec.pages.filter(index => read[index]).map(index => ({ page: index, kind: 'naam', text: `Hakan Yilmaz ${index}`, rects: [[0.2, 0.2 + index / 100, 0.2, 0.012]] })),
      texts: spec.texts ? pages.map((page, index) => (spec.pages.includes(index) && read[index] ? `Gescande brief ${index} over reuma` : '')) : null,
    };
  };
  const { service, calls, add } = make(t, { analysis, env: { ANONIMISEREN_OCR_ENABLED: 'true', ANONIMISEREN_OCR_LANGUAGES: 'nld+deu', ANONIMISEREN_LLM_ENABLED: 'true' }, model: text => ({ fragmenten: /reuma/.test(text) ? [{ tekst: 'reuma', soort: 'bijzonder' }] : [] }) });
  const record = await add();
  assert.equal(record.status, 'ready');
  const analyses = calls.filter(call => call.to === 'analyze');
  assert.deepEqual(analyses.map(call => call.spec.pages), [undefined, [1, 2], [3, 4]]);
  assert.deepEqual(analyses.map(call => call.spec.ocr), [undefined, 'nld+deu', 'nld+deu']);
  assert.deepEqual(record.pages.map(page => page.ocr || ''), ['', 'pagina', 'afbeeldingen', 'pagina', '']);
  assert.deepEqual(record.findings.filter(f => f.source === 'regels').map(f => f.text), ['Sanne Verbeek', 'Hakan Yilmaz 1', 'Hakan Yilmaz 2', 'Hakan Yilmaz 3']);
  // The second check reads the recognised text too, and searching uses OCR again.
  assert.equal(calls.filter(call => call.to === 'model').length, 3, 'the three pages with enough text, recognised ones included');
  assert.ok(calls.filter(call => call.to === 'find').every(call => call.spec.ocr === 'nld+deu'));
  assert.equal(service.documents('alice')[0].scannedPages, 1, 'only the page OCR could not read still counts as an unread scan');
  for (const finding of service.getDocument('alice', record.id).findings) if (finding.status === 'voorstel') service.decide('alice', record.id, [{ id: finding.id, status: 'lakken' }]);
  await service.addSearch('alice', record.id, { text: 'Verbeek' });
  await service.exportPdf('alice', record.id);
  assert.equal(calls.filter(call => call.to === 'find').at(-1).spec.ocr, 'nld+deu');
  assert.equal(calls.find(call => call.to === 'redact').spec.ocr, 'nld+deu');
  assert.equal(service.publicConfig().ocr, true);
});

test('with OCR switched off a scan is analysed in one call and stays an unread scan', async t => {
  const { service, calls, add } = make(t);
  const record = await add();
  assert.deepEqual(calls.map(call => call.to), ['convert', 'analyze']);
  assert.equal(record.pages[1].ocr, undefined);
  assert.equal(service.documents('alice')[0].scannedPages, 1);
  assert.equal(service.publicConfig().ocr, false);
});

test('a picture becomes a PDF before it is analysed, and only that PDF is kept', async t => {
  const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('verzonnen beeldgegevens')]);
  const { service, calls, done, dataDir } = make(t);
  const record = await done('alice', service.upload('alice', png, encodeURIComponent('Foto brief.PNG')).id);
  assert.equal(record.status, 'ready');
  assert.equal(record.title, 'Foto brief');
  assert.equal(record.filename, 'Foto brief.PNG');
  assert.equal(record.picture, true);
  assert.deepEqual(calls.map(call => call.to).slice(0, 2), ['convert', 'analyze']);
  assert.deepEqual(calls[0].bytes, png);
  assert.deepEqual(calls[0].spec, { maxPages: 200 });
  assert.deepEqual(calls[1].bytes, PDF);
  const folder = path.join(dataDir, 'private', 'anonimiseren', fs.readdirSync(path.join(dataDir, 'private', 'anonimiseren')).find(name => fs.statSync(path.join(dataDir, 'private', 'anonimiseren', name)).isDirectory()));
  assert.deepEqual(fs.readdirSync(folder), ['source.pdf']);
  assert.deepEqual(fs.readFileSync(path.join(folder, 'source.pdf')), PDF);
  assert.equal(fs.statSync(path.join(folder, 'source.pdf')).mode & 0o777, 0o600);
  assert.equal((await service.exportPdf('alice', record.id).catch(e => e)).code, 'OPEN_PROPOSALS');
  assert.deepEqual(service.publicConfig().formats, ['pdf', 'png', 'jpg', 'tif', 'bmp', 'webp', 'eml', 'msg', 'docx', 'doc', 'odt', 'rtf']);
});

test('pictures are accepted on name and content together; a failed conversion is reported', async t => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('verzonnen beeldgegevens')]);
  const { service, done } = make(t);
  for (const [bytes, name] of [[jpeg, 'foto.pdf'], [PDF, 'scan.jpg'], [jpeg, 'foto.gif'], [Buffer.from('GIF89a verzonnen beeld'), 'plaatje.png'], [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'tekening.png']]) {
    assert.throws(() => service.upload('alice', bytes, name), { status: 415, code: 'UNSUPPORTED_FORMAT' });
  }
  for (const name of ['a.jpg', 'b.JPEG', 'c.tif', 'd.tiff', 'e.bmp', 'f.webp', 'g.png']) assert.equal((await done('alice', service.upload('alice', jpeg, name).id)).status, 'ready');

  const broken = make(t, { convert: () => Response.json({ code: 'UNREADABLE_DOCUMENT' }, { status: 422 }) });
  const failed = await broken.done('alice', broken.service.upload('alice', jpeg, 'kapot.jpg').id);
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.error, { code: 'UNREADABLE_DOCUMENT' });
  assert.equal(broken.calls.some(call => call.to === 'analyze'), false);

  const wrong = make(t, { convert: Buffer.from('geen pdf') });
  assert.deepEqual((await wrong.done('alice', wrong.service.upload('alice', jpeg, 'vreemd.jpg').id)).error, { code: 'SERVICE_UNAVAILABLE' });
});

test('a Word document is converted like a picture, only when the setting allows it', async t => {
  const docx = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from('verzonnen inhoud van een Word-document')]);
  const old = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from('verzonnen oud Word-document')]);
  const rtf = Buffer.from('{\\rtf1 verzonnen}');
  const { service, calls, done } = make(t);
  const record = await done('alice', service.upload('alice', docx, encodeURIComponent('Concept besluit.docx')).id);
  assert.equal(record.status, 'ready');
  assert.equal(record.title, 'Concept besluit');
  assert.equal(record.office, true);
  assert.equal(record.picture, undefined);
  assert.deepEqual(calls.map(call => call.to).slice(0, 2), ['convert', 'analyze']);
  assert.deepEqual(calls[0].bytes, docx);
  assert.deepEqual(calls[1].bytes, PDF);
  for (const [bytes, name] of [[old, 'brief.doc'], [rtf, 'brief.rtf'], [docx, 'brief.odt']]) assert.equal((await done('alice', service.upload('alice', bytes, name).id)).office, true);
  // The name and the content must both point to a Word document.
  for (const [bytes, name] of [[docx, 'tabel.xlsx'], [docx, 'dia.pptx'], [old, 'agenda.xls'], [docx, 'mail.msg'], [PDF, 'brief.docx'], [docx, 'brief.pdf'], [Buffer.from('gewone tekst'), 'brief.docx'], [docx, 'brief.png']]) {
    assert.throws(() => service.upload('alice', bytes, name), { status: 415, code: 'UNSUPPORTED_FORMAT' });
  }

  const off = make(t, { env: { ANONIMISEREN_OFFICE_ENABLED: 'false' } });
  assert.throws(() => off.service.upload('alice', docx, 'brief.docx'), { status: 415, code: 'UNSUPPORTED_FORMAT' });
  assert.deepEqual(off.service.publicConfig().formats, ['pdf', 'png', 'jpg', 'tif', 'bmp', 'webp', 'eml', 'msg']);

  for (const [code, status] of [['CONVERTER_MISSING', 501], ['CONVERSION_FAILED', 422], ['ENCRYPTED_DOCUMENT', 422]]) {
    const failing = make(t, { convert: () => Response.json({ code }, { status }) });
    assert.deepEqual((await failing.done('alice', failing.service.upload('alice', docx, 'brief.docx').id)).error, { code });
  }
});

test('the state tells the administrator whether the service can convert Word documents', async t => {
  assert.equal((await make(t).service.state()).officeAvailable, false);
  assert.equal((await make(t, { serviceDown: true }).service.state()).officeAvailable, false);
});

test('a saved e-mail is converted like a picture; other text files are refused', async t => {
  const eml = Buffer.from('From: Verzonnen Afzender <a@voorbeeld.example>\r\nTo: b@voorbeeld.example\r\nSubject: Verzonnen onderwerp\r\nDate: Mon, 12 May 2025 14:03:22 +0200\r\n\r\nVerzonnen tekst.\r\n');
  const { service, calls, done } = make(t);
  const record = await done('alice', service.upload('alice', eml, encodeURIComponent('RE Bezwaar.eml')).id);
  assert.equal(record.status, 'ready');
  assert.equal(record.title, 'RE Bezwaar');
  assert.equal(record.mail, true);
  assert.deepEqual(calls.map(call => call.to).slice(0, 2), ['convert', 'analyze']);
  assert.deepEqual(calls[0].bytes, eml);
  const core = require('../../services/admin-overlay/admin/lib/anonimiseren-core');
  for (const text of ['From a@voorbeeld.example Mon May 12 2025\nFrom: a@voorbeeld.example\nSubject: x\n\ntekst', '\ufeffReceived: from x\r\nMIME-Version: 1.0\r\n continued\r\nX-Verzonnen: 1\r\n\r\n']) assert.equal(core.isMail(Buffer.from(text)), true);
  for (const text of ['Gewone tekst zonder kopregels.\n\nFrom: a\nSubject: b', 'From: alleen een regel\n\ntekst', 'Naam: Jan\nAdres: Molenweg 14\n\n', '<html><body>From: a\nSubject: b</body></html>', '']) {
    assert.equal(core.isMail(Buffer.from(text)), false);
    assert.throws(() => service.upload('alice', Buffer.from(text || ' '), 'bericht.eml'), { status: 415, code: 'UNSUPPORTED_FORMAT' });
  }
  for (const name of ['bericht.msg', 'bericht.txt', 'bericht.pdf']) assert.throws(() => service.upload('alice', eml, name), { status: 415, code: 'UNSUPPORTED_FORMAT' });
  // A message saved from Outlook is an old Office file; the service looks inside.
  const outlook = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from('verzonnen Outlook-bericht')]);
  assert.equal((await done('alice', service.upload('alice', outlook, 'Bericht.MSG').id)).mail, true);
  assert.throws(() => service.upload('alice', outlook, 'bericht.eml'), { status: 415, code: 'UNSUPPORTED_FORMAT' });
});

test('a PDF with filled-in form fields is stored with the fields made part of the page', async t => {
  const flattened = Buffer.from('%PDF-1.7\n% velden op de pagina\n');
  const { add, calls } = make(t, { convert: () => new Response(flattened, { headers: { 'content-type': 'application/pdf', 'x-flattened-pages': '2' } }) });
  const document = await add();
  assert.equal(document.formPages, 2);
  assert.deepEqual(calls.map(call => call.to), ['convert', 'analyze']);
  assert.deepEqual(calls[1].bytes, flattened, 'the analysis reads the document with the fields on the page');
});

test('the copy for a second reader marks every decision and removes nothing', async t => {
  const { add, service, calls } = make(t);
  const document = await add();
  const [first, second] = document.findings;
  service.decide('alice', document.id, [{ id: first.id, status: 'lakken' }, { id: second.id, status: 'niet' }]);
  const file = await service.reviewCopy('alice', document.id);
  assert.match(file.filename, /controle-exemplaar, niet openbaar\)\.pdf$/);
  assert.equal(file.pdf.subarray(0, 5).toString(), '%PDF-');
  const { marks } = calls.find(call => call.to === 'review').spec;
  assert.equal(marks.length, document.findings.length, 'open proposals are shown too');
  assert.deepEqual(marks.slice(0, 2).map(mark => [mark.state, mark.label]), [['lakken', first.ground], ['niet', 'niet lakken']]);
  assert.ok(marks.slice(2).every(mark => mark.state === 'open' && mark.label === 'open'));
  await assert.rejects(() => service.reviewCopy('bob', document.id), { code: 'NOT_FOUND' });
  assert.equal(service.getDocument('alice', document.id).exportedAt, undefined, 'it does not count as the published result');
});

test('the final check: its outcome is kept with the document, without any text of the document', async t => {
  const { service, add, calls } = make(t, { env: { ANONIMISEREN_OCR_ENABLED: 'true', ANONIMISEREN_OCR_LANGUAGES: 'nld+deu', ANONIMISEREN_FINAL_CHECK_OCR_PAGES: '7' } });
  const record = await add();
  assert.throws(() => service.finalCheck('alice', record.id), { status: 404, code: 'NO_FINAL_CHECK' });
  service.decide('alice', record.id, record.findings.map(f => ({ id: f.id, status: 'lakken' })));
  const file = await service.exportPdf('alice', record.id);
  const spec = calls.find(call => call.to === 'redact').spec;
  assert.equal(spec.auditOcr, 'nld+deu'); assert.equal(spec.auditOcrPages, 7);
  const { audit } = service.getDocument('alice', record.id);
  assert.equal(audit.ok, true); assert.equal(audit.redactions, 5); assert.equal(audit.bytes, file.pdf.length);
  assert.equal(audit.sha256, require('node:crypto').createHash('sha256').update(file.pdf).digest('hex'));
  assert.deepEqual(audit.lines.map(line => [line.id, line.ok]), [['tekst', true], ['ocr', true], ['bytes', true], ['structuur', true], ['pixels', true]]);
  assert.match(audit.lines[0].detail, /Gezocht naar 2 gelakte waarden/); assert.match(audit.lines[0].detail, /1 plek staat zo’n waarde leesbaar omdat je daar “niet lakken”/);
  assert.match(audit.lines[1].detail, /Niet uitgevoerd/); assert.match(audit.lines[4].detail, /2 vlakken zijn in het beeld nagemeten/);
  const report = service.finalCheck('alice', record.id);
  assert.equal(report.filename, 'Dossier (controlerapport).txt');
  assert.match(report.text, /Uitslag: GESLAAGD/); assert.match(report.text, new RegExp('SHA-256 van het gelakte bestand: ' + audit.sha256)); assert.match(report.text, /5\. De gelakte vlakken zelf: geslaagd/);
  assert.ok(!/Sanne|111222333/.test(report.text + JSON.stringify(audit)), 'the report names no redacted text');
  // A change after the check makes it a thing of the past.
  service.decide('alice', record.id, [{ id: record.findings[0].id, status: 'niet' }]);
  assert.equal(service.getDocument('alice', record.id).audit, undefined);
});

test('the final check: no file leaves without a report in which every check passed', async t => {
  const pdf = headers => new Response(Buffer.from('%PDF-1.4\ngelakt\n'), { headers: { 'content-type': 'application/pdf', ...headers } });
  const cases = [
    ['no report', () => pdf({})],
    ['unreadable report', () => pdf({ 'x-anonimiseren-report': '{nee' })],
    ['a failed check', () => pdf({ 'x-anonimiseren-report': JSON.stringify({ ...PASSED, checks: PASSED.checks.map(check => (check.id === 'pixels' ? { ...check, ok: false, wrong: 1, pages: [1] } : check)) }) })],
    ['a missing check', () => pdf({ 'x-anonimiseren-report': JSON.stringify({ ...PASSED, checks: PASSED.checks.slice(0, 4) }) })],
    ['not ok overall', () => pdf({ 'x-anonimiseren-report': JSON.stringify({ ...PASSED, ok: false }) })],
  ];
  for (const [name, redact] of cases) {
    const { service, add } = make(t, { redact });
    const record = await add();
    service.decide('alice', record.id, record.findings.map(f => ({ id: f.id, status: 'lakken' })));
    await assert.rejects(service.exportPdf('alice', record.id), { status: 500, code: 'VERIFICATION_FAILED' }, name);
    const after = service.getDocument('alice', record.id);
    assert.equal(after.audit.ok, false, name); assert.equal(after.exportedAt, undefined, name);
    assert.match(service.finalCheck('alice', record.id).text, /NIET GESLAAGD\. Er is geen bestand afgegeven\./, name);
  }
});

test('the final check: text that is redacted in one place and readable in another becomes a proposal', async t => {
  let round = 0;
  const failed = { ...PASSED, ok: false, checks: PASSED.checks.map(check => (check.id === 'tekst' ? { ...check, ok: false, found: 2 } : check)),
    remaining: [{ page: 1, rects: [[0.2, 0.3, 0.15, 0.012]], text: 'Sanne Verbeek' }, { page: 0, rects: [[0.1, 0.1, 0.15, 0.012]], text: 'Sanne Verbeek' }, { page: 7, rects: [[0.2, 0.3, 0.1, 0.01]], text: 'buiten het document' }, { page: 0, rects: 'kapot', text: 'x' }] };
  const { service, add, calls } = make(t, { redact: () => (round++ ? passed() : Response.json({ code: 'VERIFICATION_FAILED', report: failed }, { status: 422 })) });
  const record = await add();
  service.decide('alice', record.id, record.findings.map(f => ({ id: f.id, status: 'lakken' })));
  await assert.rejects(service.exportPdf('alice', record.id), { status: 409, code: 'STILL_READABLE' });
  let after = service.getDocument('alice', record.id);
  const added = after.findings.filter(f => f.source === 'eindcontrole');
  // Only the place that was not known yet, on a page that exists; it takes kind and ground of its twin.
  assert.deepEqual(added.map(f => [f.page, f.text, f.kind, f.ground, f.status]), [[1, 'Sanne Verbeek', 'naam', '5.1.2.e', 'voorstel']]);
  assert.match(added[0].note, /eindcontrole/);
  assert.equal(after.audit.ok, false); assert.equal(after.audit.added, 1); assert.equal(after.audit.lines[0].ok, false);
  assert.match(after.audit.lines[0].detail, /Op 2 plekken is een gelakte waarde nog leesbaar/);
  assert.equal(after.exportedAt, undefined);
  await assert.rejects(service.exportPdf('alice', record.id), { status: 409, code: 'OPEN_PROPOSALS' });
  assert.throws(() => service.removeFinding('alice', record.id, added[0].id), { code: 'NOT_REMOVABLE' });
  // The reviewer decides: readable on purpose. The next check is told so.
  service.decide('alice', record.id, [{ id: added[0].id, status: 'niet' }]);
  const file = await service.exportPdf('alice', record.id);
  assert.ok(file.pdf.length > 0);
  assert.deepEqual(calls.filter(call => call.to === 'redact')[1].spec.allowed, [{ page: 1, rects: [[0.2, 0.3, 0.15, 0.012]] }]);
  after = service.getDocument('alice', record.id);
  assert.equal(after.audit.ok, true); assert.ok(after.exportedAt > 0);
});

test('the final check: a refusal without a place to decide about is an error for the administrator', async t => {
  const failed = { ...PASSED, ok: false, remaining: [], checks: PASSED.checks.map(check => (check.id === 'structuur' ? { ...check, ok: false, problems: ['/Annots', '/Info/Author', 'eerdere versie', '<script>alert(1)</script>'] } : check)) };
  const { service, add } = make(t, { redact: () => Response.json({ code: 'VERIFICATION_FAILED', report: failed }, { status: 422 }) });
  const record = await add();
  service.decide('alice', record.id, record.findings.map(f => ({ id: f.id, status: 'lakken' })));
  await assert.rejects(service.exportPdf('alice', record.id), { status: 500, code: 'VERIFICATION_FAILED' });
  const line = service.getDocument('alice', record.id).audit.lines[3];
  assert.equal(line.ok, false);
  assert.equal(line.detail, 'Het bestand bevat nog: opmerkingen of aantekeningen, documenteigenschappen, een eerdere versie van het bestand.');
});

test('a pattern or a ready-made search gives proposals, not decisions, and can be taken back in one go', async t => {
  const { service, add, calls } = make(t);
  const record = await add();
  const result = await service.addSearch('alice', record.id, { pattern: ' Z-####-###### ', ground: '5.1.2.i' });
  assert.deepEqual(calls.filter(call => call.to === 'find').at(-1).spec.items, [{ pattern: 'Z-####-######' }]);
  // The place that was already a proposal is left alone: no second proposal and no decision.
  assert.equal(result.matches, 3); assert.equal(result.added.length, 2); assert.deepEqual(result.changed, []);
  const added = result.document.findings.filter(f => f.source === 'patroon');
  assert.deepEqual(added.map(f => [f.page, f.text, f.status, f.ground, f.kind]), [[0, 'Z-2026-004512', 'voorstel', '5.1.2.i', 'overig'], [1, 'Z-2025-000001', 'voorstel', '5.1.2.i', 'overig']]);
  assert.equal(result.document.findings.find(f => f.text === 'Sanne Verbeek').status, 'voorstel');
  await service.addSearch('alice', record.id, { preset: 'bedrag' });
  assert.deepEqual(calls.filter(call => call.to === 'find').at(-1).spec.items, [{ preset: 'bedrag' }]);
  for (const body of [{ pattern: '*' }, { pattern: 'Jansen' }, { pattern: '#' }, { preset: 'alles' }]) await assert.rejects(service.addSearch('alice', record.id, body), { status: 400, code: 'INVALID_PATTERN' }, JSON.stringify(body));
  for (const body of [{ text: 'Verbeek', pattern: 'Z-##' }, { ground: '5.1.2.e' }, { pattern: 'x'.repeat(81) + '#' }]) await assert.rejects(service.addSearch('alice', record.id, body), { status: 400, code: 'INVALID_INPUT' }, JSON.stringify(body));
  await assert.rejects(service.addSearch('alice', record.id, { pattern: 'te-##-veel' }), { status: 400, code: 'INVALID_PATTERN' });
  // Undo: everything the search added goes in one call; a proposal of the detection cannot go that way.
  const after = service.removeFinding('alice', record.id, result.added);
  assert.ok(!after.findings.some(f => f.source === 'patroon'));
  assert.throws(() => service.removeFinding('alice', record.id, [record.findings[0].id]), { code: 'NOT_REMOVABLE' });
  assert.throws(() => service.removeFinding('alice', record.id, []), { code: 'INVALID_INPUT' });
  assert.throws(() => service.removeFinding('alice', record.id, ['zzz']), { code: 'NOT_FOUND' });
  assert.throws(() => service.removeFinding('bob', record.id, result.added), { status: 404 });
});

test('the legend: grounds in use, most used first; off by setting and absent when nothing is redacted', async t => {
  const { service, add, calls } = make(t, { env: { ANONIMISEREN_LEGEND_PAGE: 'false' } });
  const record = await add();
  service.decide('alice', record.id, record.findings.map(f => ({ id: f.id, status: 'lakken' })));
  await service.exportPdf('alice', record.id);
  assert.ok(!('legend' in calls.find(call => call.to === 'redact').spec));
  assert.equal(service.publicConfig().legendPage, false);
  const other = make(t);
  const empty = await other.add();
  other.service.decide('alice', empty.id, empty.findings.map(f => ({ id: f.id, status: 'niet' })));
  await other.service.exportPdf('alice', empty.id);
  assert.ok(!('legend' in other.calls.find(call => call.to === 'redact').spec));
  assert.deepEqual(other.service.publicConfig().presets.map(preset => preset.id), ['bedrag', 'datum', 'nummer']);
  const core = require('../../services/admin-overlay/admin/lib/anonimiseren-core');
  assert.deepEqual(core.legend([{ status: 'lakken', ground: '5.2.1' }, { status: 'lakken', ground: '5.1.2.e' }, { status: 'lakken', ground: '5.1.2.e' }, { status: 'niet', ground: '5.1.1.e' }]).map(row => [row.code, row.count]), [['5.1.2.e', 2], ['5.2.1', 1]]);
});

test('AVG-verzoek: count, export and remove cover only the documents of that user', async t => {
  const { service, add } = make(t);
  const mine = await add('alice');
  await add('bob');
  assert.equal(service.privacyCount('alice'), 1);
  const entries = service.privacyExport('alice');
  assert.ok(entries.some(entry => entry.name === `${mine.id}/document.json`));
  assert.ok(entries.some(entry => entry.name === `${mine.id}/source.pdf` && Buffer.isBuffer(entry.data)));
  assert.ok(entries.every(entry => entry.name.startsWith(`${mine.id}/`)));
  service.privacyRemove('alice');
  assert.equal(service.privacyCount('alice'), 0);
  assert.equal(service.privacyCount('bob'), 1);
});
