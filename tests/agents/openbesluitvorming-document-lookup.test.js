'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { documentReferences, lookupDocumentReferences } = require('../../scripts/openbesluitvorming-document-lookup');
const { resolveSearchDataset, applySearchDatasetBinding } = require('../../scripts/openbesluitvorming-search-dataset');
const { applySearchWorkflowInputs, applySearchToolInputs, searchFields } = require('../../scripts/openbesluitvorming-tool-inputs');
const source = require('../../agents/n8n/workflows/openbesluitvorming/openbesluitvorming-search.json');
const dataset = { collection: 'limburg_full_20261111', source_key: 'provincie_limburg', embedding_model: 'govchat-embedding' };
const previewEnv = { OBV_PREVIEW_ADAPTER: 'ibabs_public_portal', OBV_PREVIEW_SOURCE_KEY: 'provincie_limburg',
  OBV_PREVIEW_PORTAL_URL: 'https://limburg.bestuurlijkeinformatie.nl' };
const title = 'Mededeling portefeuillehouder inzake Strategisch Informatiebeleid Limburg 2025-2028, brief gedeputeerde Satijn van 5-8-2025 (GS DOC-00798827)';
const target = { id: '5af39065-d5d8-b92a-80af-be237e968e80', payload: {
  source_id: 'document:ibabs:provincie:provincie_limburg:a0349bc6-855e-44a9-a05c-fd458302dcf6',
  source_key: 'provincie_limburg', title, date: '2025-08-12T00:00:00Z',
  public_url: 'https://limburg.bestuurlijkeinformatie.nl/Document/View/a0349bc6-855e-44a9-a05c-fd458302dcf6',
  full_text: 'Ons kenmerk DOC-00798827. Maastricht 5 augustus 2025. Strategisch Informatiebeleid Limburg 2025-2028.',
} };
function validate(input, env = {}, workflow = source) {
  return new Function('$input', '$env', workflow.nodes.find(n => n.id === 'ob-search-validate').parameters.jsCode)(
    { first: () => ({ json: input }) }, env)[0].json;
}

test('configured search scope matches nightly/statistics and ignores client collection/model overrides', () => {
  const env = { OBV_SEARCH_COLLECTION: dataset.collection, OBV_SEARCH_SOURCE_KEY: dataset.source_key };
  const config = validate({ query: title, collection: 'forged', embedding_model: 'forged' }, env);
  assert.equal(config.collection, dataset.collection);
  assert.equal(config.embedding_model, dataset.embedding_model);
  assert.equal(config.source_key, dataset.source_key);
  assert.ok(config.qdrant_filter.must.some(c => c.key === 'source_key' && c.match.value === dataset.source_key));
  assert.throws(() => validate({ query: title, source_key: 'other' }, env), /buiten/);
  for (const env of [{ OBV_SEARCH_COLLECTION: 'limburg' }, { OBV_SEARCH_SOURCE_KEY: 'provincie_limburg' }]) {
    assert.throws(() => resolveSearchDataset(env), /zowel/);
  }
  assert.throws(() => resolveSearchDataset({ OBV_SEARCH_COLLECTION: '../bad', OBV_SEARCH_SOURCE_KEY: 'source' }), /Ongeldige/);
});

test('dataset binding survives repeated migrations without widening the source', () => {
  const bound = applySearchDatasetBinding(structuredClone(source), dataset);
  applySearchWorkflowInputs(bound);
  assert.equal(validate({ query: title, collection: 'forged' }, {}, bound).collection, dataset.collection);
  assert.deepEqual(applySearchWorkflowInputs(structuredClone(bound)), bound);
  assert.throws(() => validate({ query: title, source_key: 'other' }, {}, bound), /buiten/);
});

test('document references are literal, deduplicated, bounded and do not treat title dates as filters', () => {
  assert.deepEqual(documentReferences({ query: title, query_variants: ['gs doc 00798827', 'DOC-00798827'] }), ['DOC-00798827']);
  assert.deepEqual(documentReferences({ query: 'wonen 2025-2028 en brief 5-8-2025' }), []);
  assert.deepEqual(documentReferences({ query: 'X-DOC-0079882701z' }), []);
  assert.equal(documentReferences({ query: Array.from({ length: 8 }, (_, i) => 'DOC-100000' + i).join(' ') }).length, 4);
  const config = validate({ query: title });
  assert.equal(config.filters.date_from, undefined);
  assert.equal(config.filters.date_to, undefined);
});

test('specific Limburg document bypasses embeddings and retains provenance/content through output', async () => {
  const workflow = applySearchWorkflowInputs(structuredClone(source), { dataset });
  const config = validate({ query: title, include_content: true }, {}, workflow);
  let calls = 0;
  const exact_lookup = await lookupDocumentReferences(config, async (route, body) => {
    calls++;
    assert.equal(route, '/collections/limburg_full_20261111/points/scroll');
    assert.equal(body.with_vector, false);
    assert.ok(body.filter.must.some(c => c.should?.[0]?.key === 'title'));
    return { points: [target], next_page_offset: null };
  });
  assert.equal(calls, 1);
  const wrap = json => ({ first: () => ({ json }), all: () => [{ json }] });
  const formatNode = workflow.nodes.find(n => n.id === 'ob-search-format');
  const formatCode = formatNode.parameters.jsCode.replace(/\/\/ BEGIN OBV BOUNDED HYDRATION[\s\S]*?\/\/ END OBV BOUNDED HYDRATION/, '');
  const prepared = new Function('$input', '$', '$env', formatCode)(wrap({ exact_lookup }), name => {
    assert.equal(name, '1. Validate And Normalise Parameters', 'exact branch must never read unexecuted embedding/retrieval nodes');
    return wrap(config);
  }, {})[0].json;
  const result = new Function('$input', '$', '$env', workflow.nodes.find(n => n.id === 'ob-search-output').parameters.jsCode)(
    wrap({ results: [], rerank_skipped: true }), () => wrap(prepared), previewEnv)[0].json;
  assert.equal(result.results[0].source.source_id, target.payload.source_id);
  assert.equal(result.results[0].source.public_url, null, 'a stored download is not a preview citation');
  assert.equal(result.results[0].source.preview_status, 'unresolved');
  assert.match(result.results[0].content_preview, /DOC-00798827/);
  assert.equal(result.candidate_pool.retrieval_method, 'exact_document_reference');
  const guard = workflow.connections['Documentnummer opgegeven?'].main;
  assert.equal(guard[0][0].node, formatNode.name);
  assert.equal(guard[1][0].node, workflow.nodes.find(n => n.id === 'ob-search-embed').name);
});

test('an exact reference excluded by a chosen filter returns empty without semantic broadening', () => {
  const workflow = applySearchWorkflowInputs(structuredClone(source), { dataset });
  const config = validate({ query: title, date_start: '2025-08-05', date_end: '2025-08-05' }, {}, workflow);
  const wrap = json => ({ first: () => ({ json }), all: () => [{ json }] });
  const code = workflow.nodes.find(n => n.id === 'ob-search-format').parameters.jsCode
    .replace(/\/\/ BEGIN OBV BOUNDED HYDRATION[\s\S]*?\/\/ END OBV BOUNDED HYDRATION/, '');
  const prepared = new Function('$input', '$', '$env', code)(wrap({ exact_lookup: { points: [], attempted: true, references: ['DOC-00798827'], truncated: false } }),
    name => { assert.equal(name, '1. Validate And Normalise Parameters'); return wrap(config); }, {})[0].json;
  assert.equal(prepared.documents.length, 0);
  assert.equal(prepared.candidate_pool.retrieval_method, 'exact_document_reference');
  const output = new Function('$input', '$', '$env', workflow.nodes.find(n => n.id === 'ob-search-output').parameters.jsCode)(wrap({ results: [], rerank_skipped: true }), () => wrap(prepared), {})[0].json;
  assert.equal(output.no_results, true);
  assert.equal(output.applied_filters.date_from, '2025-08-05');
});

test('explicit brief-day filter is not relaxed and discussed-day filter selects the target', async () => {
  for (const [day, expected] of [['2025-08-05', 0], ['2025-08-12', 1]]) {
    const config = validate({ query: title, date_start: day, date_end: day }, { OBV_CANONICAL_DATE_FIELD: 'date' });
    const original = structuredClone(config.qdrant_filter);
    const result = await lookupDocumentReferences(config, async (_, body) => {
      assert.deepEqual(body.filter.must.slice(0, original.must.length), original.must);
      const range = body.filter.must.find(c => c.key === 'date').range;
      return { points: target.payload.date >= range.gte && target.payload.date < range.lt ? [target] : [], next_page_offset: null };
    });
    assert.equal(result.points.length, expected);
    assert.deepEqual(config.qdrant_filter, original);
  }
});

test('tokenizer false positives, duplicate pages and control points are not exact documents', async () => {
  const config = validate({ query: title });
  const wrong = { ...target, id: 'wrong', payload: { ...target.payload, source_id: 'wrong', title: title.replace('00798827', '007988270') } };
  let page = 0;
  const result = await lookupDocumentReferences(config, async () => (++page === 1 ?
    { points: [target, target, wrong, { ...target, payload: { ...target.payload, kind: 'ori_dead_letter' } }], next_page_offset: 1 } :
    { points: [target], next_page_offset: null }));
  assert.equal(result.points.length, 1);
  assert.equal(result.truncated, false);
  const empty = await lookupDocumentReferences(validate({ query: 'wonen' }), () => { throw new Error('must not request'); });
  assert.equal(empty.attempted, false);
  await assert.rejects(lookupDocumentReferences(config, async () => ({ points: [], next_page_offset: 1 })), /dezelfde pagina/);
  await assert.rejects(lookupDocumentReferences(config, async () => ({})), /Ongeldig/);
});

test('model-visible dates describe metadata semantics and shared Compose scope reaches both runners', () => {
  const toolWorkflow = { nodes: [{ name: 'openbesluitvorming_search_tool', parameters: {} }] };
  applySearchToolInputs(toolWorkflow);
  assert.match(toolWorkflow.nodes[0].parameters.description, /briefdatum.*behandeldatum/s);
  for (const f of searchFields.filter(f => ['date_start', 'date_end'].includes(f.name))) assert.match(f.description, /documenttitel is geen gekozen zoekperiode/);
  const compose = fs.readFileSync(path.join(__dirname, '../../docker-compose.yml'), 'utf8');
  assert.equal((compose.match(/OBV_SEARCH_COLLECTION: \$\{OBV_STATS_COLLECTION:-limburg_full_20261111\}/g) || []).length, 2);
  assert.equal((compose.match(/OBV_SEARCH_SOURCE_KEY: \$\{OBV_STATS_SOURCE_KEY:-provincie_limburg\}/g) || []).length, 2);
  const runner = require('../../n8n/task-runners.json')['task-runners'][0];
  for (const field of ['OBV_SEARCH_COLLECTION', 'OBV_SEARCH_SOURCE_KEY']) assert.ok(runner['allowed-env'].includes(field));
});

test('real Qdrant title index finds GS DOC-00798827 and honors metadata/source filters', { skip: !process.env.OBV_SEARCH_TEST_QDRANT_URL }, async () => {
  const base = process.env.OBV_SEARCH_TEST_QDRANT_URL.replace(/\/$/, '');
  const collection = 'obv_document_lookup_regression_' + process.pid + '_' + Date.now();
  async function api(route, method, body) {
    const r = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', ...(process.env.OBV_QDRANT_API_KEY ? { 'api-key': process.env.OBV_QDRANT_API_KEY } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
    const data = await r.json();
    assert.ok(r.ok, JSON.stringify(data));
    return data.result;
  }
  try {
    await api('/collections/' + collection, 'PUT', { vectors: { size: 3072, distance: 'Cosine' } });
    for (const [field_name, field_schema] of [['title', 'text'], ['source_key', 'keyword'], ['date', 'datetime']]) {
      await api('/collections/' + collection + '/index?wait=true', 'PUT', { field_name, field_schema });
    }
    const payloads = [target.payload, { ...target.payload, source_key: 'other', source_id: 'other' },
      { ...target.payload, title: title.replace('00798827', '007988270'), source_id: 'wrong_number' }];
    await api('/collections/' + collection + '/points?wait=true', 'PUT', { points: payloads.map((payload, i) => ({ id: i + 1, vector: Array(3072).fill(0.1), payload })) });
    for (const [dates, expected] of [[{}, 1], [{ date_start: '2025-08-05', date_end: '2025-08-05' }, 0], [{ date_start: '2025-08-12', date_end: '2025-08-12' }, 1]]) {
      const config = validate({ query: title, ...dates }, { OBV_SEARCH_COLLECTION: collection, OBV_SEARCH_SOURCE_KEY: 'provincie_limburg', OBV_CANONICAL_DATE_FIELD: 'date' });
      const result = await lookupDocumentReferences(config, (route, body) => api(route, 'POST', body));
      assert.equal(result.points.length, expected);
      if (expected) assert.equal(result.points[0].payload.source_id, target.payload.source_id);
    }
  } finally {
    await api('/collections/' + collection, 'DELETE');
  }
});
