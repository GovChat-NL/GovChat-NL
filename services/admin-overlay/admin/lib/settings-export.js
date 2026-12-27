"use strict";

// Read-only export of the GovChat Admin settings, for comparing servers.
//
// The settings a beheerder saves in GovChat Admin live in the data directory,
// not in Git. To promote a tested state from the development server to
// production, we need to know whether those settings are the same on both.
// This module reads the known settings files, removes secrets, personal data
// and volatile fields (revisions, timestamps), and gives every section a
// SHA-256 hash over the cleaned content. Two servers with the same hash for a
// section have the same settings there.
//
// Export and compare never write anything. Sections that may hold personal
// data (who may use which app) are exported as hash only. Importing an export
// on another server is in lib/settings-import.js.
//
// CLI, inside the admin container:
//   node lib/settings-export.js samenvatting            hash per section
//   node lib/settings-export.js export                  cleaned export as JSON
//   node lib/settings-export.js vergelijk < other.json  compare with an export from another server
//   node lib/settings-export.js importeer [--onderdelen=a,b] [--ja=<code>] < other.json
//   node lib/settings-export.js reservekopieen          list backups made by an import
//   node lib/settings-export.js terugzetten <naam>      restore such a backup

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const SECTIONS = [
  { id: "orkestrator", files: ["orchestrator-config.json"] },
  { id: "orkestrator-prompt", files: ["private/orchestrator-prompt.json"] },
  { id: "orkestrator-naam", files: ["private/orchestrator-name.json"] },
  { id: "modelkeuze", files: ["private/orchestrator-models.json", "private/orchestrator-auto.json"] },
  { id: "uitwijkmodel", files: ["private/model-fallbacks.json"] },
  { id: "apps", files: ["apps.json"] },
  { id: "functionaliteiten", files: ["private/functionaliteiten.json"] },
  { id: "toegang-apps", files: ["private/app-access.json"], hashOnly: true },
  // Groepen en e-mailadressen horen bij één organisatie; alleen vergelijken.
  { id: "limieten", files: ["private/usage-limits.json"], hashOnly: true },
  // Netwerken en drempels horen bij één server; alleen vergelijken.
  { id: "beveiliging", files: ["private/security-settings.json"], hashOnly: true },
  { id: "signalering", files: ["private/alert-settings.json"], hashOnly: true },
  { id: "dashboard", files: ["private/dashboard-settings.json"] },
  { id: "office", files: ["office-config.json"] },
  { id: "spraaktaal", files: ["private/speech-language.json"] },
  { id: "gedeelde-links", files: ["private/link-preview.json"] },
  { id: "rondleiding", files: ["private/tour.json"] },
  { id: "mededelingen", files: ["private/announcement-settings.json"] },
  { id: "vertaler", files: ["private/vertaler-settings.json"] },
  { id: "foutmeldingen", files: ["private/error-reference-settings.json"] },
  { id: "monitoring", files: ["private/metrics-settings.json"] },
  { id: "inzicht", files: ["private/insights-settings.json"] },
  { id: "handleiding", files: ["manual/state.json"] },
  { id: "transcriptie", files: ["transcriptie/admin-settings.json"] },
  { id: "crawler", files: ["crawler-config.json"] },
  { id: "beleidskompas", files: ["beleidskompas-config.json"] },
  { id: "bronnen-kennisbank", files: ["private/document-library-source-links.json", "private/document-library-source-originals.json"] },
];

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const REMOVED = "<verwijderd>";
const SECRET_KEY = /(token|secret|password|passwd|api[-_]?key|authorization|bearer|credential|cookie|session|e-?mail|(updated|created|changed|modified)[-_]?by|author|owner|^users?$|user[-_]?ids?$)/i;
// Model limits such as max_tokens are settings, not secrets.
const NOT_SECRET_KEY = /^(max[-_]?(output[-_]?|completion[-_]?)?tokens|tokens?[-_]?(limit|budget|count))$/i;
const VOLATILE_KEY = /^(revision|version[-_]?id|etag|(updated|created|saved|modified|changed|published|seeded)[-_]?at|timestamp|last[-_]?(modified|updated|saved))$/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (VOLATILE_KEY.test(key)) continue;
      out[key] = SECRET_KEY.test(key) && !NOT_SECRET_KEY.test(key) ? REMOVED : clean(value[key]);
    }
    return out;
  }
  if (typeof value === "string" && EMAIL.test(value)) return REMOVED;
  return value;
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function readSettingsFile(dataDir, relative) {
  const root = path.resolve(dataDir);
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) throw new Error("path outside data directory");
  // Open first and inspect the open descriptor, so that the file that is
  // checked is the file that is read. O_NOFOLLOW refuses a symlink.
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  } catch (error) {
    if (error.code === "ENOENT") return { status: "standaard" };
    if (error.code === "ELOOP" || error.code === "EACCES" || error.code === "EISDIR") return { status: "onleesbaar" };
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return { status: "onleesbaar" };
    if (stat.size > MAX_FILE_BYTES) return { status: "te-groot" };
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length > MAX_FILE_BYTES) return { status: "te-groot" };
    try {
      return { status: "opgeslagen", content: JSON.parse(buffer.subarray(0, length).toString("utf8")) };
    } catch {
      return { status: "onleesbaar" };
    }
  } finally {
    fs.closeSync(fd);
  }
}

function exportSettings(dataDir) {
  const sections = {};
  for (const section of SECTIONS) {
    const files = {};
    for (const relative of section.files) {
      const read = readSettingsFile(dataDir, relative);
      files[relative] = read.status === "opgeslagen" ? { status: read.status, content: clean(read.content) } : { status: read.status };
    }
    const hash = crypto.createHash("sha256").update(canonical(files)).digest("hex");
    const statuses = [...new Set(Object.values(files).map((file) => file.status))];
    sections[section.id] = {
      hash: `sha256:${hash}`,
      status: statuses.length === 1 ? statuses[0] : "gemengd",
      ...(section.hashOnly ? { alleenHash: true } : { files }),
    };
  }
  return { schemaVersion: 1, sections };
}

function summary(exported) {
  return Object.fromEntries(Object.entries(exported.sections).map(([id, section]) => [id, { hash: section.hash, status: section.status }]));
}

function compare(local, other) {
  if (!other || other.schemaVersion !== 1 || !other.sections) throw new Error("not a settings export (schemaVersion 1)");
  const ids = [...new Set([...Object.keys(local.sections), ...Object.keys(other.sections)])].sort();
  return ids.map((id) => {
    const a = local.sections[id];
    const b = other.sections[id];
    if (!a || !b) return { onderdeel: id, uitkomst: "ontbreekt" };
    return { onderdeel: id, uitkomst: a.hash === b.hash ? "gelijk" : "verschilt", hier: a.status, daar: b.status };
  });
}

function option(argv, name) {
  const found = argv.find((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
  if (!found) return undefined;
  return found.includes("=") ? found.slice(found.indexOf("=") + 1) : "";
}

function audit(dataDir, route) {
  try {
    const { createAdminAudit } = require("./admin-audit");
    createAdminAudit({ dataDir }).record({ event: "wijziging", method: "CLI", route, status: 200, actor: "Opdrachtregel" });
  } catch (error) {
    process.stderr.write(`Let op: niet vastgelegd in het wijzigingslogboek (${error.message})\n`);
  }
}

function main(argv = process.argv.slice(2), { dataDir = process.env.DATA_DIR || "/data", stdin = 0, out = process.stdout, now = () => new Date() } = {}) {
  const command = argv[0] || "samenvatting";
  if (command === "importeer") {
    const importer = require("./settings-import");
    const only = importer.parseSelection(option(argv, "onderdelen"));
    const result = importer.plan(dataDir, JSON.parse(fs.readFileSync(stdin, "utf8")), { only });
    importer.describePlan(result, out);
    if (!result.writes.length) { out.write("\nEr is niets over te zetten.\n"); return 0; }
    const confirm = option(argv, "ja");
    if (confirm === undefined) {
      out.write(`\nEr is nog niets geschreven. Controleer de lijst en voer dezelfde opdracht opnieuw uit met --ja=${result.code}\n`);
      return 0;
    }
    if (confirm !== result.code) {
      out.write(`\nDe bevestigingscode klopt niet (meer): er is intussen iets veranderd. Er is niets geschreven. De nieuwe code is ${result.code}.\n`);
      return 1;
    }
    const name = importer.apply(dataDir, result, { now: now() });
    const changed = result.sections.filter((row) => row.uitkomst === "verandert").map((row) => row.onderdeel);
    audit(dataDir, `importeer ${changed.join(",")}`.slice(0, 200));
    out.write(`\nOvergezet: ${changed.join(", ")}. Reservekopie: ${name}\nHerstart GovChat Admin zodat alles opnieuw wordt gepubliceerd: docker compose restart govchat-overlay-admin\nTerugdraaien: node lib/settings-export.js terugzetten ${name}\n`);
    return 0;
  }
  if (command === "reservekopieen") {
    const list = require("./settings-import").listBackups(dataDir);
    if (!list.length) out.write("Er zijn nog geen reservekopieën.\n");
    for (const item of list) out.write(`${item.name}  ${item.files.join(", ")}\n`);
    return 0;
  }
  if (command === "terugzetten") {
    const { files, safety } = require("./settings-import").restore(dataDir, argv[1], { now: now() });
    audit(dataDir, `terugzetten ${argv[1]}`.slice(0, 200));
    out.write(`Teruggezet: ${files.join(", ") || "(geen bestanden)"}. De stand van vóór het terugzetten staat in ${safety}.\nHerstart GovChat Admin: docker compose restart govchat-overlay-admin\n`);
    return 0;
  }
  const local = exportSettings(dataDir);
  if (command === "samenvatting") {
    out.write(`${JSON.stringify(summary(local), null, 2)}\n`);
    return 0;
  }
  if (command === "export") {
    out.write(`${JSON.stringify(local, null, 2)}\n`);
    return 0;
  }
  if (command === "vergelijk") {
    const rows = compare(local, JSON.parse(fs.readFileSync(stdin, "utf8")));
    for (const row of rows) out.write(`${row.onderdeel}: ${row.uitkomst}${row.hier ? ` (hier ${row.hier}, daar ${row.daar})` : ""}\n`);
    return rows.every((row) => row.uitkomst === "gelijk") ? 0 : 1;
  }
  out.write("Gebruik: node lib/settings-export.js samenvatting | export | vergelijk < export.json | importeer [--onderdelen=a,b] [--ja=code] < export.json | reservekopieen | terugzetten <naam>\n");
  return 2;
}

module.exports = { SECTIONS, REMOVED, VOLATILE_KEY, clean, canonical, readSettingsFile, exportSettings, summary, compare, main };

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`Fout: ${error.message}\n`);
    process.exitCode = 2;
  }
}
