'use strict';
// Documents a user adds to a meeting (slides, agenda, earlier minutes). Only
// the extracted text is kept; the file itself is never stored. Text files
// are read here; office formats and PDF go to the shared upload extractor
// (the same service the chat uploads and the Versimpelaar use).

const crypto = require('node:crypto');

const OFFICE = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
};
const PLAIN = new Set(['txt', 'md']);
const EXTENSIONS = [...Object.keys(OFFICE), ...PLAIN];
// The extractor accepts at most 12 MiB per file.
const MAX_BYTES_CEILING = 12 * 1024 * 1024;

class DocumentError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new DocumentError(status, code, message); };

function extensionOf(filename) {
  const name = String(filename || '');
  return name.includes('.') ? name.split('.').pop().toLowerCase() : '';
}

// Layout characters become line breaks; runs of blank lines and trailing
// spaces are removed so the character budget goes to actual content.
function normalizeText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n').replace(/\f/g, '\n\n').replace(/\v/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Text files come from many editors. UTF-8 is the rule; Notepad's "Unicode"
// (UTF-16 with a byte order mark) and the older Windows default
// (Windows-1252) are read as well, so that é, ë and € do not turn into
// replacement characters without anyone noticing.
function decodePlain(bytes) {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : '';
  if (utf16) {
    const body = Buffer.from(bytes.subarray(2));
    if (body.length % 2) fail(415, 'UNSUPPORTED_DOCUMENT', 'Dit is geen tekstbestand.');
    const text = (utf16 === 'utf-16be' ? body.swap16() : body).toString('utf16le');
    // Unpaired surrogates or NUL mean this is not text after all.
    if (!text.isWellFormed() || text.includes('\u0000')) fail(415, 'UNSUPPORTED_DOCUMENT', 'Dit is geen tekstbestand.');
    return text;
  }
  if (bytes.includes(0)) fail(415, 'UNSUPPORTED_DOCUMENT', 'Dit is geen tekstbestand.');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return windows1252(bytes); }
}

// Windows-1252 is Latin-1 except for 0x80-0x9f (euro sign, curly quotes,
// dashes). Decoded here with its own table: some Node versions read the
// label "windows-1252" as plain Latin-1 and would lose exactly those.
const WINDOWS_1252_HIGH = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
function windows1252(bytes) {
  return Buffer.from(bytes).toString('latin1').replace(/[\u0080-\u009f]/g, c => WINDOWS_1252_HIGH[c.charCodeAt(0) - 0x80]);
}

// Known reasons the extractor gives; parser messages never reach the user.
const REASONS = {
  encrypted_document: [422, 'ENCRYPTED_DOCUMENT', 'Het document is beveiligd. Voeg een kopie zonder wachtwoord toe.'],
  unreadable_extraction: [422, 'UNREADABLE_DOCUMENT', 'De tekst in dit document is niet goed leesbaar. Plak de tekst of voeg een andere versie toe.'],
  empty_or_invalid_extraction: [422, 'EMPTY_DOCUMENT', 'Er staat geen leesbare tekst in dit document.'],
  tika_partial_or_failed: [422, 'UNREADABLE_DOCUMENT', 'Het document kon niet volledig worden uitgelezen.'],
  pdf_page_count_mismatch: [422, 'UNREADABLE_DOCUMENT', 'Niet alle pagina\'s van de pdf konden worden uitgelezen.'],
  extracted_text_limit: [413, 'DOCUMENT_TOO_LARGE', 'Er staat te veel tekst in dit document.'],
  parser_response_limit: [413, 'DOCUMENT_TOO_LARGE', 'Er staat te veel tekst in dit document.'],
  upload_limit: [413, 'DOCUMENT_TOO_LARGE', 'Het document is te groot.'],
  extractor_busy: [429, 'EXTRACTOR_BUSY', 'Er worden op dit moment veel documenten uitgelezen. Probeer het zo opnieuw.'],
  extraction_deadline_exhausted: [504, 'EXTRACTION_TIMEOUT', 'Het uitlezen duurde te lang. Probeer het opnieuw of voeg een kleiner document toe.'],
  document_validation_timeout: [504, 'EXTRACTION_TIMEOUT', 'Het controleren van het document duurde te lang.'],
};

async function limitedJson(response, limit) {
  const chunks = []; let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > limit) fail(413, 'DOCUMENT_TOO_LARGE', 'Er staat te veel tekst in dit document.');
    chunks.push(part);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail(502, 'EXTRACTION_UNAVAILABLE', 'Documenten uitlezen is tijdelijk niet beschikbaar.'); }
}

function createDocumentReader(options = {}) {
  const extractorUrl = String(options.extractorUrl || '');
  const jwtSecret = String(options.jwtSecret || '');
  const timeoutMs = Number(options.timeoutMs) || 280000;
  const maxResponseBytes = Number(options.maxResponseBytes) || 8 * 1024 * 1024;
  const fetchImpl = options.fetch || globalThis.fetch;
  // Office formats and PDF need the extractor and a secret it accepts.
  const officeAvailable = Boolean(extractorUrl) && jwtSecret.length >= 32;

  function extensions() { return officeAvailable ? EXTENSIONS : [...PLAIN]; }

  function token(user) {
    const ts = Math.floor(Date.now() / 1000);
    const enc = v => Buffer.from(JSON.stringify(v)).toString('base64url');
    const unsigned = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ id: user, iat: ts, exp: ts + 300 })}`;
    return `${unsigned}.${crypto.createHmac('sha256', jwtSecret).update(unsigned).digest('base64url')}`;
  }

  // Returns the normalized text of the file.
  async function read(user, bytes, filename) {
    const ext = extensionOf(filename);
    if (PLAIN.has(ext)) {
      const text = normalizeText(decodePlain(bytes));
      if (!text) fail(422, 'EMPTY_DOCUMENT', 'Er staat geen leesbare tekst in dit document.');
      return text;
    }
    if (!OFFICE[ext]) fail(415, 'UNSUPPORTED_DOCUMENT', `Dit bestandstype wordt niet ondersteund. Gebruik ${extensions().join(', ')}.`);
    if (!officeAvailable) fail(503, 'EXTRACTION_NOT_CONFIGURED', 'Deze omgeving kan alleen tekstbestanden (txt, md) uitlezen. Vraag je beheerder om documentverwerking aan te zetten.');
    let response; let data;
    try {
      const form = new FormData();
      form.append('file_id', crypto.randomUUID());
      form.append('file', new Blob([bytes], { type: OFFICE[ext] }), filename);
      response = await fetchImpl(extractorUrl, { method: 'POST', headers: { Authorization: `Bearer ${token(user)}` }, body: form, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      data = await limitedJson(response, maxResponseBytes);
    } catch (e) {
      if (e instanceof DocumentError) throw e;
      if (e.name === 'TimeoutError') fail(504, 'EXTRACTION_TIMEOUT', 'Het uitlezen duurde te lang. Probeer het opnieuw of voeg een kleiner document toe.');
      fail(502, 'EXTRACTION_UNAVAILABLE', 'Documenten uitlezen is tijdelijk niet beschikbaar.');
    }
    if (!response.ok) {
      const reason = typeof data?.detail === 'string' && Object.hasOwn(REASONS, data.detail) ? REASONS[data.detail] : null;
      if (reason) fail(...reason);
      fail([413, 415, 422, 429].includes(response.status) ? response.status : 502, 'EXTRACTION_FAILED', 'Het document kon niet worden uitgelezen. Gebruik een leesbaar document zonder wachtwoord.');
    }
    const text = normalizeText(typeof data?.text === 'string' ? data.text : '');
    if (!text) fail(422, 'EMPTY_DOCUMENT', 'Er staat geen leesbare tekst in dit document.');
    return text;
  }

  return { read, extensions, officeAvailable };
}

// Divides a character budget over texts: short ones are kept whole and what
// they leave over goes to the longer ones. Returns the length per text.
function shareBudget(lengths, budget) {
  const out = lengths.map(() => 0);
  let left = Math.max(0, Math.floor(budget));
  let open = lengths.map((_, i) => i).filter(i => lengths[i] > 0);
  while (open.length && left >= open.length) {
    const share = Math.floor(left / open.length);
    for (const i of open) { const take = Math.min(share, lengths[i] - out[i]); out[i] += take; left -= take; }
    open = open.filter(i => out[i] < lengths[i]);
  }
  return out;
}

// Cuts at the last line end or sentence end before the limit.
function cutText(text, max) {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const at = Math.max(head.lastIndexOf('\n'), head.lastIndexOf('. '));
  return (at > max * 0.6 ? head.slice(0, at + 1) : head).trimEnd();
}

module.exports = { createDocumentReader, DocumentError, EXTENSIONS, MAX_BYTES_CEILING, extensionOf, normalizeText, shareBudget, cutText };
