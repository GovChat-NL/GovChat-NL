"use strict";
// Private state for Office documents made by the assistant: the settings
// (environment default, admin override wins), the organisation's templates and
// the generated files, which are kept per user for a limited time.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { atomicWriteJSON } = require("./orchestrator-config");
const { cleanText } = require("./office-markdown");
const { MAX_LENGTH: WATERMARK_MAX, DEFAULT_TEXT: WATERMARK_TEXT, cleanWatermark } = require("./office-watermark");

// One entry per document type.
const TYPES = Object.freeze({
  word: Object.freeze({ label: "Word", env: "WORD", extension: "docx", templateExtensions: Object.freeze(["docx", "dotx"]) }),
  powerpoint: Object.freeze({ label: "PowerPoint", env: "POWERPOINT", extension: "pptx", templateExtensions: Object.freeze(["pptx", "potx"]) }),
  excel: Object.freeze({ label: "Excel", env: "EXCEL", extension: "xlsx", templateExtensions: Object.freeze(["xlsx", "xltx"]) }),
});
const TEMPLATE_MODES = Object.freeze(["optional", "required"]);
const TTL_HOURS = Object.freeze({ min: 1, max: 720, default: 24 });
const MAX_TEMPLATES_PER_TYPE = 25;
const MAX_FILES_PER_USER = 50;
// Files made from a large template add up; the oldest go first when a user passes this.
const MAX_BYTES_PER_USER = 250 * 1024 * 1024;
const USER_ID = /^[A-Za-z0-9_-]{8,64}$/;
const HEX_ID = /^[a-f0-9]{32}$/;
const CONFIG_FILE = "office-config.json";

class OfficeError extends Error {
  constructor(code, message, status = 400, details) { super(message); this.code = code; this.status = status; this.details = details; }
}

function watermarkText(value, label, fail) {
  let text;
  try { text = cleanWatermark(value); } catch { throw fail(`${label} mag hooguit ${WATERMARK_MAX} tekens zijn`); }
  if (!text) throw fail(`${label} mag niet leeg zijn`);
  return text;
}

function environmentDefaults(env = process.env) {
  const result = { file_ttl_hours: TTL_HOURS.default, watermark_default: false, watermark_text: WATERMARK_TEXT };
  const sources = { file_ttl_hours: "default", watermark_default: "default", watermark_text: "default" };
  const watermark = env.GOVCHAT_OFFICE_WATERMARK_DEFAULT;
  if (watermark !== undefined && watermark !== "") {
    if (watermark !== "true" && watermark !== "false") throw new Error("GOVCHAT_OFFICE_WATERMARK_DEFAULT moet true of false zijn");
    result.watermark_default = watermark === "true";
    sources.watermark_default = "env";
  }
  if (env.GOVCHAT_OFFICE_WATERMARK_TEXT !== undefined && env.GOVCHAT_OFFICE_WATERMARK_TEXT !== "") {
    result.watermark_text = watermarkText(env.GOVCHAT_OFFICE_WATERMARK_TEXT, "GOVCHAT_OFFICE_WATERMARK_TEXT", (message) => new Error(message));
    sources.watermark_text = "env";
  }
  const ttl = env.GOVCHAT_OFFICE_FILE_TTL_HOURS;
  if (ttl !== undefined && ttl !== "") {
    if (!/^\d{1,4}$/.test(ttl) || Number(ttl) < TTL_HOURS.min || Number(ttl) > TTL_HOURS.max) {
      throw new Error(`GOVCHAT_OFFICE_FILE_TTL_HOURS moet een geheel getal van ${TTL_HOURS.min} tot ${TTL_HOURS.max} zijn`);
    }
    result.file_ttl_hours = Number(ttl);
    sources.file_ttl_hours = "env";
  }
  for (const [type, spec] of Object.entries(TYPES)) {
    const enabled = env[`GOVCHAT_OFFICE_${spec.env}_ENABLED`];
    const mode = env[`GOVCHAT_OFFICE_${spec.env}_TEMPLATE_MODE`];
    const edit = env[`GOVCHAT_OFFICE_${spec.env}_EDIT_ENABLED`];
    if (edit !== undefined && edit !== "" && edit !== "true" && edit !== "false") {
      throw new Error(`GOVCHAT_OFFICE_${spec.env}_EDIT_ENABLED moet true of false zijn`);
    }
    if (enabled !== undefined && enabled !== "" && enabled !== "true" && enabled !== "false") {
      throw new Error(`GOVCHAT_OFFICE_${spec.env}_ENABLED moet true of false zijn`);
    }
    if (mode !== undefined && mode !== "" && !TEMPLATE_MODES.includes(mode)) {
      throw new Error(`GOVCHAT_OFFICE_${spec.env}_TEMPLATE_MODE moet optional of required zijn`);
    }
    result[type] = { enabled: enabled === undefined || enabled === "" ? true : enabled === "true", template_mode: mode || "optional",
      edit_enabled: edit === undefined || edit === "" ? true : edit === "true" };
    sources[type] = { enabled: enabled ? "env" : "default", template_mode: mode ? "env" : "default", edit_enabled: edit ? "env" : "default" };
  }
  return { values: result, sources };
}

function plainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new OfficeError("INVALID_INPUT", `${label} moet een object zijn`);
  return value;
}

// The stored override only holds what an administrator chose; everything else follows the environment.
function validateOverride(input) {
  plainObject(input, "Instellingen");
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "file_ttl_hours") {
      if (!Number.isSafeInteger(value) || value < TTL_HOURS.min || value > TTL_HOURS.max) {
        throw new OfficeError("INVALID_INPUT", `Bewaartermijn moet een geheel aantal uren van ${TTL_HOURS.min} tot ${TTL_HOURS.max} zijn`);
      }
      result.file_ttl_hours = value;
    } else if (key === "watermark_default") {
      if (typeof value !== "boolean") throw new OfficeError("INVALID_INPUT", "Watermerk standaard aan moet waar of onwaar zijn");
      result.watermark_default = value;
    } else if (key === "watermark_text") {
      if (typeof value !== "string") throw new OfficeError("INVALID_INPUT", "De tekst van het watermerk moet tekst zijn");
      result.watermark_text = watermarkText(value, "De tekst van het watermerk", (message) => new OfficeError("INVALID_INPUT", message));
    } else if (Object.hasOwn(TYPES, key)) {
      plainObject(value, key);
      const type = {};
      for (const [field, setting] of Object.entries(value)) {
        if ((field === "enabled" || field === "edit_enabled") && typeof setting === "boolean") type[field] = setting;
        else if (field === "template_mode" && TEMPLATE_MODES.includes(setting)) type.template_mode = setting;
        else throw new OfficeError("INVALID_INPUT", `Ongeldige instelling: ${key}.${field}`);
      }
      result[key] = type;
    } else {
      throw new OfficeError("INVALID_INPUT", `Onbekende instelling: ${key}`);
    }
  }
  return result;
}

function createOfficeStore({ dataDir, publishDir, env = process.env, now = () => Date.now() }) {
  const templatesDir = path.join(dataDir, "office-templates");
  const filesDir = path.join(dataDir, "office-files");
  const indexFile = path.join(templatesDir, "index.json");

  function readOverride() {
    const file = path.join(dataDir, CONFIG_FILE);
    if (!fs.existsSync(file)) return {};
    return validateOverride(JSON.parse(fs.readFileSync(file, "utf8")));
  }

  function settings() {
    const defaults = environmentDefaults(env);
    const override = readOverride();
    const values = {};
    const sources = {};
    for (const key of ["file_ttl_hours", "watermark_default", "watermark_text"]) {
      values[key] = override[key] ?? defaults.values[key];
      sources[key] = override[key] === undefined ? defaults.sources[key] : "admin";
    }
    for (const type of Object.keys(TYPES)) {
      values[type] = { ...defaults.values[type], ...(override[type] || {}) };
      sources[type] = Object.fromEntries(Object.keys(values[type]).map((field) =>
        [field, override[type]?.[field] === undefined ? defaults.sources[type][field] : "admin"]));
    }
    return { ...values, sources };
  }

  // n8n reads this to decide whether the tool is offered at all, and whether an uploaded
  // file is handed over so it can be changed. Nothing private goes in.
  function publish() {
    const current = settings();
    atomicWriteJSON(publishDir, CONFIG_FILE, { schemaVersion: 1,
      ...Object.fromEntries(Object.keys(TYPES).map((type) => [type, { enabled: current[type].enabled, edit_enabled: current[type].enabled && current[type].edit_enabled }])) });
    return current;
  }

  function saveSettings(input) {
    const merged = readOverride();
    const next = validateOverride(input);
    for (const [key, value] of Object.entries(next)) merged[key] = typeof value === "object" ? { ...(merged[key] || {}), ...value } : value;
    atomicWriteJSON(dataDir, CONFIG_FILE, merged);
    return publish();
  }

  function resetSettings() {
    fs.rmSync(path.join(dataDir, CONFIG_FILE), { force: true });
    return publish();
  }

  // ── Templates ──────────────────────────────────────────────────────
  function readIndex() {
    if (!fs.existsSync(indexFile)) return [];
    const list = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    if (!Array.isArray(list)) throw new Error("Sjabloonindex is ongeldig");
    return list;
  }
  const writeIndex = (list) => atomicWriteJSON(templatesDir, "index.json", list);
  const templateFile = (template) => path.join(templatesDir, `${template.id}.${TYPES[template.type].extension}`);
  const publicTemplate = ({ styles, ...rest }) => rest;

  function listTemplates(type) {
    return readIndex().filter((template) => !type || template.type === type).map(publicTemplate);
  }

  function uniqueName(list, type, wanted, exceptId) {
    const taken = new Set(list.filter((template) => template.type === type && template.id !== exceptId).map((template) => template.name.toLowerCase()));
    let name = wanted;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted} (${n})`;
    return name;
  }

  function templateName(value) {
    const name = cleanText(value).replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
    if (!name || name.length > 80) throw new OfficeError("INVALID_INPUT", "Naam is verplicht en maximaal 80 tekens");
    return name;
  }

  function addTemplate(type, filename, inspected) {
    if (!Object.hasOwn(TYPES, type)) throw new OfficeError("INVALID_INPUT", "Onbekend documenttype");
    const list = readIndex();
    if (list.filter((template) => template.type === type).length >= MAX_TEMPLATES_PER_TYPE) {
      throw new OfficeError("TEMPLATE_LIMIT", `Maximaal ${MAX_TEMPLATES_PER_TYPE} sjablonen per documenttype`, 409);
    }
    const original = cleanText(path.basename(String(filename || "sjabloon"))).slice(0, 120);
    const template = {
      id: crypto.randomBytes(16).toString("hex"), type,
      name: uniqueName(list, type, templateName(original.replace(/\.[A-Za-z0-9]{1,5}$/, "") || "Sjabloon")),
      description: "", filename: original, bytes: inspected.buffer.length,
      placeholders: inspected.placeholders, fields: inspected.fields, styles: inspected.styles,
      enabled: true, is_default: false, uploaded_at: new Date(now()).toISOString(),
    };
    fs.mkdirSync(templatesDir, { recursive: true });
    fs.writeFileSync(templateFile(template), inspected.buffer, { flag: "wx", mode: 0o600 });
    writeIndex([...list, template]);
    return publicTemplate(template);
  }

  function updateTemplate(id, input) {
    plainObject(input, "Sjabloon");
    const list = readIndex();
    const template = list.find((entry) => entry.id === id);
    if (!template) throw new OfficeError("TEMPLATE_NOT_FOUND", "Sjabloon niet gevonden", 404);
    for (const [key, value] of Object.entries(input)) {
      if (key === "name") template.name = uniqueName(list, template.type, templateName(value), id);
      else if (key === "description" && typeof value === "string" && value.length <= 500) template.description = cleanText(value).replace(/[<>]/g, "").trim();
      else if ((key === "enabled" || key === "is_default") && typeof value === "boolean") template[key] = value;
      else throw new OfficeError("INVALID_INPUT", `Ongeldige waarde voor ${key}`);
    }
    if (!template.enabled) template.is_default = false;
    if (template.is_default) for (const other of list) if (other.type === template.type && other.id !== id) other.is_default = false;
    writeIndex(list);
    return publicTemplate(template);
  }

  function removeTemplate(id) {
    const list = readIndex();
    const template = list.find((entry) => entry.id === id);
    if (!template) throw new OfficeError("TEMPLATE_NOT_FOUND", "Sjabloon niet gevonden", 404);
    writeIndex(list.filter((entry) => entry.id !== id));
    fs.rmSync(templateFile(template), { force: true });
  }

  /** Full template (with file contents) for rendering; id must come from the index, never from a request path. */
  function loadTemplate(id) {
    const template = readIndex().find((entry) => entry.id === id);
    if (!template) throw new OfficeError("TEMPLATE_NOT_FOUND", "Sjabloon niet gevonden", 404);
    return { ...template, buffer: fs.readFileSync(templateFile(template)) };
  }

  // ── Generated files ────────────────────────────────────────────────
  function userDir(userId) {
    if (!USER_ID.test(String(userId))) throw new OfficeError("USER_REQUIRED", "Gebruikerscontext ontbreekt", 400);
    return path.join(filesDir, userId);
  }

  function userFiles(userId) {
    const dir = userDir(userId);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); } catch { return null; }
    }).filter(Boolean).sort((a, b) => a.created_at - b.created_at);
  }

  function removeFile(userId, meta) {
    const dir = userDir(userId);
    fs.rmSync(path.join(dir, `${meta.id}.json`), { force: true });
    fs.rmSync(path.join(dir, `${meta.id}.bin`), { force: true });
    fs.rmSync(path.join(dir, `${meta.id}.html`), { force: true });
  }

  function saveFile(userId, { type, filename, buffer, template, preview, origin, sha256 }) {
    const dir = userDir(userId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const existing = userFiles(userId);
    const size = (meta) => (Number.isFinite(meta.bytes) ? meta.bytes : 0) + (Number.isFinite(meta.preview_bytes) ? meta.preview_bytes : 0);
    const previewBytes = preview ? Buffer.byteLength(preview) : 0;
    let used = existing.reduce((sum, meta) => sum + size(meta), 0) + buffer.length + previewBytes;
    let count = existing.length + 1;
    for (const old of existing) {
      if (count <= MAX_FILES_PER_USER && used <= MAX_BYTES_PER_USER) break;
      removeFile(userId, old);
      used -= size(old);
      count--;
    }
    const created = now();
    const meta = { id: crypto.randomBytes(16).toString("hex"), type, filename, bytes: buffer.length, preview_bytes: previewBytes, template: template || null,
      ...(origin ? { origin } : {}), ...(sha256 ? { sha256 } : {}),
      created_at: created, expires_at: created + settings().file_ttl_hours * 3600_000 };
    fs.writeFileSync(path.join(dir, `${meta.id}.bin`), buffer, { flag: "wx", mode: 0o600 });
    if (preview) fs.writeFileSync(path.join(dir, `${meta.id}.html`), preview, { flag: "wx", mode: 0o600 });
    fs.writeFileSync(path.join(dir, `${meta.id}.json`), JSON.stringify(meta), { flag: "wx", mode: 0o600 });
    return meta;
  }

  /**
   * Keeps a file the user uploaded in the chat, so the assistant can change it later. The same
   * file is sent along with every turn of a conversation; it is stored once and only kept longer.
   */
  function saveUpload(userId, { type, filename, buffer }) {
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    const known = userFiles(userId).find((meta) => meta.origin === "upload" && meta.type === type && meta.sha256 === sha256 && meta.filename === filename && meta.expires_at > now());
    if (known) {
      known.expires_at = now() + settings().file_ttl_hours * 3600_000;
      fs.writeFileSync(path.join(userDir(userId), `${known.id}.json`), JSON.stringify(known), { mode: 0o600 });
      return known;
    }
    return saveFile(userId, { type, filename, buffer, origin: "upload", sha256 });
  }

  /** The user's own files of one type that can still be opened, newest first. */
  function listFiles(userId, type) {
    if (!USER_ID.test(String(userId))) return [];
    return userFiles(userId).filter((meta) => meta.type === type && meta.expires_at > now()).reverse();
  }

  /** Only the owner can read a file; an unknown, expired or someone else's id looks the same. */
  function readFile(userId, id, { preview = false } = {}) {
    if (!USER_ID.test(String(userId)) || !HEX_ID.test(String(id))) return null;
    const dir = userDir(userId);
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), "utf8"));
      if (meta.id !== id || meta.expires_at <= now()) return null;
      return { meta, buffer: fs.readFileSync(path.join(dir, `${id}.${preview ? "html" : "bin"}`)) };
    } catch { return null; }
  }

  function cleanupFiles() {
    if (!fs.existsSync(filesDir)) return 0;
    let removed = 0;
    for (const userId of fs.readdirSync(filesDir)) {
      if (!USER_ID.test(userId)) continue;
      for (const meta of userFiles(userId)) if (meta.expires_at <= now()) { removeFile(userId, meta); removed++; }
      try { fs.rmdirSync(path.join(filesDir, userId)); } catch { /* still in use */ }
    }
    return removed;
  }

  // AVG-verzoeken (docs/avg-verzoeken.md): de gemaakte bestanden van één gebruiker.
  function privacyCount(userId) { return USER_ID.test(String(userId)) ? userFiles(userId).length : 0; }
  function privacyExport(userId) {
    if (!USER_ID.test(String(userId))) return [];
    const dir = userDir(userId);
    return userFiles(userId).flatMap((meta) => {
      const entries = [{ name: `${meta.id}.json`, data: JSON.stringify(meta, null, 2) }];
      const file = path.join(dir, `${meta.id}.bin`);
      if (fs.existsSync(file)) entries.push({ name: `${meta.id}-${String(meta.filename || "bestand").replace(/[\\/\x00-\x1f]/g, "_")}`, data: fs.readFileSync(file) });
      return entries;
    });
  }
  function privacyRemove(userId) {
    if (!USER_ID.test(String(userId))) return 0;
    const count = userFiles(userId).length;
    fs.rmSync(userDir(userId), { recursive: true, force: true });
    return count;
  }

  return { settings, publish, saveSettings, resetSettings, listTemplates, addTemplate, updateTemplate, removeTemplate, loadTemplate,
    saveFile, saveUpload, listFiles, readFile, cleanupFiles, privacyCount, privacyExport, privacyRemove };
}

module.exports = { TYPES, TEMPLATE_MODES, TTL_HOURS, MAX_TEMPLATES_PER_TYPE, MAX_FILES_PER_USER, MAX_BYTES_PER_USER, OfficeError, environmentDefaults, createOfficeStore };
