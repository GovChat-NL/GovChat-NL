const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createVersimpelaarCore } = require('./versimpelaar-core');
// The everyday word list makes the rule-based word check (analyze) match the
// check the workflow uses. Without the file the check skips unknown words.
function commonWords() {
  try {
    return fs.readFileSync(path.join(__dirname, 'versimpelaar-common-words.txt'), 'utf8')
      .split('\n').filter(line => line && !line.startsWith('#')).join(' ');
  } catch { return ''; }
}
const core = createVersimpelaarCore({ commonWords: commonWords() || undefined });

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const error = (status, code, message) => { throw new ApiError(status, code, message); };
const bounded = (env, key, fallback, min, max) => {
  if (env[key] === undefined || env[key] === '') return fallback;
  const n = Number(env[key]);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Invalid ${key}`);
  return n;
};
function configuration(env) {
  let defaultPreservedWords;
  try {
    defaultPreservedWords = core.input({ text: 'Configuratie', preserved_words: JSON.parse(env.VERSIMPELAAR_DEFAULT_PRESERVED_WORDS || '["Provinciale Staten","Gedeputeerde Staten","Commissaris van de Koning","Gemeenteraad","Burgemeester","Wethouder","Subsidie","Begroting","Verordening"]') }).preserved_words;
  } catch { throw new Error('Invalid VERSIMPELAAR_DEFAULT_PRESERVED_WORDS'); }
  return {
    enabled: env.VERSIMPELAAR_ENABLED !== 'false',
    defaultPreservedWords,
    maxChars: bounded(env, 'VERSIMPELAAR_MAX_CHARS', 100000, 100, 100000),
    chunkChars: bounded(env, 'VERSIMPELAAR_CHUNK_CHARS', 4000, 500, 4000),
    maxBytes: bounded(env, 'VERSIMPELAAR_MAX_UPLOAD_BYTES', 10485760, 1024, 12582912),
    retentionDays: bounded(env, 'VERSIMPELAAR_RETENTION_DAYS', 30, 1, 365),
    historyLimit: bounded(env, 'VERSIMPELAAR_HISTORY_LIMIT', 50, 1, 100),
    concurrency: bounded(env, 'VERSIMPELAAR_CONCURRENCY', 2, 1, 8),
    chunkConcurrency: bounded(env, 'VERSIMPELAAR_CHUNK_CONCURRENCY', 4, 1, 8),
    // When a tokens/requests-per-minute limit is known (explicitly or from the
    // LiteLLM model configuration), parts are paced by that budget instead of
    // the fixed concurrency above, up to maxParallel at once.
    maxParallel: bounded(env, 'VERSIMPELAAR_MAX_PARALLEL', 16, 1, 64),
    tpm: bounded(env, 'VERSIMPELAAR_TPM', 0, 0, 100000000) || null,
    rpm: bounded(env, 'VERSIMPELAAR_RPM', 0, 0, 1000000) || null,
    litellmUrl: String(env.LITELLM_URL || '').replace(/\/+$/, '').replace(/\/v1$/, ''),
    litellmKey: env.LITELLM_API_KEY || '',
    model: env.VERSIMPELAAR_MODEL || 'govchat-versimpelaar',
    timeoutMs: bounded(env, 'VERSIMPELAAR_WEBHOOK_TIMEOUT_MS', 570000, 1000, 600000),
    extractionTimeoutMs: bounded(env, 'VERSIMPELAAR_EXTRACTION_TIMEOUT_MS', 280000, 1000, 300000),
    webhookUrl: env.VERSIMPELAAR_WEBHOOK_URL || 'http://n8n:5678/webhook/versimpelaar',
    webhookToken: env.VERSIMPELAAR_WEBHOOK_TOKEN || '',
    // Own token for the MCP server; empty keeps the MCP server off.
    mcpToken: env.VERSIMPELAAR_MCP_TOKEN || '',
    extractorUrl: env.VERSIMPELAAR_EXTRACTOR_URL || 'http://govchat-upload-extractor:8000/text',
    jwtSecret: env.JWT_SECRET || '',
  };
}
async function limitedJSON(response, limit) {
  const chunks = []; let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > limit) { error(502, 'UPSTREAM_RESPONSE_TOO_LARGE', 'Upstream response exceeded the limit'); }
    chunks.push(part);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { error(502, 'INVALID_UPSTREAM_JSON', 'Upstream returned invalid JSON'); }
}
// Rough token estimate for one part: rewrite (prompt + source + answer) and
// verification (prompt + source + rewrite), with headroom for one retry.
const estimateTokens = chars => Math.ceil((Math.ceil(chars / 3.5) * 4 + 2500) * 1.5);
// Sliding one-minute budget shared by all jobs. Uses 80% of the limit so other
// LiteLLM traffic and estimation error keep room; a lone request always runs.
function createRateLimiter({ now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let tpm = null, rpm = null, pausedUntil = 0; const window = [];
  const prune = t => { while (window.length && window[0].at <= t - 60000) window.shift(); };
  return {
    set(limits) { tpm = limits.tpm || null; rpm = limits.rpm || null; },
    get limits() { return { tpm, rpm }; },
    get known() { return Boolean(tpm || rpm); },
    pause(ms) { pausedUntil = Math.max(pausedUntil, now() + Math.min(ms, 120000)); },
    async reserve(tokens, requests, signal) {
      for (;;) {
        signal?.throwIfAborted();
        const t = now(); prune(t);
        const usedTokens = window.reduce((a, e) => a + e.tokens, 0), usedRequests = window.reduce((a, e) => a + e.requests, 0);
        const fits = t >= pausedUntil && (!window.length || ((!tpm || usedTokens + tokens <= tpm * 0.8) && (!rpm || usedRequests + requests <= rpm * 0.8)));
        if (fits) { window.push({ at: t, tokens, requests }); return; }
        const wait = t < pausedUntil ? pausedUntil - t : Math.max(250, (window[0]?.at ?? t) + 60000 - t);
        await sleep(Math.min(wait, 5000));
      }
    },
  };
}
function createVersimpelaarService({ dataDir, env = process.env, fetchImpl = fetch, now = Date.now, onFailure = () => '', onFinish = () => {}, ...options }) {
  const config = configuration(env);
  const limiter = options.limiter || createRateLimiter({ now });
  limiter.set({ tpm: config.tpm, rpm: config.rpm });
  // Read tpm/rpm for the Versimpelaar model from LiteLLM (summed over its
  // deployments) unless set explicitly. Without them the fixed concurrency applies.
  async function refreshLimits() {
    if (config.tpm || config.rpm || !config.litellmUrl || !config.litellmKey) return;
    try {
      const response = await fetchImpl(config.litellmUrl + '/model/info', { headers: { Authorization: 'Bearer ' + config.litellmKey }, signal: AbortSignal.timeout(5000), redirect: 'error' });
      if (!response.ok) return;
      const data = await limitedJSON(response, 4 * 1024 * 1024);
      const models = (Array.isArray(data?.data) ? data.data : []).filter(m => m?.model_name === config.model);
      const sum = key => { const values = models.map(m => Number(m?.litellm_params?.[key] ?? m?.model_info?.[key])); return models.length && values.every(v => Number.isFinite(v) && v > 0) ? values.reduce((a, b) => a + b, 0) : null; };
      limiter.set({ tpm: sum('tpm'), rpm: sum('rpm') });
    } catch { /* keep the previous limits; the fixed concurrency is the safe fallback */ }
  }
  const limitsReady = refreshLimits();
  const filename = path.join(dataDir, 'versimpelaar-state.json');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  let records = [];
  if (fs.existsSync(filename)) {
    const stored = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (stored.version !== 1 || !Array.isArray(stored.records)) throw new Error('Invalid Versimpelaar history store');
    const seen = new Set();
    for (const r of stored.records) {
      if (!r || typeof r !== 'object' || !/^[a-f0-9-]{36}$/.test(r.id) || seen.has(r.id) || !/^[a-f0-9]{64}$/.test(r.owner) || !['job', 'upload'].includes(r.type) || !Number.isFinite(r.createdAt) || !Number.isFinite(r.expiresAt) || r.expiresAt <= r.createdAt) throw new Error('Invalid Versimpelaar history record');
      seen.add(r.id);
      if (r.type === 'job') {
        if (!['queued', 'running', 'completed', 'failed', 'cancelled'].includes(r.status) || typeof r.title !== 'string' || !r.title || !r.progress || !Number.isFinite(r.progress.percent)) throw new Error('Invalid Versimpelaar job record');
        // Validate against hard ceilings, not lowered current settings: older
        // valid records remain readable when administrators lower input limits.
        core.input(r.input);
        if (r.status === 'completed') core.result(r.result, r.input.text, r.input.level, r.input.preserved_words);
      } else if (typeof r.filename !== 'string' || typeof r.text !== 'string' || !r.text || r.text.length > 100000) throw new Error('Invalid Versimpelaar upload record');
    }
    records = stored.records;
  }
  const owner = user => crypto.createHash('sha256').update(user).digest('hex');
  const controllers = new Map(); const queue = []; let active = 0;
  let closed = false;
  let extractionActive = 0; const extractingUsers = new Set();
  const persist = () => {
    const temporary = `${filename}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, records }), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  };
  function purge() {
    const before = records.length;
    records = records.filter(r => r.expiresAt > now());
    for (const [id, controller] of controllers) if (!records.some(r => r.id === id)) controller.abort();
    if (before !== records.length) persist();
  }
  for (const record of records) if (record.type === 'job' && ['queued', 'running'].includes(record.status)) {
    record.status = 'failed'; record.error = { code: 'SERVER_RESTARTED', message: 'De verwerking is onderbroken door een serverherstart.' }; record.updatedAt = now();
  }
  purge(); persist();
  const timer = setInterval(purge, 60000); timer.unref();
  const limitsTimer = setInterval(refreshLimits, 300000); limitsTimer.unref();
  const find = (user, id, type) => {
    purge(); const record = records.find(r => r.owner === owner(user) && r.id === id && r.type === type);
    if (!record) error(404, 'NOT_FOUND', 'Item niet gevonden');
    return record;
  };
  const publicRecord = record => { const { owner: ignored, type: ignoredType, ...visible } = record; return structuredClone(visible); };
  function safeTitle(title, fallback = 'Vereenvoudigde tekst') {
    if (title === undefined) return fallback;
    if (typeof title !== 'string' || !title.trim() || title.length > 160 || /[\x00-\x1f]/.test(title)) error(400, 'INVALID_TITLE', 'Titel moet 1 tot 160 tekens bevatten');
    return title.trim();
  }
  // A recognisable history name: the first line of the text, shortened.
  function defaultTitle(text) {
    const line = text.split('\n').map(l => l.trim()).find(Boolean) || 'Vereenvoudigde tekst';
    return line.length > 60 ? line.slice(0, 57).replace(/\s+\S*$/, '') + '…' : line;
  }
  function list(user, type) { purge(); return records.filter(r => r.owner === owner(user) && r.type === type).sort((a, b) => b.createdAt - a.createdAt); }
  function summary(r) {
    const visible = publicRecord(r); delete visible.input; delete visible.result;
    // Enough for a recognisable history list, without the text itself.
    if (r.result) { visible.resultStatus = r.result.status; visible.needsReview = r.result.checks?.factual_equivalence === false; visible.level = r.input.level; }
    return visible;
  }
  async function invoke(request, signal) {
    if (!config.webhookToken) error(503, 'WORKFLOW_NOT_CONFIGURED', 'Versimpelaar workflow is niet geconfigureerd');
    const response = await fetchImpl(config.webhookUrl, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-govchat-token': config.webhookToken },
      body: JSON.stringify(request), signal: AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]), redirect: 'error',
    });
    const data = await limitedJSON(response, config.chunkChars * 32 + 65536);
    if (!response.ok || data.ok === false) {
      const known = ['FACT_CHECK_FAILED', 'INVALID_MODEL_OUTPUT', 'SENTENCE_TOO_LONG', 'TOO_MANY_CHUNKS', 'MODEL_UNAVAILABLE'];
      error(502, known.includes(data.error?.code) ? data.error.code : 'WORKFLOW_FAILED', 'De vereenvoudiging is mislukt; de oorspronkelijke tekst is niet als resultaat opgeslagen.');
    }
    return core.result(data, request.text, request.level, request.preserved_words);
  }
  async function run(id) {
    const record = records.find(r => r.id === id && r.status === 'queued');
    if (!record) return;
    const controller = new AbortController(); controllers.set(id, controller);
    record.status = 'running'; record.updatedAt = now(); persist();
    try {
      const pieces = core.chunk(record.input.text, config.chunkChars);
      // Parts are independent, so a few run at the same time (bounded per job
      // to respect model rate limits). Results keep their original order.
      const outputs = new Array(pieces.length); let failures = 0, lastError = null, fatal = null, stopped = false, next = 0, done = 0;
      const part = async i => {
        const source = pieces[i].trim();
        let output = null;
        // One automatic retry per chunk for transient failures. A chunk that
        // still fails keeps its original text, so the document is always
        // delivered; only a total outage fails the job.
        for (let attempt = 1; attempt <= 2 && !output; attempt++) {
          await limiter.reserve(estimateTokens(source.length), 4, controller.signal);
          try { output = await invoke({ ...record.input, text: source }, controller.signal); }
          catch (e) {
            if (controller.signal.aborted || ['WORKFLOW_NOT_CONFIGURED'].includes(e.code)) throw e;
            lastError = e;
            // The model may be overloaded or rate limited: give it room before retrying.
            if (e.code === 'MODEL_UNAVAILABLE') limiter.pause(15000);
          }
        }
        controller.signal.throwIfAborted();
        if (!records.includes(record) || record.status !== 'running') { stopped = true; return; }
        if (!output) {
          failures++;
          output = { text: source, changes: [], warnings: [`Dit deel is niet vereenvoudigd en staat er nog in de oorspronkelijke vorm, omdat de vereenvoudigingsdienst geen bruikbaar antwoord gaf. Herschrijf het zelf of probeer het opnieuw.`], chunk_report: [{ outcome: 'original', attempts: 2, reason: lastError?.code || 'WORKFLOW_FAILED' }] };
        }
        // The workflow sees one part at a time; label its warnings with the part number.
        if (pieces.length > 1) output = { ...output, warnings: (output.warnings || []).map(w => /^Deel \d+:/.test(w) ? w : `Deel ${i + 1}: ${w}`) };
        outputs[i] = output; done++;
        record.progress = { completedChunks: done, totalChunks: pieces.length, percent: Math.round(done / pieces.length * 100) };
        record.updatedAt = now(); persist();
      };
      const worker = async () => {
        while (!fatal && !stopped && next < pieces.length) {
          const i = next++;
          try { await part(i); } catch (e) { fatal = fatal || e; controller.abort(); }
        }
      };
      await limitsReady;
      const parallel = limiter.known ? config.maxParallel : config.chunkConcurrency;
      await Promise.all(Array.from({ length: Math.min(parallel, pieces.length) }, worker));
      if (fatal) throw fatal;
      if (stopped) return;
      if (failures === pieces.length) throw lastError || Object.assign(new Error('failed'), { code: 'WORKFLOW_FAILED' });
      const result = core.combine(pieces, outputs, record.input.level);
      core.result(result, record.input.text, record.input.level, record.input.preserved_words);
      record.result = result; record.status = 'completed'; record.updatedAt = now(); persist();
      try { onFinish({ app: 'versimpelaar', ok: true, durationMs: now() - record.createdAt, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
    } catch (e) {
      if (records.includes(record) && record.status !== 'cancelled') {
        record.status = 'failed'; record.updatedAt = now();
        const codes = ['FACT_CHECK_FAILED', 'INVALID_MODEL_OUTPUT', 'INVALID_WORKFLOW_OUTPUT', 'WORKFLOW_NOT_CONFIGURED', 'WORKFLOW_FAILED', 'UPSTREAM_RESPONSE_TOO_LARGE', 'INVALID_UPSTREAM_JSON', 'MODEL_UNAVAILABLE'];
        record.error = { code: codes.includes(e.code) ? e.code : e.name === 'TimeoutError' ? 'WORKFLOW_TIMEOUT' : 'WORKFLOW_UNAVAILABLE', message: 'De vereenvoudigingsdienst was niet bereikbaar. Probeer het later opnieuw of neem contact op met de beheerder.' };
        // Referentiecode voor de helpdesk; staat ook in de logregel van deze fout.
        const reference = onFailure({ part: 'versimpelaar', code: record.error.code });
        if (reference) record.error.reference = reference;
        persist();
        try { onFinish({ app: 'versimpelaar', ok: false, durationMs: now() - record.createdAt, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
      }
    } finally { controllers.delete(id); }
  }
  function drain() {
    if (closed) return;
    while (active < config.concurrency && queue.length) {
      const id = queue.shift(); active++;
      run(id).catch(() => { /* Persistence failure is never converted to success. */ }).finally(() => { active--; drain(); });
    }
  }
  function createJob(user, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['text', 'uploadId', 'level', 'preserved_words', 'title'].includes(k))) error(400, 'INVALID_INPUT', 'Ongeldige velden');
    if ((body.text !== undefined) === (body.uploadId !== undefined)) error(400, 'INVALID_INPUT', 'Geef text of uploadId, niet beide');
    let source;
    if (body.uploadId !== undefined) {
      if (typeof body.uploadId !== 'string') error(400, 'INVALID_INPUT', 'Ongeldige uploadId');
      source = find(user, body.uploadId, 'upload');
    }
    const input = core.input({ text: source ? source.text : body.text, level: body.level, preserved_words: body.preserved_words }, config.maxChars);
    const pieces = core.chunk(input.text, config.chunkChars);
    const mine = list(user, 'job');
    const activeCount = mine.filter(r => ['running', 'queued'].includes(r.status)).length;
    if (activeCount >= Math.min(2, config.historyLimit) || records.filter(r => ['running', 'queued'].includes(r.status)).length >= 100) error(429, 'QUEUE_FULL', 'Er staan te veel verzoeken in de wachtrij');
    if (!config.webhookToken) error(503, 'WORKFLOW_NOT_CONFIGURED', 'Versimpelaar workflow is niet geconfigureerd');
    const record = {
      id: crypto.randomUUID(), type: 'job', owner: owner(user), title: safeTitle(body.title, source?.filename || defaultTitle(input.text)),
      createdAt: now(), updatedAt: now(), expiresAt: now() + config.retentionDays * 86400000,
      status: 'queued', input, source: source ? { uploadId: source.id, filename: source.filename } : { kind: 'text' },
      progress: { completedChunks: 0, totalChunks: pieces.length, percent: 0 },
    };
    const terminal = mine.filter(r => !['running', 'queued'].includes(r.status));
    const remove = new Set(terminal.slice(Math.max(0, config.historyLimit - 1 - activeCount)).map(r => r.id));
    records = records.filter(r => !remove.has(r.id)); records.push(record); persist();
    const visible = publicRecord(record); queue.push(record.id); setImmediate(drain);
    return visible;
  }
  // A result produced by the chat tool (same workflow and checks) is stored in
  // the user's history so the chat can link to it in the Versimpelaar app.
  function importResult(user, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['request', 'result'].includes(k))) error(400, 'INVALID_INPUT', 'Ongeldige velden');
    let input, result;
    try {
      input = core.input(body.request, config.maxChars);
      result = body.result && typeof body.result === 'object' && !Array.isArray(body.result) ? body.result : error(400, 'INVALID_INPUT', 'Resultaat ontbreekt');
      core.result(result, input.text, input.level, input.preserved_words);
    } catch (e) { if (e instanceof ApiError) throw e; error(400, 'INVALID_RESULT', 'Resultaat voldoet niet aan de controles'); }
    return { id: storeCompleted(user, input, result, { kind: 'chat' }).id };
  }
  function storeCompleted(user, input, result, source, title) {
    const stored = { text: result.text, level: result.level, status: result.status, changes: result.changes || [], warnings: result.warnings || [], checks: result.checks, ...(Array.isArray(result.chunk_report) ? { chunk_report: result.chunk_report } : {}) };
    const parts = Array.isArray(result.chunk_report) && result.chunk_report.length ? result.chunk_report.length : 1;
    const mine = list(user, 'job');
    const terminal = mine.filter(r => !['running', 'queued'].includes(r.status)), active = mine.length - terminal.length;
    const record = {
      id: crypto.randomUUID(), type: 'job', owner: owner(user), title: title || safeTitle(undefined, defaultTitle(input.text)),
      createdAt: now(), updatedAt: now(), expiresAt: now() + config.retentionDays * 86400000,
      status: 'completed', input, source, result: stored,
      progress: { completedChunks: parts, totalChunks: parts, percent: 100 },
    };
    const remove = new Set(terminal.slice(Math.max(0, config.historyLimit - 1 - active)).map(r => r.id));
    records = records.filter(r => !remove.has(r.id)); records.push(record); persist();
    return publicRecord(record);
  }
  // Rewrite an earlier result once more, following an instruction from the
  // user ("korter", "spreek de lezer aan met je"). The original text stays the
  // source for the facts; the workflow runs the same checks as for a new text.
  // The new version is stored as a new history item, the old one stays.
  async function revise(user, id, instruction) {
    const previous = find(user, id, 'job');
    if (previous.status !== 'completed') error(409, 'NOT_COMPLETED', 'Deze vereenvoudiging is nog niet klaar');
    if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(instruction)) error(400, 'INVALID_INPUT', 'Geef een instructie van hooguit 1000 tekens');
    if (previous.input.text.length > 16000 || previous.result.text.length > 16000) error(413, 'REVISE_TOO_LONG', 'Herschrijven kan tot 16.000 tekens. Gebruik voor langere teksten de app.');
    if (!config.webhookToken) error(503, 'WORKFLOW_NOT_CONFIGURED', 'Versimpelaar workflow is niet geconfigureerd');
    await limitsReady;
    const controller = new AbortController();
    await limiter.reserve(estimateTokens(previous.input.text.length + previous.result.text.length), 4, controller.signal);
    const result = await invoke({ ...previous.input, revision: { current: previous.result.text, instruction: instruction.trim() } }, controller.signal);
    return storeCompleted(user, previous.input, result, { kind: 'revision', jobId: previous.id }, safeTitle(undefined, `${previous.title.slice(0, 140)} (herschreven)`));
  }
  function cancel(user, id) {
    const r = find(user, id, 'job');
    if (['queued', 'running'].includes(r.status)) { r.status = 'cancelled'; r.updatedAt = now(); controllers.get(id)?.abort(); persist(); }
    return publicRecord(r);
  }
  function remove(user, id, type) {
    const r = find(user, id, type);
    if (type === 'job') cancel(user, id);
    records = records.filter(item => item !== r); persist();
  }
  async function upload(user, bytes, name, mime) {
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > config.maxBytes) error(413, 'UPLOAD_TOO_LARGE', 'Bestand is leeg of te groot');
    let filename;
    try { filename = decodeURIComponent(name || ''); } catch { error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam'); }
    if (!filename || filename.length > 180 || /[\/\\\x00-\x1f]/.test(filename)) error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam');
    const formats = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', odt: 'application/vnd.oasis.opendocument.text', txt: 'text/plain', rtf: 'application/rtf' };
    const ext = filename.split('.').pop().toLowerCase();
    if (!formats[ext]) error(415, 'UNSUPPORTED_FORMAT', 'Gebruik PDF, DOCX, DOC, ODT, TXT of RTF');
    const accepted = [formats[ext], 'application/octet-stream', ...(ext === 'rtf' ? ['text/rtf', 'application/x-rtf'] : []), ...(ext === 'doc' ? ['application/vnd.ms-word'] : [])];
    if (!accepted.includes((mime || '').split(';')[0].toLowerCase())) error(415, 'MIME_MISMATCH', 'Bestandsformaat en inhoudstype komen niet overeen');
    if (config.jwtSecret.length < 32) error(503, 'EXTRACTION_NOT_CONFIGURED', 'Documentextractie is niet geconfigureerd');
    if (list(user, 'upload').length >= 10) error(429, 'UPLOAD_LIMIT', 'Verwijder eerst een eerder geüpload document');
    if (extractionActive >= config.concurrency || extractingUsers.has(user)) error(429, 'EXTRACTOR_BUSY', 'Documentextractie is bezet');
    extractingUsers.add(user); extractionActive++;
    try {
      const id = crypto.randomUUID(); const timestamp = Math.floor(now() / 1000);
      const encoded = v => Buffer.from(JSON.stringify(v)).toString('base64url');
      const unsigned = `${encoded({ alg: 'HS256', typ: 'JWT' })}.${encoded({ id: user, iat: timestamp, exp: timestamp + 300 })}`;
      const token = `${unsigned}.${crypto.createHmac('sha256', config.jwtSecret).update(unsigned).digest('base64url')}`;
      const form = new FormData(); form.append('file_id', id); form.append('file', new Blob([bytes], { type: formats[ext] }), filename);
      const response = await fetchImpl(config.extractorUrl, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, redirect: 'error', signal: AbortSignal.timeout(config.extractionTimeoutMs) });
      const extracted = await limitedJSON(response, config.maxChars * 6 + 1024);
      if (!response.ok) {
        // Never forward parser messages/payloads. Only these known reasons cross
        // the API boundary; integrity/quality failures remain failures.
        const reasons = {
          invalid_text_encoding: [422, 'TEXT_ENCODING', 'Dit tekstbestand is niet als UTF-8 opgeslagen. Sla het opnieuw op als UTF-8 of plak de tekst.'],
          encrypted_document: [422, 'ENCRYPTED_DOCUMENT', 'Het document is beveiligd. Upload een niet-versleutelde kopie.'],
          unreadable_extraction: [422, 'UNREADABLE_EXTRACTION', 'De uitgelezen tekst is onvoldoende leesbaar. Exporteer het document opnieuw of plak de volledige tekst.'],
          empty_or_invalid_extraction: [422, 'EMPTY_EXTRACTION', 'Het document bevat geen leesbare tekst.'],
          tika_partial_or_failed: [422, 'INCOMPLETE_EXTRACTION', 'Het document kon niet volledig worden uitgelezen. Er is geen gedeeltelijke tekst opgeslagen.'],
          pdf_page_count_mismatch: [422, 'INCOMPLETE_EXTRACTION', 'Niet alle PDF-pagina’s konden worden gecontroleerd. Er is geen gedeeltelijke tekst opgeslagen.'],
          extracted_text_limit: [413, 'INPUT_TOO_LARGE', 'De uitgelezen tekst overschrijdt de tekenlimiet. Er is niets ingekort.'],
          parser_response_limit: [413, 'EXTRACTION_RESPONSE_TOO_LARGE', 'Het document levert te veel extractiegegevens op. Er is niets ingekort.'],
          upload_limit: [413, 'UPLOAD_TOO_LARGE', 'Het bestand overschrijdt de uploadlimiet.'],
          extractor_busy: [429, 'EXTRACTOR_BUSY', 'Documentextractie is bezet. Probeer het later opnieuw.'],
          extraction_deadline_exhausted: [504, 'EXTRACTION_TIMEOUT', 'Het uitlezen duurde te lang. Probeer opnieuw of plak de volledige tekst.'],
          document_validation_timeout: [504, 'EXTRACTION_TIMEOUT', 'Het controleren van het document duurde te lang.'],
        };
        const reason = typeof extracted.detail === 'string' && Object.hasOwn(reasons, extracted.detail) ? reasons[extracted.detail] : null;
        if (reason) error(...reason);
        const status = [413, 415, 422, 429].includes(response.status) ? response.status : 502;
        error(status, 'EXTRACTION_FAILED', 'Het document kon niet volledig en leesbaar worden uitgelezen. Gebruik een leesbaar, niet-versleuteld document.');
      }
      if (typeof extracted.text !== 'string' || !extracted.text.trim()) error(422, 'EMPTY_EXTRACTION', 'Het document bevat geen leesbare tekst');
      // Shared chat extraction returns the complete text verbatim. Page breaks
      // and vertical tabs are layout boundaries, not unreadable content. Keep
      // those boundaries without relaxing core input or result/fact validation.
      if (extracted.text.length > config.maxChars) error(413, 'INPUT_TOO_LARGE', 'De uitgelezen tekst overschrijdt de tekenlimiet. Er is niets ingekort.');
      const normalized = extracted.text.replace(/\r\n?/g, '\n').replace(/\f/g, '\n\n').replace(/\v/g, '\n');
      const text = core.input({ text: normalized }, config.maxChars).text;
      const record = { id, owner: owner(user), type: 'upload', filename, text, characters: text.length, bytes: bytes.length, createdAt: now(), expiresAt: now() + 86400000 };
      records.push(record); persist(); return publicRecord(record);
    } catch (e) {
      if (e instanceof ApiError || e.code === 'INPUT_TOO_LARGE') throw e;
      if (e.code === 'INVALID_INPUT') error(422, 'INVALID_EXTRACTION', 'Het document bevat geen geldige leesbare tekst');
      if (e.name === 'TimeoutError') error(504, 'EXTRACTION_TIMEOUT', 'Het uitlezen duurde te lang. Er is geen gedeeltelijke tekst opgeslagen.');
      error(502, 'EXTRACTION_UNAVAILABLE', 'Documentextractie is tijdelijk niet beschikbaar');
    } finally { extractingUsers.delete(user); extractionActive--; }
  }
  return {
    config, createJob, importResult, revise, upload, cancel, remove, core,
    getJob: (user, id) => publicRecord(find(user, id, 'job')),
    jobs: user => list(user, 'job').map(summary),
    history: user => list(user, 'job').filter(r => r.status === 'completed').map(summary),
    getHistory: (user, id) => { const r = find(user, id, 'job'); if (r.status !== 'completed') error(404, 'NOT_FOUND', 'Item niet gevonden'); return publicRecord(r); },
    rename: (user, id, title) => { const r = find(user, id, 'job'); r.title = safeTitle(title); r.updatedAt = now(); persist(); return publicRecord(r); },
    uploads: user => list(user, 'upload').map(r => { const visible = publicRecord(r); delete visible.text; return visible; }),
    // AVG-verzoeken (docs/avg-verzoeken.md): alles van één gebruiker tellen, exporteren of verwijderen.
    privacyCount: user => records.filter(r => r.owner === owner(user)).length,
    privacyExport: user => records.filter(r => r.owner === owner(user)).map(r => ({ name: `${r.type === 'job' ? 'opdrachten' : 'uploads'}/${r.id}.json`, data: JSON.stringify(publicRecord(r), null, 2) })),
    privacyRemove: user => {
      const ids = new Set(records.filter(r => r.owner === owner(user)).map(r => r.id));
      for (const id of ids) controllers.get(id)?.abort();
      records = records.filter(r => !ids.has(r.id));
      if (ids.size) persist();
      return ids.size;
    },
    close: () => { closed = true; queue.length = 0; clearInterval(timer); clearInterval(limitsTimer); for (const controller of controllers.values()) controller.abort(); },
  };
}

module.exports = { createRateLimiter, estimateTokens, createVersimpelaarService, ApiError, configuration };
