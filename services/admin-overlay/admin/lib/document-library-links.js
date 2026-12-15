"use strict";

// Clickable sources for the central document library ("kennisbank") in the chat.
// Precedence: admin override → DOCUMENT_LIBRARY_SOURCE_LINKS → enabled.
// When enabled the gateway adds a `link` to every source it returns to the
// orchestrator. The link is a fragment (#kennisbank/<document>/<version>[/<ordinal>])
// built only from identifiers the backend returned: it holds no host, path or
// credential, and the chat overlay resolves it through the authenticated
// preview route. The model copies it; it never composes one.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ENV_NAME = "DOCUMENT_LIBRARY_SOURCE_LINKS";
const FILENAME = "document-library-source-links.json";
// Showing the original file (for example the real PDF) to chat users in the reader.
// Precedence: admin override → DOCUMENT_LIBRARY_SOURCE_ORIGINALS → enabled.
const ORIGINALS_ENV_NAME = "DOCUMENT_LIBRARY_SOURCE_ORIGINALS";
const ORIGINALS_FILENAME = "document-library-source-originals.json";
const LINK_PREFIX = "#kennisbank/";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function enabledFromEnv(env = process.env, name = ENV_NAME) {
  const value = String(env[name] ?? "").trim().toLowerCase();
  if (value === "") return { enabled: true, source: "default" };
  if (value === "true") return { enabled: true, source: "environment" };
  if (value === "false") return { enabled: false, source: "environment" };
  throw new Error(`${name} moet true of false zijn`);
}

function createSourceLinkStore({ dataDir, env = process.env, envName = ENV_NAME, file = FILENAME }) {
  const directory = path.resolve(dataDir, "private");
  const filename = path.join(directory, file);
  function rejectSymlinks() {
    for (const target of [directory, filename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Opslag voor broninstellingen mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function read() {
    rejectSymlinks();
    let stored;
    try { stored = JSON.parse(fs.readFileSync(filename, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return enabledFromEnv(env, envName);
      throw new Error("Broninstelling ongeldig of onleesbaar; herstel of reset vereist");
    }
    if (!stored || Array.isArray(stored) || Object.keys(stored).sort().join(",") !== "enabled,version" || stored.version !== 1 || typeof stored.enabled !== "boolean") {
      throw new Error("Broninstelling ongeldig of onleesbaar; herstel of reset vereist");
    }
    return { enabled: stored.enabled, source: "admin" };
  }
  function save(enabled) {
    if (typeof enabled !== "boolean") throw new Error("enabled moet true of false zijn");
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    const temporary = path.join(directory, `.${file}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, enabled }), { encoding: "utf8", mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
    return read();
  }
  function reset() {
    enabledFromEnv(env, envName);
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    return read();
  }
  return { read, save, reset, filename };
}

function createSourceOriginalStore({ dataDir, env = process.env }) {
  return createSourceLinkStore({ dataDir, env, envName: ORIGINALS_ENV_NAME, file: ORIGINALS_FILENAME });
}

// Types a chat user may receive as an original. Only a real PDF is shown inline;
// every other type is offered as a download and never rendered by the browser.
const ORIGINAL_TYPES = Object.freeze({
  pdf: "application/pdf", txt: "text/plain; charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  odt: "application/vnd.oasis.opendocument.text",
});
function originalResponse(buffer, disposition) {
  let name = "document";
  const match = /filename\*=UTF-8''([^;]+)/i.exec(String(disposition || ""));
  if (match) { try { name = decodeURIComponent(match[1]); } catch { name = "document"; } }
  if (name.length > 255 || /[\\/<>:"|?*\x00-\x1f\x7f]/.test(name) || name.includes("..")) name = "document";
  const extension = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const inline = extension === "pdf" && buffer.subarray(0, 5).toString("latin1") === "%PDF-";
  const type = extension === "pdf" && !inline ? "application/octet-stream" : ORIGINAL_TYPES[extension] || "application/octet-stream";
  return { type, disposition: `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}` };
}

function sourceLink(documentId, versionId, ordinal) {
  if (!UUID.test(documentId || "") || !UUID.test(versionId || "")) return null;
  if (ordinal === undefined) return `${LINK_PREFIX}${documentId}/${versionId}`;
  if (!Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal > 2000) return null;
  return `${LINK_PREFIX}${documentId}/${versionId}/${ordinal}`;
}

// Returns a copy of a successful tool response with a `link` on every source.
// Anything that is not a recognised source is returned unchanged.
function withSourceLinks(value, request) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.ok === false) return value;
  const add = (item, link) => (link ? { ...item, link } : item);
  if (request.action === "catalog" && Array.isArray(value.documents)) {
    return { ...value, documents: value.documents.map(item => add(item, sourceLink(item?.id, item?.version_id))) };
  }
  if (request.action === "search" && Array.isArray(value.matches)) {
    return { ...value, matches: value.matches.map(item => add(item, sourceLink(item?.id, item?.version_id, item?.ordinal))) };
  }
  if (request.action === "read" && Array.isArray(value.passages)) {
    return { ...value, passages: value.passages.map(item => add(item, sourceLink(value.id, value.version_id, item?.ordinal))) };
  }
  if (request.action === "read_full") return add(value, sourceLink(value.id, value.version_id));
  return value;
}

module.exports = { ENV_NAME, FILENAME, ORIGINALS_ENV_NAME, ORIGINALS_FILENAME, LINK_PREFIX, enabledFromEnv, createSourceLinkStore, createSourceOriginalStore, originalResponse, sourceLink, withSourceLinks };
