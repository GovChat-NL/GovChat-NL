'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync, spawnSync } = require('node:child_process');
const { safeEvent, attemptEvent, failureReason, nextStart, inventory, acknowledged, apply } = require('../../scripts/topdesk-ingest-observability');
const workflow = JSON.parse(fs.readFileSync(require('node:path').resolve(__dirname,
  '../../agents/n8n/workflows/topdesk-knowledge-items-ingest.json'), 'utf8'));
const node = name => workflow.nodes.find(n => n.name === name);
const cfg = { pageSize: 2, maxPages: 3, visibleOnly: true, includeAttachments: true };
const row = id => ({ id, title: 'SYNTHETIC TEXT MUST NOT BE JOURNALED', visibility: { sspVisibility: 'VISIBLE' } });
const page = (body, start = 0, more = Array.isArray(body) && body.length >= cfg.pageSize) => ({ json: {
  statusCode: more ? 206 : 200,
  body: Array.isArray(body) ? { item: body, ...(more ? {
    next: '/services/knowledge-base-v1/knowledgeItems?start=' + (start + body.length),
  } : {}) } : body,
} });
const list = body => ({ json: { statusCode: 200, body } });
const events = items => items.filter(i => i.json._topdeskEvent).map(i => i.json._topdeskEvent);
const records = items => items.filter(i => !i.json._topdeskEvent);

// Synthetic contract model only, NOT a substitute for the parent's SQL/auth tests.
class Journal {
  constructor(saved = '[]') { this.entries = new Map(JSON.parse(saved)); }
  observe(event) {
    const previous = this.entries.get(event.event_key);
    if (previous && JSON.stringify(previous) !== JSON.stringify(event)) throw new Error('conflicting event');
    this.entries.set(event.event_key, event);
    return { accepted: true };
  }
  saved() { return JSON.stringify([...this.entries]); }
  summary() {
    const all = [...this.entries.values()];
    const count = (stage, outcome) => all.filter(e => e.stage === stage && e.outcome === outcome).length;
    const ai = all.find(e => e.stage === 'article_inventory');
    const attachments = all.filter(e => e.stage === 'attachment_inventory');
    const articleWrites = count('article_write', 'acknowledged');
    const attachmentWrites = count('attachment_write', 'acknowledged');
    const failures = all.filter(e => e.outcome === 'failed').length;
    const articleComplete = ai?.outcome === 'complete' && ai.counts.enumerated === articleWrites &&
      !all.some(e => e.stage.startsWith('article_') && e.outcome === 'failed');
    const disabled = attachments.some(e => e.outcome === 'disabled');
    const attachmentComplete = ai?.outcome === 'complete' && attachments.length === ai.counts.enumerated &&
      attachments.every(e => e.outcome === 'complete') &&
      attachments.reduce((n, e) => n + e.counts.enumerated, 0) === attachmentWrites &&
      !all.some(e => e.stage.startsWith('attachment_') && e.outcome === 'failed');
    return { articleWrites, attachmentWrites, failures, articleCoverage: articleComplete ? 'complete' : 'unknown',
      attachmentCoverage: disabled ? 'disabled' : attachmentComplete ? 'complete' : 'unknown',
      complete: Boolean(articleComplete && (disabled || attachmentComplete) && !failures) };
  }
}

// Executes the actual emitted Code-node body with synthetic n8n lookup bindings.
function runCode(name, input, sources = {}, current = 0) {
  const lookup = target => ({ first: () => sources[target][0], all: () => sources[target],
    itemMatching: index => sources[target][index], get item() { return sources[target][current]; } });
  return new Function('$input', '$json', '$', 'require', '$execution', '$runIndex', node(name).parameters.jsCode)(
    { all: () => input, first: () => input[0] }, input[current]?.json, lookup, require, { id: 'synthetic-run' }, 0);
}

const start = stage => ({ json: { _topdeskAttempt: { stage, task_key: 'a'.repeat(64), attempt_key: 'b'.repeat(64) } } });

test('logical task starts and terminals are hashed, paired and isolated from evidence delivery', () => {
  const input = [{ json: row('a') }, { json: row('b') }];
  const began = runCode('Begin TOPdesk article_write', input);
  assert.deepEqual(began.map(i => i.pairedItem), [{ item: 0 }, { item: 1 }]);
  assert.ok(began.every(i => i.json.event.version === 2 && i.json.event.outcome === 'started'));
  assert.notEqual(began[0].json.event.task_key, began[1].json.event.task_key);
  assert.notEqual(began[0].json.event.attempt_key, began[1].json.event.attempt_key);
  const event = attemptEvent(began[0].json._topdeskAttempt, 'failed', 'http_server');
  assert.deepEqual(event, attemptEvent(began[0].json._topdeskAttempt, 'failed', 'http_server'));
  assert.doesNotMatch(JSON.stringify(event), /SYNTHETIC|synthetic-run/);
  for (const stage of ['collection', 'article_inventory', 'attachment_inventory', 'article_write', 'attachment_write']) {
    const name = 'Begin TOPdesk ' + stage;
    assert.equal(workflow.connections[name + ' journal'].main[0][0].node, name + ' resume');
    assert.equal(node(name + ' journal').retryOnFail, true);
  }
});

test('safe reasons use HTTP metadata or stage fallback, never raw error messages', () => {
  assert.equal(failureReason({ statusCode: 429 }, 'article_inventory'), 'rate_limited');
  assert.equal(failureReason({ statusCode: 503 }, 'article_inventory'), 'http_server');
  assert.equal(failureReason({ statusCode: 403 }, 'article_inventory'), 'http_client');
  assert.equal(failureReason({ error: 'SECRET timeout 503' }, 'article_embedding'), 'embedding_failed');
  assert.equal(events(inventory([page({ unexpected: [] })], cfg))[0].reason, 'invalid_response');
  assert.equal(events(inventory([page([{}])], cfg))[0].reason, 'missing_identity');
  const pending = start('article_write');
  const result = runCode('Safe failure: 5a. Embed article', [{ json: { statusCode: 503, error: 'SECRET' } }],
    { 'Begin TOPdesk article_write': [pending] });
  assert.equal(events(result).length, 2);
  assert.equal(events(result)[1].outcome, 'failed');
  assert.equal(events(result)[1].reason, 'http_server');
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
});

test('different processing attempts retain different failure reasons without key conflicts', () => {
  const first = start('article_write'), second = start('article_write');
  second.json._topdeskAttempt.attempt_key = 'c'.repeat(64);
  const failed = (source, status) => events(runCode('Safe failure: 5a. Embed article', [{ json: { statusCode: status } }],
    { 'Begin TOPdesk article_write': [source] }));
  const a = failed(first, 429), b = failed(second, 503);
  assert.notEqual(a[0].event_key, b[0].event_key);
  assert.notEqual(a[1].event_key, b[1].event_key);
  assert.equal(a[0].reason, 'rate_limited');
  assert.equal(b[0].reason, 'http_server');
  assert.equal(a[1].task_key, b[1].task_key);
});

test('admin numeric allowlist retains v2 counts and enum reasons but not hashes', () => {
  const { sanitizeJob } = require('../../services/admin-overlay/admin/lib/ingest-history');
  const session = sanitizeJob({ source: 'topdesk', session: { evidence: 'persisted_topdesk_events', schema_version: 2,
    status: 'running', attempts: 3, failed_attempts: 1, retries: 1, failed_tasks: 1, completed_attempts: 1, unfinished_attempts: 1,
    reason_counts: { http_server: 1, SECRET: 5 }, task_key: 'SECRET' } }).session;
  assert.equal(session.attempts, 3);
  assert.equal(session.failed_tasks, 1);
  assert.equal(session.reason_counts.http_server, 1);
  assert.doesNotMatch(JSON.stringify(session), /SECRET/);
  assert.equal(sanitizeJob({ source: 'topdesk', session: { evidence: 'persisted_topdesk_events', schema_version: 1,
    attempts: 99 } }).session.attempts, null);
});

test('empty input emits unknown coverage evidence, not a full successful corpus', () => {
  const output = inventory([page([])], cfg);
  assert.equal(records(output).length, 0);
  assert.equal(events(output)[0].outcome, 'unknown');
  const journal = new Journal(); events(output).forEach(e => journal.observe(e));
  assert.equal(journal.summary().complete, false);
  assert.equal(journal.summary().articleCoverage, 'unknown');
  assert.equal(events(inventory([], cfg))[0].outcome, 'failed');
});

test('advancing multi-page article inventory is bounded and linked to source page', () => {
  const output = inventory([page([row('synthetic-a'), row('synthetic-b')]), page([row('synthetic-c')])], cfg);
  assert.equal(events(output)[0].counts.enumerated, 3);
  assert.equal(events(output)[0].counts.pages, 2);
  assert.deepEqual(records(output).map(i => i.json.id), ['synthetic-a', 'synthetic-b', 'synthetic-c']);
  assert.deepEqual(records(output).map(i => i.pairedItem), [{ item: 0 }, { item: 0 }, { item: 1 }]);
  const bounded = inventory([page([row('a'), row('b')]), page([row('c'), row('d')], 2), page([row('e'), row('f')], 4)], cfg);
  assert.equal(events(bounded)[0].outcome, 'failed');
  assert.equal(events(bounded)[0].reason, 'pagination_bound');
  assert.equal(records(bounded).length, 0);
});

test('raw repetition fails before deduplication, filtering or terminal-page admission', () => {
  const first = [row('a'), row('b'), row('c')];
  for (const next of [first, [first[2], first[1], first[0]], [first[0]],
    [first[2], first[0]], [first[0], row('d')]]) {
    for (const visibleOnly of [true, false]) {
      const pages = [page(first.map(r => ({ ...r, visibility: { sspVisibility: 'INVISIBLE' } }))), page(next)];
      const output = inventory(pages, { ...cfg, pageSize: 3, visibleOnly });
      assert.equal(events(output)[0].outcome, 'failed');
      assert.equal(events(output)[0].coverage, 'unknown');
      assert.equal(events(output)[0].reason, 'invalid_response');
      assert.equal(records(output).length, 0);
    }
  }
  const duplicate = inventory([page([row('a'), row('a')]), page([])], cfg);
  assert.equal(events(duplicate)[0].reason, 'invalid_response');
  assert.equal(records(duplicate).length, 0);
  const valid = inventory([page(first), page([])], { ...cfg, pageSize: 3 });
  assert.equal(events(valid)[0].outcome, 'complete');
  assert.equal(records(valid).length, 3);
  const filtered = inventory([page(first.map(r => ({ ...r, visibility: { sspVisibility: 'INVISIBLE' } }))),
    page([row('d')])], { ...cfg, pageSize: 3 });
  assert.equal(events(filtered)[0].outcome, 'complete');
  assert.deepEqual(records(filtered).map(i => i.json.id), ['d']);
});

test('emitted native-envelope normalizers reject repeated inventories with zero record admission', () => {
  for (const attachment of [false, true]) {
    const stage = attachment ? 'attachment_inventory' : 'article_inventory';
    const name = attachment ? '5b. Normalize attachments' : '3. Normalize knowledge items';
    const inputs = [page({ item: [row('a'), row('b')] }), page({ item: [row('a')] })];
    const output = runCode(name, inputs, {
      '1. Configuration (edit after import)': [{ json: cfg }],
      ['Begin TOPdesk ' + stage]: inputs.map(() => start(stage)),
      'Attachments enabled?': inputs.map(() => ({ json: row('parent') }))
    });
    assert.equal(records(output).length, 0);
    assert.ok(events(output).every(e => e.outcome === 'failed' && e.reason === 'invalid_response'));
    assert.doesNotMatch(JSON.stringify(events(output)), /SYNTHETIC|parent/);
    assert.throws(() => runCode('Reject failed TOPdesk evidence', events(output).map(event => ({ json: { event } }))), /stage failed/);
  }
});

test('pagination HTTP failures, malformed bodies, missing IDs and oversized pages are not empty success', () => {
  for (const bad of [{ json: { statusCode: 503, body: { text: 'SYNTHETIC RAW ERROR' } } },
    { json: { error: 'SYNTHETIC TRANSPORT ERROR' } }, page({ unexpected: [] }), page([{}]),
    page([row('a'), row('b'), row('c')])]) {
    const output = inventory([page([row('a'), row('b')]), bad], cfg);
    assert.equal(events(output)[0].outcome, 'failed');
    assert.equal(events(output)[0].coverage, 'unknown');
    assert.equal(records(output).length, 0);
    assert.doesNotMatch(JSON.stringify(events(output)), /SYNTHETIC|unexpected|synthetic-a/);
  }
});

test('non-paginated attachment arrays retain parent pairing and explicit empty enumeration', () => {
  const a = { ...row('synthetic-parent-a'), _govchat: cfg };
  const b = { ...row('synthetic-parent-b'), _govchat: cfg };
  const output = inventory([list([{ id: 'file-a' }, { id: 'file-b' }]), list([])],
    cfg, true, i => i === 0 ? a : b);
  assert.equal(events(output).length, 2);
  assert.deepEqual(events(output).map(e => e.counts.enumerated), [2, 0]);
  assert.ok(events(output).every(e => e.outcome === 'complete'));
  assert.ok(records(output).every(i => i.json.knowledgeItemId === a.id));
  assert.throws(() => inventory([list([])], cfg, true), /parent linkage/);
  const shared = inventory([list([{ id: 'same-file' }]), list([{ id: 'same-file' }])], cfg, true, i => i ? b : a);
  assert.ok(events(shared).every(e => e.outcome === 'complete'));
  assert.equal(records(shared).length, 2);
  const repeated = inventory([list([{ id: 'file-a' }, { id: 'file-b' }]), list([{ id: 'file-b' }])], cfg, true, () => a);
  assert.equal(events(repeated)[0].reason, 'invalid_response');
  assert.equal(records(repeated).length, 0);
});

test('acknowledged article evidence survives later attachment failure and synthetic journal restart', () => {
  const journal = new Journal();
  events(inventory([page([row('synthetic-parent')])], cfg)).forEach(e => journal.observe(e));
  journal.observe(safeEvent('article_write', 'acknowledged', 'synthetic-parent'));
  const parent = { ...row('synthetic-parent'), _govchat: cfg };
  events(inventory([list([{ id: 'synthetic-file' }])], cfg, true, () => parent)).forEach(e => journal.observe(e));
  journal.observe(safeEvent('attachment_download', 'failed', ['synthetic-parent', 'synthetic-file'], { coverage: 'unknown' }));
  const restored = new Journal(journal.saved());
  assert.deepEqual(restored.summary(), { articleWrites: 1, attachmentWrites: 0, failures: 1,
    articleCoverage: 'complete', attachmentCoverage: 'unknown', complete: false });
  assert.doesNotMatch(journal.saved(), /synthetic-parent|synthetic-file|SYNTHETIC TEXT/);
});

test('duplicates do not inflate acknowledged article or attachment counts', () => {
  const journal = new Journal();
  const article = safeEvent('article_write', 'acknowledged', 'synthetic-parent');
  const attachment = safeEvent('attachment_write', 'acknowledged', 'synthetic-parent:synthetic-file');
  for (let i = 0; i < 3; i++) { journal.observe(article); journal.observe(attachment); }
  assert.equal(journal.summary().articleWrites, 1);
  assert.equal(journal.summary().attachmentWrites, 1);
  assert.match(article.event_key, /^[a-f0-9]{64}$/);
  assert.notEqual(article.event_key, safeEvent('article_write', 'failed', 'synthetic-parent').event_key);
  assert.throws(() => journal.observe({ ...article, outcome: 'failed' }), /conflicting/);
});

test('partially written attachments never imply full attachment coverage', () => {
  const journal = new Journal();
  events(inventory([page([row('synthetic-parent')])], cfg)).forEach(e => journal.observe(e));
  journal.observe(safeEvent('article_write', 'acknowledged', 'synthetic-parent'));
  const parent = { ...row('synthetic-parent'), _govchat: cfg };
  events(inventory([list([{ id: 'synthetic-file-a' }, { id: 'synthetic-file-b' }])], cfg,
    true, () => parent)).forEach(e => journal.observe(e));
  journal.observe(safeEvent('attachment_write', 'acknowledged', 'synthetic-parent:synthetic-file-a'));
  journal.observe(safeEvent('attachment_write', 'failed', 'synthetic-parent:synthetic-file-b', { coverage: 'unknown' }));
  assert.equal(new Journal(journal.saved()).summary().attachmentWrites, 1);
  assert.equal(journal.summary().attachmentCoverage, 'unknown');
  assert.equal(journal.summary().complete, false);
});

test('successful scoped coverage distinguishes empty known attachments from disabled attachments', () => {
  for (const enabled of [true, false]) {
    const journal = new Journal();
    events(inventory([page([row('synthetic-parent')])], cfg)).forEach(e => journal.observe(e));
    journal.observe(safeEvent('article_write', 'acknowledged', 'synthetic-parent'));
    if (enabled) {
      const parent = { ...row('synthetic-parent'), _govchat: cfg };
      events(inventory([list([])], cfg, true, () => parent)).forEach(e => journal.observe(e));
    } else journal.observe(safeEvent('attachment_inventory', 'disabled', 'session', { coverage: 'disabled' }));
    assert.equal(journal.summary().complete, true);
    assert.equal(journal.summary().articleCoverage, 'complete');
    assert.equal(journal.summary().attachmentCoverage, enabled ? 'complete' : 'disabled');
  }
});

test('only Qdrant wait=true completed results are acknowledged', () => {
  assert.equal(acknowledged({ status: 'ok', result: { status: 'completed' } }), true);
  for (const response of [{ status: 'ok', result: { status: 'acknowledged' } }, { status: 'ok' },
    { error: 'synthetic' }, { status: 'error', result: { status: 'completed' } }, { result: { status: 'completed' } },
    { statusCode: 503, body: { status: 'ok', result: { status: 'completed' } } }])
    assert.equal(acknowledged(response), false);
});

test('actual emitted inventory, acknowledgement and failure snippets are safe', () => {
  const source = { json: { payload: { source_id: 'synthetic-id', content: 'SYNTHETIC PRIVATE CONTENT' } } };
  const result = runCode('Acknowledge TOPdesk article writes', [{ json: { status: 'ok', result: { status: 'completed' } } }],
    { '4a. Prepare article text': [source], 'Begin TOPdesk article_write': [start('article_write')] });
  assert.equal(events(result)[0].outcome, 'acknowledged');
  assert.doesNotMatch(JSON.stringify(result), /synthetic-id|PRIVATE CONTENT/);
  const failure = runCode('Safe failure: 4b. List attachments', [{ json: { error: 'SYNTHETIC PASSWORD' } }],
    { 'Attachments enabled?': [{ json: row('synthetic-parent') }] });
  assert.equal(events(failure)[0].stage, 'attachment_inventory');
  assert.doesNotMatch(JSON.stringify(failure), /PASSWORD|synthetic-parent/);
  const normalized = runCode('3. Normalize knowledge items', [page([])],
    { '1. Configuration (edit after import)': [{ json: cfg }], 'Begin TOPdesk article_inventory': [start('article_inventory')] });
  assert.equal(events(normalized)[0].coverage, 'unknown');
  assert.throws(() => runCode('8b. Prepare attachment text', [{ json: { data: '' } }],
    { '5b. Normalize attachments': [{ json: { id: 'synthetic-file', knowledgeItem: row('synthetic-parent'), _govchat: cfg } }] }), /no text/);
});

test('safe acknowledgement gate and failed evidence are fail-closed', () => {
  const event = safeEvent('article_write', 'failed', 'synthetic');
  assert.throws(() => runCode('Reject failed TOPdesk evidence', [{ json: { event } }]), /stage failed/);
  assert.throws(() => runCode('Check TOPdesk evidence acknowledgement', [{ json: {} }]), /not durably acknowledged/);
  const input = [{ json: { event: safeEvent('article_write', 'acknowledged', 'synthetic') } }];
  assert.deepEqual(runCode('Check TOPdesk evidence acknowledgement', [{ json: { accepted: true } }],
    { 'Owner-bound evidence?': input }).json, input[0].json);
});

test('actual configuration keeps manual defaults and requires a complete bounded nightly context', () => {
  const manual = runCode('1. Configuration (edit after import)', [{ json: {} }])[0].json;
  assert.equal(manual.pageSize, 500);
  assert.equal(manual.maxPages, 100);
  assert.equal(manual.rootKnowledgeItemNumber, 'KI 0975');
  assert.equal(manual.includeAttachments, true);
  assert.equal(manual.nightlyDay, null);
  const nightly = runCode('1. Configuration (edit after import)', [{ json: {
    nightly_day: '2026-12-03', nightly_owner: 'synthetic-owner', include_attachments: false } }])[0].json;
  assert.equal(nightly.includeAttachments, false);
  assert.equal(nightly.nightlyOwner, 'synthetic-owner');
  for (const input of [{ nightly_day: '2026-12-03' }, { nightly_owner: 'synthetic-owner' },
    { nightly_day: 'not-a-day', nightly_owner: 'synthetic-owner' },
    { nightly_day: '2026-12-03', nightly_owner: 'x'.repeat(129) }])
    assert.throws(() => runCode('1. Configuration (edit after import)', [{ json: input }]), /context/);
});

test('template preserves IDs, credentials and existing settings; every failure branch is explicit', () => {
  const original = JSON.parse(JSON.stringify(workflow));
  assert.equal(workflow.id, original.id);
  assert.deepEqual(workflow.settings, original.settings);
  assert.equal(workflow.active, false);
  for (const old of original.nodes) {
    assert.equal(node(old.name).id, old.id);
    assert.deepEqual(node(old.name).credentials, old.credentials);
  }
  assert.deepEqual(apply(original), workflow);
  assert.deepEqual(apply(workflow), workflow);
  const configured = JSON.parse(JSON.stringify(original));
  configured.id = 'synthetic-existing-workflow';
  configured.settings = { ...configured.settings, saveDataSuccessExecution: 'none' };
  for (const n of configured.nodes) {
    if (n.credentials) n.credentials = { httpBasicAuth: { id: 'synthetic-existing-credential', name: 'Fixture binding' } };
  }
  const updated = apply(configured);
  assert.equal(updated.id, configured.id);
  assert.deepEqual(updated.settings, configured.settings);
  for (const n of configured.nodes) {
    const result = updated.nodes.find(result => result.name === n.name);
    assert.equal(result.id, n.id);
    assert.deepEqual(result.credentials, n.credentials);
  }
  for (const n of workflow.nodes) {
    if (n.onError === 'continueErrorOutput')
      assert.match(workflow.connections[n.name].main[1][0].node, /^Safe failure:/);
    if (n.parameters.jsCode) assert.doesNotThrow(() => new Function('$input', '$json', '$', 'require', n.parameters.jsCode));
  }
  for (const name of ['2. Fetch child knowledge items', '4b. List attachments']) {
    const options = node(name).parameters.options;
    assert.equal(options.response.response.fullResponse, true);
    if (name === '4b. List attachments') {
      assert.equal(options.pagination, undefined);
      assert.equal(node(name).parameters.queryParameters, undefined);
      continue;
    }
    assert.equal(options.pagination.pagination.limitPagesFetched, true);
    assert.match(options.pagination.pagination.maxRequests, /maxPages/);
    assert.equal(options.pagination.pagination.parameters.parameters[0].name, 'start');
    assert.equal(options.pagination.pagination.parameters.parameters[0].type, 'qs');
    const predicate = options.pagination.pagination.completeExpression.slice(3, -2);
    const evaluate = response => new Function('$response', '$', 'return (' + predicate + ');')(response,
      () => ({ first: () => ({ json: cfg }) }));
    assert.equal(evaluate(page([row('a'), row('b')]).json), false);
    assert.equal(evaluate(page([]).json), true);
    assert.equal(evaluate({ statusCode: 503, body: {} }), true);
    assert.equal(evaluate({ statusCode: 200, body: { unknown: [] } }), true);
  }
  assert.equal(node('Observe TOPdesk evidence').retryOnFail, true);
  for (const n of workflow.nodes.filter(n => n.onError === 'continueErrorOutput')) assert.equal(n.retryOnFail, false);
  assert.match(node('Observe TOPdesk evidence').parameters.jsonBody, /event:\$json.event/);
  assert.doesNotMatch(node('Observe TOPdesk evidence').parameters.jsonBody, /payload|source_id|error|content/);
  for (const normalizer of ['3. Normalize knowledge items', '5b. Normalize attachments'])
    assert.equal(workflow.connections[normalizer].main[0][0].node, 'Select TOPdesk evidence');
});

test('official continuation contract rejects wrong offsets, scope and malformed envelopes', () => {
  const base = { ...cfg, topdeskBaseUrl: 'https://example.test', rootQuery: 'parent.id==fixture', fields: 'content' };
  const body = { item: [row('a'), row('b')], next: '/services/knowledge-base-v1/knowledgeItems?start=2&page_size=2' };
  assert.equal(nextStart(body, base, 0, 2), 2);
  assert.equal(nextStart({ item: [] }, base, 2, 0), null);
  for (const next of ['https://other.invalid/services/knowledge-base-v1/knowledgeItems?start=2',
    '/services/knowledge-base-v1/knowledgeItems?start=0',
    '/services/knowledge-base-v1/knowledgeItems?start=2&start=3',
    '/services/knowledge-base-v1/knowledgeItems?start=2&query=other',
    '/services/knowledge-base-v1/knowledgeItems?start=2&page_size=100']) {
    assert.throws(() => nextStart({ ...body, next }, base, 0, 2));
  }
  const failed = inventory([{ json: { statusCode: 206, body: { item: [row('a')], next: 'invalid-continuation' } } }], cfg);
  assert.equal(events(failed)[0].outcome, 'failed');
  assert.equal(records(failed).length, 0);
  const fullFinal = inventory([page([row('a'), row('b')], 0, false)], cfg);
  assert.equal(events(fullFinal)[0].outcome, 'complete');
  const final206 = inventory([{ json: { statusCode: 206, body: { item: [row('a')] } } }], cfg);
  assert.equal(events(final206)[0].outcome, 'complete');
});

test('explicit bounded subset admits verified pages without claiming complete coverage or accepting faults', () => {
  const options = { ...cfg, maxPages: 2, allowPartialInventory: true };
  const input = [page([row('a'), row('b')]), page([row('c'), row('d')], 2)];
  const partial = inventory(input, options);
  assert.equal(events(partial)[0].outcome, 'unknown');
  assert.equal(events(partial)[0].coverage, 'unknown');
  assert.equal(records(partial).length, 4);
  assert.equal(records(inventory(input, { ...options, allowPartialInventory: false })).length, 0);
  const repeated = inventory([input[0], input[0]], options);
  assert.equal(events(repeated)[0].outcome, 'failed');
  assert.equal(records(repeated).length, 0);
});

test('nightly wrapper uses the exact owner-bound contract and retains compact terminal branches',
  { skip: spawnSync('python3', ['--version']).status !== 0 }, () => {
  const generated = JSON.parse(execFileSync('python3', ['services/openbesluitvorming-nightly/build_workflows.py'], { encoding: 'utf8' }));
  const topdesk = generated.find(w => w.id === 'govchat-nightly-topdesk');
  const n = name => topdesk.nodes.find(item => item.name === name);
  assert.equal(topdesk.active, false);
  assert.match(n('Start TOPdesk session').parameters.url, /\/start\/topdesk$/);
  assert.match(n('Start TOPdesk session').parameters.jsonBody, /day:.*owner:/);
  assert.equal(topdesk.connections['Only new claim'].main[0][0].node, 'Start TOPdesk session');
  assert.equal(topdesk.connections['Require TOPdesk session acknowledgement'].main[0][0].node, 'Run existing TOPdesk ingest');
  assert.equal(n('Run existing TOPdesk ingest').parameters.workflowId.value, workflow.id);
  assert.deepEqual(Object.keys(n('Run existing TOPdesk ingest').parameters.workflowInputs.value), ['nightly_day', 'nightly_owner']);
  assert.match(n('Require complete TOPdesk finish').parameters.jsCode, /finished!==true.*status!=='success'/);
  for (const status of ['success', 'error'])
    assert.equal(n('Compact TOPdesk ' + status).parameters.jsCode, 'return [{json:{status:"' + status + '"}}];');
  assert.equal(topdesk.settings.saveDataSuccessExecution, 'none');
});
