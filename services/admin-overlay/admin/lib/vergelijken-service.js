'use strict';
// Backend of the app Vergelijken: per-user comparisons of two versions of a
// document, on the same pattern as the Vertaler. The comparison itself is
// computed here without a language model. Only when the user asks for it,
// the changes found go through LiteLLM for a short explanation per change.
// Documents are read by the shared upload extractor; only text is stored,
// never the uploaded file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const core = require('./vergelijken-core');
const { renderDocx, safeFilename } = require('./vergelijken-export');
const { createDocumentReader, DocumentError, MAX_BYTES_CEILING, extensionOf } = require('./transcriptie-documents');

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const error = (status, code, message) => { throw new ApiError(status, code, message); };
const FORMATS = ['pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'md'];
const INPUT_STATUS = { INVALID_INPUT: 400, INPUT_TOO_LARGE: 413 };
const INPUT_MESSAGES = { INVALID_INPUT: 'Vul beide versies in', INPUT_TOO_LARGE: 'Een van de teksten overschrijdt de tekenlimiet' };
const ACTIVE = ['queued', 'running'];
const EXPLANATION_STATES = ['none', ...ACTIVE, 'completed', 'failed', 'cancelled'];

function createVergelijkenService({ dataDir, settings, env = process.env, fetchImpl = fetch, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), onFailure = () => '', onFinish = () => {} }) {
  // Deployment values: environment only, never in the admin panel or the repository.
  const litellmUrl = String(env.VERGELIJKEN_LITELLM_URL || env.LITELLM_URL || 'http://litellm:4000').replace(/\/+$/, '').replace(/\/v1$/, '');
  const litellmKey = String(env.VERGELIJKEN_LITELLM_API_KEY || env.LITELLM_API_KEY || '').trim();
  const reader = createDocumentReader({
    extractorUrl: env.VERGELIJKEN_EXTRACTOR_URL || env.VERSIMPELAAR_EXTRACTOR_URL || 'http://govchat-upload-extractor:8000/text',
    jwtSecret: env.JWT_SECRET || '', fetch: fetchImpl,
  });
  const config = () => settings.current();
  const filename = path.join(dataDir, 'vergelijken-state.json');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  let records = [];
  if (fs.existsSync(filename)) {
    const stored = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (stored.version !== 1 || !Array.isArray(stored.records)) throw new Error('Invalid Vergelijken history store');
    const seen = new Set();
    for (const r of stored.records) {
      if (!r || typeof r !== 'object' || !/^[a-f0-9-]{36}$/.test(r.id) || seen.has(r.id) || !/^[a-f0-9]{64}$/.test(r.owner) || !Number.isFinite(r.createdAt) || !Number.isFinite(r.expiresAt)
        || typeof r.title !== 'string' || !r.title || !r.explanation || !EXPLANATION_STATES.includes(r.explanation.status)) throw new Error('Invalid Vergelijken history record');
      core.result(r.result);
      seen.add(r.id);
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
  for (const record of records) if (ACTIVE.includes(record.explanation.status)) {
    record.explanation = { status: 'failed', error: { code: 'SERVER_RESTARTED' } }; record.updatedAt = now();
  }
  purge(); persist();
  const timer = setInterval(purge, 60000); timer.unref();

  const find = (user, id) => {
    purge();
    const record = records.find(r => r.owner === owner(user) && r.id === id);
    if (!record) error(404, 'NOT_FOUND', 'Item niet gevonden');
    return record;
  };
  const publicRecord = record => { const { owner: ignored, ...visible } = record; return structuredClone(visible); };
  const list = user => { purge(); return records.filter(r => r.owner === owner(user)).sort((a, b) => b.createdAt - a.createdAt); };
  // Enough for a recognisable list, without the text itself.
  function summary(record) {
    const { result, explanation } = record;
    return { id: record.id, title: record.title, createdAt: record.createdAt, updatedAt: record.updatedAt, expiresAt: record.expiresAt,
      stats: structuredClone(result.stats), identical: result.identical, wasName: result.was_name, wordtName: result.wordt_name, explanationStatus: explanation.status };
  }
  function safeTitle(title, fallback) {
    if (title === undefined) return fallback;
    if (typeof title !== 'string' || !title.trim() || title.length > 160 || /[\x00-\x1f]/.test(title)) error(400, 'INVALID_TITLE', 'Titel moet 1 tot 160 tekens bevatten');
    return title.trim();
  }
  function defaultTitle(input) {
    const name = (input.wordt_name || input.was_name).replace(/\.[A-Za-z0-9]{1,5}$/, '');
    const line = name || input.wordt.split('\n').map(l => l.trim()).find(Boolean) || 'Vergelijking';
    return line.length > 60 ? line.slice(0, 57).replace(/\s+\S*$/, '') + '…' : line;
  }

  // One model call through LiteLLM. Errors carry only a code; provider
  // messages never reach the user or the stored record.
  async function complete(messages, signal) {
    if (!litellmKey) throw Object.assign(new Error('not configured'), { code: 'MODEL_NOT_CONFIGURED' });
    const coded = code => Object.assign(new Error(code), { code });
    for (let transient = 0; ; transient++) {
      let response;
      try {
        response = await fetchImpl(`${litellmUrl}/v1/chat/completions`, {
          method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${litellmKey}`, 'Content-Type': 'application/json' },
          // max_completion_tokens: reasoning models count their thinking in this budget.
          body: JSON.stringify({ model: config().model, messages, max_completion_tokens: 8000 }),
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
      if (!choice || choice.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') throw coded('INVALID_MODEL_OUTPUT');
      return choice.message.content;
    }
  }
  async function run(id) {
    const record = records.find(r => r.id === id && r.explanation.status === 'queued');
    if (!record) return;
    const controller = new AbortController(); controllers.set(id, controller);
    const started = now();
    record.explanation = { status: 'running', progress: { done: 0, total: 1, percent: 0 } }; record.updatedAt = now(); persist();
    const live = () => records.includes(record) && record.explanation.status === 'running';
    try {
      const found = await core.explain(record.result.rows, messages => complete(messages, controller.signal), {
        maxRows: config().maxExplainRows, signal: controller.signal,
        progress: (done, total) => {
          controller.signal.throwIfAborted();
          if (!live()) return;
          record.explanation.progress = { done, total, percent: Math.round(done / total * 100) }; record.updatedAt = now(); persist();
        },
      });
      if (!live()) return;
      // A note the user wrote in the meantime is never overwritten.
      for (const entry of record.result.rows) {
        const note = found.notes.get(entry.id);
        if (note && entry.note?.source !== 'user') { entry.note = { text: note.text, source: 'ai' }; entry.kind = note.kind; }
      }
      record.explanation = { status: 'completed', summary: found.summary, missing: found.missing, skipped: found.skipped }; record.updatedAt = now(); persist();
      try { onFinish({ app: 'vergelijken', ok: true, durationMs: now() - started, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
    } catch (e) {
      if (records.includes(record) && record.explanation.status === 'running') {
        const codes = ['MODEL_NOT_CONFIGURED', 'MODEL_UNAVAILABLE', 'CONTENT_FILTERED', 'MODEL_REFUSED', 'INVALID_MODEL_OUTPUT'];
        record.explanation = { status: 'failed', error: { code: codes.includes(e.code) ? e.code : 'EXPLANATION_FAILED' } }; record.updatedAt = now();
        // Referentiecode voor de helpdesk; staat ook in de logregel van deze fout.
        const reference = onFailure({ part: 'vergelijken', code: record.explanation.error.code });
        if (reference) record.explanation.error.reference = reference;
        persist();
        try { onFinish({ app: 'vergelijken', ok: false, durationMs: now() - started, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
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
  const enabled = () => { if (!config().enabled) error(404, 'DISABLED', 'Vergelijken staat uit'); };
  function queueExplanation(record, user) {
    if (!config().aiEnabled) error(403, 'AI_DISABLED', 'Toelichting door AI staat uit');
    if (!litellmKey) error(503, 'MODEL_NOT_CONFIGURED', 'Het taalmodel is niet geconfigureerd');
    if (!core.explainBatches(record.result.rows, { maxRows: 1 }).length) error(409, 'NOTHING_TO_EXPLAIN', 'Er zijn geen wijzigingen om toe te lichten');
    const busy = list(user).filter(r => ACTIVE.includes(r.explanation.status)).length;
    if (busy >= 2 || records.filter(r => ACTIVE.includes(r.explanation.status)).length >= 100) error(429, 'QUEUE_FULL', 'Er staan te veel verzoeken in de wachtrij');
    record.explanation = { status: 'queued', progress: { done: 0, total: 1, percent: 0 } }; record.updatedAt = now();
    queue.push(record.id); setImmediate(drain);
  }
  function create(user, body) {
    enabled();
    if (!body || typeof body !== 'object' || Array.isArray(body)) error(400, 'INVALID_INPUT', 'Ongeldige velden');
    const { title, ...fields } = body;
    let result, input;
    try {
      input = core.input(fields, { maxChars: config().maxChars });
      result = core.compare(fields, { maxChars: config().maxChars });
    } catch (e) {
      if (!Object.hasOwn(INPUT_STATUS, e.code)) throw e;
      error(INPUT_STATUS[e.code], e.code, INPUT_MESSAGES[e.code]);
    }
    const record = {
      id: crypto.randomUUID(), owner: owner(user), title: safeTitle(title, defaultTitle(input)),
      createdAt: now(), updatedAt: now(), expiresAt: now() + config().retentionDays * 86400000,
      result, explanation: { status: 'none' },
    };
    // The explanation is an extra: when it cannot start, the comparison is still delivered.
    if (input.explain && !result.identical) { try { queueExplanation(record, user); } catch (e) { if (!(e instanceof ApiError)) throw e; record.explanation = { status: 'failed', error: { code: e.code } }; } }
    // Oldest items make room when the personal limit is reached.
    const mine = list(user);
    const remove = new Set(mine.filter(r => !ACTIVE.includes(r.explanation.status)).slice(Math.max(0, config().historyLimit - 1)).map(r => r.id));
    records = records.filter(r => !remove.has(r.id)); records.push(record); persist();
    // Without AI the comparison is the whole task; with AI the task ends when the explanation does.
    if (record.explanation.status === 'none') { try { onFinish({ app: 'vergelijken', ok: true, durationMs: 0, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ } }
    return publicRecord(record);
  }
  function startExplanation(user, id) {
    enabled();
    const record = find(user, id);
    if (ACTIVE.includes(record.explanation.status)) return publicRecord(record);
    queueExplanation(record, user); persist();
    return publicRecord(record);
  }
  function cancelExplanation(user, id) {
    const record = find(user, id);
    if (ACTIVE.includes(record.explanation.status)) { record.explanation = { status: 'cancelled' }; record.updatedAt = now(); controllers.get(id)?.abort(); persist(); }
    return publicRecord(record);
  }
  function remove(user, id) {
    const record = find(user, id);
    controllers.get(id)?.abort();
    records = records.filter(item => item !== record); persist();
  }
  // The user's own explanation of one change; an empty text removes it.
  function setNote(user, id, rowId, text) {
    const record = find(user, id);
    const entry = record.result.rows.find(r => r.id === rowId);
    if (!entry) error(404, 'NOT_FOUND', 'Wijziging niet gevonden');
    if (typeof text !== 'string' || text.length > core.MAX_NOTE_CHARS || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) error(400, 'INVALID_NOTE', `Een toelichting mag maximaal ${core.MAX_NOTE_CHARS} tekens hebben`);
    const value = text.replace(/\s+/g, ' ').trim();
    if (value) entry.note = { text: value, source: entry.note?.source === 'ai' && entry.note.text === value ? 'ai' : 'user' }; else delete entry.note;
    record.updatedAt = now(); persist();
    return structuredClone(entry);
  }
  // Reads one document; nothing is stored. The text goes back to the page,
  // where the user checks it before comparing.
  async function extract(user, bytes, name) {
    enabled();
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > config().maxUploadBytes) error(413, 'UPLOAD_TOO_LARGE', 'Bestand is leeg of te groot');
    let uploadName;
    try { uploadName = decodeURIComponent(name || ''); } catch { error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam'); }
    if (!uploadName || uploadName.length > 180 || /[\/\\\x00-\x1f]/.test(uploadName)) error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam');
    if (!reader.extensions().filter(ext => FORMATS.includes(ext)).includes(extensionOf(uploadName))) error(415, 'UNSUPPORTED_FORMAT', 'Dit bestandstype wordt niet ondersteund');
    if (extracting.size >= 4 || extracting.has(user)) error(429, 'EXTRACTOR_BUSY', 'Documentextractie is bezet');
    extracting.add(user);
    try {
      let text;
      try { text = await reader.read(user, bytes, uploadName); }
      catch (e) { if (e instanceof DocumentError) error(e.status, e.code, e.message); throw e; }
      // Nothing is shortened silently: a document over the limit is refused.
      if (text.length > config().maxChars) error(413, 'INPUT_TOO_LARGE', 'De uitgelezen tekst overschrijdt de tekenlimiet. Er is niets ingekort.');
      return { filename: uploadName, text, characters: text.length };
    } finally { extracting.delete(user); }
  }
  // `layout` false leaves out changes in only capitals, punctuation or numbering.
  async function exportDocx(user, id, { notes = true, layout = true } = {}) {
    const record = find(user, id), c = config();
    const minor = entry => entry.flags.includes('opmaak') || entry.flags.includes('nummering');
    const rows = record.result.rows.filter(entry => layout || !minor(entry));
    const buffer = await renderDocx({
      title: record.title, rows, stats: record.result.stats, labels: { old: c.labelOld, new: c.labelNew },
      names: { was: record.result.was_name, wordt: record.result.wordt_name }, hidden: record.result.rows.length - rows.length,
      withNotes: notes && rows.some(entry => entry.note), summary: notes && record.explanation.status === 'completed' ? record.explanation.summary || [] : [], now: new Date(now()),
    });
    return { buffer, filename: `was-wordt-${safeFilename(record.title, 'vergelijking')}.docx` };
  }
  function publicConfig() {
    enabled();
    const c = config();
    return {
      labels: { old: c.labelOld, new: c.labelNew }, ai: { available: c.aiEnabled && Boolean(litellmKey), default: c.aiEnabled && c.aiDefault, maxRows: c.maxExplainRows },
      maxCharacters: c.maxChars, maxUploadBytes: c.maxUploadBytes, formats: reader.extensions().filter(ext => FORMATS.includes(ext)),
      retentionDays: c.retentionDays, historyLimit: c.historyLimit, maxNoteCharacters: core.MAX_NOTE_CHARS,
    };
  }
  return {
    config, publicConfig, create, remove, enabled, extract, setNote, startExplanation, cancelExplanation, exportDocx,
    get: (user, id) => publicRecord(find(user, id)),
    list: user => list(user).map(summary),
    rename: (user, id, title) => { const r = find(user, id); r.title = safeTitle(title, r.title); r.updatedAt = now(); persist(); return summary(r); },
    // AVG-verzoeken (docs/avg-verzoeken.md): alles van één gebruiker tellen, exporteren of verwijderen.
    privacyCount: user => records.filter(r => r.owner === owner(user)).length,
    privacyExport: user => records.filter(r => r.owner === owner(user)).map(r => ({ name: `vergelijkingen/${r.id}.json`, data: JSON.stringify(publicRecord(r), null, 2) })),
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

module.exports = { createVergelijkenService, ApiError, MAX_BYTES_CEILING, FORMATS };
