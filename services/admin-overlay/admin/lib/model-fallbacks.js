"use strict";
// Uitwijkmodel: welk model LiteLLM gebruikt als een model niet reageert of een
// limiet bereikt (docs/uitwijkmodel.md). Standaard geen: er gaat dan nooit
// ongemerkt een verzoek naar een ander model.
//
// Voorrang zoals overal: keuze in het paneel → LITELLM_FALLBACKS en
// LITELLM_FALLBACK_RETRIES → standaard. Het paneel bewaart zijn keuze in
// ${DATA_DIR}/private/model-fallbacks.json en publiceert alleen die keuze naar
// <map>/instellingen/uitwijkmodel.json. De callback in de LiteLLM-container
// (litellm/govchat_uitwijkmodel.py) leest dat bestand bij elk verzoek en vult
// de rest aan uit zijn eigen omgeving. Dezelfde callback schrijft in
// <map>/gebruik/ wanneer er is uitgeweken (tijd, van, naar; nooit inhoud);
// de statuspagina leest dat hier uit.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { integer, createSettingsStore } = require("./settings-store");

const FILENAME = "model-fallbacks.json";
const PUBLISHED = "uitwijkmodel.json";
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/;
const MAX_SOURCES = 50;
const MAX_TARGETS = 5;
const USAGE_FILE = /^gebruik-[A-Za-z0-9._-]{1,200}\.json$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_USAGE_FILES = 200;
const MAX_USAGE_BYTES = 512 * 1024;

/** "bron=doel1,doel2; bron2=doel3" of { bron: [doelen] } → { bron: [doelen] }. Zelfde regels als de callback in Python. */
function fallbacks(value) {
  if (value === undefined || value === null) return {};
  let pairs;
  if (typeof value === "object" && !Array.isArray(value)) pairs = Object.entries(value);
  else {
    const text = String(value).trim();
    if (!text) return {};
    pairs = text.split(/[;\n]+/).map(part => part.trim()).filter(Boolean).map(part => {
      const at = part.indexOf("=");
      if (at < 0) throw new Error(`"${part.slice(0, 60)}" mist een "="; gebruik model=uitwijkmodel`);
      return [part.slice(0, at), part.slice(at + 1)];
    });
  }
  if (pairs.length > MAX_SOURCES) throw new Error(`hoogstens ${MAX_SOURCES} modellen met een uitwijkmodel`);
  const out = {};
  for (const [rawSource, rawTargets] of pairs) {
    const source = String(rawSource).trim();
    if (!MODEL_NAME.test(source)) throw new Error(`"${source.slice(0, 60)}" is geen geldige modelnaam`);
    if (Object.hasOwn(out, source)) throw new Error(`${source} staat er twee keer in`);
    const items = Array.isArray(rawTargets) ? rawTargets : String(rawTargets ?? "").split(/[,\s]+/);
    const clean = [];
    for (const item of items) {
      const target = String(item).trim();
      if (!target) continue;
      if (!MODEL_NAME.test(target)) throw new Error(`"${target.slice(0, 60)}" is geen geldige modelnaam`);
      if (target === source) throw new Error(`${source} kan niet naar zichzelf uitwijken`);
      if (!clean.includes(target)) clean.push(target);
    }
    if (!clean.length) throw new Error(`geef voor ${source} minstens één uitwijkmodel`);
    if (clean.length > MAX_TARGETS) throw new Error(`hoogstens ${MAX_TARGETS} uitwijkmodellen voor ${source}`);
    out[source] = clean;
  }
  return out;
}

/** Leesbare vorm voor het invoerveld en de omgevingsvariabele. */
function formatFallbacks(map) {
  return Object.entries(map || {}).map(([source, targets]) => `${source}=${targets.join(",")}`).join("; ");
}

const SCHEMA = Object.freeze([
  { key: "fallbacks", env: "LITELLM_FALLBACKS", fallback: {}, parse: fallbacks, type: "fallbacks",
    label: "Uitwijkmodellen", hint: "Per model het model of de modellen waarnaar LiteLLM uitwijkt, zoals govchat-default=govchat-uitwijk. Gescheiden door puntkomma's. Leeg: nooit uitwijken." },
  { key: "retries", env: "LITELLM_FALLBACK_RETRIES", fallback: 2, parse: integer(0, 5), type: "number", min: 0, max: 5,
    label: "Nieuwe pogingen vóór het uitwijken", hint: "Zo vaak probeert LiteLLM het gevraagde model opnieuw voordat het uitwijkt. Geldt alleen voor modellen met een uitwijkmodel." },
].map(Object.freeze));

function atomicWrite(target, value, mode) {
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
  const temporary = path.join(path.dirname(target), `.uitwijkmodel-${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode, flag: "wx" });
    fs.renameSync(temporary, target);
  } finally { fs.rmSync(temporary, { force: true }); }
}

/** Wanneer is er uitgeweken? Telt de gebeurtenissen van alle LiteLLM-processen samen. */
function readUsage(usageDir, nowMs = Date.now()) {
  const result = { last24h: 0, lastAt: null, pairs: [] };
  if (!usageDir) return result;
  let names;
  try { names = fs.readdirSync(usageDir).filter(name => USAGE_FILE.test(name)).slice(0, MAX_USAGE_FILES); }
  catch { return result; }
  const pairs = new Map();
  for (const name of names) {
    let stored, fd;
    try {
      // Eén keer openen (geen symlinks) en daarna alleen via die ingang controleren en lezen.
      fd = fs.openSync(path.join(usageDir, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_USAGE_BYTES) continue;
      stored = JSON.parse(fs.readFileSync(fd, "utf8"));
    } catch { continue; }
    finally { if (fd !== undefined) fs.closeSync(fd); }
    for (const event of Array.isArray(stored?.events) ? stored.events : []) {
      const at = Date.parse(event?.tijd);
      if (!Number.isFinite(at) || !MODEL_NAME.test(String(event.van)) || !MODEL_NAME.test(String(event.naar))) continue;
      if (!result.lastAt || at > Date.parse(result.lastAt)) result.lastAt = new Date(at).toISOString();
      if (nowMs - at > DAY_MS || at > nowMs + 60_000) continue;
      result.last24h += 1;
      const key = `${event.van}\u0000${event.naar}`;
      const row = pairs.get(key) || { from: event.van, to: event.naar, count: 0, lastAt: null };
      row.count += 1;
      if (!row.lastAt || at > Date.parse(row.lastAt)) row.lastAt = new Date(at).toISOString();
      pairs.set(key, row);
    }
  }
  result.pairs = [...pairs.values()].sort((a, b) => b.count - a.count);
  return result;
}

function dutchTime(iso) {
  try { return new Date(iso).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
}

function createModelFallbackSettings({ dataDir, configDir, env = process.env, now = () => Date.now() }) {
  const store = createSettingsStore({ schema: SCHEMA, dataDir, filename: FILENAME, env,
    unreadable: "Opgeslagen instellingen voor het uitwijkmodel zijn ongeldig of onleesbaar; herstel of reset vereist" });
  const root = configDir ? path.resolve(configDir) : null;
  const publishedFile = root ? path.join(root, "instellingen", PUBLISHED) : null;
  const usageDir = root ? path.join(root, "gebruik") : null;

  function overrides() {
    return Object.fromEntries(store.describe().filter(row => row.source === "admin").map(row => [row.key, row.value]));
  }
  // De LiteLLM-callback krijgt alleen de keuzes uit het paneel; zonder keuzes verdwijnt het bestand.
  function publish() {
    if (!publishedFile) return;
    const chosen = overrides();
    if (!Object.keys(chosen).length) { fs.rmSync(publishedFile, { force: true }); return; }
    atomicWrite(publishedFile, { version: 1, overrides: chosen }, 0o644);
  }
  function values() { return store.values(); }
  function describe() {
    const settings = store.describe();
    const current = Object.fromEntries(settings.map(row => [row.key, row.value]));
    return {
      settings: settings.map(row => row.type === "fallbacks"
        ? { ...row, text: formatFallbacks(row.value), environmentText: formatFallbacks(row.environmentValue) } : row),
      active: Object.keys(current.fallbacks || {}).length > 0,
      published: Boolean(publishedFile),
      usage: readUsage(usageDir, now()),
    };
  }
  function save(input) {
    store.save(input);
    publish();
    return describe();
  }
  function reset() {
    store.reset();
    publish();
    return describe();
  }
  function init() {
    try { publish(); }
    catch (error) {
      // Een onleesbare keuze stuurt nooit verzoeken naar een ander model: het gedeelde bestand verdwijnt.
      if (publishedFile) fs.rmSync(publishedFile, { force: true });
      throw error;
    }
  }
  /** Regel voor de statuspagina, of null als er geen uitwijkmodel is ingesteld. */
  function statusItem() {
    let current;
    try { current = values(); } catch { return null; }
    const configured = Object.keys(current.fallbacks || {}).length > 0;
    const usage = readUsage(usageDir, now());
    if (!configured && !usage.last24h) return null;
    const base = { id: "uitwijkmodel", name: "Uitwijkmodel", needed: "Het gevraagde model reageerde niet of zat aan zijn limiet; LiteLLM gebruikte het uitwijkmodel.", ms: null };
    if (!usageDir) return { ...base, state: "onbekend", detail: "Uitwijkmodel ingesteld, maar de map met het gebruik is niet gekoppeld (GOVCHAT_UITWIJKMODEL_DIR)" };
    if (!usage.last24h) return { ...base, state: "ok", detail: "Ingesteld; de afgelopen 24 uur niet nodig geweest" };
    const pairs = usage.pairs.slice(0, 3).map(row => `${row.from} → ${row.to} (${row.count}×)`).join(", ");
    return { ...base, state: "uitgeweken", detail: `De afgelopen 24 uur ${usage.last24h} keer uitgeweken: ${pairs}. Laatst op ${dutchTime(usage.lastAt)}.`, lastAt: usage.lastAt };
  }
  return { describe, save, reset, init, values, statusItem, publishedFile, usageDir, filename: store.filename };
}

// Beheerroutes (alleen beheerderssessie; schrijven vraagt volledig beheer via admin-accounts).
function registerModelFallbackRoutes(app, { settings, isAuthenticated, catalog }) {
  const api = "/api/admin/model-fallbacks";
  app.use(api, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { message: "Beheerderssessie vereist" } });
    if (req.method !== "GET") {
      const origin = req.get("origin"), site = req.get("sec-fetch-site");
      let allowed = !origin;
      if (origin) { try { allowed = new URL(origin).host === req.get("host"); } catch { allowed = false; } }
      if (!allowed || (site && !["same-origin", "none"].includes(site))) return res.status(403).json({ ok: false, error: { message: "Cross-site verzoek geweigerd" } });
      if (req.method === "PUT" && !req.is("application/json")) return res.status(415).json({ ok: false, error: { message: "JSON vereist" } });
    }
    next();
  });
  // Welke uitwijkmodellen LiteLLM niet kent: een waarschuwing, geen blokkade.
  async function withCheck(data) {
    if (!catalog) return { ...data, check: { status: "unavailable" } };
    const list = await catalog.list().catch(() => ({ status: "unavailable" }));
    if (list.status !== "ok") return { ...data, check: { status: "unavailable", reason: list.reason || "Niet gecontroleerd" } };
    const known = new Set(list.models);
    const current = data.settings.find(row => row.key === "fallbacks")?.value || {};
    const names = [...new Set(Object.entries(current).flatMap(([source, targets]) => [source, ...targets]))];
    const missing = names.filter(name => !known.has(name));
    return { ...data, check: { status: missing.length ? "missing" : "ok", missing } };
  }
  const answer = (res, status) => error => res.status(status).json({ ok: false, error: { message: error.message } });
  app.get(api, async (req, res) => { try { res.json({ ok: true, ...(await withCheck(settings.describe())) }); } catch (e) { answer(res, 503)(e); } });
  app.put(api, async (req, res) => {
    try { res.json({ ok: true, ...(await withCheck(settings.save(req.body?.overrides))) }); }
    catch (e) { answer(res, e.status === 400 ? 400 : 503)(e); }
  });
  app.delete(api, async (req, res) => { try { res.json({ ok: true, ...(await withCheck(settings.reset())) }); } catch (e) { answer(res, 503)(e); } });
}

module.exports = { SCHEMA, FILENAME, PUBLISHED, fallbacks, formatFallbacks, readUsage, createModelFallbackSettings, registerModelFallbackRoutes };
