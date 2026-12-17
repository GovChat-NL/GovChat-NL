// Read-only, fixed-target proxy. No user-selected URL, path, method or credential.
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const STATES = ['pending', 'processing', 'indexed', 'deleted', 'retry', 'dead_letter'];
const KINDS = ['Document', 'Meeting', 'Motion'];
const DISPOSITIONS = ['new', 'changed', 'unchanged', 'deleted_source', 'failed_retained', 'missing_retained', 'parent_changed', 'retry_size_once'];
const STAGES = ['validation', 'pagination', 'http', 'download', 'attachment', 'tika', 'extraction', 'embedding', 'qdrant', 'entity_detail', 'metadata', 'worker', 'catalog', 'locking', 'inventory', 'processing'];
const REASONS = ['none', 'transport', 'rate_limited', 'source_unavailable', 'invalid_page', 'budget_exceeded', 'invalid_response', 'task_failed', 'unexpected', 'pending_work', 'dead_letter', 'missing_retained', 'bounded', 'interrupted', 'page_budget', 'document_budget', 'time_budget'];
const TOPDESK_STAGES = ['article_inventory', 'attachment_inventory', 'collection', 'article_embedding', 'article_write', 'attachment_download', 'attachment_extract', 'attachment_embedding', 'attachment_write'];
const TOPDESK_REASONS = ['stage_failed', 'transport', 'rate_limited', 'http_client', 'http_server', 'invalid_response', 'missing_identity', 'pagination_bound', 'linkage_unknown', 'collection_failed', 'inventory_failed', 'embedding_failed', 'download_failed', 'extraction_failed', 'write_failed', 'write_unconfirmed'];
const object = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const number = (v, signed = false) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e12 && (signed || v >= 0) ? v : null;
const count = (v, signed = false) => Number.isInteger(v) ? number(v, signed) : null;
const day = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? v : null;
const timestamp = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(v) && v.length <= 40 && day(v.slice(0, 10)) && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
const choice = (v, choices) => choices.includes(v) ? v : null;
const bool = v => typeof v === 'boolean' ? v : null;
function sanitizeSession(input) {
  const s = object(input), p = object(s.performance), d = object(s.snapshot_delta);
  if (['persisted_topdesk_events', 'unknown'].includes(s.evidence)) {
    if (![1, 2].includes(s.schema_version)) return null;
    const measured = s.evidence === 'persisted_topdesk_events', coverage = object(s.coverage);
    const status = choice(s.status, ['running', 'success', 'incomplete', 'error']);
    const successful = measured && status === 'success' && count(s.failures) === 0 &&
      (s.schema_version === 1 || count(s.failed_attempts) === 0 && count(s.unfinished_attempts) === 0);
    const started = measured ? timestamp(s.started_at) : null;
    const ended = measured && status !== 'running' ? timestamp(s.ended_at) : null;
    return { schema_version: s.schema_version, evidence: s.evidence, status, started_at: started, ended_at: ended,
      ...Object.fromEntries(['duration_seconds', 'task_seconds'].map(k => [k, started && ended ? number(s[k]) : null])),
      ...Object.fromEntries(['processed', 'article_writes', 'attachment_writes', 'failures', 'events'].map(k => [k, measured ? count(s[k]) : null])),
      ...Object.fromEntries(['new', 'updated', 'deleted', 'snapshot_delta', 'performance'].map(k => [k, null])),
      ...Object.fromEntries(['attempts', 'failed_attempts', 'retries', 'failed_tasks', 'completed_attempts', 'unfinished_attempts'].map(k => [k, measured && s.schema_version === 2 ? count(s[k]) : null])),
      failure_counts: Object.fromEntries(TOPDESK_STAGES.map(k => [k, measured ? count(object(s.failure_counts)[k]) : null])),
      reason_counts: Object.fromEntries(TOPDESK_REASONS.map(k => [k, measured ? count(object(s.reason_counts)[k]) : null])),
      coverage: { articles: successful && coverage.articles === 'complete' ? 'complete' : 'unknown',
        attachments: measured && coverage.attachments === 'disabled' ? 'disabled' : successful && coverage.attachments === 'complete' ? 'complete' : 'unknown',
        scoped_complete: successful && coverage.scoped_complete === true ? true : null, corpus_complete: null },
      inventory: Object.fromEntries(['article', 'attachment'].map(k => [k, Object.fromEntries(['inventories', 'complete', 'enumerated', 'pages'].map(a => [a, measured ? count(object(object(s.inventory)[k])[a]) : null]))])) };
  }
  if (s.evidence !== 'persisted_session_outcomes') return null;
  const claimsMeasured = s.schema_version === 2 && s.claim_evidence === 'persisted_session_claims';
  return { ...Object.fromEntries(['new', 'updated', 'deleted', 'processed', 'failures', 'dead_letters'].map(k => [k, count(s[k])])),
    ...Object.fromEntries(['attempts', 'retries'].map(k => [k, claimsMeasured ? count(s[k]) : null])),
    pdf_progress: claimsMeasured && s.pdf_progress && Object.keys(object(s.pdf_progress)).length ?
      Object.fromEntries(['pdf_pages_total', 'pdf_pages_completed', 'pdf_pages_reused', 'pdf_page_attempts', 'pdf_page_failures', 'pdf_incomplete', 'pdf_non_text_pages']
        .map(k => { const value = object(s.pdf_progress)[k]; return [k, Number.isInteger(value) && value >= 0 && value <= 1000000 ? value : null]; })) : null,
    claim_evidence: claimsMeasured ? 'persisted_session_claims' : 'unknown',
    schema_version: choice(s.schema_version, [1, 2]), evidence: 'persisted_session_outcomes',
    status: choice(s.status, ['running', 'success', 'incomplete', 'completed_with_failures', 'error']),
    started_at: timestamp(s.started_at), ended_at: timestamp(s.ended_at), elapsed_seconds: number(s.elapsed_seconds), task_seconds: number(s.task_seconds),
    stage: choice(s.stage, STAGES), reason: choice(s.reason, REASONS), snapshot_complete: bool(s.snapshot_complete),
    corpus_complete: s.corpus_complete === false ? false : null, coverage: 'unknown',
    errors: Array.isArray(s.errors) && s.errors.length <= 512 ? s.errors.filter(e => choice(object(e).stage, STAGES) && choice(object(e).reason, REASONS) && count(object(e).count) !== null)
      .map(e => ({ stage: e.stage, reason: e.reason, count: count(e.count) })) : null,
    performance: !s.performance ? null : { ...Object.fromEntries(['workers', 'peak_inflight', 'elapsed_seconds', 'documents_per_second'].map(k => [k, number(p[k])])),
      stages: Object.fromEntries(['source', 'detail', 'attachment', 'tika', 'embedding', 'upsert'].map(k => [k, Object.fromEntries(['calls', 'seconds'].map(a => [a, number(object(object(p.stages)[k])[a])]))])) },
    snapshot_delta: !s.snapshot_delta ? null : { generation: count(d.generation), counts: Object.fromEntries(KINDS.flatMap(k => DISPOSITIONS.map(a => [k + ':' + a, count(object(d.counts)[k + ':' + a], true)]))) } };
}
function sanitizeJob(input) {
  const v = object(input), c = object(v.corpus);
  let s = sanitizeSession(v.session);
  if (s && (v.source === 'topdesk' && s.evidence === 'persisted_session_outcomes' || v.source === 'openbesluitvorming' && s.evidence !== 'persisted_session_outcomes')) s = null;
  const counts = c.checkpoint_counts && Object.fromEntries(STATES.map(k => [k, count(object(c.checkpoint_counts)[k])]));
  const audit = c.generation_audit && Object.fromEntries(KINDS.map(k => [k, Object.fromEntries(DISPOSITIONS.map(a => [a, count(object(object(c.generation_audit)[k])[a])]))]));
  // Queue completion is not corpus coverage proof, including legacy true flags.
  let complete = c.complete === false ? false : null;
  if (c.snapshot_complete === false || counts && ['pending', 'processing', 'retry', 'dead_letter'].some(k => counts[k] > 0) || audit?.Document.missing_retained > 0) complete = false;
  if (s && (s.snapshot_complete === false || s.corpus_complete === false || s.failures > 0 || s.dead_letters > 0)) complete = false;
  const topdesk = v.source === 'topdesk', unfinished = ['running', 'interrupted'].includes(v.session_status) || s?.status === 'running';
  const start = topdesk ? s?.started_at ?? null : timestamp(v.started_at);
  const end = unfinished ? null : topdesk ? s?.ended_at ?? null : timestamp(v.ended_at);
  if (s && unfinished) {
    s.ended_at = null;
    if (topdesk) { s.duration_seconds = null; s.task_seconds = null; }
    else s.elapsed_seconds = null;
  }
  return { source: choice(v.source, ['topdesk', 'openbesluitvorming']) || 'unknown',
    day: day(v.day),
    claimed_at: timestamp(v.claimed_at), started_at: start, ended_at: end, duration_seconds: start && end ? (topdesk ? s.duration_seconds : number(v.duration_seconds)) : null,
    recovered_at: timestamp(v.recovered_at),
    session_status: choice(v.session_status, ['running', 'success', 'incomplete', 'error', 'interrupted']) || 'unknown',
    session: s,
    corpus: topdesk ? { complete: null, snapshot_complete: null, generation: null, phase: null, checkpoint_counts: null, generation_audit: null } :
      { complete, snapshot_complete: bool(c.snapshot_complete), generation: count(c.generation), phase: choice(c.phase, ['inventory', 'apply', 'complete', 'idle']), checkpoint_counts: counts || null, generation_audit: audit || null } };
}

function readHistory(base, token, limit, offset) {
  return new Promise((resolve, reject) => {
    const url = new URL(`/history?limit=${limit}&offset=${offset}`, base);
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }, response => {
      if (response.statusCode !== 200) { response.destroy(); return reject(new Error('unavailable')); }
      let size = 0; const chunks = [];
      response.on('data', chunk => { size += chunk.length; if (size > 262144) { response.destroy(new Error('oversize')); } else chunks.push(chunk); });
      response.on('error', reject);
      response.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('invalid_json')); } });
    });
    // Absolute deadline, not merely a socket inactivity timeout.
    const timer = setTimeout(() => request.destroy(new Error('timeout')), 5000);
    request.on('close', () => clearTimeout(timer));
    request.on('error', reject);
  });
}

function registerIngestHistoryRoutes(app, { requireAuth, sendView, env = process.env, readFile = fs.readFileSync, read = readHistory, clock = Date.now } = {}) {
  let window = 0, requests = 0, active = false;
  app.get('/ingest-history', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Frame-Options', 'DENY');
    if (sendView) return sendView(res, 'ingest-history.html');
    res.sendFile(path.join(__dirname, '../views/ingest-history.html'));
  });
  app.get('/api/ingest-history', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    const query = req.query;
    if (Object.keys(query).some(k => !['limit', 'offset'].includes(k)) ||
        ['limit', 'offset'].some(k => query[k] !== undefined && (typeof query[k] !== 'string' || !/^\d{1,5}$/.test(query[k]))))
      return res.status(400).json({ error: 'Ongeldige paginering' });
    const limit = Number(query.limit ?? 20), offset = Number(query.offset ?? 0);
    if (limit < 1 || limit > 30 || offset > 10000) return res.status(400).json({ error: 'Ongeldige paginering' });
    const now = clock();
    if (now - window >= 60000) { window = now; requests = 0; }
    if (++requests > 30 || active) { res.set('Retry-After', '60'); return res.status(429).json({ error: 'Te veel verzoeken' }); }
    active = true;
    try {
      const base = new URL(env.INGEST_HISTORY_CONTROLLER_URL || 'http://nightly-sync:8091');
      if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash)
        throw new Error('configuration');
      if (!env.INGEST_HISTORY_TOKEN_FILE) throw new Error('configuration');
      const token = String(readFile(env.INGEST_HISTORY_TOKEN_FILE, 'utf8')).trim();
      if (token.length < 32 || token.length > 512 || /\s/.test(token)) throw new Error('configuration');
      const data = await read(base, token, limit, offset);
      if (!Array.isArray(data.jobs) || data.jobs.length > limit) throw new Error('invalid_response');
      res.json({ jobs: data.jobs.map(sanitizeJob), limit, offset, has_more: data.has_more === true, timezone: 'Europe/Amsterdam' });
    } catch {
      // Never expose upstream body, exception, URL or token to browser/logs.
      res.status(503).json({ error: 'Ingesthistorie niet beschikbaar; vraag beheer om configuratiecontrole.' });
    } finally { active = false; }
  });
}
module.exports = { registerIngestHistoryRoutes, sanitizeJob, readHistory };
