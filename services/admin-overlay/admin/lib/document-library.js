"use strict";

const http = require("node:http");
const https = require("node:https");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FORMATS = Object.freeze(["pdf", "txt", "docx", "pptx", "xlsx", "odt"]);
class LibraryError extends Error {
  constructor(status, code, details = {}) { super(code); this.status = status; this.code = code; this.details = details; }
}
const invalid = () => { throw new LibraryError(400, "INVALID_INPUT"); };
function identifier(value) { if (typeof value !== "string" || !UUID.test(value)) invalid(); return value; }
function integer(value, min, max) { if (!Number.isSafeInteger(value) || value < min || value > max) invalid(); return value; }
function text(value, min, max) { if (typeof value !== "string" || value.length < min || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) invalid(); return value; }
function filename(value) {
  text(value, 1, 255);
  if (/[\\/<>:"|?*\x00-\x1f\x7f]/.test(value) || value === "." || value.includes("..") || /[. ]$/.test(value) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value) || !FORMATS.includes(value.split(".").pop().toLowerCase())) invalid();
  return value;
}
function keys(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k))) invalid();
}
// The contract is a flat scalar object. Parse it strictly, including escaped
// duplicate keys, rather than silently normalizing duplicates with JSON.parse.
function parseBody(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length > 16384) invalid();
  let input;
  try { input = new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch { invalid(); }
  let position = 0;
  const ws = () => { while (/[ \t\r\n]/.test(input[position] || "") && position < input.length) position++; };
  const take = char => { ws(); if (input[position++] !== char) invalid(); };
  const token = /"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null/y;
  function scalar() { ws(); token.lastIndex = position; const match = token.exec(input); if (!match) invalid(); position = token.lastIndex; try { return JSON.parse(match[0]); } catch { invalid(); } }
  const value = Object.create(null); take("{"); ws();
  if (input[position] !== "}") {
    while (true) {
      const key = scalar(); if (typeof key !== "string" || Object.hasOwn(value, key)) invalid();
      take(":"); value[key] = scalar(); ws();
      if (input[position] !== ",") break;
      position++;
    }
  }
  take("}"); ws(); if (position !== input.length) invalid(); return value;
}
function query(req, allowed) {
  const params = new URL(req.originalUrl, "http://gateway.invalid").searchParams;
  const value = Object.create(null);
  for (const [key, item] of params) { if (!allowed.includes(key) || Object.hasOwn(value, key)) invalid(); value[key] = item; }
  return value;
}
function pagination(value) {
  if (value.limit !== undefined) { if (!/^[1-9][0-9]*$/.test(value.limit)) invalid(); integer(Number(value.limit), 1, 100); }
  if (value.cursor !== undefined) identifier(value.cursor);
  if (value.query !== undefined) text(value.query, 0, 1000);
  return value;
}
function previewQuery(req) {
  const value = query(req, ["version_id", "offset", "limit"]); identifier(value.version_id);
  for (const [key, max] of [["offset", 2000], ["limit", 10]]) if (value[key] !== undefined) {
    if (!/^(0|[1-9][0-9]*)$/.test(value[key])) invalid(); integer(Number(value[key]), key === "limit" ? 1 : 0, max);
  }
  return value;
}
function toolBody(value) {
  const allowed = { catalog: ["action", "limit", "cursor", "query"], search: ["action", "query", "limit"], read: ["action", "document_id", "version_id", "offset", "limit", "passage_id"], read_full: ["action", "document_id", "version_id"] };
  if (!Object.hasOwn(allowed, value?.action || "")) invalid(); keys(value, allowed[value.action]);
  if (value.action === "read_full") {
    identifier(value.document_id); identifier(value.version_id);
  } else if (value.action === "read") {
    identifier(value.document_id); identifier(value.version_id);
    if (value.offset !== undefined) integer(value.offset, 0, 2000);
    if (value.limit !== undefined) integer(value.limit, 1, 10);
    if (value.passage_id !== undefined && (typeof value.passage_id !== "string" || !value.passage_id.startsWith(`${value.version_id}:`) || !/^(0|[1-9][0-9]{0,3})$/.test(value.passage_id.slice(value.version_id.length + 1)) || Number(value.passage_id.split(":")[1]) > 2000)) invalid();
  } else {
    if (value.query !== undefined || value.action === "search") text(value.query, value.action === "search" ? 1 : 0, 1000);
    if (value.action === "search" && !value.query.trim()) invalid();
    if (value.limit !== undefined) integer(value.limit, 1, value.action === "search" ? 20 : 100);
    if (value.cursor !== undefined) identifier(value.cursor);
  }
  return value;
}
function metadata(value) {
  keys(value, ["title", "description"]); if (!Object.keys(value).length) invalid();
  if (value.title !== undefined) { text(value.title, 1, 200); if (!value.title.trim()) invalid(); }
  if (value.description !== undefined) text(value.description, 0, 2000);
  return value;
}
function configuration(env = process.env) {
  const maxBytes = Number(env.DOCUMENT_LIBRARY_MAX_BYTES || 10485760);
  const fullReadMaxChars = Number(env.DOCUMENT_LIBRARY_FULL_READ_MAX_CHARS || 200000);
  let url;
  try { url = new URL(env.DOCUMENT_LIBRARY_URL); } catch { /* fail closed */ }
  const baseValid = url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/" && Number.isSafeInteger(maxBytes) && maxBytes >= 1 && maxBytes <= 50 * 1024 * 1024 && Number.isSafeInteger(fullReadMaxChars) && fullReadMaxChars >= 1 && fullReadMaxChars <= 400000;
  const adminToken = env.DOCUMENT_LIBRARY_ADMIN_TOKEN || "", toolToken = env.DOCUMENT_LIBRARY_TOOL_TOKEN || "";
  const valid = token => /^[A-Za-z0-9_-]{32,256}$/.test(token) && adminToken !== toolToken;
  return { url: baseValid ? url.origin : null, maxBytes, fullReadMaxChars, adminToken, toolToken, adminConfigured: Boolean(baseValid && valid(adminToken)), toolConfigured: Boolean(baseValid && valid(toolToken)) };
}
// Text is emitted once; ranges are half-open Unicode-code-point offsets, not UTF-16.
function fullReadResult(body, request, maxChars = 400000) {
  const bad = () => { throw new Error("DOCUMENT_LIBRARY_INVALID_RESPONSE"); };
  const fields = ["id", "version_id", "completeness", "total_chars", "total_passages", "limit_chars", "text", "passage_ranges"];
  if (!body || Object.keys(body).length !== fields.length || Object.keys(body).some(key => !fields.includes(key)) || body.id !== request.document_id || body.version_id !== request.version_id || body.completeness !== true || typeof body.text !== "string" || !Number.isSafeInteger(body.limit_chars) || body.limit_chars < 1 || body.limit_chars > maxChars || !Number.isSafeInteger(body.total_chars) || body.total_chars < 1 || body.total_chars > body.limit_chars || Array.from(body.text).length !== body.total_chars || !Number.isSafeInteger(body.total_passages) || body.total_passages < 1 || body.total_passages > 2000 || !Array.isArray(body.passage_ranges) || body.passage_ranges.length !== body.total_passages || Buffer.byteLength(JSON.stringify(body)) > 4194304) bad();
  let end = 0;
  body.passage_ranges.forEach((range, ordinal) => {
    if (!range || Object.keys(range).length !== 4 || Object.keys(range).some(key => !["passage_id", "ordinal", "start_char", "end_char"].includes(key)) || range.ordinal !== ordinal || range.passage_id !== `${body.version_id}:${ordinal}` || range.start_char !== end || !Number.isSafeInteger(range.end_char) || range.end_char <= end || range.end_char - end > 4000) bad();
    end = range.end_char;
  });
  if (end !== body.total_chars) bad();
  return body;
}
const BACKEND_ERRORS = new Set(["stale_version", "document_not_published", "passage_not_found", "version_not_retryable", "document_not_found", "invalid_filename", "unsupported_format", "invalid_document", "empty_document", "upload_too_large", "watched_document_replacement_forbidden", "tombstoned_source_version", "storage_capacity_exceeded", "document_capacity_exceeded", "format_mismatch", "invalid_archive", "invalid_metadata", "upstream_unavailable", "upstream_timeout", "body_capacity_exceeded"]);
function createClient(config, { timeoutMs = 30000, maxResponseBytes = 1024 * 1024 } = {}) {
  function request(path, { method = "GET", body, credential = "admin", signal } = {}) {
    if (!(credential === "tool" ? config.toolConfigured : config.adminConfigured)) return Promise.reject(new LibraryError(503, "CONFIG_UNAVAILABLE"));
    const bytes = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const url = new URL(path, config.url);
    return new Promise((resolve, reject) => {
      let timer, req, finished = false;
      const fail = error => { if (finished) return; finished = true; clearTimeout(timer); req?.destroy(); reject(error); };
      req = (url.protocol === "https:" ? https : http).request(url, { method, agent: false, signal, headers: {
        Authorization: `Bearer ${credential === "tool" ? config.toolToken : config.adminToken}`, Accept: "application/json",
        ...(bytes === undefined ? {} : { "Content-Type": Buffer.isBuffer(body) ? "application/octet-stream" : "application/json", "Content-Length": bytes.length }),
      } }, res => {
        // Native HTTP does not follow redirects or honor proxy environment variables.
        if (res.statusCode >= 300 && res.statusCode < 400) { fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")); res.destroy(); return; }
        let size = 0; const chunks = [];
        const responseCap = path === "/v1/tools" && body?.action === "read_full" ? 4194304 : maxResponseBytes;
        res.on("data", chunk => { size += chunk.length; if (size > responseCap) { fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")); res.destroy(); } else chunks.push(chunk); });
        res.on("error", () => fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")));
        res.on("aborted", () => fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")));
        res.on("end", () => {
          if (finished) return;
          let data;
          try { if (!/^application\/json(?:;|$)/i.test(res.headers["content-type"] || "")) throw Error(); data = JSON.parse(Buffer.concat(chunks).toString("utf8")); if (!data || typeof data !== "object" || Array.isArray(data)) throw Error(); } catch { return fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")); }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const status = [400, 404, 409, 413, 415, 429, 502, 503, 504, 507].includes(res.statusCode) ? res.statusCode : 502;
            if (data.error === "FULL_DOCUMENT_TOO_LARGE" && body?.action === "read_full" && Number.isSafeInteger(data.total_chars) && data.total_chars > 0 && Number.isSafeInteger(data.total_passages) && data.total_passages > 0 && data.total_passages <= 2000 && Number.isSafeInteger(data.limit_chars) && data.limit_chars >= 1 && data.limit_chars <= 400000) {
              return fail(new LibraryError(413, "FULL_DOCUMENT_TOO_LARGE", { total_chars: data.total_chars, total_passages: data.total_passages, limit_chars: data.limit_chars, ...(data.limit_response_bytes === 4194304 ? { limit_response_bytes: 4194304 } : {}) }));
            }
            return fail(new LibraryError(status, BACKEND_ERRORS.has(data.error) ? data.error : "BACKEND_REJECTED"));
          }
          finished = true; clearTimeout(timer); resolve({ status: res.statusCode, data });
        });
      });
      timer = setTimeout(() => { fail(new LibraryError(504, "UPSTREAM_TIMEOUT")); req.destroy(); }, timeoutMs);
      req.on("error", () => fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")));
      req.end(bytes);
    });
  }
  // Original bytes of one published version, for the reader in the chat. The
  // backend only serves these to the management credential, which stays here.
  function download(path, { signal } = {}) {
    if (!config.adminConfigured) return Promise.reject(new LibraryError(503, "CONFIG_UNAVAILABLE"));
    const url = new URL(path, config.url);
    return new Promise((resolve, reject) => {
      let timer, req, finished = false;
      const fail = error => { if (finished) return; finished = true; clearTimeout(timer); req?.destroy(); reject(error); };
      req = (url.protocol === "https:" ? https : http).request(url, { method: "GET", agent: false, signal, headers: { Authorization: `Bearer ${config.adminToken}` } }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400) { fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")); res.destroy(); return; }
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        const cap = ok ? config.maxBytes : 65536;
        let size = 0; const chunks = [];
        res.on("data", chunk => { size += chunk.length; if (size > cap) { fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")); res.destroy(); } else chunks.push(chunk); });
        res.on("error", () => fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")));
        res.on("aborted", () => fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")));
        res.on("end", () => {
          if (finished) return;
          const buffer = Buffer.concat(chunks);
          if (!ok) {
            let code = "BACKEND_REJECTED";
            try { const data = JSON.parse(buffer.toString("utf8")); if (BACKEND_ERRORS.has(data?.error)) code = data.error; } catch { /* fixed code */ }
            return fail(new LibraryError([404, 409, 503].includes(res.statusCode) ? res.statusCode : 502, code));
          }
          if (!buffer.length) return fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE"));
          finished = true; clearTimeout(timer); resolve({ buffer, disposition: res.headers["content-disposition"] || "" });
        });
      });
      timer = setTimeout(() => { fail(new LibraryError(504, "UPSTREAM_TIMEOUT")); req.destroy(); }, timeoutMs);
      req.on("error", () => fail(new LibraryError(502, "UPSTREAM_UNAVAILABLE")));
      req.end();
    });
  }
  return { request, download };
}
// Backend path of one document. The identifier is validated and percent-encoded
// here, so nothing a caller passes can reach another path or host.
function documentPath(id, suffix = "") {
  if (!["", "/retry", "/content"].includes(suffix)) invalid();
  return `/v1/documents/${encodeURIComponent(identifier(id))}${suffix}`;
}
function target(path, values = {}) { const qs = new URLSearchParams(values).toString(); const result = path + (qs ? "?" + qs : ""); if (result.length > 4096) invalid(); return result; }
function ingestionResult(value) {
  if (!value || !["idle", "busy", "processing", "published", "retry_scheduled", "failed", "superseded"].includes(value.status)) throw new LibraryError(502, "UPSTREAM_UNAVAILABLE");
  if (["idle", "busy"].includes(value.status)) return { status: value.status };
  if (!UUID.test(value.document_id || "") || !UUID.test(value.version_id || "") || !UUID.test(value.attempt_id || "")
      || !Number.isSafeInteger(value.attempt) || value.attempt < 1 || value.attempt > 1000000
      || !Number.isSafeInteger(value.duration_ms) || value.duration_ms < 0 || value.duration_ms > 1950000) throw new LibraryError(502, "UPSTREAM_UNAVAILABLE");
  const errors = ["summary_failed", "invalid_summary_response", "processing_timeout", "version_superseded", "invalid_blob", "unsafe_blob", "empty_extracted_text", "too_many_passages", "upstream_timeout", "upstream_unavailable", "processing_failed"];
  return { status: value.status, document_id: value.document_id, version_id: value.version_id, attempt: value.attempt, attempt_id: value.attempt_id, duration_ms: value.duration_ms,
    error_code: errors.includes(value.error_code) ? value.error_code : null };
}
module.exports = { LibraryError, configuration, createClient, documentPath, identifier, filename, parseBody, query, pagination, previewQuery, toolBody, metadata, target, FORMATS, ingestionResult, fullReadResult };
