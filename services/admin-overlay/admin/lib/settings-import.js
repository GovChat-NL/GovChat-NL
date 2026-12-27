"use strict";

// Instellingen van GovChat Admin overzetten van de ene server naar de andere,
// met een export van lib/settings-export.js (bijvoorbeeld van de testserver).
//
// 1. Zonder --ja laat `importeer` per onderdeel zien wat er verandert, en geeft
//    een bevestigingscode. Er wordt niets geschreven.
// 2. Met --ja=<code> schrijft hij precies dat, na een reservekopie van alles
//    wat hij aanraakt. Verandert er intussen iets op deze server of in de
//    export, dan klopt de code niet meer en gebeurt er niets.
// 3. `terugzetten <naam>` zet een reservekopie terug.
//
// De export is opgeschoond: geheimen en e-mailadressen staan er als
// "<verwijderd>" in, en revisies en tijdstippen ontbreken. Op die plekken
// houdt de import de waarde van deze server. Staat er geen waarde op deze
// server, dan zet hij dat onderdeel niet over. Onderdelen waarvan de export
// alleen een controlegetal bevat, of die een eigen interne opbouw hebben
// (handleiding, beleidskompas), zet hij nooit over.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { SECTIONS, REMOVED, VOLATILE_KEY, canonical, readSettingsFile } = require("./settings-export");

// Horen per server te verschillen: alleen overzetten als je ze noemt.
const OPT_IN = Object.freeze({
  mededelingen: "mededelingen horen bij één server",
  apps: "welke apps aan staan verschilt vaak per server",
  functionaliteiten: "welke functionaliteiten aan staan, hangt af van de toetsing op deze server",
  crawler: "bronnen en tijden van de crawler verschillen vaak per server",
  "bronnen-kennisbank": "de links naar bronnen verwijzen naar de eigen server",
});
// Nooit met dit hulpmiddel.
const NEVER = Object.freeze({
  "toegang-apps": "de export bevat alleen een controlegetal (namen en e-mailadressen blijven op de server)",
  limieten: "de export bevat alleen een controlegetal (groepen en e-mailadressen blijven op de server)",
  handleiding: "gebruik Importeren in GovChat Admin → Handleiding; de opgeslagen handleiding heeft een eigen opbouw met versies",
  beleidskompas: "gebruik de import van het Beleidskompas in GovChat Admin; het heeft een eigen opbouw met versies",
});
const BACKUP_DIR = path.join("backups", "instellingen");
const MAX_PATHS = 12;

class Unresolved extends Error {}

// Voegt de export samen met de huidige inhoud van deze server. Een
// weggelaten waarde neemt de waarde van deze server op dezelfde plek over.
function merge(exported, local, trail = []) {
  if (exported === REMOVED) {
    if (local === undefined || local === REMOVED) throw new Unresolved(trail.join(".") || "(hele bestand)");
    return { value: local, kept: 1 };
  }
  if (Array.isArray(exported)) {
    let kept = 0;
    const value = exported.map((item, index) => {
      const result = merge(item, Array.isArray(local) ? local[index] : undefined, [...trail, String(index)]);
      kept += result.kept;
      return result.value;
    });
    return { value, kept };
  }
  if (exported && typeof exported === "object") {
    let kept = 0;
    const value = {};
    const base = local && typeof local === "object" && !Array.isArray(local) ? local : {};
    for (const key of Object.keys(exported)) {
      const result = merge(exported[key], base[key], [...trail, key]);
      kept += result.kept;
      value[key] = result.value;
    }
    // Revisies en tijdstippen staan niet in de export; die van deze server blijven.
    for (const key of Object.keys(base)) if (VOLATILE_KEY.test(key) && !(key in value)) value[key] = base[key];
    return { value, kept };
  }
  return { value: exported, kept: 0 };
}

// De plekken waar twee waarden verschillen, voor de samenvatting.
function changedPaths(before, after, trail = [], out = []) {
  if (out.length > MAX_PATHS) return out;
  if (canonical(before) === canonical(after)) return out;
  const objects = before && after && typeof before === "object" && typeof after === "object" && !Array.isArray(before) && !Array.isArray(after);
  if (!objects) { out.push(trail.join(".") || "(hele bestand)"); return out; }
  for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) changedPaths(before[key], after[key], [...trail, key], out);
  return out;
}

function parseSelection(value) {
  if (value === undefined) return null;
  const ids = String(value).split(",").map(item => item.trim()).filter(Boolean);
  const known = new Set(SECTIONS.map(section => section.id));
  const unknown = ids.filter(id => !known.has(id));
  if (unknown.length) throw new Error(`Onbekend onderdeel: ${unknown.join(", ")}`);
  return new Set(ids);
}

function plan(dataDir, exported, { only = null } = {}) {
  if (!exported || exported.schemaVersion !== 1 || !exported.sections || typeof exported.sections !== "object") {
    throw new Error("Dit is geen export van GovChat Admin (schemaVersion 1)");
  }
  const sections = [];
  const writes = [];
  for (const section of SECTIONS) {
    const incoming = exported.sections[section.id];
    const row = { onderdeel: section.id, files: [] };
    sections.push(row);
    if (NEVER[section.id]) { row.uitkomst = "nooit"; row.reden = NEVER[section.id]; continue; }
    if (!incoming || !incoming.files) { row.uitkomst = "ontbreekt"; row.reden = "niet in de export"; continue; }
    const chosen = only ? only.has(section.id) : !OPT_IN[section.id];
    const pending = [];
    try {
      for (const relative of section.files) {
        const want = incoming.files[relative];
        if (!want) throw new Unresolved(`${relative} ontbreekt in de export`);
        const have = readSettingsFile(dataDir, relative);
        if (!["opgeslagen", "standaard"].includes(have.status)) throw new Unresolved(`${relative} is op deze server ${have.status}`);
        if (want.status === "standaard") {
          if (have.status === "opgeslagen") pending.push({ file: relative, action: "verwijderen", paths: [] });
          continue;
        }
        if (want.status !== "opgeslagen") throw new Unresolved(`${relative} is op de andere server ${want.status}`);
        const { value, kept } = merge(want.content, have.content);
        if (have.status === "opgeslagen" && canonical(value) === canonical(have.content)) continue;
        pending.push({ file: relative, action: have.status === "opgeslagen" ? "wijzigen" : "nieuw", content: value, kept,
          paths: have.status === "opgeslagen" ? changedPaths(have.content, value) : [] });
      }
    } catch (error) {
      if (!(error instanceof Unresolved)) throw error;
      row.uitkomst = "kan-niet";
      row.reden = `waarde ontbreekt in de export en op deze server: ${error.message}`;
      continue;
    }
    row.files = pending.map(({ file, action, paths, kept }) => ({ file, action, paths, kept: kept || 0 }));
    if (!pending.length) { row.uitkomst = "gelijk"; continue; }
    if (!chosen) { row.uitkomst = "overgeslagen"; row.reden = OPT_IN[section.id] ? `standaard uit: ${OPT_IN[section.id]}` : "niet gekozen"; continue; }
    row.uitkomst = "verandert";
    writes.push(...pending.map(({ file, action, content }) => ({ file, action, content })));
  }
  const code = crypto.createHash("sha256").update(canonical(writes.map(({ file, action, content }) => ({ file, action, content: content ?? null })))).digest("hex").slice(0, 10);
  return { sections, writes, code };
}

function safePath(dataDir, relative) {
  const root = path.resolve(dataDir);
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) throw new Error("pad buiten de datamap");
  return file;
}

function rejectSymlink(file) {
  try { if (fs.lstatSync(file).isSymbolicLink()) throw new Error(`${file} is een symbolische koppeling`); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  rejectSymlink(file);
  let mode = 0o600;
  try { mode = fs.statSync(file).mode & 0o777; } catch { /* nieuw bestand */ }
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, text, { mode, flag: "wx" });
  fs.renameSync(tmp, file);
}

function stamp(now) {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

// Bewaart de huidige inhoud van elk bestand dat straks verandert.
function backup(dataDir, files, { now = new Date(), reason = "import" } = {}) {
  const name = `${stamp(now)}-${reason}`;
  const dir = safePath(dataDir, path.join(BACKUP_DIR, name));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const manifest = { version: 1, createdAt: now.toISOString(), reason, files: {} };
  for (const relative of files) {
    const source = safePath(dataDir, relative);
    rejectSymlink(source);
    const exists = fs.existsSync(source);
    manifest.files[relative] = exists;
    if (exists) {
      const target = path.join(dir, "bestanden", relative);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.copyFileSync(source, target);
      fs.chmodSync(target, 0o600);
    }
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
  return name;
}

function apply(dataDir, result, { now = new Date() } = {}) {
  const name = backup(dataDir, result.writes.map(write => write.file), { now, reason: "import" });
  for (const write of result.writes) {
    const file = safePath(dataDir, write.file);
    if (write.action === "verwijderen") { rejectSymlink(file); fs.rmSync(file, { force: true }); }
    else writeAtomic(file, JSON.stringify(write.content, null, 2) + "\n");
  }
  return name;
}

function listBackups(dataDir) {
  const dir = safePath(dataDir, BACKUP_DIR);
  let names = [];
  try { names = fs.readdirSync(dir).filter(name => /^[0-9TZ]+-[a-z]+$/.test(name)).sort().reverse(); } catch { return []; }
  return names.map(name => {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, name, "manifest.json"), "utf8"));
      return { name, createdAt: manifest.createdAt, reason: manifest.reason, files: Object.keys(manifest.files || {}) };
    } catch { return { name, createdAt: "", reason: "onleesbaar", files: [] }; }
  });
}

// Zet een reservekopie terug. Maakt eerst zelf een reservekopie van de huidige stand.
function restore(dataDir, name, { now = new Date() } = {}) {
  if (!/^[0-9TZ]+-[a-z]+$/.test(String(name || ""))) throw new Error("Geef de naam van een reservekopie, zie: reservekopieen");
  const dir = safePath(dataDir, path.join(BACKUP_DIR, name));
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const known = new Set(SECTIONS.flatMap(section => section.files));
  const files = Object.keys(manifest.files || {});
  for (const relative of files) if (!known.has(relative)) throw new Error(`Onverwacht bestand in de reservekopie: ${relative}`);
  const safety = backup(dataDir, files, { now, reason: "terugzetten" });
  for (const relative of files) {
    const target = safePath(dataDir, relative);
    if (manifest.files[relative]) writeAtomic(target, fs.readFileSync(path.join(dir, "bestanden", relative)));
    else { rejectSymlink(target); fs.rmSync(target, { force: true }); }
  }
  return { files, safety };
}

function describePlan(result, out) {
  const labels = { verandert: "verandert", gelijk: "gelijk", overgeslagen: "overgeslagen", "kan-niet": "kan niet", nooit: "niet over te zetten", ontbreekt: "ontbreekt" };
  for (const row of result.sections) {
    out.write(`${row.onderdeel}: ${labels[row.uitkomst]}${row.reden ? ` (${row.reden})` : ""}\n`);
    if (row.uitkomst !== "verandert" && row.uitkomst !== "overgeslagen") continue;
    for (const file of row.files) {
      const what = file.action === "verwijderen" ? "terug naar de standaard" : file.action === "nieuw" ? "nieuw opgeslagen" : `gewijzigd: ${file.paths.slice(0, MAX_PATHS).join(", ")}${file.paths.length > MAX_PATHS ? ", …" : ""}`;
      out.write(`  - ${file.file}: ${what}${file.kept ? ` (${file.kept} weggelaten ${file.kept === 1 ? "waarde blijft" : "waarden blijven"} van deze server)` : ""}\n`);
    }
  }
}

module.exports = { OPT_IN, NEVER, BACKUP_DIR, merge, changedPaths, parseSelection, plan, apply, backup, listBackups, restore, describePlan };
