"use strict";

// Default language for speech-to-text in the chat input (LibreChat `languageSTT`).
// Precedence: admin override → GOVCHAT_STT_DEFAULT_LANGUAGE → Dutch.
// The value is only a default: a language a user picked in their own speech
// settings stays theirs. "auto" leaves the choice to the browser or the
// transcription service, as LibreChat does without configuration.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const DEFAULT_LANGUAGE = "nl-NL";
const AUTO = "auto";
const PUBLIC_FILENAME = "speech-language.json";
const ENV_NAME = "GOVCHAT_STT_DEFAULT_LANGUAGE";
// Choices offered in the admin panel; the environment variable accepts any code of this shape.
const LANGUAGE_CHOICES = [
  { value: "nl-NL", label: "Nederlands" },
  { value: "en-GB", label: "Engels (Verenigd Koninkrijk)" },
  { value: "en-US", label: "Engels (Verenigde Staten)" },
  { value: "de-DE", label: "Duits" },
  { value: "fr-FR", label: "Frans" },
  { value: AUTO, label: "Automatisch (taal van de browser of automatische herkenning)" },
];

function validateLanguage(value) {
  if (typeof value !== "string") throw new Error("Taal moet een taalcode zijn, zoals nl-NL, of auto");
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === AUTO) return AUTO;
  const match = /^([a-zA-Z]{2,3})(?:-([a-zA-Z]{2}))?$/.exec(trimmed);
  if (!match) throw new Error("Taal moet een taalcode zijn, zoals nl-NL, of auto");
  return match[2] ? `${match[1].toLowerCase()}-${match[2].toUpperCase()}` : match[1].toLowerCase();
}

function languageFromEnv(env = process.env) {
  const value = env[ENV_NAME];
  return value === undefined || value.trim() === "" ? { language: DEFAULT_LANGUAGE, source: "default" } :
    { language: validateLanguage(value), source: "environment" };
}

function validateMetadata(value) {
  if (!value || Array.isArray(value) || Object.keys(value).sort().join(",") !== "language,source,version" ||
      value.version !== 1 || !["admin", "environment", "default"].includes(value.source)) {
    throw new Error("Ongeldige publieke spraaktaalmetadata");
  }
  return { version: 1, language: validateLanguage(value.language), source: value.source };
}

function createSpeechLanguageStore({ dataDir, publishDir, env = process.env }) {
  const directory = path.resolve(dataDir, "private");
  const publicDirectory = path.resolve(publishDir);
  if (directory === publicDirectory || directory.startsWith(publicDirectory + path.sep)) throw new Error("Overrideopslag mag niet publiek zijn");
  const filename = path.join(directory, PUBLIC_FILENAME);
  const publicFilename = path.join(publicDirectory, PUBLIC_FILENAME);
  function rejectSymlinks() {
    for (const target of [directory, filename, publicDirectory, publicFilename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Spraaktaalopslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function atomicWrite(target, value, mode) {
    const temporary = path.join(path.dirname(target), `.speech-language-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function read() {
    rejectSymlinks();
    let value;
    try {
      const stored = JSON.parse(fs.readFileSync(filename, "utf8"));
      if (!stored || Object.keys(stored).sort().join(",") !== "language,version" || stored.version !== 1) throw new Error("Ongeldige override");
      value = { language: validateLanguage(stored.language), source: "admin" };
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error("Spraaktaaloverride ongeldig of onleesbaar; herstel of reset vereist");
      value = languageFromEnv(env);
    }
    const metadata = validateMetadata({ version: 1, ...value });
    fs.mkdirSync(publicDirectory, { recursive: true });
    const serialized = JSON.stringify(metadata);
    let previous;
    try { previous = fs.readFileSync(publicFilename, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (previous !== serialized) atomicWrite(publicFilename, metadata, 0o644);
    return metadata;
  }
  function save(value) {
    const language = validateLanguage(value);
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    atomicWrite(filename, { version: 1, language }, 0o600);
    return read();
  }
  function reset() {
    languageFromEnv(env);
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    return read();
  }
  return { read, save, reset, filename, publicFilename };
}

module.exports = {
  AUTO, DEFAULT_LANGUAGE, ENV_NAME, LANGUAGE_CHOICES, PUBLIC_FILENAME,
  validateLanguage, validateMetadata, languageFromEnv, createSpeechLanguageStore,
};
