'use strict';

// Public, offline template builder. Keep the actual Code-node functions testable.
const fs = require('node:fs');
const path = require('node:path');

function safeEvent(stage, outcome, identity, extra = {}) {
  const event_key = require('crypto').createHash('sha256')
    .update(JSON.stringify(['topdesk-v1', stage, outcome, identity])).digest('hex');
  return { version: 1, stage, outcome, event_key, ...extra };
}

function attemptEvent(start, outcome, reason) {
  const { stage, task_key, attempt_key } = start;
  const event_key = require('crypto').createHash('sha256')
    .update(JSON.stringify(['topdesk-v2', attempt_key, outcome])).digest('hex');
  return { version: 2, stage, outcome, task_key, attempt_key, event_key,
    ...(outcome === 'failed' ? { reason } : {}) };
}

function failureReason(response, stage) {
  // Only numeric HTTP metadata is classified; error strings/bodies are never parsed.
  const status = response?.statusCode ?? response?.error?.statusCode ?? response?.error?.httpCode;
  if (Number(status) === 429) return 'rate_limited';
  if (Number(status) >= 500 && Number(status) <= 599) return 'http_server';
  if (Number(status) >= 400 && Number(status) <= 499) return 'http_client';
  return stage === 'collection' ? 'collection_failed' : stage.endsWith('_inventory') ? 'inventory_failed' :
    stage.endsWith('_embedding') ? 'embedding_failed' : stage.endsWith('_download') ? 'download_failed' :
    stage.endsWith('_extract') ? 'extraction_failed' : 'write_failed';
}

function pageRows(body, attachment = false) {
  if (Array.isArray(body)) return body;
  for (const key of attachment ? ['item', 'items', 'attachments', 'result'] : ['item', 'items', 'result']) {
    if (Array.isArray(body?.[key])) return body[key];
  }
  throw new Error('TOPdesk inventory response shape is unsupported');
}

function nextStart(body, cfg, currentStart, rowCount) {
  if (!body || Array.isArray(body) || !Array.isArray(body.item)) {
    throw new Error('TOPdesk knowledge collection envelope is invalid');
  }
  if (body.next === undefined || body.next === null) return null;
  if (typeof body.next !== 'string' || body.next.length > 16384 || body.next.includes('#')) {
    throw new Error('TOPdesk knowledge continuation is invalid');
  }
  const path = '/services/knowledge-base-v1/knowledgeItems';
  const origin = String(cfg.topdeskBaseUrl || '').replace(/\/$/, '');
  const relative = body.next.startsWith(path + '?') ? body.next :
    origin && body.next.startsWith(origin + path + '?') ? body.next.slice(origin.length) : null;
  if (!relative) throw new Error('TOPdesk knowledge continuation changes source');
  const parameters = new Map();
  for (const pair of relative.slice(path.length + 1).split('&')) {
    const separator = pair.indexOf('=');
    if (separator < 1) throw new Error('TOPdesk knowledge continuation query is invalid');
    const name = decodeURIComponent(pair.slice(0, separator).replace(/\+/g, ' '));
    const value = decodeURIComponent(pair.slice(separator + 1).replace(/\+/g, ' '));
    if (parameters.has(name) || !['start', 'page_size', 'query', 'fields', 'language'].includes(name)) {
      throw new Error('TOPdesk knowledge continuation query is invalid');
    }
    parameters.set(name, value);
  }
  const start = parameters.get('start');
  if (!/^\d{1,9}$/.test(start || '') || !rowCount || Number(start) !== currentStart + rowCount) {
    throw new Error('TOPdesk knowledge continuation does not advance');
  }
  if (parameters.has('page_size') && parameters.get('page_size') !== String(cfg.pageSize)) {
    throw new Error('TOPdesk knowledge continuation changes page size');
  }
  for (const [name, value] of [['query', cfg.rootQuery], ['fields', cfg.fields], ['language', cfg.language]]) {
    if (parameters.has(name) && parameters.get(name) !== value) {
      throw new Error('TOPdesk knowledge continuation changes scope');
    }
  }
  return Number(start);
}

function inventory(inputs, cfg, attachment = false, parentFor = () => null) {
  const groups = new Map();
  for (let index = 0; index < inputs.length; index++) {
    const parent = attachment ? parentFor(index) : null;
    if (attachment && !parent?.id) throw new Error('TOPdesk attachment parent linkage is missing');
    const key = attachment ? String(parent.id) : 'session';
    if (!groups.has(key)) groups.set(key, { parent, firstIndex: index, pages: [], rawIds: new Set(), records: new Map(), failed: false, reason: null, start: 0, terminated: false });
    const group = groups.get(key);
    const response = inputs[index].json;
    try {
      if (response?.error || Number(response?.statusCode) < 200 || Number(response?.statusCode) >= 300) {
        group.reason = failureReason(response, attachment ? 'attachment_inventory' : 'article_inventory');
        throw new Error('TOPdesk inventory request failed');
      }
      // fullResponse is mandatory: otherwise n8n can split a page into individual items.
      if (!Number.isInteger(response?.statusCode)) throw new Error('TOPdesk inventory lacks HTTP evidence');
      const rows = pageRows(response.body, attachment);
      if (group.terminated) throw new Error('TOPdesk inventory continued after exhaustion');
      if (attachment) {
        // The knowledge-base attachment operation returns one complete array,
        // not the collection paging contract used for articles.
        if (response.statusCode !== 200 || !Array.isArray(response.body) ||
            rows.length > (cfg.maxAttachments || cfg.pageSize)) {
          throw new Error('TOPdesk attachment list exceeds its contract');
        }
        group.terminated = true;
      } else {
        if (rows.length > cfg.pageSize) throw new Error('TOPdesk page exceeds configured bound');
        const continuation = nextStart(response.body, cfg, group.start, rows.length);
        // The official operation defines the same envelope for 200 and 206.
        // Its optional next link, not the status or page length alone, decides
        // continuation after the complete envelope and scope checks pass.
        group.terminated = continuation === null;
        if (continuation !== null) group.start = continuation;
      }
      group.pages.push(rows.length);
      for (const row of rows) {
        if (!row || typeof row.id !== 'string' || !row.id) {
          group.reason = 'missing_identity';
          throw new Error('TOPdesk inventory record lacks identity');
        }
        // Check raw identities before filtering or deduplication: a repeated
        // page, reordered subset or overlap cannot prove inventory completion.
        // Keep the existing invalid_response reason and fail the whole group.
        if (group.rawIds.has(row.id)) throw new Error('TOPdesk inventory repeats a raw identity');
        group.rawIds.add(row.id);
      }
      for (const row of rows) {
        if (!attachment && cfg.visibleOnly && row.visibility?.sspVisibility !== 'VISIBLE') continue;
        if (!group.records.has(row.id)) group.records.set(row.id, { row, index });
      }
    } catch (_) { group.failed = true; group.reason ||= 'invalid_response'; }
  }
  if (!groups.size) groups.set('session', { parent: null, pages: [], records: new Map(), failed: true });
  const output = [];
  for (const [key, group] of groups) {
    const terminated = group.pages.length > 0 && group.terminated;
    const bounded = group.pages.length <= (attachment ? 1 : cfg.maxPages);
    const deliberateSubset = !attachment && cfg.allowPartialInventory === true && bounded &&
      !terminated && group.pages.length === cfg.maxPages && group.rawIds.size > 0;
    const failed = group.failed || (!terminated && !deliberateSubset) || !bounded;
    // Empty article input is not proof of corpus coverage. Empty attachment lists
    // ARE valid evidence for a known parent, after a bounded successful request.
    const known = !failed && terminated && (attachment || group.records.size > 0);
    output.push({ json: { _topdeskEvent: safeEvent(attachment ? 'attachment_inventory' : 'article_inventory',
      failed ? 'failed' : known ? 'complete' : 'unknown', key,
      { counts: { enumerated: group.records.size, pages: group.pages.length }, coverage: known ? 'complete' : 'unknown',
        ...(failed ? { reason: group.reason || (!terminated || !bounded ? 'pagination_bound' : 'inventory_failed') } : {}) }) }, pairedItem: { item: group.firstIndex || 0 } });
    if (failed) continue;
    for (const { row, index } of group.records.values()) {
      if (attachment) output.push({ json: { ...row, knowledgeItemId: group.parent.id,
        knowledgeItem: group.parent, _govchat: group.parent._govchat }, pairedItem: { item: index } });
      else output.push({ json: { ...row, _govchat: { ...cfg,
        visible: row.visibility?.sspVisibility === 'VISIBLE' } }, pairedItem: { item: index } });
    }
  }
  return output;
}

function acknowledged(response) {
  // wait=true must confirm completion, not merely acceptance or a transport 2xx.
  const body = response?.body ?? response;
  const httpOK = response?.statusCode === undefined || (response.statusCode >= 200 && response.statusCode < 300);
  return httpOK && !response?.error && body?.status === 'ok' && body?.result?.status === 'completed';
}

const code = body => [safeEvent, attemptEvent, failureReason].map(f => f.toString()).join('\n') + '\n' + body;
const inventoryCode = body => code([pageRows, nextStart, inventory].map(f => f.toString()).join('\n') + '\n' + body);

function apply(workflow) {
  const w = JSON.parse(JSON.stringify(workflow));
  const byName = name => w.nodes.find(n => n.name === name);
  // Idempotent: builders may be run repeatedly during public review.
  if (byName('Observe TOPdesk evidence')) return upgradeAttempts(w);
  const add = (name, type, parameters, x, y, extra = {}) => {
    w.nodes.push({ id: 'tdki-observe-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name, type: 'n8n-nodes-base.' + type, typeVersion: type === 'httpRequest' ? 4.2 : type === 'if' ? 2.2 : 2,
      parameters, position: [x, y], ...extra });
  };
  const connect = (from, to, port = 0) => {
    const ports = (w.connections[from] ||= { main: [] }).main;
    while (ports.length <= port) ports.push([]);
    ports[port].push({ node: to, type: 'main', index: 0 });
  };
  const condition = (value) => ({ conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 },
    conditions: [{ leftValue: value, rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} });
  const config = byName('1. Configuration (edit after import)');
  config.parameters.jsCode = config.parameters.jsCode.replace('pageSize:500,',
    "pageSize:500,maxPages:100,nightlyDay:input.nightly_day||null,nightlyOwner:input.nightly_owner||null,");
  config.parameters.jsCode = config.parameters.jsCode.replace('return [{json:', 'const output=[{json:') +
    "const cfg=output[0].json;if(!Number.isInteger(cfg.pageSize)||cfg.pageSize<1||cfg.pageSize>500||!Number.isInteger(cfg.maxPages)||cfg.maxPages<1||cfg.maxPages>100)throw new Error('TOPdesk pagination bounds are invalid');if(Boolean(cfg.nightlyDay)!==Boolean(cfg.nightlyOwner))throw new Error('TOPdesk nightly context must include both day and owner');if(cfg.nightlyDay&&(typeof cfg.nightlyDay!=='string'||!/^\\d{4}-\\d{2}-\\d{2}$/.test(cfg.nightlyDay)||typeof cfg.nightlyOwner!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/.test(cfg.nightlyOwner)))throw new Error('TOPdesk nightly context is invalid');return output;";
  byName('Run with parameters').parameters.workflowInputs.values.push({ name: 'nightly_day' }, { name: 'nightly_owner' });
  // Existing settings and credential references are preserved, never read secrets.
  w.description += ' Bounded inventories and owner-bound safe durable evidence; see public observability contract.';

  for (const name of ['2. Fetch child knowledge items', '4b. List attachments']) {
    const n = byName(name);
    const attachment = name === '4b. List attachments';
    n.parameters.sendQuery = true;
    n.parameters.queryParameters ||= { parameters: [] };
    n.parameters.options = { timeout: 60000,
      response: { response: { responseFormat: 'json', fullResponse: true, neverError: true } },
      pagination: { pagination: { paginationMode: 'updateAParameterInEachRequest',
        parameters: { parameters: [{ type: 'qs', name: 'start', value: "={{ $pageCount === 0 ? 0 : Number(new URL($response.body.next, $('1. Configuration (edit after import)').first().json.topdeskBaseUrl).searchParams.get('start')) }}" }] },
        paginationCompleteWhen: 'other',
        completeExpression: "={{ $response.statusCode < 200 || $response.statusCode >= 300 || !Array.isArray($response.body?.item) || $response.body.next === undefined || $response.body.next === null }}",
        limitPagesFetched: true, maxRequests: "={{ $('1. Configuration (edit after import)').first().json.maxPages }}", requestInterval: 0 } } };
    if (attachment) {
      delete n.parameters.options.pagination;
      delete n.parameters.sendQuery;
      delete n.parameters.queryParameters;
    }
    // Never silently translate a transport/enumeration failure into an empty list.
    n.onError = 'continueErrorOutput';
  }
  byName('3. Normalize knowledge items').parameters.jsCode = inventoryCode("return inventory($input.all(), $('1. Configuration (edit after import)').first().json);");
  byName('5b. Normalize attachments').parameters.jsCode = inventoryCode("return inventory($input.all(), $('1. Configuration (edit after import)').first().json, true, index => $('Attachments enabled?').itemMatching(index).json);");
  byName('8b. Prepare attachment text').parameters.jsCode = byName('8b. Prepare attachment text').parameters.jsCode
    .replace('const payload={', "if(!extracted)throw new Error('TOPdesk attachment extraction returned no text');const payload={");

  add('Select TOPdesk evidence', 'code', { jsCode: "return $input.all().flatMap((i,index) => i.json._topdeskEvent ? [{json:{event:i.json._topdeskEvent},pairedItem:{item:index}}] : []);" }, 2200, -700);
  add('Owner-bound evidence?', 'if', condition("={{ Boolean($('1. Configuration (edit after import)').first().json.nightlyDay && $('1. Configuration (edit after import)').first().json.nightlyOwner) }}"), 2440, -700);
  add('Observe TOPdesk evidence', 'httpRequest', { method: 'POST', url: 'http://nightly-sync:8091/observe/topdesk',
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', sendBody: true, specifyBody: 'json',
    jsonBody: "={{ JSON.stringify({day:$('1. Configuration (edit after import)').first().json.nightlyDay,owner:$('1. Configuration (edit after import)').first().json.nightlyOwner,event:$json.event}) }}",
    options: { timeout: 15000 } }, 2680, -700,
  { credentials: { httpHeaderAuth: { id: 'govchat-nightly-sync-auth', name: 'GovChat Nightly Sync Internal Auth' } },
    retryOnFail: true, maxTries: 3, waitBetweenTries: 1000 });
  add('Check TOPdesk evidence acknowledgement', 'code', { jsCode: "if($json.accepted!==true)throw new Error('TOPdesk evidence was not durably acknowledged');return {json:$('Owner-bound evidence?').item.json};", mode: 'runOnceForEachItem' }, 2920, -700);
  add('Reject failed TOPdesk evidence', 'code', { jsCode: "if($input.all().some(i=>i.json.event?.outcome==='failed'))throw new Error('TOPdesk ingest stage failed; durable safe evidence available for nightly runs');return $input.all();" }, 3160, -700);
  connect('Select TOPdesk evidence', 'Owner-bound evidence?');
  connect('Owner-bound evidence?', 'Observe TOPdesk evidence');
  connect('Owner-bound evidence?', 'Reject failed TOPdesk evidence', 1);
  connect('Observe TOPdesk evidence', 'Check TOPdesk evidence acknowledgement');
  connect('Check TOPdesk evidence acknowledgement', 'Reject failed TOPdesk evidence');

  for (const [normalizer, next, label] of [
    ['3. Normalize knowledge items', '4a. Prepare article text', 'article'],
    ['5b. Normalize attachments', '6b. Download attachment', 'attachment']]) {
    const select = 'Select TOPdesk ' + label + ' records';
    add(select, 'code', { jsCode: 'return $input.all().flatMap((i,index)=>i.json._topdeskEvent?[]:[{...i,pairedItem:{item:index}}]);' }, label === 'article' ? -100 : 400, 0);
    w.connections[normalizer] = { main: [] };
    // Evidence branch first: do not start writes with unacknowledged inventory.
    connect(normalizer, 'Select TOPdesk evidence');
    connect(normalizer, select);
    connect(select, next);
    if (label === 'article') connect(select, 'Attachments enabled?');
  }
  add('TOPdesk attachments disabled', 'code', { jsCode: code("return [{json:{_topdeskEvent:safeEvent('attachment_inventory','disabled','session',{coverage:'disabled'})}}];") }, 300, 400);
  connect('Attachments enabled?', 'TOPdesk attachments disabled', 1);
  connect('TOPdesk attachments disabled', 'Select TOPdesk evidence');

  const stages = [
    ['1b. Check Qdrant collection', 'collection', null],
    ['1c. Validate or create collection', 'collection', null],
    ['1d. Create Qdrant collection', 'collection', null],
    ['1e. Continue after collection create', 'collection', null],
    ['2. Fetch child knowledge items', 'article_inventory', null],
    ['3. Normalize knowledge items', 'article_inventory', null],
    ['4a. Prepare article text', 'article_embedding', '3. Normalize knowledge items'],
    ['5a. Embed article', 'article_embedding', '4a. Prepare article text'],
    ['6a. Build article point', 'article_embedding', '4a. Prepare article text'],
    ['7a. Upsert article in Qdrant', 'article_write', '4a. Prepare article text'],
    ['4b. List attachments', 'attachment_inventory', 'Attachments enabled?'],
    ['5b. Normalize attachments', 'attachment_inventory', null],
    ['6b. Download attachment', 'attachment_download', '5b. Normalize attachments'],
    ['7b. Extract attachment text (Apache Tika)', 'attachment_extract', '5b. Normalize attachments'],
    ['8b. Prepare attachment text', 'attachment_extract', '5b. Normalize attachments'],
    ['9b. Embed attachment', 'attachment_embedding', '8b. Prepare attachment text'],
    ['10b. Build attachment point', 'attachment_embedding', '8b. Prepare attachment text'],
    ['11b. Upsert attachment in Qdrant', 'attachment_write', '8b. Prepare attachment text']
  ];
  for (const [name, stage, source] of stages) {
    byName(name).onError = 'continueErrorOutput';
    const fail = 'Safe failure: ' + name;
    // Item linkage may be missing on coordinator errors; that yields only a
    // session-level failure, never a guessed raw record identity.
    add(fail, 'code', { jsCode: code(`return $input.all().map((_,index)=>{let s={};try{s=${source ? `$('${source}').itemMatching(index).json` : '{}'};}catch(_){}const identity=s.payload?.source_id||s.pointId||(s.knowledgeItemId?[s.knowledgeItemId,s.id]:s.id)||'session';return {json:{_topdeskEvent:safeEvent('${stage}','failed',identity,{coverage:'unknown'})},pairedItem:{item:index}};});`) }, 2100, -500);
    connect(name, fail, 1);
    connect(fail, 'Select TOPdesk evidence');
  }
  for (const [upsert, source, label] of [
    ['7a. Upsert article in Qdrant', '4a. Prepare article text', 'article'],
    ['11b. Upsert attachment in Qdrant', '8b. Prepare attachment text', 'attachment']]) {
    const ack = 'Acknowledge TOPdesk ' + label + ' writes';
    add(ack, 'code', { jsCode: code(acknowledged.toString() + '\n' + `return $input.all().map((item,index)=>{const source=$('${source}').itemMatching(index).json;return {json:{_topdeskEvent:safeEvent('${label}_write',acknowledged(item.json)?'acknowledged':'failed',source.payload.source_id,acknowledged(item.json)?{}:{coverage:'unknown'})},pairedItem:{item:index}};});`) }, 2100, label === 'article' ? -180 : 180);
    connect(upsert, ack);
    connect(ack, 'Select TOPdesk evidence');
  }
  return upgradeAttempts(w);
}

function upgradeAttempts(w) {
  const configuration = w.nodes.find(n => n.name === '1. Configuration (edit after import)');
  if (!configuration.parameters.jsCode.includes('allowPartialInventory:')) {
    configuration.parameters.jsCode = configuration.parameters.jsCode.replace('maxPages:100,',
      'maxPages:100,allowPartialInventory:input.allow_partial_inventory===true,');
    const inputs = w.nodes.find(n => n.name === 'Run with parameters').parameters.workflowInputs.values;
    if (!inputs.some(input => input.name === 'allow_partial_inventory')) inputs.push({ name: 'allow_partial_inventory', type: 'boolean' });
  }
  // Upgrade already-instrumented exports without replacing configured bindings.
  for (const name of ['3. Normalize knowledge items', '5b. Normalize attachments']) {
    const n = w.nodes.find(n => n.name === name);
    n.parameters.jsCode = n.parameters.jsCode.replace(/function inventory\([\s\S]*?\n\}/, inventory.toString());
    if (n.parameters.jsCode.includes('function nextStart(')) {
      n.parameters.jsCode = n.parameters.jsCode.replace(/function nextStart\([\s\S]*?\n\}/, nextStart.toString());
    } else n.parameters.jsCode = nextStart.toString() + '\n' + n.parameters.jsCode;
  }
  const articles = w.nodes.find(n => n.name === '2. Fetch child knowledge items');
  const paging = articles.parameters.options.pagination.pagination;
  paging.parameters.parameters = [{ type: 'qs', name: 'start', value:
    "={{ $pageCount === 0 ? 0 : (() => { const cfg=$('1. Configuration (edit after import)').first().json; return (" + nextStart.toString() + ")( $response.body, cfg, ($pageCount-1)*cfg.pageSize, $response.body.item.length ); })() }}" }];
  paging.completeExpression = "={{ $response.statusCode < 200 || $response.statusCode >= 300 || !Array.isArray($response.body?.item) || $response.body.next === undefined || $response.body.next === null }}";
  for (const header of articles.parameters.headerParameters?.parameters || []) {
    if (header.name.toLowerCase() === 'accept') header.value = 'application/x.topdesk-kb-ki-list-v1+json';
  }
  const attachments = w.nodes.find(n => n.name === '4b. List attachments');
  delete attachments.parameters.options.pagination;
  delete attachments.parameters.sendQuery;
  delete attachments.parameters.queryParameters;
  if (w.nodes.some(n => n.name === 'Begin TOPdesk collection')) return w;
  const byName = name => w.nodes.find(n => n.name === name);
  byName('TOPdesk attachments disabled').parameters.jsCode = code("return [{json:{_topdeskEvent:safeEvent('attachment_inventory','disabled','session',{coverage:'disabled'})}}];");
  const add = (name, type, parameters, extra = {}) => {
    w.nodes.push({ id: 'tdki-observe-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name,
      type: 'n8n-nodes-base.' + type, typeVersion: type === 'httpRequest' ? 4.2 : type === 'if' ? 2.2 : 2,
      parameters, position: [1400, -900], ...extra });
  };
  const connect = (from, to, port = 0) => {
    const ports = (w.connections[from] ||= { main: [] }).main;
    while (ports.length <= port) ports.push([]);
    ports[port].push({ node: to, type: 'main', index: 0 });
  };
  const redirect = (target, replacement) => {
    for (const c of Object.values(w.connections))
      for (const p of c.main || []) for (const edge of p) if (edge.node === target) edge.node = replacement;
  };
  // Each gate is sequential, not a sibling evidence branch. Restore the original
  // input only after durable acknowledgement, preserving native item lineage.
  const gate = (name, body, target) => {
    const bound = name + ' owner-bound?', deliver = name + ' journal', resume = name + ' resume';
    redirect(target, name);
    add(name, 'code', { jsCode: code(body) });
    add(bound, 'if', JSON.parse(JSON.stringify(byName('Owner-bound evidence?').parameters)));
    add(deliver, 'httpRequest', JSON.parse(JSON.stringify(byName('Observe TOPdesk evidence').parameters)), {
      credentials: JSON.parse(JSON.stringify(byName('Observe TOPdesk evidence').credentials)),
      retryOnFail: true, maxTries: 3, waitBetweenTries: 1000 });
    add(resume, 'code', { mode: 'runOnceForEachItem', jsCode:
      `const cfg=$('1. Configuration (edit after import)').first().json;if(cfg.nightlyDay&&$json.accepted!==true)throw new Error('TOPdesk attempt was not durably acknowledged');const original=$('${name}').item.json;const {event,...json}=original;return {json};` });
    connect(name, bound); connect(bound, deliver); connect(bound, resume, 1);
    connect(deliver, resume); connect(resume, target);
  };
  const entries = [
    ['collection', '1b. Check Qdrant collection', "'session'"],
    ['article_inventory', '2. Fetch child knowledge items', "'session'"],
    ['attachment_inventory', '4b. List attachments', 'item.json.id'],
    ['article_write', '4a. Prepare article text', 'item.json.id'],
    ['attachment_write', '6b. Download attachment', '[item.json.knowledgeItemId,item.json.id]']
  ];
  for (const [stage, entry, identity] of entries) {
    gate('Begin TOPdesk ' + stage, `return $input.all().map((item,index)=>{const hash=v=>require('crypto').createHash('sha256').update(JSON.stringify(v)).digest('hex');const identity=${identity};if(!identity||(Array.isArray(identity)&&identity.some(v=>!v)))throw new Error('TOPdesk task identity is missing');const start={stage:'${stage}',task_key:hash(['topdesk-task-v2','${stage}',identity]),attempt_key:hash(['topdesk-attempt-v2',$execution.id,'${stage}',$runIndex,index,identity])};return {json:{...item.json,_topdeskAttempt:start,event:attemptEvent(start,'started')},...(item.binary?{binary:item.binary}:{}),pairedItem:{item:index}};});`, entry);
  }
  // Collection has two successful paths, both converging before source execution.
  gate('Complete TOPdesk collection', `const start=$('Begin TOPdesk collection').first().json._topdeskAttempt;return $input.all().map((item,index)=>({json:{...item.json,event:attemptEvent(start,'succeeded')},pairedItem:{item:index}}));`, 'Begin TOPdesk article_inventory');

  for (const [normalizer, stage, attachment] of [
    ['3. Normalize knowledge items', 'article_inventory', false],
    ['5b. Normalize attachments', 'attachment_inventory', true]]) {
    byName(normalizer).parameters.jsCode = inventoryCode(`const output=inventory($input.all(),$('1. Configuration (edit after import)').first().json,${attachment},index=>$('Attachments enabled?').itemMatching(index).json);return output.flatMap(item=>{if(!item.json._topdeskEvent)return [item];const e=item.json._topdeskEvent;const start=$('Begin TOPdesk ${stage}').itemMatching(item.pairedItem.item).json._topdeskAttempt;if(e.outcome==='failed')item={...item,json:{_topdeskEvent:safeEvent('${stage}','failed',start.attempt_key,{counts:e.counts,coverage:e.coverage,reason:e.reason})}};return [item,{json:{_topdeskEvent:attemptEvent(start,e.outcome==='failed'?'failed':'succeeded',e.reason)},pairedItem:item.pairedItem}];});`);
  }
  for (const n of w.nodes) {
    if (n.onError === 'continueErrorOutput') {
      n.retryOnFail = false;
      delete n.maxTries; delete n.waitBetweenTries;
      const fail = byName('Safe failure: ' + n.name);
      // Under the preserved v1 branch order, finish the success output branch
      // before rejecting the error output. This retains returned partial writes.
      fail.position[1] = 900;
      const stage = /safeEvent\('([^']+)'/.exec(fail.parameters.jsCode)[1];
      const task = stage.startsWith('article_') && !stage.endsWith('_inventory') ? 'article_write' :
        stage.startsWith('attachment_') && !stage.endsWith('_inventory') ? 'attachment_write' : stage;
      // Unresolvable lineage records a safe failure and leaves the attempt open;
      // it must never invent a successful/failed task terminal for another item.
      fail.parameters.jsCode = code(`return $input.all().flatMap((item,index)=>{let start;try{start=$('Begin TOPdesk ${task}').itemMatching(index).json._topdeskAttempt;}catch(_){}const reason=start?failureReason(item.json,'${stage}'):'linkage_unknown';const identity=start?.attempt_key||'session';const pairedItem={item:index};return [{json:{_topdeskEvent:safeEvent('${stage}','failed',identity,{coverage:'unknown',reason})},pairedItem},...(start?[{json:{_topdeskEvent:attemptEvent(start,'failed',reason)},pairedItem}]:[])];});`);
    }
  }
  for (const label of ['article', 'attachment']) {
    const source = label === 'article' ? '4a. Prepare article text' : '8b. Prepare attachment text';
    byName('Acknowledge TOPdesk ' + label + ' writes').parameters.jsCode = code(acknowledged.toString() + '\n' +
      `return $input.all().flatMap((item,index)=>{const source=$('${source}').itemMatching(index).json;const start=$('Begin TOPdesk ${label}_write').itemMatching(index).json._topdeskAttempt;const ok=acknowledged(item.json);const pairedItem={item:index};return [{json:{_topdeskEvent:safeEvent('${label}_write',ok?'acknowledged':'failed',ok?source.payload.source_id:start.attempt_key,ok?{}:{coverage:'unknown',reason:'write_unconfirmed'})},pairedItem},{json:{_topdeskEvent:attemptEvent(start,ok?'succeeded':'failed','write_unconfirmed')},pairedItem}];});`);
  }
  return w;
}

module.exports = { safeEvent, attemptEvent, failureReason, pageRows, nextStart, inventory, acknowledged, apply };
if (require.main === module) {
  const target = path.resolve(__dirname, '../agents/n8n/workflows/topdesk-knowledge-items-ingest.json');
  fs.writeFileSync(target, JSON.stringify(apply(JSON.parse(fs.readFileSync(target, 'utf8'))), null, 2) + '\n');
}
