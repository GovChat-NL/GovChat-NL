'use strict';
// Transcription service: sessions per user, audio chunks transcribed through
// LiteLLM in a bounded queue, uploads split on pauses with ffmpeg, and
// AI work-outs (minutes, actions, decisions) through the chat model.
//
// Storage: <dataDir>/transcriptie/<userId>/<sessionId>/
//   session.json      metadata, chunk states, segments, outputs
//   audio/<n>.wav     16 kHz mono chunks, removed after the retention window
//   upload.<ext>      an uploaded recording until it has been split
//   documents/<id>.txt  text of a document the user added to the meeting

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const audio = require('./transcriptie-audio');
const prompts = require('./transcriptie-prompts');
const documents = require('./transcriptie-documents');

class ApiError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const USER_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SOURCES = new Set(['mic', 'meeting', 'upload']);
const MARKER_KINDS = new Set(['besluit', 'actie', 'belangrijk']);
const LANGUAGES = new Set(['nl', 'en', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'tr', 'ar', 'uk', 'auto']);
const UPLOAD_EXTENSIONS = new Set(['mp3', 'm4a', 'wav', 'mp4', 'webm', 'ogg', 'oga', 'opus', 'aac', 'flac', 'mov', 'mkv', 'wma', 'amr', '3gp']);
// Whisper produces these on silence or noise; never show them as speech.
const HALLUCINATIONS = [
  /^ondertiteling(en)? (door|van)/i, /^ondertiteld door/i, /^bedankt voor het kijken/i,
  /^bedankt voor (uw|jullie) aandacht\.?$/i, /^tv gelderland/i, /^thanks for watching/i, /^subtitles by/i,
  /^\[?muziek\]?$/i, /^\(?stilte\)?$/i, /^♪+$/, /^\.+$/, /^ik zie je in de volgende video/i, /^abonneer/i,
];

// Model output is stored and shown as text: keep printable characters, tabs and
// newlines; drop other control characters, lone surrogates and noncharacters.
function printableText(value) {
  const input = String(value ?? '');
  const codes = [];
  for (let i = 0; i < input.length; i++) {
    const cp = input.codePointAt(i);
    if (cp > 0xffff) i++;
    const control = (cp < 0x20 && cp !== 0x09 && cp !== 0x0a) || (cp >= 0x7f && cp < 0xa0);
    const surrogate = cp >= 0xd800 && cp <= 0xdfff;
    const nonchar = (cp >= 0xfdd0 && cp <= 0xfdef) || (cp & 0xfffe) === 0xfffe;
    if (!control && !surrogate && !nonchar) codes.push(cp);
  }
  let out = '';
  for (let i = 0; i < codes.length; i += 4096) out += String.fromCodePoint(...codes.slice(i, i + 4096));
  return out;
}

// Plain text that marks a subtitle credit wherever it appears.
const HALLUCINATION_SNIPPETS = ['amara.org'];

function now() { return Date.now(); }
function newId(prefix) { return `${prefix}${now().toString(36)}${crypto.randomBytes(6).toString('hex')}`; }
function clampInt(v, lo, hi, dflt) { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; }
function cleanText(v, max) { return String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function isHallucination(text) {
  const t = String(text || '').trim();
  return !t || HALLUCINATIONS.some(re => re.test(t)) || HALLUCINATION_SNIPPETS.some(x => t.toLowerCase().includes(x));
}

// Removes words the previous chunk already ended with (overlap or repeated
// prompt). Compares up to 12 normalised words.
function dedupeOverlap(previous, incoming) {
  const norm = w => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const prev = String(previous || '').split(/\s+/).filter(Boolean).slice(-12).map(norm);
  const words = String(incoming || '').split(/\s+/).filter(Boolean);
  for (let k = Math.min(prev.length, words.length, 12); k >= 3; k--) {
    const head = words.slice(0, k).map(norm).join(' ');
    if (prev.slice(-k).join(' ') === head) return words.slice(k).join(' ');
  }
  return words.join(' ');
}

function runningFor(jobs, user) { let n = 0; for (const j of jobs) if (j.user === user) n++; return n; }
// Takes the next job from the queue: live before upload, uploads only while
// fewer than uploadSlots uploads run, and the user with the fewest running
// jobs first; within that, oldest first.
function pickJob(queue, running, { uploadSlots = Infinity } = {}) {
  let uploadsRunning = 0; for (const j of running) if (j.live === false) uploadsRunning++;
  let best = -1, bestScore = Infinity;
  for (let i = 0; i < queue.length; i++) {
    const j = queue[i];
    if (j.live === false && uploadsRunning >= uploadSlots) continue;
    const score = (j.live === false ? 1e12 : 0) + runningFor(running, j.user) * 1e9 + i;
    if (score < bestScore) { best = i; bestScore = score; }
  }
  return best < 0 ? null : queue.splice(best, 1)[0];
}

const LIVE_PREVIEW = new Set(['off', 'local']);
const CHUNK_MIN_RANGE = [2000, 20000];
const CHUNK_PAUSE_RANGE = [150, 2000];
const DOC_COUNT_RANGE = [1, 20];
const DOC_BYTES_RANGE = [64 * 1024, documents.MAX_BYTES_CEILING];
const DOC_CHARS_RANGE = [2000, 400000];

function createTranscriptieService(options = {}) {
  const config = {
    enabled: options.enabled !== false,
    dataDir: path.join(options.dataDir || '/data', 'transcriptie'),
    litellmUrl: String(options.litellmUrl || 'http://litellm:4000').replace(/\/$/, ''),
    litellmKey: String(options.litellmKey || ''),
    sttModel: options.sttModel || 'gpt-4o-transcribe',
    llmModel: options.llmModel || 'govchat-default',
    sttTimeoutMs: clampInt(options.sttTimeoutMs, 10000, 600000, 180000),
    llmTimeoutMs: clampInt(options.llmTimeoutMs, 10000, 900000, 300000),
    sttConcurrency: clampInt(options.sttConcurrency, 1, 16, 3),
    llmConcurrency: clampInt(options.llmConcurrency, 1, 8, 2),
    // Fallbacks; the admin settings file (see adminSettings) overrides them.
    retentionDays: clampInt(options.retentionDays, 1, 3650, 30),
    retentionDaysMax: clampInt(options.retentionDaysMax, 1, 3650, 365),
    // Live recording is cut into fragments at a pause once a fragment is at
    // least chunkMinMs long; a pause is chunkPauseMs of silence.
    chunkMinMs: clampInt(options.chunkMinMs, CHUNK_MIN_RANGE[0], CHUNK_MIN_RANGE[1], 4000),
    chunkPauseMs: clampInt(options.chunkPauseMs, CHUNK_PAUSE_RANGE[0], CHUNK_PAUSE_RANGE[1], 350),
    // Shown with everything the AI made: "Gemaakt door <aiLabel>".
    aiLabel: cleanText(options.aiLabel, 80) || cleanText(options.appTitle, 60) || 'GovChat-NL',
    // Live preview from the browser's own speech recognition, while the
    // server transcribes: 'off', or 'local' (only on-device recognition,
    // never a cloud service of the browser maker).
    livePreview: LIVE_PREVIEW.has(String(options.livePreview || '').trim()) ? String(options.livePreview).trim() : 'off',
    // Audio is never kept: it is deleted as soon as a chunk is transcribed.
    // Audio of a chunk that failed is kept this long so it can be retried.
    failedAudioHours: clampInt(options.failedAudioHours, 1, 24 * 7, 24),
    maxChunkBytes: clampInt(options.maxChunkBytes, 64 * 1024, 32 * 1024 * 1024, 4 * 1024 * 1024),
    maxUploadBytes: clampInt(options.maxUploadBytes, 1024 * 1024, 4 * 1024 * 1024 * 1024, 1024 * 1024 * 1024),
    maxDurationMs: clampInt(options.maxDurationMs, 60000, 24 * 3600 * 1000, 8 * 3600 * 1000),
    maxSessionsPerUser: clampInt(options.maxSessionsPerUser, 10, 5000, 500),
    llmPartChars: clampInt(options.llmPartChars, 10000, 400000, 60000),
    // Quota per user, so one account cannot fill the disk or run up costs.
    maxActiveUploadsPerUser: clampInt(options.maxActiveUploadsPerUser, 1, 10, 2),
    maxQueuedChunksPerUser: clampInt(options.maxQueuedChunksPerUser, 20, 5000, 300),
    maxChunksPerSession: clampInt(options.maxChunksPerSession, 100, 20000, 10000),
    dailyAudioMinutes: clampInt(options.dailyAudioMinutes, 10, 24 * 60 * 7, 12 * 60),
    dailyOutputs: clampInt(options.dailyOutputs, 10, 10000, 300),
    maxQueuedOutputsPerUser: clampInt(options.maxQueuedOutputsPerUser, 1, 100, 10),
    ffmpegConcurrency: clampInt(options.ffmpegConcurrency, 1, 8, 2),
    ffmpegTimeoutMs: clampInt(options.ffmpegTimeoutMs, 60000, 4 * 3600000, 20 * 60000),
    minFreeDiskBytes: clampInt(options.minFreeDiskBytes, 0, 1024 * 1024 * 1024 * 1024, 2 * 1024 * 1024 * 1024),
    auditMaxBytes: clampInt(options.auditMaxBytes, 64 * 1024, 1024 * 1024 * 1024, 10 * 1024 * 1024),
    auditKeepFiles: clampInt(options.auditKeepFiles, 1, 100, 12),
    ffmpegPath: options.ffmpegPath || 'ffmpeg',
    // Documents with a meeting (slides, agenda): only their text is kept.
    // The first four are fallbacks; the admin settings file overrides them.
    documentsEnabled: options.documentsEnabled !== false && String(options.documentsEnabled) !== 'false',
    documentsMaxCount: clampInt(options.documentsMaxCount, DOC_COUNT_RANGE[0], DOC_COUNT_RANGE[1], 5),
    documentsMaxBytes: clampInt(options.documentsMaxBytes, DOC_BYTES_RANGE[0], DOC_BYTES_RANGE[1], 10 * 1024 * 1024),
    // Characters of all documents together that go to the language model.
    documentsMaxChars: clampInt(options.documentsMaxChars, DOC_CHARS_RANGE[0], DOC_CHARS_RANGE[1], 40000),
    documentStoreChars: clampInt(options.documentStoreChars, 10000, 2000000, 400000),
    documentConcurrency: clampInt(options.documentConcurrency, 1, 8, 2),
    dailyDocuments: clampInt(options.dailyDocuments, 5, 1000, 50),
  };
  const reader = documents.createDocumentReader({
    extractorUrl: options.extractorUrl, jwtSecret: options.jwtSecret, timeoutMs: options.extractionTimeoutMs, fetch: options.fetch,
  });
  const fetchImpl = options.fetch || globalThis.fetch;
  const log = options.logger || console;

  const cache = new Map(); // `${user}/${id}` -> session
  const writeTimers = new Map();
  const sttQueue = [];
  const llmQueue = [];
  let sttActive = 0;
  let llmActive = 0;
  const listeners = new Set();

  // ── storage ───────────────────────────────────────────────────────
  function userDir(user) {
    if (!USER_RE.test(String(user || ''))) throw new ApiError(401, 'UNAUTHORIZED', 'Niet ingelogd');
    return path.join(config.dataDir, user);
  }
  function sessionDir(user, id) {
    if (!ID_RE.test(String(id || ''))) throw new ApiError(404, 'NOT_FOUND', 'Sessie niet gevonden');
    return path.join(userDir(user), id);
  }
  function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  }
  function writeNow(user, session) {
    const dir = sessionDir(user, session.id);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.session.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(session));
    fs.renameSync(tmp, path.join(dir, 'session.json'));
  }
  // Coalesces frequent writes (every chunk result) into one per 400 ms.
  function persist(user, session, { immediate = false } = {}) {
    session.rev = (session.rev || 0) + 1;
    session.updatedAt = now();
    const key = `${user}/${session.id}`;
    for (const fn of listeners) { try { fn(user, session.id, session.rev); } catch { /* listener errors are not ours */ } }
    if (immediate) {
      clearTimeout(writeTimers.get(key)); writeTimers.delete(key);
      writeNow(user, session);
      return;
    }
    if (writeTimers.has(key)) return;
    writeTimers.set(key, setTimeout(() => {
      writeTimers.delete(key);
      if (cache.get(key) === session) {
        try { writeNow(user, session); } catch (e) { log.error('[transcriptie] opslaan mislukt', e.message); }
      }
    }, 400));
  }
  function load(user, id) {
    const key = `${user}/${id}`;
    if (cache.has(key)) return cache.get(key);
    const session = readJson(path.join(sessionDir(user, id), 'session.json'));
    if (!session || session.id !== id) throw new ApiError(404, 'NOT_FOUND', 'Sessie niet gevonden');
    cache.set(key, session);
    return session;
  }
  function listIds(user) {
    try { return fs.readdirSync(userDir(user)).filter(n => ID_RE.test(n)); } catch { return []; }
  }

  // ── settings and templates ───────────────────────────────────────
  // Admin settings: <dataDir>/admin-settings.json. User settings:
  // <dataDir>/<user>/settings.json. A template the user changed wins over
  // the admin version, which wins over the built-in one.
  const BUILTIN_ORDER = ['notulen', 'actielijst', 'besluiten', 'kortverslag', 'samenvatting', 'eenopeen', 'sprekers'];
  const TEMPLATE_ID_RE = /^(c-[a-z0-9]{6,20}|notulen|actielijst|besluiten|kortverslag|samenvatting|eenopeen|sprekers)$/;
  function builtinTemplates() {
    return BUILTIN_ORDER.map(id => ({ id, label: prompts.KINDS[id].label, instruction: prompts.KINDS[id].instruction, builtin: true, enabled: true }));
  }
  function sanitizeTemplate(t, { allowCustomId = true } = {}) {
    const id = String(t?.id || '');
    if (!TEMPLATE_ID_RE.test(id) || (!allowCustomId && id.startsWith('c-'))) return null;
    const label = cleanText(t.label, 60);
    const instruction = cleanText(t.instruction, 6000);
    if (!label || !instruction) return null;
    return { id, label, instruction, enabled: t.enabled !== false };
  }
  function adminSettings() {
    const stored = readJson(path.join(config.dataDir, 'admin-settings.json')) || {};
    const maxDays = clampInt(stored.retentionDaysMax, 1, 3650, config.retentionDaysMax);
    const templates = builtinTemplates().map(b => {
      const o = (stored.templates || []).find(t => t?.id === b.id);
      return o ? { ...b, label: cleanText(o.label, 60) || b.label, instruction: cleanText(o.instruction, 6000) || b.instruction, enabled: o.enabled !== false, adminChanged: true } : b;
    });
    for (const t of stored.templates || []) {
      if (String(t?.id || '').startsWith('c-')) { const c = sanitizeTemplate(t); if (c) templates.push({ ...c, builtin: false, admin: true }); }
    }
    return {
      retentionDaysDefault: Math.min(maxDays, clampInt(stored.retentionDaysDefault, 1, 3650, config.retentionDays)),
      retentionDaysMax: maxDays,
      defaultLanguage: LANGUAGES.has(stored.defaultLanguage) ? stored.defaultLanguage : 'nl',
      chunkMinMs: clampInt(stored.chunkMinMs, CHUNK_MIN_RANGE[0], CHUNK_MIN_RANGE[1], config.chunkMinMs),
      chunkPauseMs: clampInt(stored.chunkPauseMs, CHUNK_PAUSE_RANGE[0], CHUNK_PAUSE_RANGE[1], config.chunkPauseMs),
      aiLabel: cleanText(stored.aiLabel, 80) || config.aiLabel,
      aiLabelDefault: config.aiLabel,
      livePreview: LIVE_PREVIEW.has(stored.livePreview) ? stored.livePreview : config.livePreview,
      livePreviewDefault: config.livePreview,
      documentsEnabled: typeof stored.documentsEnabled === 'boolean' ? stored.documentsEnabled : config.documentsEnabled,
      documentsMaxCount: clampInt(stored.documentsMaxCount, DOC_COUNT_RANGE[0], DOC_COUNT_RANGE[1], config.documentsMaxCount),
      documentsMaxBytes: clampInt(stored.documentsMaxBytes, DOC_BYTES_RANGE[0], DOC_BYTES_RANGE[1], config.documentsMaxBytes),
      documentsMaxChars: clampInt(stored.documentsMaxChars, DOC_CHARS_RANGE[0], DOC_CHARS_RANGE[1], config.documentsMaxChars),
      templates,
    };
  }
  // What the app needs to know to offer documents.
  function documentSettings() {
    const admin = adminSettings();
    return { enabled: admin.documentsEnabled, maxCount: admin.documentsMaxCount, maxBytes: admin.documentsMaxBytes, extensions: reader.extensions(), office: reader.officeAvailable };
  }
  function saveAdminSettings(body = {}) {
    const current = adminSettings();
    const next = {
      retentionDaysDefault: clampInt(body.retentionDaysDefault, 1, 3650, current.retentionDaysDefault),
      retentionDaysMax: clampInt(body.retentionDaysMax, 1, 3650, current.retentionDaysMax),
      defaultLanguage: LANGUAGES.has(body.defaultLanguage) ? body.defaultLanguage : current.defaultLanguage,
      chunkMinMs: clampInt(body.chunkMinMs, CHUNK_MIN_RANGE[0], CHUNK_MIN_RANGE[1], current.chunkMinMs),
      chunkPauseMs: clampInt(body.chunkPauseMs, CHUNK_PAUSE_RANGE[0], CHUNK_PAUSE_RANGE[1], current.chunkPauseMs),
      // Empty, or the same as the .env default, follows the .env value.
      aiLabel: body.aiLabel === undefined ? (current.aiLabel === config.aiLabel ? '' : current.aiLabel) : (cleanText(body.aiLabel, 80) === config.aiLabel ? '' : cleanText(body.aiLabel, 80)),
      // Equal to the .env default follows the .env value.
      livePreview: LIVE_PREVIEW.has(body.livePreview) ? (body.livePreview === config.livePreview ? '' : body.livePreview) : (current.livePreview === config.livePreview ? '' : current.livePreview),
      documentsEnabled: typeof body.documentsEnabled === 'boolean' ? body.documentsEnabled : current.documentsEnabled,
      documentsMaxCount: clampInt(body.documentsMaxCount, DOC_COUNT_RANGE[0], DOC_COUNT_RANGE[1], current.documentsMaxCount),
      documentsMaxBytes: clampInt(body.documentsMaxBytes, DOC_BYTES_RANGE[0], DOC_BYTES_RANGE[1], current.documentsMaxBytes),
      documentsMaxChars: clampInt(body.documentsMaxChars, DOC_CHARS_RANGE[0], DOC_CHARS_RANGE[1], current.documentsMaxChars),
      templates: (Array.isArray(body.templates) ? body.templates : []).slice(0, 30).map(t => sanitizeTemplate(t)).filter(Boolean),
    };
    if (next.retentionDaysDefault > next.retentionDaysMax) next.retentionDaysDefault = next.retentionDaysMax;
    fs.mkdirSync(config.dataDir, { recursive: true });
    const tmp = path.join(config.dataDir, `.admin-settings.${crypto.randomBytes(4).toString('hex')}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, path.join(config.dataDir, 'admin-settings.json'));
    return adminSettings();
  }
  function userSettingsRaw(user) { return readJson(path.join(userDir(user), 'settings.json')) || {}; }
  function userSettings(user) {
    const admin = adminSettings();
    const raw = userSettingsRaw(user);
    const retentionDays = Math.min(admin.retentionDaysMax, clampInt(raw.retentionDays, 1, 3650, admin.retentionDaysDefault));
    const overrides = raw.templates && typeof raw.templates === 'object' ? raw.templates : {};
    const templates = admin.templates.filter(t => t.enabled).map(t => {
      const o = overrides[t.id];
      return o ? { ...t, label: cleanText(o.label, 60) || t.label, instruction: cleanText(o.instruction, 6000) || t.instruction, userChanged: true, defaultInstruction: t.instruction } : { ...t, defaultInstruction: t.instruction };
    });
    for (const t of raw.customTemplates || []) { const c = sanitizeTemplate(t); if (c) templates.push({ ...c, builtin: false, own: true }); }
    return {
      retentionDays, retentionDaysDefault: admin.retentionDaysDefault, retentionDaysMax: admin.retentionDaysMax,
      language: LANGUAGES.has(raw.language) ? raw.language : admin.defaultLanguage,
      context: cleanText(raw.context, 600),
      vocabulary: cleanText(raw.vocabulary, 1500),
      templates,
    };
  }
  function saveUserSettings(user, body = {}) {
    const admin = adminSettings();
    const raw = userSettingsRaw(user);
    if (body.retentionDays !== undefined) raw.retentionDays = Math.min(admin.retentionDaysMax, clampInt(body.retentionDays, 1, 3650, admin.retentionDaysDefault));
    if (body.language !== undefined && LANGUAGES.has(body.language)) raw.language = body.language;
    if (body.context !== undefined) raw.context = cleanText(body.context, 600);
    if (body.vocabulary !== undefined) raw.vocabulary = cleanText(body.vocabulary, 1500);
    if (body.templates && typeof body.templates === 'object') {
      raw.templates = {};
      for (const [id, o] of Object.entries(body.templates).slice(0, 30)) {
        if (!admin.templates.some(t => t.id === id) || !o) continue;
        const instruction = cleanText(o.instruction, 6000);
        if (instruction) raw.templates[id] = { label: cleanText(o.label, 60), instruction };
      }
    }
    if (Array.isArray(body.customTemplates)) {
      raw.customTemplates = body.customTemplates.slice(0, 20).map(t => sanitizeTemplate({ ...t, id: TEMPLATE_ID_RE.test(String(t?.id || '')) && String(t.id).startsWith('c-') ? t.id : `c-${crypto.randomBytes(5).toString('hex')}` })).filter(Boolean);
    }
    fs.mkdirSync(userDir(user), { recursive: true });
    const tmp = path.join(userDir(user), `.settings.${crypto.randomBytes(4).toString('hex')}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(raw));
    fs.renameSync(tmp, path.join(userDir(user), 'settings.json'));
    return userSettings(user);
  }
  function templateFor(user, id) {
    if (id === 'vraag') return { id, label: prompts.KINDS.vraag.label, instruction: prompts.KINDS.vraag.instruction };
    const tr = prompts.parseTranslationKind(id);
    if (tr) {
      const sourceLabel = tr.source === 'transcript' ? 'Transcriptie' : (templateFor(user, tr.source)?.label || tr.source);
      return { id, label: `${sourceLabel} (${prompts.TRANSLATION_LANGUAGES[tr.language]})`, instruction: prompts.translationInstruction(tr.language), translate: tr };
    }
    return userSettings(user).templates.find(t => t.id === id) || null;
  }

  // ── public shapes ─────────────────────────────────────────────────
  function chunkCounts(session) {
    const counts = { total: 0, done: 0, queued: 0, running: 0, failed: 0 };
    for (const c of Object.values(session.chunks || {})) { counts.total++; counts[c.status] = (counts[c.status] || 0) + 1; }
    return counts;
  }
  function plainText(session) { return (session.segments || []).map(s => s.text).join(' '); }
  function summary(session) {
    const text = plainText(session);
    return {
      id: session.id, title: session.title, titleSource: session.titleSource, status: session.status, source: session.source,
      sourceLabel: session.sourceLabel, language: session.language, createdAt: session.createdAt, updatedAt: session.updatedAt,
      durationMs: session.durationMs, words: text ? text.split(/\s+/).length : 0, preview: text.slice(0, 220), chunks: chunkCounts(session),
      outputs: Object.fromEntries(Object.entries(session.outputs || {}).map(([k, v]) => [k, v.status])), rev: session.rev,
      upload: session.upload ? { name: session.upload.name, status: session.upload.status, progress: session.upload.progress } : null,
      shared: Boolean(session.shares && (session.shares.public || (session.shares.users || []).length)),
    };
  }
  function full(session) {
    return {
      ...summary(session),
      segments: session.segments,
      speakers: session.speakers || {},
      context: session.context || '',
      attendees: session.attendees || '', agenda: session.agenda || '', vocabulary: session.vocabulary || '', qa: session.qa || [],
      gaps: session.gaps || [], markers: session.markers || [], resumes: session.resumes || [], access: 'owner',
      documents: (session.documents || []).map(d => ({ id: d.id, name: d.name, chars: d.chars, truncated: Boolean(d.truncated), addedAt: d.addedAt, terms: d.terms || '', termsStatus: d.termsStatus || 'done' })),
      shares: session.shares ? { public: Boolean(session.shares.public), scope: session.shares.scope || 'all', users: session.shares.users || [] } : { public: false, scope: 'all', users: [] },
      outputs: session.outputs || {},
      chunkList: Object.entries(session.chunks || {}).map(([idx, c]) => ({ idx: Number(idx), status: c.status, startMs: c.startMs, durationMs: c.durationMs, attempts: c.attempts, error: c.error || '' })).sort((a, b) => a.idx - b.idx),
    };
  }
  function updateStatus(session) {
    const c = chunkCounts(session);
    const uploading = session.upload && ['receiving', 'splitting'].includes(session.upload.status);
    if (session.status === 'recording' || uploading) return;
    if (c.queued || c.running) session.status = 'processing';
    else if (session.status === 'processing' || session.status === 'finishing') session.status = c.failed ? 'attention' : 'ready';
  }

  // ── sessions ──────────────────────────────────────────────────────
  function list(user, { q = '' } = {}) {
    const query = cleanText(q, 200).toLowerCase();
    const out = [];
    for (const id of listIds(user)) {
      let s; try { s = load(user, id); } catch { continue; }
      if (!query) { out.push(summary(s)); continue; }
      const hit = searchHit(s, query);
      if (hit) out.push({ ...summary(s), match: hit });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }
  // Where a search term occurs: title, transcript (with time) or an output.
  function searchHit(s, query) {
    if (s.title.toLowerCase().includes(query)) return { where: 'title' };
    const around = (text, at) => {
      const from = Math.max(0, at - 60); const to = Math.min(text.length, at + query.length + 80);
      return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`;
    };
    for (const seg of s.segments || []) {
      const at = seg.text.toLowerCase().indexOf(query);
      if (at >= 0) return { where: 'transcript', atMs: seg.start, snippet: around(seg.text, at) };
    }
    for (const [kind, o] of Object.entries(s.outputs || {})) {
      if (o.status !== 'done' || !o.text) continue;
      const at = o.text.toLowerCase().indexOf(query);
      if (at >= 0) return { where: kind, label: o.label, snippet: around(o.text, at) };
    }
    for (const m of s.markers || []) if ((m.note || '').toLowerCase().includes(query)) return { where: 'marker', atMs: m.atMs, snippet: m.note };
    return null;
  }
  function create(user, body = {}) {
    const ids = listIds(user);
    if (ids.length >= config.maxSessionsPerUser) throw new ApiError(429, 'TOO_MANY_SESSIONS', 'Maximaal aantal sessies bereikt. Verwijder oude sessies.');
    const source = SOURCES.has(body.source) ? body.source : 'mic';
    const language = LANGUAGES.has(body.language) ? body.language : userSettings(user).language;
    const session = {
      id: newId('t'), title: cleanText(body.title, 140) || defaultTitle(source), titleSource: body.title ? 'user' : 'auto',
      createdAt: now(), updatedAt: now(), status: source === 'upload' ? 'processing' : 'recording', source,
      sourceLabel: cleanText(body.sourceLabel, 120), language, context: cleanText(body.context, 600),
      attendees: cleanText(body.attendees, 1000), agenda: cleanText(body.agenda, 3000), vocabulary: cleanText(body.vocabulary, 1500) || userSettings(user).vocabulary,
      durationMs: 0, rev: 0, qa: [], markers: [],
      chunks: {}, segments: [], speakers: {}, outputs: {}, upload: null, finishedAt: null,
    };
    cache.set(`${user}/${session.id}`, session);
    persist(user, session, { immediate: true });
    return full(session);
  }
  function defaultTitle(source) {
    const when = new Date().toLocaleString('nl-NL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' });
    return `${source === 'upload' ? 'Upload' : source === 'meeting' ? 'Vergadering' : 'Opname'} ${when}`;
  }
  function get(user, id) { return full(load(user, id)); }
  function patch(user, id, body = {}) {
    const s = load(user, id);
    if (Object.prototype.hasOwnProperty.call(body, 'title')) {
      const title = cleanText(body.title, 140);
      if (!title) throw new ApiError(400, 'INVALID_INPUT', 'Titel mag niet leeg zijn');
      s.title = title; s.titleSource = 'user';
    }
    if (Object.prototype.hasOwnProperty.call(body, 'context')) s.context = cleanText(body.context, 600);
    if (Object.prototype.hasOwnProperty.call(body, 'attendees')) s.attendees = cleanText(body.attendees, 1000);
    if (Object.prototype.hasOwnProperty.call(body, 'agenda')) s.agenda = cleanText(body.agenda, 3000);
    if (Object.prototype.hasOwnProperty.call(body, 'vocabulary')) s.vocabulary = cleanText(body.vocabulary, 1500);
    if (body.language && LANGUAGES.has(body.language)) s.language = body.language;
    // Interruptions of a live recording (locked phone, sleeping laptop).
    if (Array.isArray(body.gaps)) {
      s.gaps = body.gaps.slice(0, 500).map(g => ({ atMs: clampInt(g?.atMs, 0, config.maxDurationMs, 0), durationMs: clampInt(g?.durationMs, 0, config.maxDurationMs, 0), reason: cleanText(g?.reason, 80) })).filter(g => g.durationMs > 0);
    }
    // Moments the user marked during or after the recording.
    if (Array.isArray(body.markers)) {
      s.markers = body.markers.slice(0, 500).map(m => ({
        id: cleanText(m?.id, 40) || newId('m'), atMs: clampInt(m?.atMs, 0, config.maxDurationMs, 0),
        kind: MARKER_KINDS.has(m?.kind) ? m.kind : 'belangrijk', note: cleanText(m?.note, 300),
      })).sort((a, b) => a.atMs - b.atMs);
    }
    if (body.speakers && typeof body.speakers === 'object') {
      const next = {};
      for (const [k, v] of Object.entries(body.speakers).slice(0, 50)) { const key = cleanText(k, 40); const val = cleanText(v, 80); if (key && val) next[key] = val; }
      s.speakers = next;
    }
    if (Array.isArray(body.segments)) {
      const byId = new Map(s.segments.map(seg => [seg.id, seg]));
      for (const edit of body.segments.slice(0, 5000)) {
        const seg = byId.get(String(edit?.id || ''));
        if (!seg) continue;
        if (typeof edit.text === 'string') { seg.text = cleanText(edit.text, 5000); seg.edited = true; }
        if (typeof edit.speaker === 'string') seg.speaker = cleanText(edit.speaker, 80);
      }
      s.segments = s.segments.filter(seg => seg.text);
    }
    if (body.outputs && typeof body.outputs === 'object') {
      for (const [kind, text] of Object.entries(body.outputs)) {
        if (typeof text !== 'string' || !s.outputs[kind]) continue;
        s.outputs[kind] = { ...s.outputs[kind], text: cleanText(text, 400000), edited: true, status: 'done' };
      }
    }
    persist(user, s, { immediate: true });
    return full(s);
  }
  async function remove(user, id, { reason = 'delete' } = {}) {
    const dir = sessionDir(user, id);
    const existing = load(user, id);
    audit({ action: reason, actor: reason === 'delete' ? user : 'system', owner: user, session: id, wasShared: Boolean(existing.shares && (existing.shares.public || (existing.shares.users || []).length)) });
    const key = `${user}/${id}`;
    clearTimeout(writeTimers.get(key)); writeTimers.delete(key);
    cache.delete(key);
    if (shareIndex.get(id)?.owner === user) shareIndex.delete(id);
    for (const q of [sttQueue, llmQueue]) for (let i = q.length - 1; i >= 0; i--) if (q[i].user === user && q[i].id === id) q.splice(i, 1);
    await fsp.rm(dir, { recursive: true, force: true });
  }

  // ── sharing ───────────────────────────────────────────────────────
  // Like prompts in LibreChat's prompt library: private by default, the
  // owner can share read-only with named colleagues or with everyone.
  // Index in memory (id -> owner and who may read), rebuilt on start.
  // Every share change and every view by someone else is written to
  // <dataDir>/audit.log (JSON lines).
  const shareIndex = new Map();
  const viewLogged = new Map();
  function audit(entry) {
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
    const file = path.join(config.dataDir, 'audit.log');
    try {
      // Size-based rotation: audit.log.1 .. audit.log.<auditKeepFiles>.
      try {
        if (fs.statSync(file).size > config.auditMaxBytes) {
          fs.rmSync(`${file}.${config.auditKeepFiles}`, { force: true });
          for (let i = config.auditKeepFiles - 1; i >= 1; i--) if (fs.existsSync(`${file}.${i}`)) fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`);
          fs.renameSync(file, `${file}.1`);
        }
      } catch { /* no log yet */ }
      fs.appendFileSync(file, `${line}\n`, { mode: 0o600 });
    } catch (e) { log.error('[transcriptie] audit-log mislukt', e.message); }
  }

  // ── quota ─────────────────────────────────────────────────────────
  // Per user and per day (Europe/Amsterdam): audio minutes received and
  // AI work-outs requested. Kept in <user>/quota.json.
  function today() { return new Date(now()).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' }); }
  function quotaFile(user) { return path.join(userDir(user), 'quota.json'); }
  function usage(user) {
    const q = readJson(quotaFile(user));
    return q && q.day === today() ? q : { day: today(), audioMs: 0, outputs: 0 };
  }
  function addUsage(user, field, amount) {
    const q = usage(user); q[field] = (q[field] || 0) + amount;
    try { fs.mkdirSync(userDir(user), { recursive: true }); fs.writeFileSync(quotaFile(user), JSON.stringify(q)); } catch (e) { log.error('[transcriptie] quota opslaan mislukt', e.message); }
  }
  function checkAudioQuota(user, ms) {
    if (usage(user).audioMs + ms > config.dailyAudioMinutes * 60000) throw new ApiError(403, 'DAILY_QUOTA', `Je hebt vandaag het maximum van ${Math.round(config.dailyAudioMinutes / 60)} uur audio bereikt. Morgen kan het weer.`);
  }
  function queuedChunks(user) { let n = 0; for (const j of sttQueue) if (j.user === user) n++; return n; }
  const activeUploads = new Map(); // user -> Set(session id) while receiving or splitting
  function busyUploads(user) {
    const ids = new Set(activeUploads.get(user) || []);
    for (const j of sttQueue) if (j.user === user && !j.live) ids.add(j.id);
    for (const j of sttRunning) if (j.user === user && !j.live) ids.add(j.id);
    return ids;
  }
  function freeDisk() {
    try { const st = fs.statfsSync(config.dataDir); return Number(st.bavail) * Number(st.bsize); } catch { return Infinity; }
  }
  function indexShares(owner, s) {
    const sh = s.shares;
    if (!sh || (!sh.public && !(sh.users || []).length)) { shareIndex.delete(s.id); return; }
    shareIndex.set(s.id, { owner, public: Boolean(sh.public), users: new Set((sh.users || []).map(u => u.id)) });
  }
  function buildShareIndex() {
    shareIndex.clear();
    let users = [];
    try { users = fs.readdirSync(config.dataDir).filter(u => USER_RE.test(u)); } catch { return; }
    for (const owner of users) {
      for (const id of listIds(owner)) {
        const s = cache.get(`${owner}/${id}`) || readJson(path.join(config.dataDir, owner, id, 'session.json'));
        if (s && s.id === id && s.shares) indexShares(owner, s);
      }
    }
  }
  function cleanShares(body, owner) {
    const users = [];
    for (const u of Array.isArray(body?.users) ? body.users.slice(0, 100) : []) {
      const id = String(u?.id || '');
      if (!USER_RE.test(id) || id === owner || users.some(x => x.id === id)) continue;
      users.push({ id, name: cleanText(u.name, 120), email: cleanText(u.email, 200) });
    }
    return { public: body?.public === true, scope: body?.scope === 'outputs' ? 'outputs' : 'all', users };
  }
  function setShares(user, id, body, actor = {}) {
    const s = load(user, id);
    const before = s.shares || { public: false, users: [], scope: 'all' };
    const next = cleanShares(body, user);
    s.shares = { ...next, ownerName: cleanText(actor.name, 120) || before.ownerName || '', updatedAt: now() };
    indexShares(user, s);
    persist(user, s, { immediate: true });
    const beforeIds = new Set((before.users || []).map(u => u.id));
    const afterIds = new Set(next.users.map(u => u.id));
    audit({
      action: 'share', actor: user, owner: user, session: id, public: next.public, scope: next.scope,
      added: next.users.filter(u => !beforeIds.has(u.id)).map(u => u.id),
      removed: [...beforeIds].filter(x => !afterIds.has(x)),
    });
    return full(s);
  }
  function canRead(user, id) {
    const e = shareIndex.get(id);
    return Boolean(e && e.owner !== user && (e.public || e.users.has(user)));
  }
  // What a colleague sees: the transcript (unless only the outputs were
  // shared) and the finished outputs; never the owner's questions, the
  // list of people it is shared with, or anything that changes it.
  // Outputs that reproduce the transcript itself (speaker version and any
  // translation of the transcript or of that version). They are not shared
  // when the owner shares only the outputs.
  const TRANSCRIPT_COPIES = new Set(['transcript', 'sprekers']);
  function revealsTranscript(kind, o) {
    const tr = o?.translate || prompts.parseTranslationKind(kind);
    return TRANSCRIPT_COPIES.has(kind) || Boolean(tr && TRANSCRIPT_COPIES.has(tr.source));
  }
  function shareableOutputs(s) {
    const onlyOutputs = s.shares?.scope === 'outputs';
    return Object.fromEntries(Object.entries(s.outputs || {}).filter(([k, o]) => k !== 'vraag' && o.status === 'done' && !(onlyOutputs && revealsTranscript(k, o))));
  }
  function sharedView(owner, s, user) {
    const f = full(s);
    const outputs = shareableOutputs({ ...s, outputs: f.outputs });
    const onlyOutputs = s.shares?.scope === 'outputs';
    return {
      ...f, outputs, qa: [], context: '', vocabulary: '', documents: [],
      segments: onlyOutputs ? [] : f.segments, markers: onlyOutputs ? [] : f.markers, chunkList: [], gaps: onlyOutputs ? [] : f.gaps,
      upload: f.upload ? { status: f.upload.status, progress: f.upload.progress } : null,
      ...(onlyOutputs ? { attendees: '', agenda: '', speakers: {}, sourceLabel: '' } : {}),
      access: 'viewer', sharedBy: s.shares?.ownerName || '', shareScope: s.shares?.scope || 'all',
      outputs: Object.fromEntries(Object.entries(outputs).map(([k, o]) => [k, { status: o.status, text: o.text, label: o.label, generatedAt: o.generatedAt, edited: o.edited }])),
      shares: undefined, viewer: user,
    };
  }
  function getShared(user, id, { action = 'view' } = {}) {
    if (!ID_RE.test(String(id || '')) || !canRead(user, id)) throw new ApiError(404, 'NOT_FOUND', 'Sessie niet gevonden');
    const owner = shareIndex.get(id).owner;
    const s = load(owner, id);
    const key = `${user}/${id}/${action}`;
    if (action !== 'view' || !viewLogged.has(key) || viewLogged.get(key) < now() - 3600000) {
      viewLogged.set(key, now());
      if (viewLogged.size > 20000) viewLogged.clear();
      audit({ action, actor: user, owner, session: id });
    }
    return { owner, session: s, view: sharedView(owner, s, user) };
  }
  function listShared(user, { q = '' } = {}) {
    const query = cleanText(q, 200).toLowerCase();
    const out = [];
    for (const [id, e] of shareIndex) {
      if (!canRead(user, id)) continue;
      let s; try { s = load(e.owner, id); } catch { continue; }
      const hit = query ? searchHit({ ...s, outputs: shareableOutputs(s), ...(s.shares?.scope === 'outputs' ? { segments: [], markers: [] } : {}) }, query) : null;
      if (query && !hit) continue;
      const onlyOutputs = s.shares?.scope === 'outputs';
      const visible = { ...s, outputs: shareableOutputs(s) };
      out.push({ ...summary(visible), preview: onlyOutputs ? '' : summary(s).preview, words: onlyOutputs ? 0 : summary(s).words, shared: undefined, access: 'viewer', sharedBy: s.shares?.ownerName || '', ...(hit ? { match: hit } : {}) });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  // ── live chunks ───────────────────────────────────────────────────
  function putChunk(user, id, idx, buffer, { startMs, durationMs } = {}) {
    const s = load(user, id);
    const index = clampInt(idx, 0, 100000, -1);
    if (index < 0) throw new ApiError(400, 'INVALID_INPUT', 'Ongeldig chunknummer');
    if (!Buffer.isBuffer(buffer) || buffer.length < 1000) throw new ApiError(400, 'INVALID_AUDIO', 'Audio ontbreekt of is te kort');
    if (buffer.length > config.maxChunkBytes) throw new ApiError(413, 'INPUT_TOO_LARGE', 'Audiofragment is te groot');
    const wav = audio.parseWav(buffer);
    if (!wav || wav.format !== 1 || wav.channels !== 1 || wav.bitsPerSample !== 16) throw new ApiError(415, 'INVALID_AUDIO', 'Verwacht WAV, 16-bit mono');
    const existing = s.chunks[index];
    // Idempotent: a retried upload of a chunk we already have is fine.
    if (existing && existing.status !== 'failed') return { idx: index, status: existing.status, duplicate: true };
    if (s.upload && ['receiving', 'splitting'].includes(s.upload.status)) throw new ApiError(409, 'INVALID_INPUT', 'Deze sessie verwerkt een upload');
    if (index >= config.maxChunksPerSession || (!existing && Object.keys(s.chunks).length >= config.maxChunksPerSession)) throw new ApiError(413, 'TOO_LONG', 'Maximale opnameduur bereikt');
    // The length comes from the audio itself, never from a request header.
    const duration = Math.min(120000, wav.durationMs);
    const start = clampInt(startMs, 0, config.maxDurationMs, 0);
    if (start + duration > config.maxDurationMs) throw new ApiError(413, 'TOO_LONG', 'Maximale opnameduur bereikt');
    const receivedMs = Object.values(s.chunks).reduce((sum, c) => sum + (c.durationMs || 0), 0) - (existing?.durationMs || 0);
    if (receivedMs + duration > config.maxDurationMs) throw new ApiError(413, 'TOO_LONG', 'Maximale opnameduur bereikt');
    if (queuedChunks(user) >= config.maxQueuedChunksPerUser) throw new ApiError(429, 'QUEUE_FULL', 'Er wachten nog veel stukjes op verwerking. Ze worden zo opnieuw verstuurd.');
    if (!existing) checkAudioQuota(user, duration);
    const dir = path.join(sessionDir(user, id), 'audio');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${index}.wav`), buffer);
    s.chunks[index] = { status: 'queued', startMs: start, durationMs: duration, attempts: 0, bytes: buffer.length, receivedAt: now() };
    s.durationMs = Math.max(s.durationMs || 0, start + duration);
    if (s.status !== 'recording') s.status = 'processing';
    persist(user, s);
    if (!existing) addUsage(user, 'audioMs', duration);
    enqueueStt(user, id, index, true);
    return { idx: index, status: 'queued' };
  }
  function finish(user, id, body = {}) {
    const s = load(user, id);
    if (body.durationMs) s.durationMs = Math.max(s.durationMs || 0, clampInt(body.durationMs, 0, config.maxDurationMs, 0));
    if (s.status === 'recording') s.status = 'processing';
    s.finishedAt = now();
    updateStatus(s);
    persist(user, s, { immediate: true });
    maybeAutoTitle(user, s);
    return full(s);
  }
  // Continues a finished session with a new live recording. The new audio
  // follows the old on the timeline; chunk numbers carry on.
  function resume(user, id) {
    const s = load(user, id);
    if (s.upload && ['receiving', 'splitting'].includes(s.upload.status)) throw new ApiError(409, 'INVALID_INPUT', 'Deze sessie verwerkt nog een upload');
    const offsetMs = Math.ceil(Math.max(s.durationMs || 0, ...Object.values(s.chunks).map(c => (c.startMs || 0) + (c.durationMs || 0))) / 1000) * 1000;
    if (offsetMs + 60000 > config.maxDurationMs) throw new ApiError(413, 'TOO_LONG', 'Maximale opnameduur bereikt');
    const nextIndex = Object.keys(s.chunks).reduce((max, k) => Math.max(max, Number(k) + 1), 0);
    if (nextIndex >= config.maxChunksPerSession) throw new ApiError(413, 'TOO_LONG', 'Maximale opnameduur bereikt');
    s.resumes = [...(s.resumes || []), { atMs: offsetMs, at: now() }].slice(-50);
    s.durationMs = offsetMs;
    s.status = 'recording';
    persist(user, s, { immediate: true });
    return { offsetMs, nextIndex, session: full(s) };
  }
  function retryFailed(user, id) {
    const s = load(user, id);
    let n = 0;
    for (const [idx, c] of Object.entries(s.chunks)) {
      if (c.status !== 'failed') continue;
      if (!fs.existsSync(path.join(sessionDir(user, id), 'audio', `${idx}.wav`))) continue;
      c.status = 'queued'; c.error = ''; c.attempts = 0; n++;
      enqueueStt(user, id, Number(idx), s.source !== 'upload');
    }
    if (n) { s.status = 'processing'; persist(user, s, { immediate: true }); }
    return { requeued: n, session: full(s) };
  }

  // Scheduling: live recordings go before uploads, uploads never take the
  // last free slot, and among users the one with the fewest running jobs
  // goes first (so one user's long upload cannot hold up everyone).
  function enqueueStt(user, id, idx, live) {
    if (live === undefined) { try { live = load(user, id).source !== 'upload'; } catch { live = true; } }
    sttQueue.push({ user, id, idx, live: Boolean(live), at: now() });
    pumpStt();
  }
  const sttRunning = new Set();
  function pumpStt() {
    while (sttActive < config.sttConcurrency && sttQueue.length) {
      const job = pickJob(sttQueue, sttRunning, { uploadSlots: Math.max(1, config.sttConcurrency - 1) });
      if (!job) break;
      sttActive++; sttRunning.add(job);
      runStt(job).catch(e => log.error('[transcriptie] stt-taak', e.message)).finally(() => { sttActive--; sttRunning.delete(job); pumpStt(); });
    }
  }
  function previousText(s, idx) {
    let best = null;
    for (const seg of s.segments) if (seg.idx < idx && (!best || seg.idx > best.idx || (seg.idx === best.idx && seg.start > best.start))) best = seg;
    if (!best) return '';
    return s.segments.filter(seg => seg.idx === best.idx).map(seg => seg.text).join(' ');
  }

  // The speech server scales to zero and needs about a minute to start.
  // Opening the app sends one second of silence to wake it, so it is
  // usually ready by the time the first fragment arrives. At most once per
  // two minutes; every successful transcription also counts as warm.
  const stt = { lastOkAt: 0, warming: null, lastWarmupAt: 0 };
  const WARM_MS = 5 * 60 * 1000;
  function sttState() {
    return { warm: now() - stt.lastOkAt < WARM_MS, warming: Boolean(stt.warming) };
  }
  function warmup() {
    if (sttState().warm || stt.warming || now() - stt.lastWarmupAt < 120000) return sttState();
    stt.lastWarmupAt = now();
    const silence = Buffer.concat([audio.wavHeader(32000), Buffer.alloc(32000)]);
    stt.warming = transcribe(silence, { language: 'nl' })
      .then(() => { stt.lastOkAt = now(); })
      .catch(e => log.error('[transcriptie] opwarmen spraakserver mislukt', e.message))
      .finally(() => { stt.warming = null; });
    return sttState();
  }

  async function transcribe(buffer, { language, prompt }) {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: 'audio/wav' }), 'chunk.wav');
    form.append('model', config.sttModel);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    if (language && language !== 'auto') form.append('language', language);
    if (prompt) form.append('prompt', prompt.slice(-600));
    const res = await fetchImpl(`${config.litellmUrl}/v1/audio/transcriptions`, {
      method: 'POST', headers: { Authorization: `Bearer ${config.litellmKey}` }, body: form, signal: AbortSignal.timeout(config.sttTimeoutMs),
    });
    const raw = await res.text();
    if (!res.ok) {
      const err = new Error(`STT HTTP ${res.status}`);
      err.retryable = res.status >= 500 || res.status === 429 || res.status === 408;
      err.detail = raw.slice(0, 300);
      throw err;
    }
    let data; try { data = JSON.parse(raw); } catch { data = { text: raw }; }
    stt.lastOkAt = now();
    return data;
  }

  async function runStt({ user, id, idx }) {
    let s; try { s = load(user, id); } catch { return; }
    const chunk = s.chunks[idx];
    if (!chunk || chunk.status === 'done') return;
    const file = path.join(sessionDir(user, id), 'audio', `${idx}.wav`);
    let buffer; try { buffer = fs.readFileSync(file); } catch { chunk.status = 'failed'; chunk.error = 'Audio niet meer beschikbaar'; updateStatus(s); persist(user, s); return; }
    chunk.status = 'running'; chunk.attempts = (chunk.attempts || 0) + 1; persist(user, s);
    const backoff = [3000, 8000, 20000, 45000];
    for (let attempt = 0; ; attempt++) {
      try {
        const glossary = [s.vocabulary, s.attendees, documentTerms(s)].filter(Boolean).join(', ').slice(0, 300);
        const data = await transcribe(buffer, { language: s.language, prompt: [glossary, previousText(s, idx)].filter(Boolean).join('. ') });
        applyResult(s, idx, data);
        chunk.status = 'done'; chunk.error = ''; chunk.doneAt = now();
        fs.rmSync(file, { force: true });
        break;
      } catch (e) {
        const retryable = e.retryable !== false || e.name === 'TimeoutError';
        if (!cache.has(`${user}/${id}`)) return; // deleted meanwhile
        if (retryable && attempt < backoff.length) {
          chunk.error = `Nieuwe poging (${attempt + 2}/${backoff.length + 1})`; persist(user, s);
          await sleep(options.fastRetry ? 5 : backoff[attempt]);
          continue;
        }
        chunk.status = 'failed';
        chunk.error = e.name === 'TimeoutError' ? 'Spraakherkenning reageerde niet op tijd' : 'Spraakherkenning mislukt';
        log.error('[transcriptie] chunk mislukt', id, idx, e.message, e.detail || '');
        break;
      }
    }
    updateStatus(s);
    persist(user, s);
    if (s.status === 'ready') maybeAutoTitle(user, s);
  }

  function applyResult(s, idx, data) {
    const chunk = s.chunks[idx];
    const segs = Array.isArray(data?.segments) && data.segments.length
      ? data.segments.filter(seg => !(Number(seg.no_speech_prob) > 0.7 && Number(seg.avg_logprob) < -0.8))
        .map(seg => ({ start: Number(seg.start) || 0, end: Number(seg.end) || Number(seg.start) || 0, text: String(seg.text || '').trim() }))
      : [{ start: 0, end: (chunk.durationMs || 0) / 1000, text: String(data?.text || '').trim() }];
    s.segments = s.segments.filter(seg => seg.idx !== idx);
    let prev = previousText(s, idx);
    let n = 0;
    for (const seg of segs) {
      if (isHallucination(seg.text)) continue;
      const text = n === 0 ? dedupeOverlap(prev, seg.text) : seg.text;
      if (!text || isHallucination(text)) continue;
      s.segments.push({ id: `${idx}-${n++}`, idx, start: chunk.startMs + Math.round(seg.start * 1000), end: chunk.startMs + Math.round(Math.max(seg.end, seg.start) * 1000), text });
      prev = text;
    }
    s.segments.sort((a, b) => a.start - b.start || a.idx - b.idx);
  }

  // ── uploads ───────────────────────────────────────────────────────
  // Streams the request body to disk, then converts and splits in the
  // background. The request returns as soon as the file is stored.
  async function receiveUpload(user, id, req, { filename, contentLength }) {
    const s = load(user, id);
    if (s.upload && ['receiving', 'splitting'].includes(s.upload.status)) throw new ApiError(409, 'UPLOAD_BUSY', 'Er loopt al een upload voor deze sessie');
    const name = cleanText(decodeURIComponentSafe(filename), 200) || 'opname';
    const ext = (name.split('.').pop() || '').toLowerCase();
    if (!UPLOAD_EXTENSIONS.has(ext)) throw new ApiError(415, 'UNSUPPORTED_FORMAT', 'Bestandstype niet ondersteund');
    if (Number(contentLength) > config.maxUploadBytes) throw new ApiError(413, 'UPLOAD_TOO_LARGE', 'Bestand is te groot');
    if (Object.keys(s.chunks || {}).length) throw new ApiError(409, 'INVALID_INPUT', 'Deze sessie heeft al een opname');
    const busy = busyUploads(user); busy.delete(id);
    if (busy.size >= config.maxActiveUploadsPerUser) throw new ApiError(429, 'UPLOADS_BUSY', `Je hebt al ${busy.size} upload(s) in verwerking. Wacht tot die klaar zijn.`);
    if (usage(user).audioMs >= config.dailyAudioMinutes * 60000) checkAudioQuota(user, 1);
    if (freeDisk() < config.minFreeDiskBytes + Math.max(Number(contentLength) || 0, 0) * 2) throw new ApiError(507, 'DISK_FULL', 'Er is op dit moment te weinig opslagruimte. Probeer het later opnieuw.');
    if (!activeUploads.has(user)) activeUploads.set(user, new Set());
    activeUploads.get(user).add(id);
    const release = () => { activeUploads.get(user)?.delete(id); if (!activeUploads.get(user)?.size) activeUploads.delete(user); };
    try { return await receiveUploadBody(user, id, s, req, { name, ext }); }
    catch (e) { release(); throw e; }
    finally { if (s.upload?.status !== 'splitting') release(); }
  }
  async function receiveUploadBody(user, id, s, req, { name, ext }) {
    const dir = sessionDir(user, id);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `upload.${ext}`);
    s.upload = { name, bytes: 0, status: 'receiving', progress: 0, error: '' };
    s.source = 'upload'; s.status = 'processing';
    if (s.titleSource !== 'user') s.title = name.replace(/\.[^.]+$/, '').slice(0, 140) || s.title;
    persist(user, s, { immediate: true });
    let bytes = 0;
    try {
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(target);
        req.on('data', chunk => {
          bytes += chunk.length;
          if (bytes > config.maxUploadBytes) { req.destroy(); out.destroy(); reject(new ApiError(413, 'UPLOAD_TOO_LARGE', 'Bestand is te groot')); }
        });
        req.on('aborted', () => { out.destroy(); reject(new ApiError(400, 'UPLOAD_ABORTED', 'Upload afgebroken')); });
        req.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        req.pipe(out);
      });
    } catch (e) {
      s.upload.status = 'failed'; s.upload.error = e.message; s.status = 'attention';
      persist(user, s, { immediate: true });
      fs.rmSync(target, { force: true });
      throw e;
    }
    if (bytes < 1000) {
      s.upload.status = 'failed'; s.upload.error = 'Bestand is leeg'; s.status = 'attention'; persist(user, s, { immediate: true });
      fs.rmSync(target, { force: true });
      throw new ApiError(400, 'EMPTY_UPLOAD', 'Bestand is leeg');
    }
    s.upload.bytes = bytes; s.upload.status = 'splitting'; s.upload.progress = 0;
    persist(user, s, { immediate: true });
    splitUpload(user, id, target).finally(() => { activeUploads.get(user)?.delete(id); if (!activeUploads.get(user)?.size) activeUploads.delete(user); }).catch(e => {
      log.error('[transcriptie] upload splitsen mislukt', id, e.message);
      try {
        const cur = load(user, id);
        cur.upload.status = 'failed'; cur.upload.error = e.userMessage || 'Kon de opname niet lezen. Is het een geldig audio- of videobestand?';
        cur.status = 'attention'; persist(user, cur, { immediate: true });
      } catch { /* deleted meanwhile */ }
    });
    return full(s);
  }
  function decodeURIComponentSafe(v) { try { return decodeURIComponent(String(v || '')); } catch { return String(v || ''); } }

  // At most ffmpegConcurrency conversions at once, each with a time limit.
  let ffmpegActive = 0; const ffmpegWaiting = [];
  async function withFfmpegSlot(fn) {
    if (ffmpegActive >= config.ffmpegConcurrency) await new Promise(resolve => ffmpegWaiting.push(resolve));
    ffmpegActive++;
    try { return await fn(); } finally { ffmpegActive--; ffmpegWaiting.shift()?.(); }
  }
  function runFfmpeg(args, onStderr) {
    return withFfmpegSlot(() => new Promise((resolve, reject) => {
      const child = spawn(config.ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let tail = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); }, config.ffmpegTimeoutMs);
      child.stderr.on('data', d => { const t = d.toString(); tail = (tail + t).slice(-4000); onStderr?.(t); });
      child.on('error', e => { clearTimeout(timer); const err = new Error(`ffmpeg niet beschikbaar: ${e.message}`); err.userMessage = 'Uploads verwerken is niet beschikbaar (ffmpeg ontbreekt).'; reject(err); });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        if (code === 0) return resolve();
        const err = new Error(`ffmpeg exit ${code ?? signal}: ${tail.slice(-400)}`);
        if (signal === 'SIGKILL') err.userMessage = 'Het omzetten van de opname duurde te lang.';
        reject(err);
      });
    }));
  }

  async function splitUpload(user, id, source) {
    const dir = sessionDir(user, id);
    const wavPath = path.join(dir, 'upload-16k.wav');
    let totalSec = 0;
    // Untrusted media: local files only and only the listed container
    // formats (no playlists or network protocols), one thread.
    await runFfmpeg(['-nostdin', '-hide_banner', '-y', '-threads', '1', '-protocol_whitelist', 'file',
      '-format_whitelist', 'mp3,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,ogg,wav,flac,aac,asf,amr', '-i', source, '-threads', '1', '-vn', '-ac', '1', '-ar', String(audio.SAMPLE_RATE), '-c:a', 'pcm_s16le', '-f', 'wav', wavPath], text => {
      const d = text.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (d) totalSec = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
      const t = [...text.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop();
      if (t && totalSec) {
        const cur = Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]);
        try { const s = load(user, id); s.upload.progress = Math.min(0.99, cur / totalSec); persist(user, s); } catch { /* deleted */ }
      }
    });
    fs.rmSync(source, { force: true });
    const fd = fs.openSync(wavPath, 'r');
    try {
      const head = Buffer.alloc(4096);
      fs.readSync(fd, head, 0, head.length, 0);
      const info = audio.parseWav(head);
      if (!info) throw new Error('Geen geldige WAV na conversie');
      const dataBytes = fs.fstatSync(fd).size - info.dataOffset;
      const durationMs = Math.round((dataBytes / audio.BYTES_PER_SECOND) * 1000);
      if (durationMs < 500) { const err = new Error('Geen audio'); err.userMessage = 'Er zit geen (bruikbare) audio in dit bestand.'; throw err; }
      if (durationMs > config.maxDurationMs) { const err = new Error('Te lang'); err.userMessage = `De opname is langer dan ${Math.round(config.maxDurationMs / 3600000)} uur.`; throw err; }
      if (usage(user).audioMs + durationMs > config.dailyAudioMinutes * 60000) { const err = new Error('Dagquotum'); err.userMessage = `Met deze opname kom je boven het maximum van ${Math.round(config.dailyAudioMinutes / 60)} uur audio per dag.`; throw err; }
      addUsage(user, 'audioMs', durationMs);
      // Energies per 20 ms frame, read in blocks so a 3-hour file does not
      // have to fit in memory at once.
      const frameBytes = audio.BYTES_PER_SECOND / 50;
      const frames = new Float32Array(Math.ceil(dataBytes / frameBytes));
      const block = Buffer.alloc(frameBytes * 500);
      for (let pos = 0, f = 0; pos < dataBytes; pos += block.length) {
        const n = fs.readSync(fd, block, 0, Math.min(block.length, dataBytes - pos), info.dataOffset + pos);
        const e = audio.frameEnergies(block.subarray(0, n), 20);
        frames.set(e.subarray(0, Math.min(e.length, frames.length - f)), f); f += e.length;
      }
      const cuts = [0, ...audio.chooseCuts(frames, { frameMs: 20 }), frames.length];
      const s = load(user, id);
      fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
      for (let i = 0; i < cuts.length - 1; i++) {
        const startByte = cuts[i] * frameBytes;
        const endByte = Math.min(dataBytes, cuts[i + 1] * frameBytes);
        const pcm = Buffer.alloc(endByte - startByte);
        fs.readSync(fd, pcm, 0, pcm.length, info.dataOffset + startByte);
        // Skip pieces that are entirely silent.
        const e = audio.frameEnergies(pcm, 20);
        if (Math.max(...e) < 0.004) continue;
        fs.writeFileSync(path.join(dir, 'audio', `${i}.wav`), Buffer.concat([audio.wavHeader(pcm.length), pcm]));
        s.chunks[i] = { status: 'queued', startMs: Math.round((startByte / audio.BYTES_PER_SECOND) * 1000), durationMs: Math.round((pcm.length / audio.BYTES_PER_SECOND) * 1000), attempts: 0, bytes: pcm.length + 44, receivedAt: now() };
      }
      s.durationMs = durationMs;
      s.upload.status = 'done'; s.upload.progress = 1;
      s.status = 'processing';
      s.finishedAt = now();
      persist(user, s, { immediate: true });
      for (const idx of Object.keys(s.chunks)) enqueueStt(user, id, Number(idx), false);
      if (!Object.keys(s.chunks).length) { s.status = 'attention'; s.upload.error = 'Geen spraak gevonden in deze opname.'; persist(user, s, { immediate: true }); }
    } finally {
      fs.closeSync(fd);
      fs.rmSync(wavPath, { force: true });
    }
  }

  // ── documents with a meeting ─────────────────────────────────────
  // Slides, an agenda or earlier minutes. The text is read once and kept
  // in <session>/documents/<id>.txt; the file itself is not stored. The
  // text is used in two ways: names and terms from it help the speech
  // recogniser, and work-outs get the text as background.
  let extracting = 0; const extractingUsers = new Set();
  function documentFile(user, id, docId) { return path.join(sessionDir(user, id), 'documents', `${docId}.txt`); }
  async function addDocument(user, id, buffer, { filename } = {}) {
    const admin = adminSettings();
    if (!admin.documentsEnabled) throw new ApiError(404, 'DOCUMENTS_DISABLED', 'Stukken toevoegen staat uit');
    const s = load(user, id);
    const name = cleanText(decodeURIComponentSafe(filename), 180).replace(/[\/\\]/g, '_');
    if (!name || !reader.extensions().includes(documents.extensionOf(name))) throw new ApiError(415, 'UNSUPPORTED_DOCUMENT', `Dit bestandstype wordt niet ondersteund. Gebruik ${reader.extensions().join(', ')}.`);
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new ApiError(400, 'EMPTY_DOCUMENT', 'Het bestand is leeg');
    if (buffer.length > admin.documentsMaxBytes) throw new ApiError(413, 'DOCUMENT_TOO_LARGE', `Het document is groter dan ${Math.floor(admin.documentsMaxBytes / 1048576)} MB.`);
    const atLimit = () => (s.documents || []).length >= admin.documentsMaxCount;
    const tooMany = () => new ApiError(409, 'TOO_MANY_DOCUMENTS', `Je kunt maximaal ${admin.documentsMaxCount} stukken bij een vergadering toevoegen.`);
    if (atLimit()) throw tooMany();
    if ((usage(user).documents || 0) >= config.dailyDocuments) throw new ApiError(403, 'DAILY_QUOTA', 'Je hebt vandaag het maximum aantal stukken toegevoegd. Morgen kan het weer.');
    if (extractingUsers.has(user) || extracting >= config.documentConcurrency) throw new ApiError(429, 'EXTRACTOR_BUSY', 'Er wordt al een document uitgelezen. Probeer het zo opnieuw.');
    extractingUsers.add(user); extracting++;
    let text;
    try { text = await reader.read(user, buffer, name); }
    catch (e) { if (e instanceof documents.DocumentError) throw new ApiError(e.status, e.code, e.message); throw e; }
    finally { extractingUsers.delete(user); extracting--; }
    if (cache.get(`${user}/${id}`) !== s) throw new ApiError(404, 'NOT_FOUND', 'Sessie niet gevonden'); // deleted meanwhile
    if (atLimit()) throw tooMany();
    const stored = documents.cutText(text, config.documentStoreChars);
    const doc = { id: newId('d'), name, bytes: buffer.length, chars: stored.length, truncated: stored.length < text.length, addedAt: now(), terms: '', termsStatus: 'queued' };
    fs.mkdirSync(path.dirname(documentFile(user, id, doc.id)), { recursive: true });
    fs.writeFileSync(documentFile(user, id, doc.id), stored, { mode: 0o600 });
    s.documents = [...(s.documents || []), doc];
    persist(user, s, { immediate: true });
    addUsage(user, 'documents', 1);
    llmQueue.push({ user, id, doc: doc.id });
    pumpLlm();
    return full(s);
  }
  function removeDocument(user, id, docId) {
    const s = load(user, id);
    if (!ID_RE.test(String(docId || '')) || !(s.documents || []).some(d => d.id === docId)) throw new ApiError(404, 'NOT_FOUND', 'Stuk niet gevonden');
    s.documents = s.documents.filter(d => d.id !== docId);
    for (let i = llmQueue.length - 1; i >= 0; i--) if (llmQueue[i].user === user && llmQueue[i].id === id && llmQueue[i].doc === docId) llmQueue.splice(i, 1);
    fs.rmSync(documentFile(user, id, docId), { force: true });
    persist(user, s, { immediate: true });
    return full(s);
  }
  // Names and terms the language model found in the documents.
  function documentTerms(s) {
    if (!(s.documents || []).length || !adminSettings().documentsEnabled) return '';
    return s.documents.map(d => d.terms).filter(Boolean).join(', ');
  }
  // The documents as they go to the language model: together at most
  // documentsMaxChars, short documents whole and long ones cut off.
  function documentsForModel(user, s) {
    const admin = adminSettings();
    if (!(s.documents || []).length || !admin.documentsEnabled) return [];
    const list = [];
    for (const d of s.documents) {
      let text = ''; try { text = fs.readFileSync(documentFile(user, s.id, d.id), 'utf8'); } catch { continue; }
      if (text) list.push({ name: d.name, text, truncated: Boolean(d.truncated) });
    }
    const sizes = documents.shareBudget(list.map(d => d.text.length), admin.documentsMaxChars);
    return list.map((d, i) => ({ name: d.name, text: documents.cutText(d.text, sizes[i]), partial: d.truncated || sizes[i] < d.text.length })).filter(d => d.text);
  }
  async function runDocumentTerms({ user, id, doc: docId }) {
    let s; try { s = load(user, id); } catch { return; }
    const doc = (s.documents || []).find(d => d.id === docId);
    if (!doc) return;
    try {
      const text = fs.readFileSync(documentFile(user, id, docId), 'utf8').slice(0, 30000);
      doc.terms = prompts.cleanTerms(await chatWithRetry(prompts.termsMessages(text), { maxTokens: 600 }));
      doc.termsStatus = 'done';
    } catch (e) {
      log.error('[transcriptie] termen uit stuk halen mislukt', id, e.message, e.detail || '');
      doc.termsStatus = 'failed';
    }
    if (cache.get(`${user}/${id}`) !== s || !(s.documents || []).includes(doc)) return; // removed meanwhile
    persist(user, s, { immediate: true });
  }

  // ── AI work-outs ──────────────────────────────────────────────────
  async function chat(messages, { maxTokens = 6000 } = {}) {
    const res = await fetchImpl(`${config.litellmUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.litellmKey}`, 'Content-Type': 'application/json' },
      // max_completion_tokens: newer (reasoning) models reject max_tokens and
      // count their thinking within this budget, hence the margin.
      body: JSON.stringify({ model: config.llmModel, messages, max_completion_tokens: Math.max(maxTokens * 2, maxTokens + 4000) }),
      signal: AbortSignal.timeout(config.llmTimeoutMs),
    });
    const raw = await res.text();
    if (!res.ok) { const e = new Error(`LLM HTTP ${res.status}`); e.detail = raw.slice(0, 300); e.retryable = res.status >= 500 || res.status === 429; throw e; }
    const data = JSON.parse(raw);
    const text = printableText(data?.choices?.[0]?.message?.content).trim();
    if (!text) throw new Error('Leeg antwoord van het taalmodel');
    return text;
  }
  async function chatWithRetry(messages, opts) {
    for (let attempt = 0; ; attempt++) {
      try { return await chat(messages, opts); } catch (e) {
        if (attempt < 2 && (e.retryable || e.name === 'TimeoutError')) { await sleep(options.fastRetry ? 5 : 4000 * (attempt + 1)); continue; }
        throw e;
      }
    }
  }

  function requestOutput(user, id, kind, body = {}) {
    const template = templateFor(user, kind);
    if (!template) throw new ApiError(404, 'NOT_FOUND', 'Onbekend type uitwerking');
    const s = load(user, id);
    if (!s.segments.length) throw new ApiError(409, 'NO_TRANSCRIPT', 'Er is nog geen transcriptie om uit te werken');
    const question = cleanText(body.question, 1000);
    if (kind === 'vraag' && !question) throw new ApiError(400, 'INVALID_INPUT', 'Stel een vraag');
    const current = s.outputs[kind];
    if (current && (current.status === 'running' || current.status === 'queued')) return full(s);
    if (runningFor(llmQueue, user) + runningFor(llmRunning, user) >= config.maxQueuedOutputsPerUser) throw new ApiError(429, 'QUEUE_FULL', 'Er staan nog uitwerkingen in de wachtrij. Wacht tot die klaar zijn.');
    if (usage(user).outputs >= config.dailyOutputs) throw new ApiError(403, 'DAILY_QUOTA', 'Je hebt vandaag het maximum aantal uitwerkingen bereikt. Morgen kan het weer.');
    if (template.translate && template.translate.source !== 'transcript' && !(s.outputs[template.translate.source]?.status === 'done' && s.outputs[template.translate.source].text)) {
      throw new ApiError(409, 'NO_SOURCE', 'Maak eerst de uitwerking die je wilt vertalen');
    }
    // Counted only once the request is accepted, so a refused one is free.
    addUsage(user, 'outputs', 1);
    s.outputs[kind] = { status: 'queued', text: current?.text || '', label: template.label, instruction: template.instruction, question, translate: template.translate || null, requestedAt: now(), error: '' };
    persist(user, s, { immediate: true });
    llmQueue.push({ user, id, kind });
    pumpLlm();
    return full(s);
  }
  const llmRunning = new Set();
  function pumpLlm() {
    while (llmActive < config.llmConcurrency && llmQueue.length) {
      const job = pickJob(llmQueue, llmRunning);
      if (!job) break;
      llmActive++; llmRunning.add(job);
      (job.doc ? runDocumentTerms(job) : runOutput(job)).catch(e => log.error('[transcriptie] llm-taak', e.message)).finally(() => { llmActive--; llmRunning.delete(job); pumpLlm(); });
    }
  }
  function qaHistory(s) {
    return (s.qa || []).slice(-5).map(x => `V: ${x.q}\nA: ${x.a.slice(0, 1500)}`).join('\n\n');
  }
  function meetingInfo(s) {
    return {
      title: s.title, context: s.context, attendees: s.attendees, agenda: s.agenda, markers: s.markers || [],
      vocabulary: [s.vocabulary, documentTerms(s)].filter(Boolean).join(', '),
      date: new Date(s.createdAt).toLocaleString('nl-NL', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Amsterdam' }),
    };
  }
  async function runOutput({ user, id, kind }) {
    let s; try { s = load(user, id); } catch { return; }
    const out = s.outputs[kind];
    if (!out) return;
    out.status = 'running'; out.startedAt = now(); persist(user, s);
    try {
      const segments = s.segments.map(seg => ({ ...seg, speaker: seg.speaker ? (s.speakers?.[seg.speaker] || seg.speaker) : '' }));
      const transcript = prompts.transcriptForModel(segments);
      const parts = prompts.splitForModel(transcript, config.llmPartChars);
      // Documents go with work-outs that are written from the whole meeting;
      // not with a translation or the speaker version, which only rewrite.
      const stukken = out.translate || kind === 'sprekers' ? [] : documentsForModel(user, s);
      const info = { ...meetingInfo(s), documents: stukken };
      let text;
      if (out.translate) {
        // Translation keeps the full text: translate part by part and join.
        const source = out.translate.source === 'transcript'
          ? transcript
          : (s.outputs[out.translate.source]?.text || '');
        if (!source.trim()) throw new Error('Geen brontekst');
        const pieces = prompts.splitForModel(source, Math.min(config.llmPartChars, 24000));
        const done = [];
        for (let i = 0; i < pieces.length; i++) {
          out.progress = i / pieces.length; persist(user, s);
          done.push(await chatWithRetry(prompts.translationMessages(out.translate.language, pieces[i], s.vocabulary), { maxTokens: 16000 }));
        }
        text = done.join('\n\n');
      } else if (kind === 'sprekers') {
        // Output is as long as the input: do it per part and join.
        const pieces = [];
        for (let i = 0; i < parts.length; i++) {
          out.progress = i / parts.length; persist(user, s);
          pieces.push(await chatWithRetry(prompts.messagesFor(out.instruction, parts[i], meetingInfo(s)), { maxTokens: 16000 }));
        }
        text = pieces.join('\n\n');
      } else if (parts.length === 1) {
        text = await chatWithRetry(prompts.messagesFor(out.instruction, transcript, { ...info, question: out.question, history: kind === 'vraag' ? qaHistory(s) : '' }));
      } else {
        const notes = [];
        for (let i = 0; i < parts.length; i++) {
          out.progress = i / (parts.length + 1); persist(user, s);
          notes.push(`### Deel ${i + 1}\n${await chatWithRetry(prompts.partialMessages(parts[i], i, parts.length, info.vocabulary), { maxTokens: 4000 })}`);
        }
        out.progress = parts.length / (parts.length + 1); persist(user, s);
        text = await chatWithRetry(prompts.messagesFor(out.instruction, `(Aantekeningen per deel van een lange vergadering)\n${notes.join('\n\n')}`, { ...info, question: out.question, history: kind === 'vraag' ? qaHistory(s) : '' }));
      }
      if (!cache.has(`${user}/${id}`)) return;
      Object.assign(out, { status: 'done', text, error: '', generatedAt: now(), model: config.llmModel, edited: false, progress: 1, documents: stukken.map(d => d.name) });
      if (kind === 'vraag') { s.qa = [...(s.qa || []), { q: out.question, a: text, at: now() }].slice(-30); }
    } catch (e) {
      log.error('[transcriptie] uitwerking mislukt', id, kind, e.message, e.detail || '');
      Object.assign(out, { status: 'failed', error: e.name === 'TimeoutError' ? 'Het taalmodel reageerde niet op tijd' : 'Uitwerken mislukt. Probeer het opnieuw.' });
    }
    persist(user, s, { immediate: true });
  }

  async function maybeAutoTitle(user, s) {
    if (s.titleSource !== 'auto' || s.titleGenerating || s.status !== 'ready' || plainText(s).length < 12) return;
    s.titleGenerating = true;
    try {
      const transcript = prompts.transcriptForModel(s.segments).slice(0, 12000);
      const title = await chatWithRetry([{ role: 'system', content: `${prompts.TITLE_INSTRUCTION}\nAntwoord alleen met de titel.` }, { role: 'user', content: transcript }], { maxTokens: 60 });
      const clean = cleanText(title.replace(/^["'#\s]+|["'.\s]+$/g, ''), 100);
      if (clean && s.titleSource === 'auto') { s.title = clean; s.titleSource = 'ai'; }
    } catch (e) { log.error('[transcriptie] titel mislukt', s.id, e.message); }
    s.titleGenerating = false;
    persist(user, s, { immediate: true });
  }

  // ── retention and recovery ───────────────────────────────────────
  function sweep() {
    let users = [];
    try { users = fs.readdirSync(config.dataDir).filter(u => USER_RE.test(u)); } catch { return; }
    const audioCutoff = now() - config.failedAudioHours * 3600000;
    for (const user of users) {
      let days; try { days = userSettings(user).retentionDays; } catch { continue; }
      const cutoff = now() - days * 86400000;
      for (const id of listIds(user)) {
        let s; try { s = load(user, id); } catch { continue; }
        // A recording nobody finished (browser closed) is closed after 6 hours of silence.
        if (s.status === 'recording' && (s.updatedAt || 0) < now() - 6 * 3600000) { s.status = 'processing'; s.finishedAt = now(); updateStatus(s); persist(user, s, { immediate: true }); }
        if (s.createdAt < cutoff && s.status !== 'recording') { remove(user, id, { reason: 'retention-delete' }).catch(() => {}); continue; }
        // Leftover audio (failed chunks, interrupted uploads) never outlives the window.
        if (s.status !== 'recording' && (s.updatedAt || 0) < audioCutoff) {
          const dir = sessionDir(user, id);
          fs.rmSync(path.join(dir, 'audio'), { recursive: true, force: true });
          for (const f of fs.readdirSync(dir)) if (f.startsWith('upload')) fs.rmSync(path.join(dir, f), { force: true });
          let changed = false;
          for (const c of Object.values(s.chunks)) if (c.status === 'failed' && c.error !== 'Audio verwijderd na bewaartermijn') { c.error = 'Audio verwijderd na bewaartermijn'; changed = true; }
          if (changed) persist(user, s, { immediate: true });
        }
      }
    }
  }
  // After a restart: requeue chunks that were waiting or running, and mark
  // uploads that were interrupted.
  function recover() {
    let users = [];
    try { users = fs.readdirSync(config.dataDir).filter(u => USER_RE.test(u)); } catch { return; }
    for (const user of users) {
      for (const id of listIds(user)) {
        let s; try { s = load(user, id); } catch { continue; }
        let touched = false;
        for (const [idx, c] of Object.entries(s.chunks || {})) {
          if (c.status === 'queued' || c.status === 'running') { c.status = 'queued'; enqueueStt(user, id, Number(idx), s.source !== 'upload'); touched = true; }
        }
        if (s.upload && ['receiving', 'splitting'].includes(s.upload.status)) { s.upload.status = 'failed'; s.upload.error = 'Server is herstart tijdens de upload. Upload opnieuw.'; s.status = 'attention'; touched = true; }
        for (const out of Object.values(s.outputs || {})) if (['queued', 'running'].includes(out.status)) { out.status = 'failed'; out.error = 'Server is herstart. Probeer opnieuw.'; touched = true; }
        for (const d of s.documents || []) if (d.termsStatus === 'queued') { llmQueue.push({ user, id, doc: d.id }); }
        if (touched) persist(user, s, { immediate: true });
      }
    }
  }

  let sweepTimer = null;
  function start() {
    fs.mkdirSync(config.dataDir, { recursive: true });
    recover();
    pumpLlm();
    buildShareIndex();
    sweep();
    sweepTimer = setInterval(sweep, 3600000);
    sweepTimer.unref?.();
  }
  async function flush() {
    for (const [key, timer] of writeTimers) {
      clearTimeout(timer); writeTimers.delete(key);
      const [user] = key.split('/'); const s = cache.get(key); if (s) writeNow(user, s);
    }
  }
  function stop() { clearInterval(sweepTimer); return flush(); }

  // ── AVG-verzoeken (docs/avg-verzoeken.md) ─────────────────────────
  // Everything of one user lives in <dataDir>/<user>/; they can also be
  // named in the share list of someone else's meeting.
  function sharedWith(user) {
    const out = [];
    for (const [id, e] of shareIndex) if (e.owner !== user && e.users.has(user)) out.push({ owner: e.owner, id });
    return out;
  }
  function filesUnder(dir, prefix = '') {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
    return entries.flatMap(entry => entry.isDirectory()
      ? filesUnder(path.join(dir, entry.name), `${prefix}${entry.name}/`)
      : entry.isFile() ? [{ name: `${prefix}${entry.name}`, file: path.join(dir, entry.name) }] : []);
  }
  function privacyCount(user) {
    if (!USER_RE.test(String(user || ''))) return 0;
    return listIds(user).length + (fs.existsSync(path.join(userDir(user), 'settings.json')) ? 1 : 0) + sharedWith(user).length;
  }
  async function privacyExport(user) {
    if (!USER_RE.test(String(user || ''))) return [];
    await flush();
    const entries = filesUnder(userDir(user)).map(item => ({ name: item.name, data: fs.readFileSync(item.file) }));
    const shared = sharedWith(user).map(({ owner, id }) => {
      let s = null; try { s = load(owner, id); } catch { /* gone meanwhile */ }
      return s ? { sessie: id, titel: s.title || '', gedeeldDoor: s.shares?.ownerName || '' } : null;
    }).filter(Boolean);
    if (shared.length) entries.push({ name: 'gedeeld-met-deze-gebruiker.json', data: JSON.stringify(shared, null, 2) });
    return entries;
  }
  async function privacyRemove(user) {
    if (!USER_RE.test(String(user || ''))) return 0;
    let removed = 0;
    for (const id of listIds(user)) {
      try { await remove(user, id, { reason: 'avg' }); } catch { /* a damaged session goes with the folder below */ }
      removed++;
    }
    for (const key of [...writeTimers.keys()]) if (key.startsWith(`${user}/`)) { clearTimeout(writeTimers.get(key)); writeTimers.delete(key); }
    for (const key of [...cache.keys()]) if (key.startsWith(`${user}/`)) cache.delete(key);
    for (const q of [sttQueue, llmQueue]) for (let i = q.length - 1; i >= 0; i--) if (q[i].user === user) q.splice(i, 1);
    if (fs.existsSync(userDir(user))) { await fsp.rm(userDir(user), { recursive: true, force: true }); removed++; }
    // Take the user off the share lists of other people's meetings.
    for (const { owner, id } of sharedWith(user)) {
      let s; try { s = load(owner, id); } catch { continue; }
      s.shares = { ...s.shares, users: (s.shares.users || []).filter(u => u.id !== user) };
      indexShares(owner, s);
      persist(owner, s, { immediate: true });
      removed++;
    }
    return removed;
  }
  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function queueState() { return { sttQueued: sttQueue.length, sttActive, llmQueued: llmQueue.length, llmActive }; }

  return {
    config, start, stop, flush, onChange, queueState,
    sttState, warmup,
    list, create, get, patch, remove, setShares, getShared, listShared, canRead, audit, putChunk, finish, retryFailed, receiveUpload, requestOutput,
    resume, addDocument, removeDocument, documentSettings, adminSettings, saveAdminSettings, userSettings, saveUserSettings, fullForExport: (user, id) => load(user, id),
    privacyCount, privacyExport, privacyRemove,
    _internals: { applyResult, dedupeOverlap, isHallucination, load },
  };
}

module.exports = { createTranscriptieService, ApiError, dedupeOverlap, isHallucination, UPLOAD_EXTENSIONS, pickJob };
