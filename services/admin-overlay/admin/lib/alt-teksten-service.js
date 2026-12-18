'use strict';
// Alt-teksten backend: per-user uploads (loose pictures, a Word document or a
// PDF), a proposal per picture from a model that can read images (through
// LiteLLM), the user's decisions, and the export: a list of texts, or the
// document with the approved texts filled in. See docs/alt-teksten.md.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const core = require('./alt-teksten-core');
const { runTask } = require('./alt-teksten-worker');

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const error = (status, code, message) => { throw new ApiError(status, code, message); };
const coded = code => Object.assign(new Error(code), { code });
const MAX_BYTES_CEILING = 52428800;
const PREVIEW = 1024;
const STATUSES = ['queued', 'running', 'ready', 'failed'];
// Codes of reading a file that may be shown to the user.
const READ_CODES = ['UNREADABLE_DOCUMENT', 'ENCRYPTED_DOCUMENT', 'DOCUMENT_TOO_LARGE', 'TOO_MANY_IMAGES', 'TOO_MANY_PAGES', 'NO_IMAGES', 'UNSUPPORTED_FORMAT'];
const PART_LABEL = name => (/header/.test(name) ? 'in de koptekst' : /footer/.test(name) ? 'in de voettekst' : /footnotes/.test(name) ? 'in een voetnoot' : /endnotes/.test(name) ? 'in een eindnoot' : '');

function createAltTekstenService({ dataDir, settings, env = process.env, fetchImpl = fetch, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), onFailure = () => '', onFinish = () => {}, worker = runTask }) {
  // Deployment values: environment only, never in the admin panel or the repository.
  const litellmUrl = String(env.ALT_TEKSTEN_LITELLM_URL || env.LITELLM_URL || 'http://litellm:4000').replace(/\/+$/, '').replace(/\/v1$/, '');
  const litellmKey = String(env.ALT_TEKSTEN_LITELLM_API_KEY || env.LITELLM_API_KEY || '').trim();
  const config = () => settings.current();
  const filename = path.join(dataDir, 'alt-teksten-state.json');
  const filesDir = path.resolve(dataDir, 'private', 'alt-teksten');
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  let records = [];
  if (fs.existsSync(filename)) {
    const stored = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (stored.version !== 1 || !Array.isArray(stored.records)) throw new Error('Invalid Alt-teksten store');
    const seen = new Set();
    for (const r of stored.records) {
      if (!r || typeof r !== 'object' || !/^[a-f0-9-]{36}$/.test(r.id) || seen.has(r.id) || !/^[a-f0-9]{64}$/.test(r.owner) || !Number.isFinite(r.createdAt) || !Number.isFinite(r.expiresAt)
        || !STATUSES.includes(r.status) || typeof r.title !== 'string' || !r.title || !['afbeeldingen', 'docx', 'pdf'].includes(r.format) || !Array.isArray(r.images)) throw new Error('Invalid Alt-teksten record');
      seen.add(r.id);
    }
    records = stored.records;
  }
  const owner = user => crypto.createHash('sha256').update(user).digest('hex');
  // Ids are random UUIDs checked on load and on every request, so a path is
  // never built from user input.
  const folder = record => path.join(filesDir, record.id);
  const sourceFile = record => path.join(folder(record), `source.${record.format}`);
  const previewFile = (record, image) => path.join(folder(record), `preview-${image.id}.jpg`);
  const uploadFile = (record, image) => path.join(folder(record), `upload-${image.id}`);
  const controllers = new Map(), queue = [];
  let active = 0, closed = false;
  const persist = () => {
    const temporary = `${filename}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, records }), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  };
  const discard = record => { controllers.get(record.id)?.abort(); fs.rmSync(folder(record), { recursive: true, force: true }); };
  function purge() {
    const expired = records.filter(r => r.expiresAt <= now());
    if (!expired.length) return;
    records = records.filter(r => r.expiresAt > now());
    for (const record of expired) discard(record);
    persist();
  }
  // Work that was cut off by a restart is picked up again: a document that was
  // being read is read again, a picture that waited for its proposal waits again.
  for (const record of records) {
    if (record.status === 'queued' || record.status === 'running') record.status = record.images.length ? 'running' : 'queued';
    for (const image of record.images) delete image.running;
  }
  purge(); persist();
  for (const name of fs.readdirSync(filesDir)) if (!records.some(r => r.id === name)) fs.rmSync(path.join(filesDir, name), { recursive: true, force: true });
  const timer = setInterval(purge, 60000); timer.unref();

  const find = (user, id) => {
    purge();
    const record = typeof id === 'string' && records.find(r => r.owner === owner(user) && r.id === id);
    if (!record) error(404, 'NOT_FOUND', 'Upload niet gevonden');
    return record;
  };
  // Reviewing starts as soon as the pictures are found, while the model is still writing.
  const ready = (user, id) => {
    const record = find(user, id);
    if (record.status !== 'ready' && !(record.status === 'running' && record.progress && record.images.length)) error(409, 'NOT_READY', 'De upload is nog niet klaar');
    return record;
  };
  const list = user => { purge(); return records.filter(r => r.owner === owner(user)).sort((a, b) => b.createdAt - a.createdAt); };
  const counts = record => {
    const result = { wacht: 0, voorstel: 0, goedgekeurd: 0 };
    for (const image of record.images) result[image.status]++;
    return result;
  };
  const visibleImage = image => {
    const { source, ...rest } = image;
    return { ...structuredClone(rest), warnings: core.altWarnings(image.alt, { maxAltChars: config().maxAltChars, decorative: image.decorative }) };
  };
  const publicRecord = record => { const { owner: ignored, nextId, ...visible } = record; return { ...structuredClone(visible), images: record.images.map(visibleImage), counts: counts(record) }; };
  function summary(record) {
    const { owner: ignored, nextId, images, ...visible } = record;
    return { ...structuredClone(visible), imageCount: images.length, counts: counts(record) };
  }
  function safeTitle(title, fallback) {
    if (title === undefined) return fallback;
    if (typeof title !== 'string' || !title.trim() || title.length > 160 || /[\x00-\x1f]/.test(title)) error(400, 'INVALID_TITLE', 'Titel moet 1 tot 160 tekens bevatten');
    return title.trim();
  }
  function safeNote(note) {
    if (note === undefined || note === null || note === '') return '';
    if (typeof note !== 'string' || note.length > 300 || /[\x00-\x1f]/.test(note)) error(400, 'INVALID_INPUT', 'Het onderwerp mag hooguit 300 tekens hebben');
    return note.trim();
  }
  function safeContext(context) {
    if (context === undefined || context === null || context === '') return config().defaultContext;
    if (!core.CONTEXT_IDS.includes(context)) error(400, 'INVALID_CONTEXT', 'Onbekende plek');
    return context;
  }

  // ---- Pictures -----------------------------------------------------------------
  // Every picture is shown and sent to the model as a JPEG of at most 1024 pixels.
  async function writePreview(record, image, input) {
    let pipeline;
    if (input.format === 'raw') pipeline = sharp(Buffer.from(input.data), { raw: { width: input.width, height: input.height, channels: input.channels }, limitInputPixels: 40e6 });
    else pipeline = sharp(Buffer.from(input.data), { limitInputPixels: 40e6, animated: false });
    const jpeg = await pipeline.rotate().resize({ width: PREVIEW, height: PREVIEW, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();
    const file = previewFile(record, image), temporary = `${file}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporary, jpeg, { mode: 0o600, flag: 'wx' }); fs.renameSync(temporary, file);
    image.preview = true;
  }

  // One model call through LiteLLM. Errors carry only a code; provider
  // messages never reach the user or the stored record.
  async function complete(messages, signal) {
    for (let transient = 0; ; transient++) {
      let response;
      try {
        response = await fetchImpl(`${litellmUrl}/v1/chat/completions`, {
          method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${litellmKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: config().model, messages, max_completion_tokens: 4000 }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(config().timeoutMs)]),
        });
      } catch (e) {
        if (signal.aborted) throw e;
        if (transient < 2) { await sleep(2000 * (transient + 1)); continue; }
        throw coded('MODEL_UNAVAILABLE');
      }
      const raw = await response.text();
      if (!response.ok) {
        const retryable = response.status === 429 || response.status === 408 || response.status >= 500;
        if (retryable && transient < 2) {
          const wait = Number(response.headers.get('retry-after'));
          await sleep(Number.isFinite(wait) && wait > 0 ? Math.min(30, wait) * 1000 : 2000 * (transient + 1)); continue;
        }
        throw coded('MODEL_UNAVAILABLE');
      }
      let choice;
      try { choice = JSON.parse(raw)?.choices?.[0]; } catch { throw coded('INVALID_MODEL_OUTPUT'); }
      if (!choice || typeof choice.message?.content !== 'string') throw coded('INVALID_MODEL_OUTPUT');
      return choice.message.content;
    }
  }
  async function propose(record, image, signal) {
    const c = config();
    const item = { before: image.context?.before, after: image.context?.after, existingAlt: image.existingAlt, chart: image.chart };
    if (image.preview) item.image = `data:image/jpeg;base64,${fs.readFileSync(previewFile(record, image)).toString('base64')}`;
    const messages = core.modelMessages({ instruction: c.instruction || core.DEFAULT_INSTRUCTION, context: record.context, note: record.note, maxAltChars: c.maxAltChars }, item);
    let answer;
    try { answer = core.parseAnswer(await complete(messages, signal), { maxAltChars: c.maxAltChars }); }
    catch (e) {
      if (signal.aborted) throw e;
      // One more try when the answer was not in the agreed form.
      if (e.code !== 'INVALID_MODEL_OUTPUT') throw e;
      answer = core.parseAnswer(await complete(messages, signal), { maxAltChars: c.maxAltChars });
    }
    return answer;
  }

  // ---- Reading an upload ----------------------------------------------------------
  const addImage = (record, fields) => {
    const image = { id: (record.nextId++).toString(36), preview: false, existingAlt: '', existingDecorative: false, quality: 'ontbreekt', origin: 'model', proposal: null, alt: '', long: '', decorative: false, status: 'wacht', kind: 'afbeelding', ...fields };
    record.images.push(image);
    return image;
  };
  // What happens with a picture that already has a text, or that the model cannot see.
  function settle(image, { needed }) {
    image.alt = image.existingAlt; image.decorative = image.existingDecorative;
    if (image.existingDecorative || image.quality === 'goed') { image.status = 'goedgekeurd'; image.origin = 'bestaand'; return; }
    if (!needed) { image.status = 'voorstel'; image.origin = 'geen-voorbeeld'; }
  }
  async function readDocument(record, signal) {
    const c = config();
    const bytes = fs.readFileSync(sourceFile(record));
    const result = await worker({ op: 'read', format: record.format, bytes, options: { maxPages: c.maxPages, maxImages: c.maxImages } }, { timeoutMs: Math.max(60000, c.timeoutMs) });
    signal.throwIfAborted();
    if (!result.items.length) throw coded('NO_IMAGES');
    if (result.items.length > c.maxImages) throw coded('TOO_MANY_IMAGES');
    if (record.format === 'docx') {
      const numbers = { afbeelding: 0, grafiek: 0, vorm: 0 };
      for (const item of result.items) {
        const where = PART_LABEL(item.part);
        const image = addImage(record, {
          label: `${{ afbeelding: 'Afbeelding', grafiek: 'Grafiek', vorm: 'Vorm' }[item.kind]} ${++numbers[item.kind]}${where ? ` ${where}` : ''}`,
          kind: item.kind, source: { part: item.part, index: item.index }, existingAlt: item.alt, existingDecorative: item.decorative,
          quality: core.altQuality(item.alt), context: item.context, ...(item.chart ? { chart: item.chart } : {}), ...(item.linked ? { linked: true } : {}),
        });
        const picture = item.media && result.media[item.media];
        if (picture && /\.(png|jpe?g|gif|webp|tiff?|bmp)$/i.test(item.media)) {
          try { await writePreview(record, image, { format: 'file', data: picture }); } catch { /* shown without preview */ }
        }
        settle(image, { needed: image.preview || Boolean(image.chart) });
      }
    } else {
      record.tagged = result.tagged; record.pageCount = result.pageCount;
      let number = 0;
      for (const item of result.items) {
        const image = addImage(record, {
          label: `${record.tagged ? 'Figuur' : 'Afbeelding'} ${++number}${item.page >= 0 ? ` op pagina ${item.page + 1}` : ''}`,
          kind: 'afbeelding', page: item.page, source: { index: item.index }, existingAlt: item.alt, quality: core.altQuality(item.alt),
        });
        if (item.image) { try { await writePreview(record, image, item.image); } catch { /* shown without preview */ } }
        settle(image, { needed: image.preview });
      }
    }
    record.progress = { done: 0, total: record.images.filter(image => image.status === 'wacht').length };
    // A new moment, so that the page sees the pictures and opens the review.
    record.updatedAt = now(); persist();
  }

  async function proposeAll(record, signal) {
    const live = () => records.includes(record);
    const waiting = () => record.images.filter(image => image.status === 'wacht' && !image.running);
    let failed = 0;
    const next = async () => {
      for (;;) {
        signal.throwIfAborted();
        const image = waiting()[0];
        if (!image) return;
        image.running = true;
        try {
          if (image.source?.file) {
            const upload = uploadFile(record, image);
            try { await writePreview(record, image, { format: 'file', data: fs.readFileSync(upload) }); } catch { image.unreadable = true; }
            fs.rmSync(upload, { force: true }); delete image.source;
          }
          if (!image.preview && !image.chart) { image.status = 'voorstel'; image.origin = image.unreadable ? 'onleesbaar' : 'geen-voorbeeld'; continue; }
          const answer = await propose(record, image, signal);
          if (!live()) return;
          image.proposal = answer; image.kind = answer.kind; image.alt = answer.alt; image.long = answer.long; image.decorative = answer.decorative;
          image.origin = 'model'; image.status = 'voorstel'; delete image.error;
        } catch (e) {
          if (signal.aborted) throw e;
          failed++;
          image.status = 'voorstel'; image.origin = 'mislukt'; image.error = ['MODEL_UNAVAILABLE', 'INVALID_MODEL_OUTPUT'].includes(e.code) ? e.code : 'MODEL_UNAVAILABLE';
          image.alt = image.existingAlt; image.decorative = image.existingDecorative;
        } finally {
          delete image.running;
          if (live()) { if (record.progress) record.progress.done++; record.updatedAt = now(); persist(); }
        }
      }
    };
    await Promise.all(Array.from({ length: config().imageConcurrency }, next));
    return failed;
  }

  async function run(id) {
    const record = records.find(r => r.id === id);
    if (!record) return;
    const controller = new AbortController(); controllers.set(id, controller);
    const first = record.status === 'queued' || record.status === 'running';
    if (first) { record.status = 'running'; record.updatedAt = now(); persist(); }
    const live = () => records.includes(record);
    try {
      if (first && record.format !== 'afbeeldingen' && !record.images.length) await readDocument(record, controller.signal);
      if (!live()) return;
      if (!record.progress) record.progress = { done: 0, total: record.images.filter(image => image.status === 'wacht').length };
      const failed = await proposeAll(record, controller.signal);
      if (!live()) return;
      record.status = 'ready'; delete record.progress; record.updatedAt = now();
      if (failed) record.modelErrors = failed; else delete record.modelErrors;
      persist();
      if (first) { try { onFinish({ app: 'alt-teksten', ok: true, durationMs: now() - record.createdAt, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ } }
    } catch (e) {
      if (!live() || controller.signal.aborted) return;
      for (const image of record.images) delete image.running;
      if (first) {
        record.status = 'failed'; record.updatedAt = now();
        record.error = { code: READ_CODES.includes(e.code) ? e.code : 'ANALYSIS_FAILED' };
        const reference = onFailure({ part: 'alt-teksten', code: record.error.code });
        if (reference) record.error.reference = reference;
        try { onFinish({ app: 'alt-teksten', ok: false, durationMs: now() - record.createdAt, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
      }
      persist();
    } finally {
      controllers.delete(id);
      if (record.again) { delete record.again; if (live()) schedule(record); }
    }
  }
  function drain() {
    if (closed) return;
    while (active < config().concurrency && queue.length) {
      const id = queue.shift(); active++;
      run(id).catch(() => { /* a persistence failure is never turned into success */ }).finally(() => { active--; drain(); });
    }
  }
  const schedule = record => { if (!queue.includes(record.id) && !controllers.has(record.id)) { queue.push(record.id); setImmediate(drain); } else if (controllers.has(record.id)) record.again = true; };
  for (const record of records) if (['queued', 'running'].includes(record.status) || record.images.some(image => image.status === 'wacht')) schedule(record);
  const enabled = () => { if (!config().enabled) error(404, 'DISABLED', 'Alt-teksten staat uit'); };

  function checkName(name) {
    let uploadName;
    try { uploadName = decodeURIComponent(name || ''); } catch { error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam'); }
    if (!uploadName || uploadName.length > 180 || /[/\\\x00-\x1f]/.test(uploadName)) error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam');
    return uploadName;
  }
  function checkQueue(user) {
    if (list(user).filter(r => ['queued', 'running'].includes(r.status)).length >= 5 || records.filter(r => ['queued', 'running'].includes(r.status)).length >= 100) error(429, 'QUEUE_FULL', 'Er staan te veel uploads in de wachtrij');
  }
  /** A new upload: a picture starts a set of pictures; a Word document or PDF is read in a worker. */
  function upload(user, bytes, name, { context, note } = {}) {
    enabled();
    const c = config();
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > c.maxUploadBytes) error(413, 'UPLOAD_TOO_LARGE', 'Bestand is leeg of te groot');
    const uploadName = checkName(name);
    // Checked on content as well as on the name.
    const format = core.IMAGE_NAME.test(uploadName) && core.imageType(bytes) ? 'afbeeldingen' : c.docxEnabled && core.isDocx(bytes, uploadName) ? 'docx' : c.pdfEnabled && core.isPdf(bytes, uploadName) ? 'pdf' : '';
    if (!format) error(415, 'UNSUPPORTED_FORMAT', 'Dit bestandstype wordt niet ondersteund');
    const mine = list(user);
    if (mine.length >= c.historyLimit) error(429, 'HISTORY_FULL', 'Verwijder eerst een upload');
    checkQueue(user);
    const record = {
      id: crypto.randomUUID(), owner: owner(user), title: format === 'afbeeldingen' ? 'Afbeeldingen' : uploadName.replace(/\.[a-z]{3,4}$/i, '').slice(0, 160) || 'Document',
      filename: uploadName, format, bytes: bytes.length, context: safeContext(context), note: safeNote(note),
      createdAt: now(), updatedAt: now(), expiresAt: now() + c.retentionDays * 86400000, status: 'queued', images: [], nextId: 1,
    };
    fs.mkdirSync(folder(record), { recursive: true, mode: 0o700 });
    if (format === 'afbeeldingen') {
      const image = addImage(record, { label: uploadName, source: { file: true } });
      fs.writeFileSync(uploadFile(record, image), bytes, { mode: 0o600, flag: 'wx' });
    } else fs.writeFileSync(sourceFile(record), bytes, { mode: 0o600, flag: 'wx' });
    records.push(record); persist();
    queue.push(record.id); setImmediate(drain);
    return summary(record);
  }
  /** One more picture in a set of pictures. */
  function addPicture(user, id, bytes, name) {
    enabled();
    const c = config();
    const record = find(user, id);
    if (record.format !== 'afbeeldingen') error(409, 'NOT_IMAGE_SET', 'Alleen bij losse afbeeldingen kun je afbeeldingen toevoegen');
    if (record.status === 'failed') error(409, 'NOT_READY', 'Deze upload is mislukt');
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > c.maxUploadBytes) error(413, 'UPLOAD_TOO_LARGE', 'Bestand is leeg of te groot');
    const uploadName = checkName(name);
    if (!core.IMAGE_NAME.test(uploadName) || !core.imageType(bytes)) error(415, 'UNSUPPORTED_FORMAT', 'Dit bestandstype wordt niet ondersteund');
    if (record.images.length >= c.maxImages) error(413, 'TOO_MANY_IMAGES', 'Te veel afbeeldingen');
    const image = addImage(record, { label: uploadName, source: { file: true } });
    fs.writeFileSync(uploadFile(record, image), bytes, { mode: 0o600, flag: 'wx' });
    record.bytes += bytes.length; record.updatedAt = now(); persist();
    schedule(record);
    return summary(record);
  }
  function remove(user, id) {
    const record = find(user, id);
    records = records.filter(item => item !== record); persist();
    discard(record);
  }
  function retry(user, id) {
    enabled();
    const record = find(user, id);
    if (record.status !== 'failed' || record.format === 'afbeeldingen') error(409, 'NOT_READY', 'Alleen een mislukt document kan opnieuw');
    checkQueue(user);
    for (const image of record.images) fs.rmSync(previewFile(record, image), { force: true });
    Object.assign(record, { status: 'queued', images: [], nextId: 1, updatedAt: now() }); delete record.error; delete record.progress;
    persist(); schedule(record);
    return summary(record);
  }

  // ---- Review ---------------------------------------------------------------------
  function decide(user, id, updates) {
    const record = ready(user, id);
    if (!Array.isArray(updates) || !updates.length || updates.length > 1000) error(400, 'INVALID_INPUT', 'Ongeldige beslissingen');
    let parsed;
    try { parsed = updates.map(update => core.decision(update, { maxAltChars: config().maxAltChars })); } catch { error(400, 'INVALID_INPUT', 'Ongeldige beslissing'); }
    const byId = new Map(record.images.map(image => [image.id, image]));
    if (parsed.some(update => !byId.has(update.id))) error(404, 'NOT_FOUND', 'Afbeelding niet gevonden');
    if (parsed.some(update => byId.get(update.id).status === 'wacht')) error(409, 'NOT_READY', 'Het voorstel wordt nog gemaakt');
    // Checked as a whole before anything changes: a refused batch leaves every picture as it was.
    const next = parsed.map(update => {
      const image = { ...byId.get(update.id) };
      for (const key of ['alt', 'long', 'decorative', 'status']) if (update[key] !== undefined) image[key] = update[key];
      if (image.decorative) { image.alt = ''; image.long = ''; }
      // An approved text needs words, unless the picture is decorative.
      if (image.status === 'goedgekeurd' && !image.decorative && !image.alt.trim()) error(400, 'EMPTY_ALT', 'Een goedgekeurde alt-tekst mag niet leeg zijn');
      return image;
    });
    for (const image of next) Object.assign(byId.get(image.id), image);
    record.updatedAt = now(); persist();
    return publicRecord(record);
  }
  /** A new proposal for one picture, for example after the user changed the place or the subject. */
  function repropose(user, id, imageId) {
    enabled();
    const record = ready(user, id);
    const image = record.images.find(item => item.id === imageId);
    if (!image) error(404, 'NOT_FOUND', 'Afbeelding niet gevonden');
    if (!image.preview && !image.chart) error(409, 'NO_PREVIEW', 'De app kan deze afbeelding niet lezen');
    if (image.status === 'wacht') return publicRecord(record);
    image.status = 'wacht'; record.updatedAt = now(); persist();
    schedule(record);
    return publicRecord(record);
  }
  function update(user, id, body) {
    const record = find(user, id);
    if (!body || typeof body !== 'object' || !Object.keys(body).length || Object.keys(body).some(key => !['title', 'context', 'note'].includes(key))) error(400, 'INVALID_INPUT', 'Alleen title, context en note mogen gewijzigd worden');
    if (body.title !== undefined) record.title = safeTitle(body.title, record.title);
    if (body.context !== undefined) record.context = safeContext(body.context);
    if (body.note !== undefined) record.note = safeNote(body.note);
    record.updatedAt = now(); persist();
    return summary(record);
  }
  function preview(user, id, imageId) {
    const record = find(user, id);
    const image = record.images.find(item => item.id === imageId);
    if (!image || !image.preview) error(404, 'NOT_FOUND', 'Geen voorbeeld');
    return fs.readFileSync(previewFile(record, image));
  }

  // ---- Export -------------------------------------------------------------------------
  const downloadName = (record, suffix) => `${record.title.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'document'}${suffix}`;
  function texts(user, id) {
    const record = ready(user, id);
    return { text: core.textList(record), filename: downloadName(record, ' (alt-teksten).txt') };
  }
  /** The document with the approved texts. Refused while a proposal is still open. */
  async function exportDocument(user, id) {
    const record = ready(user, id);
    if (record.format === 'afbeeldingen') error(409, 'NOT_IMAGE_SET', 'Bij losse afbeeldingen is er geen document');
    if (record.format === 'pdf' && !record.tagged) error(409, 'NOT_TAGGED', 'Deze PDF heeft geen tags');
    if (record.images.some(image => image.status !== 'goedgekeurd')) error(409, 'OPEN_PROPOSALS', 'Beoordeel eerst alle voorstellen');
    const bytes = fs.readFileSync(sourceFile(record));
    const updates = record.format === 'docx'
      ? record.images.map(image => ({ ...image.source, alt: image.alt, decorative: image.decorative }))
      // A PDF has no mark for decorative pictures in its Figure elements; those are left as they are.
      : record.images.filter(image => !image.decorative).map(image => ({ index: image.source.index, alt: image.alt }));
    let result;
    try { result = await worker({ op: 'write', format: record.format, bytes, updates }, { timeoutMs: Math.max(60000, config().timeoutMs) }); }
    catch (e) {
      if (e.code === 'CHANGED_DOCUMENT') error(409, 'CHANGED_DOCUMENT', 'Het document kon niet worden bijgewerkt');
      error(422, 'UNREADABLE_DOCUMENT', 'Het document kon niet worden bijgewerkt');
    }
    record.exportedAt = now(); persist();
    const type = record.format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf';
    return { bytes: Buffer.from(result.bytes), type, filename: downloadName(record, ` (met alt-teksten).${record.format}`) };
  }

  function publicConfig() {
    enabled();
    const c = config();
    return {
      contexts: core.CONTEXTS.map(({ id, label }) => ({ id, label })), kinds: core.KINDS, defaultContext: c.defaultContext, maxAltChars: c.maxAltChars,
      maxUploadBytes: c.maxUploadBytes, maxImages: c.maxImages, retentionDays: c.retentionDays, historyLimit: c.historyLimit,
      formats: ['png', 'jpg', 'gif', 'webp', ...(c.docxEnabled ? ['docx'] : []), ...(c.pdfEnabled ? ['pdf'] : [])], modelConfigured: Boolean(litellmKey), externalModel: c.externalModel,
    };
  }
  return {
    config, publicConfig, enabled, upload, addPicture, remove, retry, decide, repropose, update, preview, texts, exportDocument,
    documents: user => list(user).map(summary),
    getDocument: (user, id) => publicRecord(find(user, id)),
    // AVG-verzoeken (docs/avg-verzoeken.md): alles van één gebruiker tellen, exporteren of verwijderen.
    privacyCount: user => records.filter(r => r.owner === owner(user)).length,
    privacyExport: user => records.filter(r => r.owner === owner(user)).flatMap(r => {
      const entries = [{ name: `${r.id}/upload.json`, data: JSON.stringify(publicRecord(r), null, 2) }];
      let items = [];
      try { items = fs.readdirSync(folder(r), { withFileTypes: true }); } catch { /* no files (yet) */ }
      for (const item of items) if (item.isFile()) entries.push({ name: `${r.id}/${item.name}`, data: fs.readFileSync(path.join(folder(r), item.name)) });
      return entries;
    }),
    privacyRemove: user => {
      const mine = records.filter(r => r.owner === owner(user));
      records = records.filter(r => r.owner !== owner(user));
      if (mine.length) persist();
      for (const record of mine) discard(record);
      return mine.length;
    },
    state: async () => ({ active, queued: queue.length, modelConfigured: Boolean(litellmKey), uploads: records.length }),
    close: () => { closed = true; queue.length = 0; clearInterval(timer); for (const controller of controllers.values()) controller.abort(); },
  };
}

module.exports = { createAltTekstenService, ApiError, MAX_BYTES_CEILING };
