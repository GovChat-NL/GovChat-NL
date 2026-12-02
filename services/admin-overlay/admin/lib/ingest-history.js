// Read-only, fixed-target proxy. No user-selected URL, path, method or credential.
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const STATES = ['pending', 'processing', 'indexed', 'deleted', 'retry', 'dead_letter'];
const KINDS = ['Document', 'Meeting', 'Motion'];
const DISPOSITIONS = ['new', 'changed', 'unchanged', 'deleted_source', 'failed_retained', 'missing_retained', 'parent_changed', 'retry_size_once'];
const object = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const number = (v, signed = false) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e12 && (signed || v >= 0) ? v : null;
const timestamp = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(v) && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
const choice = (v, choices) => choices.includes(v) ? v : null;
const bool = v => typeof v === 'boolean' ? v : null;
function sanitizeJob(input) {
  const v = object(input), s = object(v.session), c = object(v.corpus), p = object(s.performance), d = object(s.snapshot_delta);
  const counts = c.checkpoint_counts && Object.fromEntries(STATES.map(k => [k, number(object(c.checkpoint_counts)[k])]));
  const audit = c.generation_audit && Object.fromEntries(KINDS.map(k => [k, Object.fromEntries(DISPOSITIONS.map(a => [a, number(object(object(c.generation_audit)[k])[a])]))]));
  let complete = bool(c.complete);
  if (c.snapshot_complete === false || counts && ['pending', 'processing', 'retry', 'dead_letter'].some(k => counts[k] > 0) || audit?.Document.missing_retained > 0) complete = false;
  return { source: choice(v.source, ['topdesk', 'openbesluitvorming']) || 'unknown',
    day: typeof v.day === 'string' && /^\d{4}-\d\d-\d\d$/.test(v.day) ? v.day : null,
    claimed_at: timestamp(v.claimed_at), started_at: timestamp(v.started_at), ended_at: timestamp(v.ended_at), duration_seconds: number(v.duration_seconds),
    recovered_at: timestamp(v.recovered_at),
    session_status: choice(v.session_status, ['running', 'success', 'incomplete', 'error', 'interrupted']) || 'unknown',
    session: s.evidence !== 'persisted_session_outcomes' ? null : {
      ...Object.fromEntries(['new', 'updated', 'deleted', 'processed', 'failures', 'retries', 'task_seconds'].map(k => [k, number(s[k])])),
      evidence: 'persisted_session_outcomes',
      performance: !s.performance ? null : { ...Object.fromEntries(['workers', 'peak_inflight', 'elapsed_seconds', 'documents_per_second'].map(k => [k, number(p[k])])),
        stages: Object.fromEntries(['source', 'detail', 'attachment', 'tika', 'embedding', 'upsert'].map(k => [k, Object.fromEntries(['calls', 'seconds'].map(a => [a, number(object(object(p.stages)[k])[a])]))])) },
      snapshot_delta: !s.snapshot_delta ? null : { generation: number(d.generation), counts: Object.fromEntries(KINDS.flatMap(k => DISPOSITIONS.map(a => [k + ':' + a, number(object(d.counts)[k + ':' + a], true)]))) } },
    corpus: { complete, snapshot_complete: bool(c.snapshot_complete), generation: number(c.generation), phase: choice(c.phase, ['inventory', 'apply', 'complete', 'idle']), checkpoint_counts: counts || null, generation_audit: audit || null } };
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

function registerIngestHistoryRoutes(app, { requireAuth, env = process.env, readFile = fs.readFileSync, read = readHistory, clock = Date.now } = {}) {
  let window = 0, requests = 0, active = false;
  app.get('/ingest-history', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Frame-Options', 'DENY');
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
