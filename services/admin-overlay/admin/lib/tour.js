"use strict";

// Guided tour for new users in the chat ("rondleiding"), with optional check
// questions about working with AI at the end.
// Precedence per setting: admin override → environment variable → default.
//   mode: GOVCHAT_TOUR_MODE  first-use (default) | on-request | off
//   quiz: GOVCHAT_TOUR_QUIZ  true (default) | false
//   whatsNew: GOVCHAT_TOUR_WHATS_NEW  true (default) | false  ("Wat is er nieuw" after an update)
// The private file holds only the overrides an administrator saved; the public
// file holds the effective values and where each comes from. Neither contains
// user data: which steps someone has had is kept by tour-progress.js.
// Own texts and questions (see tour-content.js) are kept in a second private
// file and published as `content`; without them the chat uses its defaults.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DEFAULT_CONTENT, validateContent } = require("./tour-content");

const PUBLIC_FILENAME = "tour.json";
const CONTENT_FILENAME = "tour-content.json";
const MODE_ENV = "GOVCHAT_TOUR_MODE";
const QUIZ_ENV = "GOVCHAT_TOUR_QUIZ";
const WHATS_NEW_ENV = "GOVCHAT_TOUR_WHATS_NEW";
const KEYS = ["mode", "quiz", "whatsNew"];
const DEFAULT_MODE = "first-use";
const MODE_CHOICES = [
  { value: "first-use", label: "Automatisch bij het eerste bezoek, daarna op verzoek" },
  { value: "on-request", label: "Alleen op verzoek (via het accountmenu)" },
  { value: "off", label: "Uit" },
];
const MODES = MODE_CHOICES.map(choice => choice.value);
const SOURCES = ["admin", "environment", "default"];

function validateMode(value) {
  const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!MODES.includes(mode)) throw new Error(`Rondleiding moet ${MODES.join(", ")} zijn`);
  return mode;
}

function validateQuiz(value) {
  if (typeof value !== "boolean") throw new Error("Controlevragen moet true of false zijn");
  return value;
}

function validateWhatsNew(value) {
  if (typeof value !== "boolean") throw new Error("Wat is er nieuw moet true of false zijn");
  return value;
}

function booleanFromEnv(env, name) {
  const value = String(env[name] ?? "").trim().toLowerCase();
  if (value !== "" && value !== "true" && value !== "false") throw new Error(`${name} moet true of false zijn`);
  return { value: value !== "false", source: value === "" ? "default" : "environment" };
}

function settingsFromEnv(env = process.env) {
  const mode = String(env[MODE_ENV] ?? "").trim();
  const quiz = booleanFromEnv(env, QUIZ_ENV);
  const whatsNew = booleanFromEnv(env, WHATS_NEW_ENV);
  return {
    mode: mode === "" ? DEFAULT_MODE : validateMode(mode),
    quiz: quiz.value,
    whatsNew: whatsNew.value,
    sources: { mode: mode === "" ? "default" : "environment", quiz: quiz.source, whatsNew: whatsNew.source },
  };
}

function validateMetadata(value) {
  const keys = value && !Array.isArray(value) ? Object.keys(value).filter(key => key !== "content").sort().join(",") : "";
  if (keys !== "mode,quiz,sources,version,whatsNew" || value.version !== 1 ||
      !value.sources || Object.keys(value.sources).sort().join(",") !== KEYS.join(",") ||
      KEYS.some(key => !SOURCES.includes(value.sources[key]))) {
    throw new Error("Ongeldige publieke rondleidingmetadata");
  }
  const metadata = { version: 1, mode: validateMode(value.mode), quiz: validateQuiz(value.quiz), whatsNew: validateWhatsNew(value.whatsNew),
    sources: { mode: value.sources.mode, quiz: value.sources.quiz, whatsNew: value.sources.whatsNew } };
  if ("content" in value) metadata.content = validateContent(value.content);
  return metadata;
}

// An override may set any of the settings; a missing one keeps following the environment.
function validateOverride(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Ongeldige rondleidinginstelling");
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.some(key => !KEYS.includes(key))) throw new Error("Uitsluitend mode, quiz en whatsNew toegestaan");
  const override = {};
  if ("mode" in value) override.mode = validateMode(value.mode);
  if ("quiz" in value) override.quiz = validateQuiz(value.quiz);
  if ("whatsNew" in value) override.whatsNew = validateWhatsNew(value.whatsNew);
  return override;
}

function createTourStore({ dataDir, publishDir, env = process.env }) {
  const directory = path.resolve(dataDir, "private");
  const publicDirectory = path.resolve(publishDir);
  if (directory === publicDirectory || directory.startsWith(publicDirectory + path.sep)) throw new Error("Overrideopslag mag niet publiek zijn");
  const filename = path.join(directory, PUBLIC_FILENAME);
  const publicFilename = path.join(publicDirectory, PUBLIC_FILENAME);
  const contentFilename = path.join(directory, CONTENT_FILENAME);
  function rejectSymlinks() {
    for (const target of [directory, filename, contentFilename, publicDirectory, publicFilename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Rondleidingopslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function atomicWrite(target, value, mode) {
    const temporary = path.join(path.dirname(target), `.tour-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function readOverride() {
    let stored;
    try { stored = JSON.parse(fs.readFileSync(filename, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return {};
      throw new Error("Rondleidingoverride ongeldig of onleesbaar; herstel of reset vereist");
    }
    try {
      if (!stored || stored.version !== 1) throw new Error("versie");
      const { version: _version, ...rest } = stored;
      return validateOverride(rest);
    } catch { throw new Error("Rondleidingoverride ongeldig of onleesbaar; herstel of reset vereist"); }
  }
  // Own texts, or null when the defaults apply.
  function readOwnContent() {
    let stored;
    try { stored = JSON.parse(fs.readFileSync(contentFilename, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw new Error("Eigen teksten van de rondleiding ongeldig of onleesbaar; herstel of reset vereist");
    }
    try {
      const complete = stored && stored.version === 1 && Object.keys(stored).length === 2 && "content" in stored;
      if (!complete) throw new Error("versie");
      return validateContent(stored.content);
    } catch { throw new Error("Eigen teksten van de rondleiding ongeldig of onleesbaar; herstel of reset vereist"); }
  }
  function read() {
    rejectSymlinks();
    const override = readOverride();
    const content = readOwnContent();
    const value = settingsFromEnv(env);
    for (const key of Object.keys(override)) { value[key] = override[key]; value.sources[key] = "admin"; }
    const metadata = validateMetadata(content ? { version: 1, ...value, content } : { version: 1, ...value });
    fs.mkdirSync(publicDirectory, { recursive: true });
    const serialized = JSON.stringify(metadata);
    let previous;
    try { previous = fs.readFileSync(publicFilename, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (previous !== serialized) atomicWrite(publicFilename, metadata, 0o644);
    return metadata;
  }
  function save(value) {
    const override = validateOverride(value);
    rejectSymlinks();
    let current = {};
    try { current = readOverride(); } catch { /* an unreadable override is replaced by this save */ }
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    atomicWrite(filename, { version: 1, ...current, ...override }, 0o600);
    return read();
  }
  function reset() {
    settingsFromEnv(env);
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    return read();
  }
  function readContent() {
    rejectSymlinks();
    const content = readOwnContent();
    return { content: content || validateContent(DEFAULT_CONTENT), source: content ? "admin" : "default" };
  }
  function saveContent(value) {
    const content = validateContent(value);
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    atomicWrite(contentFilename, { version: 1, content }, 0o600);
    read();
    return readContent();
  }
  function resetContent() {
    rejectSymlinks();
    fs.rmSync(contentFilename, { force: true });
    read();
    return readContent();
  }
  return { read, save, reset, readContent, saveContent, resetContent, filename, contentFilename, publicFilename };
}

module.exports = {
  DEFAULT_MODE, MODE_ENV, QUIZ_ENV, WHATS_NEW_ENV, MODE_CHOICES, PUBLIC_FILENAME, CONTENT_FILENAME,
  validateMode, validateQuiz, validateWhatsNew, validateOverride, validateMetadata, settingsFromEnv, createTourStore,
};
