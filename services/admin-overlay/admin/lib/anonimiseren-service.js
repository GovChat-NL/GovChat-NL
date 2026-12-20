'use strict';
// Anonimiseren backend: per-user documents with proposals, decisions and the
// redacted export. Detection, page images and the redacted PDF come from the
// internal detection service (services/anonimiseren), which keeps no state.
// The uploaded PDF is stored here, per user, until it expires or is removed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const core = require('./anonimiseren-core');

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const error = (status, code, message) => { throw new ApiError(status, code, message); };
const MAX_BYTES_CEILING = 52428800;
const MAX_FINDINGS = 20000;
const PAGE_WIDTH = 1200;
const PAGE_CHUNK = 6000;
// Pages per OCR call: small, so progress moves and a call stays well inside the time limit.
const OCR_BATCH = 2;
// Persoonsgegevens verbergen in de chat: een bericht, geen document. De chat wacht
// op het antwoord voordat het bericht vertrekt, dus de wachttijd is kort.
const CHAT_TEXT_MAX = 50_000;
const CHAT_TIMEOUT_MS = 10_000;
// Codes of the detection service that may be shown to the user as they are.
const SERVICE_CODES = { UNSUPPORTED_FORMAT: 415, ENCRYPTED_DOCUMENT: 422, UNREADABLE_DOCUMENT: 422, EMPTY_DOCUMENT: 422, TOO_MANY_PAGES: 413, PAGE_TOO_LARGE: 413, UPLOAD_TOO_LARGE: 413, TOO_MANY_MATCHES: 413, INVALID_PATTERN: 400, CONVERTER_MISSING: 501, CONVERSION_FAILED: 422 };
// Reading order: page, then line (top to bottom), then left to right.
const readingOrder = (a, b) => a.page - b.page || (Math.abs(a.rects[0][1] - b.rects[0][1]) > 0.006 ? a.rects[0][1] - b.rects[0][1] : a.rects[0][0] - b.rects[0][0]);
const isPdf = bytes => bytes.subarray(0, 5).toString('latin1') === '%PDF-';
const coded = code => Object.assign(new Error(code), { code });

function createAnonimiserenService({ dataDir, settings, env = process.env, fetchImpl = fetch, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), onFailure = () => '', onFinish = () => {} }) {
  // Deployment values: environment only, never in the admin panel or the repository.
  const serviceUrl = String(env.ANONIMISEREN_SERVICE_URL || 'http://govchat-anonimiseren:8000').replace(/\/+$/, '');
  const serviceToken = String(env.ANONIMISEREN_SERVICE_TOKEN || '').trim();
  const litellmUrl = String(env.ANONIMISEREN_LITELLM_URL || env.LITELLM_URL || 'http://litellm:4000').replace(/\/+$/, '').replace(/\/v1$/, '');
  const litellmKey = String(env.ANONIMISEREN_LITELLM_API_KEY || env.LITELLM_API_KEY || '').trim();
  const config = () => settings.current();
  const filename = path.join(dataDir, 'anonimiseren-state.json');
  const filesDir = path.resolve(dataDir, 'private', 'anonimiseren');
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  let records = [];
  if (fs.existsSync(filename)) {
    const stored = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (stored.version !== 1 || !Array.isArray(stored.records)) throw new Error('Invalid Anonimiseren store');
    const seen = new Set();
    for (const r of stored.records) {
      if (!r || typeof r !== 'object' || !/^[a-f0-9-]{36}$/.test(r.id) || seen.has(r.id) || !/^[a-f0-9]{64}$/.test(r.owner) || !Number.isFinite(r.createdAt) || !Number.isFinite(r.expiresAt)
        || !['queued', 'running', 'ready', 'failed'].includes(r.status) || typeof r.title !== 'string' || !r.title || !Array.isArray(r.pages) || !Array.isArray(r.findings)) throw new Error('Invalid Anonimiseren record');
      seen.add(r.id);
    }
    records = stored.records;
  }
  const owner = user => crypto.createHash('sha256').update(user).digest('hex');
  // Ids are random UUIDs checked on load and on every request, so a path is
  // never built from user input.
  const folder = record => path.join(filesDir, record.id);
  const sourceFile = record => path.join(folder(record), 'source.pdf');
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
  for (const record of records) if (['queued', 'running'].includes(record.status)) {
    record.status = 'failed'; record.error = { code: 'SERVER_RESTARTED' }; record.updatedAt = now();
  }
  purge(); persist();
  // Files without a record (for example after a crash during upload) are removed.
  for (const name of fs.readdirSync(filesDir)) if (!records.some(r => r.id === name)) fs.rmSync(path.join(filesDir, name), { recursive: true, force: true });
  const timer = setInterval(purge, 60000); timer.unref();

  const find = (user, id) => {
    purge();
    const record = typeof id === 'string' && records.find(r => r.owner === owner(user) && r.id === id);
    if (!record) error(404, 'NOT_FOUND', 'Document niet gevonden');
    return record;
  };
  const ready = (user, id) => { const record = find(user, id); if (record.status !== 'ready') error(409, 'NOT_READY', 'Het document is nog niet klaar'); return record; };
  const list = user => { purge(); return records.filter(r => r.owner === owner(user)).sort((a, b) => b.createdAt - a.createdAt); };
  const counts = record => {
    const result = { voorstel: 0, lakken: 0, niet: 0 };
    for (const finding of record.findings) result[finding.status]++;
    return result;
  };
  const withLines = audit => (audit ? { audit: { ...structuredClone(audit), lines: core.auditLines(audit.checks) } } : {});
  const publicRecord = record => { const { owner: ignored, nextId, ...visible } = record; return { ...structuredClone(visible), ...withLines(record.audit), counts: counts(record) }; };
  function summary(record) {
    const { owner: ignored, nextId, findings, pages, ...visible } = record;
    return { ...structuredClone(visible), pageCount: pages.length, counts: counts(record), assessment: core.assessment(record), scannedPages: pages.filter(page => !page.hasText && !page.ocr).length };
  }
  function safeTitle(title, fallback) {
    if (title === undefined) return fallback;
    if (typeof title !== 'string' || !title.trim() || title.length > 160 || /[\x00-\x1f]/.test(title)) error(400, 'INVALID_TITLE', 'Titel moet 1 tot 160 tekens bevatten');
    return title.trim();
  }
  // A change after the final check makes that check a thing of the past.
  const touch = record => { delete record.audit; record.updatedAt = now(); persist(); };

  // --- Detection service ---------------------------------------------------
  async function call(endpoint, record, fields, signal) {
    const form = new FormData();
    form.set('file', new Blob([fs.readFileSync(sourceFile(record))], { type: 'application/pdf' }), 'document.pdf');
    for (const [key, value] of Object.entries(fields)) form.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    let response;
    try {
      response = await fetchImpl(`${serviceUrl}/${endpoint}`, {
        method: 'POST', body: form, redirect: 'error', headers: serviceToken ? { Authorization: `Bearer ${serviceToken}` } : {},
        signal: AbortSignal.any([signal, AbortSignal.timeout(config().timeoutMs)].filter(Boolean)),
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw coded('SERVICE_UNAVAILABLE');
    }
    if (!response.ok) {
      let body;
      try { body = await response.json(); } catch { /* no usable body */ }
      const code = body?.code;
      if (code === 'VERIFICATION_FAILED') throw Object.assign(coded(code), { report: body.report });
      throw coded(Object.hasOwn(SERVICE_CODES, code) ? code : 'SERVICE_UNAVAILABLE');
    }
    return response;
  }
  const serviceError = e => {
    if (e instanceof ApiError) throw e;
    if (Object.hasOwn(SERVICE_CODES, e.code)) error(SERVICE_CODES[e.code], e.code, 'Het document kan niet verwerkt worden');
    if (e.code === 'VERIFICATION_FAILED') error(500, 'VERIFICATION_FAILED', 'De controle van het gelakte document is mislukt');
    error(503, 'SERVICE_UNAVAILABLE', 'De detectieservice is niet bereikbaar');
  };

  // One model call through LiteLLM. Errors carry only a code; provider
  // messages never reach the user or the stored record.
  async function complete(messages, signal) {
    const length = messages.reduce((sum, m) => sum + m.content.length, 0);
    for (let transient = 0; ; transient++) {
      let response;
      try {
        response = await fetchImpl(`${litellmUrl}/v1/chat/completions`, {
          method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${litellmKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: config().model, messages, max_completion_tokens: Math.min(16000, Math.ceil(length / 2) + 3000) }),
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
        if (retryable && transient < 2) { await sleep(2000 * (transient + 1)); continue; }
        throw coded('MODEL_UNAVAILABLE');
      }
      let choice;
      try { choice = JSON.parse(raw)?.choices?.[0]; } catch { throw coded('INVALID_MODEL_OUTPUT'); }
      if (!choice || choice.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') throw coded('INVALID_MODEL_OUTPUT');
      return choice.message.content;
    }
  }

  // Calls about a document that was read by OCR have to read it the same way again.
  const readBy = record => (record.ocr ? { ocr: record.ocr } : {});
  function addFinding(record, finding) {
    if (record.findings.length >= MAX_FINDINGS) return null;
    const item = { id: (record.nextId++).toString(36), ...finding };
    record.findings.push(item);
    return item;
  }
  // A proposal from detection: undecided, unless the text is on the list of
  // names that stay readable.
  function propose(record, { page, rects, text, kind, source, note }) {
    const candidate = { page, rects };
    if (record.findings.some(existing => core.samePlace(existing, candidate))) return null;
    const keep = core.kept(text, config().keepTerms);
    return addFinding(record, {
      page, rects, text: text.slice(0, 600), kind, ground: core.kind(kind).ground, source,
      status: keep ? 'niet' : 'voorstel', ...(keep ? { note: 'Staat op de lijst met namen en woorden die leesbaar blijven.' } : note ? { note } : {}),
    });
  }

  // The optional second check. Each page goes to the model on its own; the
  // answer is only used as a list of literal quotes, which the detection
  // service then has to find on that page. A page that fails is reported, it
  // never fails the document.
  async function modelCheck(record, texts, signal, progress) {
    let failed = 0, done = 0;
    for (let page = 0; page < texts.length; page++) {
      signal.throwIfAborted();
      const text = texts[page];
      if (text.trim().length >= 20) {
        const items = [];
        for (let offset = 0; offset < text.length; offset += PAGE_CHUNK) {
          try { items.push(...core.parseModelAnswer(await complete(core.modelMessages(text.slice(offset, offset + PAGE_CHUNK)), signal))); }
          catch (e) { if (signal.aborted) throw e; failed++; }
        }
        if (items.length) {
          const response = await call('find', record, { spec: { items: items.map(item => ({ page, text: item.text })), ...readBy(record) } }, signal);
          for (const match of (await response.json()).matches) {
            const item = items[match.item];
            if (item) propose(record, { page: match.page, rects: core.rects(match.rects), text: String(match.text), kind: item.kind, source: 'taalmodel', note: item.note });
          }
        }
      }
      progress(++done);
    }
    return failed;
  }

  async function run(id) {
    const record = records.find(r => r.id === id && r.status === 'queued');
    if (!record) return;
    const controller = new AbortController(); controllers.set(id, controller);
    record.status = 'running'; record.updatedAt = now(); persist();
    const live = () => records.includes(record) && record.status === 'running';
    try {
      const useModel = config().llmEnabled && Boolean(litellmKey);
      // A picture, Word document or e-mail becomes a PDF first; from here on the stored document is that
      // PDF. In a PDF the service makes filled-in form fields and visible notes part of the page, so that
      // they are read, shown and redacted like the rest. After a restart halfway the content and the flag decide.
      const stored = isPdf(fs.readFileSync(sourceFile(record)).subarray(0, 5));
      if (!stored || !record.prepared) {
        if (!stored) { record.progress = { step: 'omzetten', donePages: 0, totalPages: 0 }; persist(); }
        const converted = await call('convert', record, { spec: { maxPages: config().maxPages } }, controller.signal);
        const pdf = Buffer.from(await converted.arrayBuffer());
        if (!live()) return;
        if (!isPdf(pdf)) throw coded('SERVICE_UNAVAILABLE');
        const flattened = Number(converted.headers.get('x-flattened-pages'));
        if (!stored || flattened > 0) {
          const temporary = `${sourceFile(record)}.tmp`;
          fs.writeFileSync(temporary, pdf, { mode: 0o600 });
          fs.renameSync(temporary, sourceFile(record));
        }
        if (flattened > 0) record.formPages = flattened;
        record.prepared = true; persist();
      }
      const response = await call('analyze', record, { spec: { texts: useModel, maxPages: config().maxPages } }, controller.signal);
      const analysis = await response.json();
      if (!live()) return;
      record.pages = analysis.pages.map(page => ({ width: Number(page.width), height: Number(page.height), hasText: page.hasText === true, hiddenWords: Number.isInteger(page.hiddenWords) && page.hiddenWords > 0 ? page.hiddenWords : 0, images: page.images === true }));
      const wanted = config().detectKinds;
      const take = findings => {
        for (const finding of findings) {
          if (!wanted.includes(finding.kind)) continue;
          propose(record, { page: finding.page, rects: core.rects(finding.rects), text: String(finding.text), kind: finding.kind, source: 'regels' });
        }
      };
      take(analysis.findings);
      const texts = Array.isArray(analysis.texts) ? analysis.texts : [];
      // Scans and pictures are read by OCR a few pages at a time, so that a
      // long scan shows progress and no single call runs into the time limit.
      const unread = record.pages.map((page, index) => (!page.hasText || page.images ? index : -1)).filter(index => index >= 0);
      if (config().ocrEnabled && unread.length) {
        record.progress = { step: 'tekstherkenning', donePages: 0, totalPages: unread.length }; persist();
        for (let offset = 0; offset < unread.length; offset += OCR_BATCH) {
          const batch = unread.slice(offset, offset + OCR_BATCH);
          const part = await (await call('analyze', record, { spec: { texts: useModel, maxPages: config().maxPages, pages: batch, ocr: config().ocrLanguages } }, controller.signal)).json();
          if (!live()) return;
          for (const index of batch) {
            const mode = part.pages?.[index]?.ocr;
            if (mode === 'pagina' || mode === 'afbeeldingen') { record.pages[index].ocr = mode; record.ocr = config().ocrLanguages; }
            if (Array.isArray(part.texts) && typeof part.texts[index] === 'string') texts[index] = part.texts[index];
          }
          take(part.findings.filter(finding => batch.includes(finding.page)));
          record.progress.donePages = Math.min(unread.length, offset + OCR_BATCH); record.updatedAt = now(); persist();
        }
      }
      record.modelCheck = config().llmEnabled ? (litellmKey ? 'bezig' : 'niet ingesteld') : 'uit';
      record.progress = { step: useModel ? 'taalmodel' : 'klaar', donePages: 0, totalPages: record.pages.length };
      persist();
      if (useModel) {
        const failed = await modelCheck(record, texts, controller.signal, done => {
          if (!live()) return;
          record.progress.donePages = done; record.updatedAt = now(); persist();
        });
        if (!live()) return;
        record.modelCheck = failed ? 'deels mislukt' : 'gedaan';
      }
      record.findings.sort(readingOrder);
      record.status = 'ready'; delete record.progress; record.updatedAt = now(); persist();
      try { onFinish({ app: 'anonimiseren', ok: true, durationMs: now() - record.createdAt, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
    } catch (e) {
      if (records.includes(record) && record.status === 'running') {
        record.status = 'failed'; record.updatedAt = now();
        record.error = { code: Object.hasOwn(SERVICE_CODES, e.code) || e.code === 'SERVICE_UNAVAILABLE' ? e.code : 'ANALYSIS_FAILED' };
        // Referentiecode voor de helpdesk; staat ook in de logregel van deze fout.
        const reference = onFailure({ part: 'anonimiseren', code: record.error.code });
        if (reference) record.error.reference = reference;
        persist();
        try { onFinish({ app: 'anonimiseren', ok: false, durationMs: now() - record.createdAt, user: record.owner }); } catch { /* tellen mag de taak nooit breken */ }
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
  const enabled = () => { if (!config().enabled) error(404, 'DISABLED', 'Anonimiseren staat uit'); };

  function upload(user, bytes, name) {
    enabled();
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > config().maxUploadBytes) error(413, 'UPLOAD_TOO_LARGE', 'Bestand is leeg of te groot');
    let uploadName;
    try { uploadName = decodeURIComponent(name || ''); } catch { error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam'); }
    if (!uploadName || uploadName.length > 180 || /[\/\\\x00-\x1f]/.test(uploadName)) error(400, 'INVALID_FILENAME', 'Ongeldige bestandsnaam');
    // Checked on content as well as on the name.
    const picture = core.isPicture(bytes);
    const office = config().officeEnabled && core.OFFICE_NAME.test(uploadName) && core.isOffice(bytes);
    const mail = core.MAIL_NAME.test(uploadName) && core.isMail(bytes, uploadName);
    if (!(/\.pdf$/i.test(uploadName) && isPdf(bytes)) && !(core.PICTURE_NAME.test(uploadName) && picture) && !office && !mail) error(415, 'UNSUPPORTED_FORMAT', 'Dit bestandstype wordt niet ondersteund');
    const mine = list(user);
    if (mine.length >= config().historyLimit) error(429, 'HISTORY_FULL', 'Verwijder eerst een document');
    if (mine.filter(r => ['queued', 'running'].includes(r.status)).length >= 5 || records.filter(r => ['queued', 'running'].includes(r.status)).length >= 100) error(429, 'QUEUE_FULL', 'Er staan te veel documenten in de wachtrij');
    const record = {
      id: crypto.randomUUID(), owner: owner(user), title: uploadName.replace(/\.[a-z]{3,4}$/i, '').slice(0, 160) || 'Document', filename: uploadName, bytes: bytes.length, ...(picture && !office ? { picture: true } : {}), ...(office ? { office: true } : {}), ...(mail ? { mail: true } : {}),
      createdAt: now(), updatedAt: now(), expiresAt: now() + config().retentionDays * 86400000,
      status: 'queued', pages: [], findings: [], nextId: 1,
    };
    fs.mkdirSync(folder(record), { recursive: true, mode: 0o700 });
    fs.writeFileSync(sourceFile(record), bytes, { mode: 0o600, flag: 'wx' });
    records.push(record); persist();
    queue.push(record.id); setImmediate(drain);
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
    if (record.status !== 'failed') error(409, 'NOT_FAILED', 'Alleen een mislukt document kan opnieuw');
    Object.assign(record, { status: 'queued', pages: [], findings: [], nextId: 1, updatedAt: now() }); delete record.error;
    persist(); queue.push(record.id); setImmediate(drain);
    return summary(record);
  }

  // --- Review ----------------------------------------------------------------
  function decide(user, id, updates) {
    const record = ready(user, id);
    if (!Array.isArray(updates) || !updates.length || updates.length > MAX_FINDINGS) error(400, 'INVALID_INPUT', 'Ongeldige beslissingen');
    let parsed;
    try { parsed = updates.map(core.decision); } catch (e) { error(400, e.code || 'INVALID_INPUT', 'Ongeldige beslissing'); }
    const byId = new Map(record.findings.map(finding => [finding.id, finding]));
    if (parsed.some(update => !byId.has(update.id))) error(404, 'NOT_FOUND', 'Voorstel niet gevonden');
    for (const update of parsed) {
      const finding = byId.get(update.id);
      if (update.status) finding.status = update.status;
      if (update.ground) finding.ground = update.ground;
    }
    touch(record);
    return publicRecord(record);
  }
  const groundOr = (code, fallback) => {
    if (code === undefined) return fallback;
    if (!core.GROUND_CODES.includes(code)) error(400, 'INVALID_GROUND', 'Onbekende weigergrond');
    return code;
  };
  // A passage the reviewer marks by hand: a rectangle on a page.
  function addManual(user, id, body) {
    const record = ready(user, id);
    if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['page', 'rect', 'ground'].includes(key))) error(400, 'INVALID_INPUT', 'Ongeldige velden');
    if (!Number.isInteger(body.page) || body.page < 0 || body.page >= record.pages.length) error(400, 'INVALID_INPUT', 'Onbekende pagina');
    let area;
    try { area = core.rect(body.rect); } catch { error(400, 'INVALID_INPUT', 'Ongeldig vlak'); }
    if (area[2] < 0.004 || area[3] < 0.003) error(400, 'INVALID_INPUT', 'Het vlak is te klein');
    const finding = addFinding(record, { page: body.page, rects: [area], text: '', kind: 'overig', ground: groundOr(body.ground, '5.1.2.e'), source: 'handmatig', status: 'lakken' });
    if (!finding) error(413, 'TOO_MANY_FINDINGS', 'Te veel passages in dit document');
    touch(record);
    return { document: publicRecord(record), added: [finding.id] };
  }
  // "Search and redact": every occurrence of a word or name in the document.
  async function addSearch(user, id, body) {
    const record = ready(user, id);
    if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['text', 'pattern', 'preset', 'ground'].includes(key))) error(400, 'INVALID_INPUT', 'Ongeldige velden');
    if (['text', 'pattern', 'preset'].filter(key => body[key] !== undefined).length !== 1) error(400, 'INVALID_INPUT', 'Kies één manier van zoeken');
    let item;
    if (body.preset !== undefined) {
      if (!core.PRESETS.some(preset => preset.id === body.preset)) error(400, 'INVALID_PATTERN', 'Onbekende zoekopdracht');
      item = { preset: body.preset };
    } else {
      const value = typeof (body.text ?? body.pattern) === 'string' ? (body.text ?? body.pattern).replace(/\s+/g, ' ').trim() : '';
      if (body.pattern !== undefined && value.length < 2) error(400, 'INVALID_PATTERN', 'Dit patroon zegt te weinig');
      if (value.length < 2 || value.length > (body.pattern === undefined ? 200 : 80) || /[\x00-\x1f]/.test(value)) error(400, 'INVALID_INPUT', 'Zoek op 2 tot 200 tekens');
      // A pattern has at least one sign (# digit, @ letter, * piece of a word) and two fixed places.
      if (body.pattern !== undefined && (!/[#@*]/.test(value) || (value.match(/[#@\p{L}\p{N}]/gu) || []).length < 2)) error(400, 'INVALID_PATTERN', 'Dit patroon zegt te weinig');
      item = body.pattern === undefined ? { text: value } : { pattern: value };
    }
    // What a pattern finds is a proposal: it fits more than the reviewer may have meant.
    const proposal = item.text === undefined;
    const code = groundOr(body.ground, '5.1.2.e');
    let matches;
    try { matches = (await (await call('find', record, { spec: { items: [item], ...readBy(record) } })).json()).matches; } catch (e) { serviceError(e); }
    if (!records.includes(record)) error(404, 'NOT_FOUND', 'Document niet gevonden');
    const added = [], changed = [];
    for (const match of matches) {
      const candidate = { page: match.page, rects: core.rects(match.rects) };
      const existing = record.findings.find(finding => core.samePlace(finding, candidate, true));
      // An existing proposal at that place becomes a decision to redact; a pattern leaves it as it is.
      if (existing) { if (!proposal && existing.status !== 'lakken') { existing.status = 'lakken'; changed.push(existing.id); } continue; }
      // A passage that already covers the place needs no second proposal.
      if (proposal && record.findings.some(other => other.page === candidate.page && core.samePlace(other, candidate))) continue;
      const finding = addFinding(record, { ...candidate, text: String(match.text).slice(0, 600), kind: 'overig', ground: code, source: proposal ? 'patroon' : 'zoekterm', status: proposal ? 'voorstel' : 'lakken' });
      if (finding) added.push(finding.id);
    }
    if (added.length || changed.length) {
      record.findings.sort(readingOrder);
      touch(record);
    }
    return { document: publicRecord(record), added, changed, matches: matches.length };
  }
  // One passage, or several at once when the reviewer undoes a search.
  function removeFinding(user, id, findingId) {
    const record = ready(user, id);
    const ids = Array.isArray(findingId) ? findingId : [findingId];
    if (!ids.length || ids.length > MAX_FINDINGS || ids.some(item => typeof item !== 'string')) error(400, 'INVALID_INPUT', 'Ongeldige passages');
    const gone = ids.map(item => record.findings.find(finding => finding.id === item));
    if (gone.some(finding => !finding)) error(404, 'NOT_FOUND', 'Passage niet gevonden');
    // Proposals of the detection stay visible as "not redacted"; only what
    // the reviewer added can be removed.
    if (gone.some(finding => !['handmatig', 'zoekterm', 'patroon'].includes(finding.source))) error(409, 'NOT_REMOVABLE', 'Een voorstel kun je afwijzen, niet verwijderen');
    record.findings = record.findings.filter(item => !gone.includes(item));
    touch(record);
    return publicRecord(record);
  }

  // --- Pages and export --------------------------------------------------------
  const rendering = new Map();
  async function pageImage(user, id, page) {
    const record = ready(user, id);
    const index = Number(page);
    if (!Number.isInteger(index) || index < 0 || index >= record.pages.length) error(404, 'NOT_FOUND', 'Pagina niet gevonden');
    const file = path.join(folder(record), `page-${index}.png`);
    if (fs.existsSync(file)) return fs.readFileSync(file);
    const key = `${record.id}:${index}`;
    if (!rendering.has(key)) {
      rendering.set(key, (async () => {
        const response = await call('render', record, { page: String(index), width: String(PAGE_WIDTH) });
        const image = Buffer.from(await response.arrayBuffer());
        if (image.subarray(1, 4).toString('latin1') !== 'PNG') throw coded('SERVICE_UNAVAILABLE');
        if (records.includes(record)) {
          const temporary = `${file}.${crypto.randomUUID()}.tmp`;
          fs.writeFileSync(temporary, image, { mode: 0o600, flag: 'wx' }); fs.renameSync(temporary, file);
        }
        return image;
      })().finally(() => rendering.delete(key)));
    }
    try { return await rendering.get(key); } catch (e) { serviceError(e); }
  }
  const downloadName = (record, suffix) => `${record.title.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'document'}${suffix}`;
  // The redacted PDF. Refused while proposals are undecided: every proposal
  // needs a human decision before anything leaves the app.
  async function exportPdf(user, id) {
    const record = ready(user, id);
    if (record.findings.some(finding => finding.status === 'voorstel')) error(409, 'OPEN_PROPOSALS', 'Beoordeel eerst alle voorstellen');
    const c = config();
    const chosen = record.findings.filter(finding => finding.status === 'lakken');
    const redactions = chosen.map(finding => ({ page: finding.page, rects: finding.rects, label: finding.ground, text: String(finding.text || '').slice(0, 600) }));
    // Where the reviewer decided "do not redact", a value that is redacted elsewhere may stay readable.
    const allowed = record.findings.filter(finding => finding.status === 'niet').map(finding => ({ page: finding.page, rects: finding.rects }));
    const finalCheck = c.ocrEnabled && c.finalCheckOcrPages > 0 ? { auditOcr: c.ocrLanguages, auditOcrPages: c.finalCheckOcrPages } : {};
    let response;
    try { response = await call('redact', record, { spec: { mode: c.outputMode, dpi: c.outputDpi, style: c.barStyle, labels: c.showGround, redactions, allowed, ...(c.legendPage && chosen.length ? { legend: core.legend(chosen) } : {}), ...finalCheck, ...readBy(record) } }); } catch (e) {
      if (e.code === 'VERIFICATION_FAILED' && records.includes(record)) refused(record, e.report, chosen);
      serviceError(e);
    }
    const pdf = Buffer.from(await response.arrayBuffer());
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') error(503, 'SERVICE_UNAVAILABLE', 'De detectieservice gaf geen PDF terug');
    // No file leaves without the report of the final check, and only when every check passed.
    let report;
    try { report = JSON.parse(response.headers.get('x-anonimiseren-report')); } catch { report = null; }
    const checks = core.auditChecks(report);
    const passed = report?.ok === true && checks.every(check => check.ok);
    if (records.includes(record)) {
      record.audit = { at: now(), ok: passed, checks, ...(passed ? { redactions: redactions.length, bytes: pdf.length, sha256: crypto.createHash('sha256').update(pdf).digest('hex') } : {}) };
      if (passed) record.exportedAt = record.audit.at;
      persist();
    }
    if (!passed) error(500, 'VERIFICATION_FAILED', 'De eindcontrole van het gelakte document is niet geslaagd');
    return { pdf, filename: downloadName(record, ' (gelakt).pdf'), redactions: redactions.length };
  }
  // The final check refused the file. What it found readable becomes a proposal,
  // so that the reviewer decides about it like about any other proposal.
  function refused(record, report, chosen) {
    const added = [];
    const plain = text => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    for (const item of Array.isArray(report?.remaining) ? report.remaining.slice(0, 500) : []) {
      if (!item || !Number.isInteger(item.page) || item.page < 0 || item.page >= record.pages.length || typeof item.text !== 'string') continue;
      let candidate;
      try { candidate = { page: item.page, rects: core.rects(item.rects) }; } catch { continue; }
      if (record.findings.some(existing => core.samePlace(existing, candidate))) continue;
      const twin = chosen.find(finding => plain(finding.text) === plain(item.text));
      const finding = addFinding(record, {
        ...candidate, text: item.text.slice(0, 600), kind: twin?.kind || 'overig', ground: twin?.ground || '5.1.2.e', source: 'eindcontrole', status: 'voorstel',
        note: 'Gevonden door de eindcontrole: deze tekst heb je elders gelakt en staat hier nog leesbaar.',
      });
      if (finding) added.push(finding.id);
    }
    if (added.length) record.findings.sort(readingOrder);
    record.audit = { at: now(), ok: false, checks: core.auditChecks(report), added: added.length };
    record.updatedAt = record.audit.at;
    persist();
    if (added.length) error(409, 'STILL_READABLE', 'Gelakte tekst is elders nog leesbaar; beoordeel de nieuwe voorstellen');
  }
  // The report of the last final check, to keep with the published file.
  function finalCheck(user, id) {
    const record = ready(user, id);
    if (!record.audit) error(404, 'NO_FINAL_CHECK', 'Er is nog geen eindcontrole gedaan');
    return { text: core.auditReport(record, core.auditLines(record.audit.checks)), filename: downloadName(record, ' (controlerapport).txt') };
  }
  // For a second reader: the whole document with every decision marked and nothing removed.
  async function reviewCopy(user, id) {
    const record = ready(user, id);
    const marks = record.findings.map(finding => ({
      page: finding.page, rects: finding.rects,
      state: finding.status === 'lakken' ? 'lakken' : finding.status === 'voorstel' ? 'open' : 'niet',
      label: finding.status === 'lakken' ? finding.ground : finding.status === 'voorstel' ? 'open' : 'niet lakken',
    }));
    let response;
    try { response = await call('review', record, { spec: { marks } }); } catch (e) { serviceError(e); }
    const pdf = Buffer.from(await response.arrayBuffer());
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') error(503, 'SERVICE_UNAVAILABLE', 'De detectieservice gaf geen PDF terug');
    return { pdf, filename: downloadName(record, ' (controle-exemplaar, niet openbaar).pdf') };
  }
  function inventory(user) {
    const mine = list(user).filter(record => record.status === 'ready').reverse();
    return { csv: core.inventory(mine), filename: 'inventarislijst.csv' };
  }
  function justification(user, id) {
    const record = ready(user, id);
    return { csv: core.justification(record), filename: downloadName(record, ' (verantwoording).csv') };
  }
  // Persoonsgegevens verbergen in de chat (docs/persoonsgegevens-verbergen.md):
  // dezelfde herkenning, soorten gegevens en lijst met leesbare namen, op een
  // losse tekst. Werkt ook als de app zelf uit staat. De tekst wordt niet
  // bewaard en komt in geen enkele logregel; terug gaan alleen plaatsen en soorten.
  async function detectText(text) {
    if (typeof text !== 'string') error(400, 'INVALID_INPUT', 'Tekst ontbreekt');
    if (text.length > CHAT_TEXT_MAX) error(413, 'TEXT_TOO_LONG', 'De tekst is te lang');
    if (!text.trim()) return [];
    const c = config();
    let response;
    try {
      response = await fetchImpl(`${serviceUrl}/detect-text`, {
        method: 'POST', redirect: 'error', body: JSON.stringify({ text }),
        headers: { 'Content-Type': 'application/json', ...(serviceToken ? { Authorization: `Bearer ${serviceToken}` } : {}) },
        signal: AbortSignal.timeout(Math.min(c.timeoutMs, CHAT_TIMEOUT_MS)),
      });
    } catch { error(503, 'SERVICE_UNAVAILABLE', 'De detectieservice is niet bereikbaar'); }
    if (!response.ok) error(503, 'SERVICE_UNAVAILABLE', 'De detectieservice is niet bereikbaar');
    const body = await response.json().catch(() => null);
    if (!Array.isArray(body?.hits)) error(503, 'SERVICE_UNAVAILABLE', 'De detectieservice gaf geen bruikbaar antwoord');
    return body.hits
      .filter(hit => hit && Number.isInteger(hit.start) && Number.isInteger(hit.end) && hit.start >= 0 && hit.start < hit.end && hit.end <= text.length
        && c.detectKinds.includes(hit.kind) && !core.kept(text.slice(hit.start, hit.end), c.keepTerms))
      .map(({ start, end, kind }) => ({ start, end, kind }));
  }
  // What the detection service reports about itself: reachable, and whether OCR is installed there.
  async function serviceHealth() {
    try {
      const response = await fetchImpl(`${serviceUrl}/health`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
      if (!response.ok) return { reachable: false, ocr: false, languages: [], office: false };
      const body = await response.json().catch(() => ({}));
      const languages = Array.isArray(body?.languages) ? body.languages.filter(name => typeof name === 'string' && /^[a-z_]{3,12}$/.test(name)).slice(0, 40) : [];
      return { reachable: true, ocr: body?.ocr === true, languages, office: body?.office === true };
    } catch { return { reachable: false, ocr: false, languages: [], office: false }; }
  }
  function publicConfig() {
    enabled();
    const c = config();
    return {
      grounds: core.GROUNDS, kinds: core.KINDS.map(({ id, label, ground }) => ({ id, label, ground })),
      maxUploadBytes: c.maxUploadBytes, maxPages: c.maxPages, formats: ['pdf', 'png', 'jpg', 'tif', 'bmp', 'webp', 'eml', 'msg', ...(c.officeEnabled ? ['docx', 'doc', 'odt', 'rtf'] : [])], retentionDays: c.retentionDays, historyLimit: c.historyLimit,
      presets: core.PRESETS, legendPage: c.legendPage, modelCheck: c.llmEnabled && Boolean(litellmKey), ocr: c.ocrEnabled, showGround: c.showGround, barStyle: c.barStyle, outputMode: c.outputMode,
    };
  }
  return {
    config, publicConfig, enabled, detectText, upload, remove, retry, decide, addManual, addSearch, removeFinding, pageImage, exportPdf, reviewCopy, finalCheck, inventory, justification,
    documents: user => list(user).map(summary),
    // AVG-verzoeken (docs/avg-verzoeken.md): alles van één gebruiker tellen, exporteren of verwijderen.
    privacyCount: user => records.filter(r => r.owner === owner(user)).length,
    privacyExport: user => records.filter(r => r.owner === owner(user)).flatMap(r => {
      const entries = [{ name: `${r.id}/document.json`, data: JSON.stringify(publicRecord(r), null, 2) }];
      let items = [];
      try { items = fs.readdirSync(folder(r), { withFileTypes: true }); } catch { /* no files (yet) */ }
      for (const item of items) {
        if (item.isFile()) entries.push({ name: `${r.id}/${item.name}`, data: fs.readFileSync(path.join(folder(r), item.name)) });
      }
      return entries;
    }),
    privacyRemove: user => {
      const mine = records.filter(r => r.owner === owner(user));
      records = records.filter(r => r.owner !== owner(user));
      if (mine.length) persist();
      for (const record of mine) discard(record);
      return mine.length;
    },
    getDocument: (user, id) => publicRecord(find(user, id)),
    rename: (user, id, title) => { const r = find(user, id); r.title = safeTitle(title, r.title); touch(r); return summary(r); },
    state: async () => { const health = await serviceHealth(); return { active, queued: queue.length, modelConfigured: Boolean(litellmKey), serviceReachable: health.reachable, ocrAvailable: health.ocr, ocrLanguages: health.languages, officeAvailable: health.office, documents: records.length }; },
    close: () => { closed = true; queue.length = 0; clearInterval(timer); for (const controller of controllers.values()) controller.abort(); },
  };
}

module.exports = { createAnonimiserenService, ApiError, MAX_BYTES_CEILING };
