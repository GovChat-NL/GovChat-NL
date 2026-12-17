"use strict";

// Remembers per user which steps of the guided tour ("rondleiding") they have had, so the tour
// does not come back on another browser or device, and so a step that is added later can be
// shown on its own to people who already had the rest.
// The private file holds, per user, a digest of the LibreChat user id, the ids of the steps and a
// date. No name, e-mail address or answer to a check question is stored.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILENAME = "tour-progress.json";
const STEP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_STEPS = 100;
const MAX_USERS = 200_000;

function validateProgress(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Ongeldige voortgang van de rondleiding");
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.some(key => !["done", "seen"].includes(key))) throw new Error("Uitsluitend done en seen toegestaan");
  const progress = { done: false, seen: [] };
  if ("done" in value) {
    // Progress only grows: a tour that was had cannot be reported as not had.
    if (value.done !== true) throw new Error("done kan alleen true zijn");
    progress.done = true;
  }
  if ("seen" in value) {
    if (!Array.isArray(value.seen) || value.seen.length > MAX_STEPS) throw new Error(`seen moet een lijst van hooguit ${MAX_STEPS} stappen zijn`);
    for (const id of value.seen) {
      if (typeof id !== "string" || !STEP_ID.test(id)) throw new Error("Ongeldige stap in seen");
    }
    progress.seen = [...new Set(value.seen)].sort();
  }
  return progress;
}

function userKey(userId) {
  const id = String(userId || "").trim();
  if (!id || id.length > 200) throw new Error("Gebruiker ontbreekt");
  return crypto.createHash("sha256").update(`govchat-tour\n${id}`).digest("hex");
}

function createTourProgressStore({ dataDir, now = () => new Date() }) {
  const directory = path.resolve(dataDir, "private");
  const filename = path.join(directory, FILENAME);
  let users = null; // loaded once; this process is the only writer

  function load() {
    if (users) return users;
    for (const target of [directory, filename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Voortgangsopslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    let stored;
    try { stored = JSON.parse(fs.readFileSync(filename, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") { users = new Map(); return users; }
      throw new Error("Voortgang van de rondleiding is onleesbaar");
    }
    if (!stored || stored.version !== 1 || !stored.users || typeof stored.users !== "object" || Array.isArray(stored.users)) {
      throw new Error("Voortgang van de rondleiding is onleesbaar");
    }
    const loaded = new Map();
    for (const [key, entry] of Object.entries(stored.users)) {
      if (!/^[0-9a-f]{64}$/.test(key) || !entry || typeof entry !== "object") continue;
      try {
        const progress = validateProgress({ seen: entry.seen || [], ...(entry.done === true ? { done: true } : {}) });
        loaded.set(key, { ...progress, updated: typeof entry.updated === "string" ? entry.updated.slice(0, 10) : "" });
      } catch { /* one damaged entry does not block the others; that user gets the tour again */ }
    }
    users = loaded;
    return users;
  }

  function persist() {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.tour-progress-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, users: Object.fromEntries(users) }), { encoding: "utf8", mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
  }

  function read(userId) {
    const entry = load().get(userKey(userId));
    return { version: 1, done: entry?.done === true, seen: entry ? [...entry.seen] : [] };
  }

  // Adds to what is known about this user; nothing is ever taken away.
  function add(userId, value) {
    const incoming = validateProgress(value);
    const key = userKey(userId);
    const all = load();
    const current = all.get(key);
    if (!current && all.size >= MAX_USERS) throw new Error("Voortgangsopslag is vol");
    const seen = [...new Set([...(current?.seen || []), ...incoming.seen])].sort().slice(0, MAX_STEPS);
    const done = current?.done === true || incoming.done;
    const changed = !current || current.done !== done || current.seen.length !== seen.length;
    if (changed) {
      const previous = current;
      all.set(key, { done, seen, updated: now().toISOString().slice(0, 10) });
      try { persist(); }
      catch (error) {
        if (previous) all.set(key, previous); else all.delete(key);
        throw error;
      }
    }
    return { version: 1, done, seen: [...seen] };
  }

  function count() { return load().size; }

  // AVG-verzoeken (docs/avg-verzoeken.md).
  function privacyCount(userId) { return load().has(userKey(userId)) ? 1 : 0; }
  function privacyExport(userId) {
    return privacyCount(userId) ? [{ name: "voortgang.json", data: JSON.stringify(read(userId), null, 2) }] : [];
  }
  function privacyRemove(userId) {
    const all = load();
    const key = userKey(userId);
    const previous = all.get(key);
    if (!previous) return 0;
    all.delete(key);
    try { persist(); } catch (error) { all.set(key, previous); throw error; }
    return 1;
  }

  return { read, add, count, filename, privacyCount, privacyExport, privacyRemove };
}

module.exports = { FILENAME, MAX_STEPS, validateProgress, userKey, createTourProgressStore };
