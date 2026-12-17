'use strict';
// Vertaler backend: per-user translation jobs, history and uploads, on the
// same pattern as the Versimpelaar. The language model is called through
// LiteLLM; documents are read by the shared upload extractor. Only text is
// stored, never the uploaded file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const core = require('./vertaler-core');
const { publicLanguage, TONES, AUTO } = require('./vertaler-languages');
const { createDocumentReader, DocumentError, MAX_BYTES_CEILING, extensionOf } = require('./transcriptie-documents');

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const error = (status, code, message) => { throw new ApiError(status, code, message); };
const FORMATS = ['pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'md'];
const INPUT_STATUS = { INVALID_INPUT: 400, INVALID_LANGUAGE: 400, SAME_LANGUAGE: 400, TOO_MANY_CHUNKS: 400, INPUT_TOO_LARGE: 413 };
const INPUT_MESSAGES = {
  INVALID_INPUT: 'Controleer de tekst en de woorden die onvertaald moeten blijven',
  INVALID_LANGUAGE: 'Deze taal wordt niet aangeboden',
  SAME_LANGUAGE: 'Kies een doeltaal die anders is dan de brontaal',
  TOO_MANY_CHUNKS: 'De tekst bevat te veel tekstdelen',
  INPUT_TOO_LARGE: 'De tekst overschrijdt de tekenlimiet',
};

function createVertalerService({ dataDir, settings, env = process.env, fetchImpl = fetch, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), onFailure = () => '', onFinish = () => {} }) {
  // Deployment values: environment only, never in the admin panel or the repository.
  const litellmUrl = String(env.VERTALER_LITELLM_URL || env.LITELLM_URL || 'http://litellm:4000').replace(/\/+$/, '').replace(/\/v1$/, '');
  const litellmKey = String(env.VERTALER_LITELLM_API_KEY || env.LITELLM_API_KEY || '').trim();
  const reader = createDocumentReader({
    extractorUrl: env.VERTALER_EXTRACTOR_URL || env.VERSIMPELAAR_EXTRACTOR_URL || 'http://govchat-upload-extractor:8000/text',
    jwtSecret: env.JWT_SECRET || '', fetch: fetchImpl,
  });
  const config = () => settings.current();
  const filename = path.join(dataDir, 'vertaler-state.json');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  let records = [];
  if (fs.existsSync(filename)) {
    const stored = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (stored.version !== 1 || !Array.isArray(stored.records)) throw new Error('Invalid Vertaler history store');
    const seen = new Set();
    for (const r of stored.records) {
      if (!r || typeof r !== 'object' || !/^[a-f0-9-]{36}$/.test(r.id) || seen.has(r.id) || !/^[a-f0-9]{64}$/.test(r.owner) || !['job', 'upload'].includes(r.type) || !Number.isFinite(r.createdAt) || !Number.isFinite(r.expiresAt)) throw new Error('Invalid Vertaler history record');
      seen.add(r.id);
      if (r.type === 'job') {
        if (!['queued', 'running', 'completed', 'failed', 'cancelled'].includes(r.status) || typeof r.title !== 'string' || !r.title) throw new Error('Invalid Vertaler job record');
        // Hard ceilings, not the current settings: records stay readable when an
        // administrator lowers a limit or removes a language.
        const input = core.input(r.input);
        if (r.status === 'completed') core.result(r.result, input);
      } else if (typeof r.filename !== 'string' || typeof r.text !== 'string' || !r.text) throw new Error('Invalid Vertaler upload record');
    }
    records = stored.records;
  }
  const owner = user => crypto.createHash('sha256').update(user).digest('hex');
  const controllers = new Map(), queue = [], extracting = new Set();
  let active = 0, closed = false;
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
    record.status = 'failed'; record.error = { code: 'SERVER_RESTARTED' }; record.updatedAt = now();
  }
  purge(); persist();
  const timer = setInterval(purge, 60000); timer.unref();

  const find = (user, id, type) => {
    purge();
    const record = records.find(r => r.owner === owner(user) && r.id === id && r.type === type);
    if (!record) error(404, 'NOT_FOUND', 'Item niet gevonden');
    return record;
  };
  const publicRecord = record => { const { owner: ignored, type: ignoredType, ...visible } = record; return structuredClone(visible); };
  const list = (user, type) => { purge(); return records.filter(r => r.owner === owner(user) && r.type === type).sort((a, b) => b.createdAt - a.createdAt); };
  function summary(record) {
    const visible = publicRecord(record); delete visible.input; delete visible.result;
    // Enough for a recognisable list, without the text itself.
    visible.sourceLanguage = record.input.source_language; visible.targetLanguage = record.input.target_language;
    if (record.result) { visible.resultStatus = record.result.status; visible.needsReview = Object.values(record.result.checks).includes(false); }
    return visible;
  }
  function safeTitle(title, fallback) {
    if (title === undefined) return fallback;
    if (typeof title !== 'string' || !title.trim() || title.length > 160 || /[\x00-\x1f]/.test(title)) error(400, 'INVALID_TITLE', 'Titel moet 1 tot 160 tekens bevatten');
    return title.trim();
  }
  function defaultTitle(text) {
    const line = text.split('\n').map(l => l.trim()).find(Boolean) || 'Vertaling';
    return line.length > 60 ? line.slice(0, 57).replace(/\s+\S*$/, '') + '…' : line;
  }

  // One model call through LiteLLM. Errors carry only a code; provider
  // messages never reach the user or the stored record.
  async function complete(messages, signal) {
    if (!litellmKey) throw Object.assign(new Error('not configured'), { code: 'MODEL_NOT_CONFIGURED' });
    const coded = code => Object.assign(new Error(code), { code });
    const length = messages.reduce((sum, m) => sum + m.content.length, 0);
    for (let transient = 0; ; transient++) {
      let response;
      try {
        response = await fetchImpl(`${litellmUrl}/v1/chat/completions`, {
          method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${litellmKey}`, 'Content-Type': 'application/json' },
          // max_completion_tokens: reasoning models count their thinking in this budget.
          body: JSON.stringify({ model: config().model, messages, max_completion_tokens: Math.min(32000, Math.ceil(length / 2) + 4000) }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(config().timeoutMs)]),
        });
      } catch (e) {
        if (signal.aborted) throw e;
        if (transient < 2) { await sleep(2000 * (transient + 1)); continue; }
        throw coded('MODEL_UNAVAILABLE');
      }
      const raw = await response.text();
      if (!response.ok) {
        if (/content[_ ]?filter|content management policy|ResponsibleAIPolicyViolation/i.test(raw)) throw coded('CONTENT_FILTERED');
        const retryable = response.status === 429 || response.status === 408 || response.status >= 500;
        if (retryable && transient < (response.status === 429 ? 4 : 2)) {
          const after = Number(response.headers.get('retry-after')) || 0;
          await sleep(Math.min(60000, Math.max(after * 1000, 2000 * (transient + 1)))); continue;
        }
        throw coded('MODEL_UNAVAILABLE');
      }
      let choice;
      try { choice = JSON.parse(raw)?.choices?.[0]; } catch { throw coded('INVALID_MODEL_OUTPUT'); }
      if (choice?.finish_reason === 'content_filter') throw coded('CONTENT_FILTERED');
      if (typeof choice?.message?.refusal === 'string' && choice.message.refusal) throw coded('MODEL_REFUSED');
      // A cut-off answer (finish_reason "length") would be an incomplete translation.
      if (!choice || choice.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') throw coded('INVALID_MODEL_OUTPUT');
      return choice.message.content;
    }
  }
  async function run(id) {
    const record = records.find(r => r.id === id && r.status === 'queued');
    if (!record) return;
    const controller = new AbortController(); controllers.set(id, controller);
    record.status = 'running'; record.updatedAt = now(); persist();
    const live = () => records.includes(record) && record.status === 'running';
    try {
      const result = await core.translate(record.input, messages => complete(messages, controller.signal), {
        chunkChars: config().chunkChars, concurrency: config().chunkConcurrency, signal: controller.signal,
        progress: (done, total) => {
          controller.signal.throwIfAborted();
          if (!live()) return;
          record.progress = { completedChunks: done, totalChunks: total, percent: Math.round(done / total * 100) };
          record.updatedAt = now(); persist();
        },
      });
      if (!live()) return;
      record.result = result; record.status = 'completed'; record.updatedAt = now(); persist();
      try { onFinish({ app: 'vertaler', ok: true, durationMs: now() - record.createdAt, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
    } catch (e) {
      if (records.includes(record) && record.status === 'running') {
        const codes = ['MODEL_NOT_CONFIGURED', 'MODEL_UNAVAILABLE', 'INVALID_RESULT', 'TOO_MANY_CHUNKS'];
        record.status = 'failed'; record.updatedAt = now();
        record.error = { code: codes.includes(e.code) ? e.code : 'TRANSLATION_FAILED' };
        // Referentiecode voor de helpdesk; staat ook in de logregel van deze fout.
        const reference = onFailure({ part: 'vertaler', code: record.error.code });
        if (reference) record.error.reference = reference;
        persist();
        try { onFinish({ app: 'vertaler', ok: false, durationMs: now() - record.createdAt, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
      }
    } finally { controllers.delete(id); }
  }
  function drain() {
    if (closed) return;
    while (active < config().concurrency && queue.length) {
      const id = queue.shift(); active++;
      run(id).catch(() => { /* a persistence failure is never turned into success */ }).finally(() => { active--; drain(); });
    }
  }
  const enabled = () => { if (!config().enabled) error(404, 'DISABLED', 'De Vertaler staat uit'); };
  function createJob(user, body) {
    enabled();
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['text', 'source_language', 'target_language', 'tone', 'preserved_words', 'title'].includes(k))) error(400, 'INVALID_INPUT', 'Ongeldige velden');
    const { title, ...fields } = body;
    let input, pieces;
    try {
      input = core.input(fields, { maxChars: config().maxChars, languages: config().languages });
      pieces = core.chunk(input.text, config().chunkChars);
    } catch (e) {
      if (!Object.hasOwn(INPUT_STATUS, e.code)) throw e;
      error(INPUT_STATUS[e.code], e.code, INPUT_MESSAGES[e.code]);
    }
    const mine = list(user, 'job');
    const busy = mine.filter(r => ['running', 'queued'].includes(r.status)).length;
    if (busy >= 2 || records.filter(r => ['running', 'queued'].includes(r.status)).length >= 100) error(429, 'QUEUE_FULL', 'Er staan te veel verzoeken in de wachtrij');
    if (!litellmKey) error(503, 'MODEL_NOT_CONFIGURED', 'De Vertaler is niet geconfigureerd');
    const record = {
      id: crypto.randomUUID(), type: 'job', owner: owner(user), title: safeTitle(title, defaultTitle(input.text)),
      createdAt: now(), updatedAt: now(), expiresAt: now() + config().retentionDays * 86400000,
      status: 'queued', input, progress: { completedChunks: 0, totalChunks: pieces.length, percent: 0 },
    };
    // Oldest finished items make room when the personal limit is reached.
    const finished = mine.filter(r => !['running', 'queued'].includes(r.status));
    const remove = new Set(finished.slice(Math.max(0, config().historyLimit - 1 - busy)).map(r => r.id));
    records = records.filter(r => !remove.has(r.id)); records.push(record); persist();
    queue.push(record.id); setImmediate(drain);
    return publicRecord(record);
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
  async function upload(user, bytes, name) {
    enabled();
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > config().maxUploadBytes) error(413, 'UPLOAD_TOO_LARGE', 'Bestand is leeg of te groot');
    let uploadName;
    try { uploadName = decodeURIComponent(name || ''); } catch { error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam'); }
    if (!uploadName || uploadName.length > 180 || /[\/\\\x00-\x1f]/.test(uploadName)) error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam');
    if (!reader.extensions().filter(ext => FORMATS.includes(ext)).includes(extensionOf(uploadName))) error(415, 'UNSUPPORTED_FORMAT', 'Dit bestandstype wordt niet ondersteund');
    if (list(user, 'upload').length >= 10) error(429, 'UPLOAD_LIMIT', 'Verwijder eerst een eerder geüpload document');
    if (extracting.size >= config().concurrency || extracting.has(user)) error(429, 'EXTRACTOR_BUSY', 'Documentextractie is bezet');
    extracting.add(user);
    try {
      let text;
      try { text = await reader.read(user, bytes, uploadName); }
      catch (e) { if (e instanceof DocumentError) error(e.status, e.code, e.message); throw e; }
      // Nothing is shortened silently: a document over the limit is refused.
      if (text.length > config().maxChars) error(413, 'INPUT_TOO_LARGE', 'De uitgelezen tekst overschrijdt de tekenlimiet. Er is niets ingekort.');
      const record = { id: crypto.randomUUID(), owner: owner(user), type: 'upload', filename: uploadName, text, characters: text.length, bytes: bytes.length, createdAt: now(), expiresAt: now() + 86400000 };
      records.push(record); persist();
      return publicRecord(record);
    } finally { extracting.delete(user); }
  }
  function publicConfig() {
    enabled();
    const c = config();
    return {
      languages: c.languages.map(publicLanguage), sourceLanguages: [{ code: AUTO, name: 'Taal herkennen' }, ...c.languages.map(publicLanguage)],
      defaultTargetLanguage: c.defaultTargetLanguage, tones: TONES, defaultTone: c.defaultTone, defaultPreservedWords: c.defaultPreservedWords,
      maxCharacters: c.maxChars, maxUploadBytes: c.maxUploadBytes, formats: reader.extensions().filter(ext => FORMATS.includes(ext)),
      retentionDays: c.retentionDays, historyLimit: c.historyLimit, uploadRetentionHours: 24, maxUploads: 10, maxActiveJobs: 2,
    };
  }
  return {
    config, publicConfig, createJob, upload, cancel, remove, enabled,
    getJob: (user, id) => publicRecord(find(user, id, 'job')),
    jobs: user => list(user, 'job').map(summary),
    history: user => list(user, 'job').filter(r => r.status === 'completed').map(summary),
    getHistory: (user, id) => { const r = find(user, id, 'job'); if (r.status !== 'completed') error(404, 'NOT_FOUND', 'Item niet gevonden'); return publicRecord(r); },
    rename: (user, id, title) => { const r = find(user, id, 'job'); r.title = safeTitle(title, r.title); r.updatedAt = now(); persist(); return publicRecord(r); },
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
    state: () => ({ active, queued: queue.length, modelConfigured: Boolean(litellmKey), documentsAvailable: reader.officeAvailable }),
    close: () => { closed = true; queue.length = 0; clearInterval(timer); for (const controller of controllers.values()) controller.abort(); },
  };
}

module.exports = { createVertalerService, ApiError, FORMATS, MAX_BYTES_CEILING };
