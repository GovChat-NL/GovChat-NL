'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { limburgPublicLinks: rawLinks } = require('../../scripts/openbesluitvorming-public-links');
const { PREVIEW_RULE, portalPreviewContext, enrichPreviewResults: rawEnrich, applyPreviewWorkflow } = require('../../scripts/openbesluitvorming-preview-workflow');
const { readPreviewConfig } = require('../../scripts/openbesluitvorming-preview-config');
const { applySearchToolInputs } = require('../../scripts/openbesluitvorming-tool-inputs');
const previewEnv = { OBV_PREVIEW_ADAPTER: 'ibabs_public_portal', OBV_PREVIEW_SOURCE_KEY: 'provincie_limburg',
  OBV_PREVIEW_PORTAL_URL: 'https://limburg.bestuurlijkeinformatie.nl' };
const config = readPreviewConfig(previewEnv);
const limburgPublicLinks = payload => rawLinks(payload, config);
const enrichPreviewResults = (items, post, options = {}) => rawEnrich(items, post, { config, ...options });
const boundContext = value => ({ ...portalPreviewContext(value), portal_url: config.portal_url, source_key: config.source_key });

const doc = '576fd279-fc64-456e-a319-db10aba1b4cf';
const report = '79d4e0e6-695d-4214-acba-c04b0705dc33';
const category = '0c0b395d-1580-406a-a66f-dd61947f4854';
const other = '75ff0c2a-fdcd-4678-ad4a-7e2b454af975';
const preview = `https://limburg.bestuurlijkeinformatie.nl/Reports/Document/${report}?documentId=${doc}`;
const download = `https://api1.ibabs.eu/publicdownload.aspx?site=Limburg&id=${doc}`;
const source = () => ({ source_id: 'document:ibabs:provincie:provincie_limburg:' + doc,
  source_key: 'provincie_limburg', title: 'Ontwerp Omgevingsverordening Limburg 2026.pdf',
  meeting_id: 'organization:nl:provincie:provincie_limburg',
  public_url: `https://limburg.bestuurlijkeinformatie.nl/Document/View/${doc}`,
  original_url: `https://limburg.bestuurlijkeinformatie.nl/Document/View/${doc}`,
  original_download_url: download, download_url: download, pdf_url: download });
const row = () => ({ ObjectId: doc, ObjectType: 7, Relations: [
  { ObjectId: category, ObjectType: 8 }, { ObjectId: report, ObjectType: 5 }] });
const response = (rows = [row()], page = 1, total = rows.length, size = 100) => ({ Results: rows,
  Pager: { CurrentPage: page, TotalNumberOfItems: total, TotalNumberOfPages: Math.max(1, Math.ceil(total / size)), NumberOfItemsPerPage: size } });
const items = s => [{ json: { applied_filters: { date_from: '2020-01-01' }, results: [{ rank: 1, source: s, content_preview: 'Excerpt' }] } }];

test('reported example is resolved from an exact document/report relation, not its category', async () => {
  const s = source(), input = items(s);
  await enrichPreviewResults(input, async (body, timeout) => {
    assert.equal(body.Query, 'Ontwerp Omgevingsverordening Limburg 2026');
    assert.equal(body.OrderBy, 0);
    assert.equal(body.ShowDocumentsOnly, true);
    assert.ok(timeout > 0 && timeout <= 4000);
    return response();
  });
  assert.equal(s.public_url, preview);
  assert.equal(s.original_url, preview);
  assert.equal(s.original_download_url, download);
  assert.equal(s.preview_context.context_id, report);
  assert.equal(s.preview_status, 'resolved');
  assert.equal(s.meeting_id, 'organization:nl:provincie:provincie_limburg');
  assert.deepEqual(input[0].json.applied_filters, { date_from: '2020-01-01' });
  assert.equal(input[0].json.results[0].content_preview, 'Excerpt');
});

test('stored exact preview context repairs an old download link without a network call', async () => {
  const s = { ...source(), preview_context: boundContext(row()) };
  await enrichPreviewResults(items(s), () => { throw new Error('Should not call'); });
  assert.equal(s.public_url, preview);
  assert.equal(s.original_download_url, download);
});

test('existing lowercase viewers and rich entity-detail meeting references are preserved', () => {
  const lower = preview.replace('/Reports/Document/', '/reports/document/');
  assert.equal(limburgPublicLinks({ ...source(), public_url: lower }).public_url, lower);
  const s = { ...source(), meeting_id: null, public_url: null, original_url: null,
    entity_detail: { meetingId: 'meeting:ibabs:provincie:provincie_limburg:' + report } };
  assert.match(limburgPublicLinks(s).public_url, /\/Agenda\/Document\//);
});

test('context requires the exact document, known provenance and nonzero UUIDs', () => {
  for (const change of [{ document_id: other }, { source: 'untrusted' },
    { context_id: '00000000-0000-0000-0000-000000000000' }, { kind: 'motion' }]) {
    const s = { ...source(), preview_context: { ...boundContext(row()), ...change } };
    assert.equal(limburgPublicLinks(s).public_url, null);
  }
});

test('malformed, external and duplicate-document viewers are never accepted', () => {
  for (const url of [preview + '&documentId=' + other, preview + '&%64ocumentId=' + other,
    preview + '#fragment', preview.replace('https://', 'http://'),
    preview.replace('limburg.bestuurlijkeinformatie.nl', 'evil.example'), preview + '\n']) {
    assert.equal(limburgPublicLinks({ ...source(), public_url: url }).public_url, null);
  }
});

test('category-only, malformed and non-document results fail closed', () => {
  const cases = [
    { ...row(), Relations: [{ ObjectType: 8, ObjectId: category }] },
    { ...row(), ObjectType: '7' }, { ...row(), ObjectType: 5 },
    { ...row(), ObjectId: 'bad' }, { ...row(), Relations: null },
  ];
  for (const value of cases) assert.equal(portalPreviewContext(value), null);
});

test('multiple proven parent relationships choose a stable preview, not a missing link', () => {
  const relations = [...row().Relations, { ObjectType: 5, ObjectId: other }, { ObjectType: 1, ObjectId: category }];
  const context = portalPreviewContext({ ...row(), Relations: relations });
  assert.equal(context.kind, 'report');
  assert.equal(context.context_id, [other, report].sort()[0]);
  assert.deepEqual(portalPreviewContext({ ...row(), Relations: relations.reverse() }), context);
});

test('agenda item relationships use agenda ID and retain optional agendaItemId', async () => {
  const s = source();
  const r = { ...row(), Relations: [{ ObjectType: 2, ObjectId: other, AgendaId: report }] };
  await enrichPreviewResults(items(s), async () => response([r]));
  assert.equal(s.public_url, `https://limburg.bestuurlijkeinformatie.nl/Agenda/Document/${report}?documentId=${doc}&agendaItemId=${other}`);
});

test('agenda documents prefer the unique report copy with the same title', async () => {
  const copy = '5eb94eb5-3774-480b-8d6e-2b235ef03bf8';
  const title = 'Mededeling portefeuillehouder (GS DOC-01027856)';
  const agendaRow = { ...row(), Title: title, Extension: 'pdf', Relations: [{ ObjectType: 2, ObjectId: other, AgendaId: category }] };
  const copyRow = { ...row(), ObjectId: copy, Title: title, Extension: 'pdf' };
  const agendaUrl = `https://limburg.bestuurlijkeinformatie.nl/Agenda/Document/${category}?documentId=${doc}&agendaItemId=${other}`;
  const s = { ...source(), public_url: agendaUrl, original_url: agendaUrl };
  await enrichPreviewResults(items(s), async () => response([copyRow, agendaRow]));
  assert.equal(s.public_url, `https://limburg.bestuurlijkeinformatie.nl/Reports/Document/${report}?documentId=${copy}`);
  assert.equal(s.preview_context.viewer_document_id, copy);
  assert.equal(s.preview_status, 'resolved');
  // Without exactly one report copy, the working agenda viewer is kept.
  for (const rows of [[agendaRow], [copyRow, { ...copyRow, ObjectId: '9d3e5f60-1111-4222-8333-944455556666' }, agendaRow]]) {
    const kept = { ...source(), public_url: agendaUrl, original_url: agendaUrl };
    await enrichPreviewResults(items(kept), async () => response(rows));
    assert.equal(kept.public_url, agendaUrl);
    assert.equal(kept.preview_status, 'resolved');
  }
  const failed = { ...source(), public_url: agendaUrl, original_url: agendaUrl };
  await enrichPreviewResults(items(failed), async () => { throw new Error('portal down'); });
  assert.equal(failed.public_url, agendaUrl);
  assert.equal(failed.preview_status, 'resolved');
});

test('matching title with a different UUID cannot create a preview', async () => {
  const s = source();
  await enrichPreviewResults(items(s), async () => response([{ ...row(), ObjectId: other }]));
  assert.equal(s.public_url, null);
  assert.equal(s.original_url, null);
  assert.equal(s.original_download_url, download);
  assert.equal(s.preview_status, 'unresolved');
});

test('zero results are unresolved rather than a failed lookup', async () => {
  const s = source();
  await enrichPreviewResults(items(s), async () => response([]));
  assert.equal(s.preview_status, 'unresolved');
});

test('duplicate exact identities, even on separate pages, are rejected', async () => {
  const s = source();
  await enrichPreviewResults(items(s), async body => response([row()], body.Page, 2, 1));
  assert.equal(s.public_url, null);
  assert.equal(s.preview_status, 'unresolved');
});

test('lookup can find the exact ID on a later page without trusting title rank', async () => {
  const s = source();
  await enrichPreviewResults(items(s), async body => response([{ ...row(), ObjectId: body.Page === 1 ? other : doc }], body.Page, 2, 1));
  assert.equal(s.public_url, preview);
});

test('truncated and inconsistent paging never produce guessed contexts', async () => {
  const s = source();
  await enrichPreviewResults(items(s), async body => response([row()], body.Page, 4, 1));
  assert.equal(s.public_url, null);
  assert.equal(s.preview_status, 'unresolved');
  await enrichPreviewResults(items(source()), async () => ({ Results: [row()], Pager: {} }));
});

test('network failure keeps results/provenance but never exposes a download as a citation', async () => {
  const s = source(), input = items(s);
  await enrichPreviewResults(input, async () => { throw new Error('private transport error'); });
  assert.equal(s.public_url, null);
  assert.equal(s.original_url, null);
  assert.equal(s.original_download_url, download);
  assert.equal(s.preview_status, 'lookup_failed');
  assert.ok(!JSON.stringify(input).includes('private transport error'));
});

test('existing previews and other sources require no portal requests', async () => {
  const s = { ...source(), public_url: preview };
  const external = { source_key: 'other', public_url: 'https://example.org/document' };
  await enrichPreviewResults([...items(s), ...items(external)], async () => { throw new Error('Should not call'); });
  assert.equal(s.public_url, preview);
  assert.equal(external.public_url, 'https://example.org/document');
});

test('per-answer deduplication and deadline avoid repeated/big portal lookups', async () => {
  let calls = 0;
  const s = source(), duplicate = source();
  await enrichPreviewResults([...items(s), ...items(duplicate)], async () => { calls++; return response(); });
  assert.equal(calls, 1);
  assert.equal(duplicate.public_url, preview);
  const skipped = source();
  await enrichPreviewResults(items(skipped), async () => { throw new Error('Should not call'); }, { budgetMs: 0 });
  assert.equal(skipped.public_url, null);
  assert.equal(skipped.preview_status, 'lookup_budget_exceeded');
});

test('generated final workflow step is connected, reproducible and executes with bounded HTTPS only', async () => {
  const workflow = JSON.parse(fs.readFileSync('agents/n8n/workflows/openbesluitvorming/openbesluitvorming-search.json'));
  const before = JSON.stringify(workflow);
  applyPreviewWorkflow(workflow);
  assert.equal(JSON.stringify(workflow), before);
  const output = workflow.nodes.find(n => n.id === 'ob-search-output');
  const final = workflow.nodes.find(n => n.id === 'ob-search-previews');
  assert.equal(workflow.connections[output.name].main[0][0].node, final.name);
  const fakeHttps = { request(url, options, callback) {
    assert.equal(url, 'https://limburg.bestuurlijkeinformatie.nl/search/search');
    assert.equal(options.method, 'POST');
    const req = new EventEmitter();
    req.destroy = error => req.emit('error', error);
    req.end = data => queueMicrotask(() => {
      assert.equal(JSON.parse(data).OrderBy, 0);
      const res = new EventEmitter();
      res.statusCode = 200; res.headers = { 'content-type': 'application/json' };
      callback(res); res.emit('data', Buffer.from(JSON.stringify(response()))); res.emit('end'); req.emit('close');
    });
    return req;
  } };
  const AsyncFunction = Object.getPrototypeOf(async function() {}).constructor;
  const s = source();
  await new AsyncFunction('$input', 'require', 'Buffer', 'setTimeout', 'clearTimeout', '$env', final.parameters.jsCode)(
    { all: () => items(s) }, name => { assert.equal(name, 'https'); return fakeHttps; }, Buffer, setTimeout, clearTimeout, previewEnv);
  assert.equal(s.public_url, preview);
});

test('export and bootstrap tool descriptions consistently prefer previews, never downloads', () => {
  const document = JSON.parse(fs.readFileSync('agents/n8n/workflows/algemeen/orchestrator-litellm.json'));
  const workflow = Array.isArray(document) ? document[0] : document;
  const tool = workflow.nodes.find(n => n.name === 'openbesluitvorming_search_tool');
  assert.ok(tool.parameters.description.includes(PREVIEW_RULE));
  assert.ok(!tool.parameters.description.includes('Citeer beschikbare oorspronkelijke document- en downloadlinks.'));
  applySearchToolInputs(workflow);
  assert.ok(tool.parameters.description.includes(PREVIEW_RULE));
  assert.ok(!tool.parameters.description.includes('Citeer beschikbare oorspronkelijke document- en downloadlinks.'));
});

test('adapter is disabled by default and never mutates results or contacts a portal', async () => {
  const input = items(source()), before = structuredClone(input);
  await rawEnrich(input, async () => assert.fail('Disabled adapter must not issue a request'));
  assert.deepEqual(input, before);
  assert.deepEqual(readPreviewConfig({}), { adapter: 'none', source_key: null, portal_url: null });
  assert.equal(rawLinks(source()), null);
});

test('invalid, partial and untrusted portal configuration fails before transport', async () => {
  for (const env of [{ ...previewEnv, OBV_PREVIEW_ADAPTER: 'unknown' },
    { ...previewEnv, OBV_PREVIEW_SOURCE_KEY: '' }, { ...previewEnv, OBV_PREVIEW_SOURCE_KEY: '../source' },
    ...['http://limburg.bestuurlijkeinformatie.nl', 'https://127.0.0.1', 'https://evil.example',
      'https://user:secret@limburg.bestuurlijkeinformatie.nl', 'https://limburg.bestuurlijkeinformatie.nl:443',
      'https://limburg.bestuurlijkeinformatie.nl/path', 'https://limburg.bestuurlijkeinformatie.nl?url=x',
      'https://limburg.bestuurlijkeinformatie.nl#x'].map(url => ({ ...previewEnv, OBV_PREVIEW_PORTAL_URL: url }))]) {
    assert.throws(() => readPreviewConfig(env), /OBV_PREVIEW/);
    await assert.rejects(rawEnrich(items(source()), async () => assert.fail('Invalid config cannot query'), { env }), /OBV_PREVIEW/);
  }
  assert.equal(readPreviewConfig({ ...previewEnv, OBV_PREVIEW_PORTAL_URL: 'https://LIMBURG.bestuurlijkeinformatie.nl/' }).portal_url, config.portal_url);
});

test('another configured source/portal uses the same adapter without leaking old context', async () => {
  const alternate = readPreviewConfig({ ...previewEnv, OBV_PREVIEW_SOURCE_KEY: 'gemeente_test',
    OBV_PREVIEW_PORTAL_URL: 'https://example.bestuurlijkeinformatie.nl' });
  const s = { ...source(), source_key: alternate.source_key,
    source_id: 'document:ibabs:gemeente:gemeente_test:' + doc, preview_context: boundContext(row()) };
  assert.equal(rawLinks(s, alternate).public_url, null, 'other portal/source context is rejected');
  await rawEnrich(items(s), async () => response(), { config: alternate });
  assert.equal(s.public_url, `https://example.bestuurlijkeinformatie.nl/Reports/Document/${report}?documentId=${doc}`);
  assert.equal(s.preview_context.source_key, alternate.source_key);
  assert.equal(s.preview_context.portal_url, alternate.portal_url);
  const unrelated = source(), before = structuredClone(unrelated);
  await rawEnrich(items(unrelated), async () => assert.fail('Wrong source cannot query'), { config: alternate });
  assert.deepEqual(unrelated, before);
});

test('all runtime consumers receive the same opt-in settings without installation defaults', () => {
  const compose = fs.readFileSync('docker-compose.yml', 'utf8');
  for (const key of Object.keys(previewEnv)) {
    const matches = compose.split('\n').filter(line => line.trim().startsWith(key + ':'));
    assert.equal(matches.length, 3, 'n8n, task runners and ingest must share ' + key);
  }
  const example = fs.readFileSync('.env.example', 'utf8');
  assert.match(example, /OBV_PREVIEW_ADAPTER='none'/);
  assert.match(example, /OBV_PREVIEW_SOURCE_KEY=''/);
  assert.match(example, /OBV_PREVIEW_PORTAL_URL=''/);
});
