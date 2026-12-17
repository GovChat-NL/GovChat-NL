"use strict";
// Tekstherkenning (OCR) in documentuploads: welke methode de uitleesdienst
// (services/document-extractor) gebruikt voor scans. Voorrang per instelling:
// keuze in het beheerpaneel → omgevingsvariabele → standaard. Het adres en de
// sleutel van LiteLLM zijn deploymentwaarden en staan alleen in de omgeving.
//
// Het paneel schrijft alleen zijn eigen keuzes naar een aparte map die de
// uitleesdienst alleen-lezen koppelt. Die map is niet de publieke publish-map:
// de modelnaam in LiteLLM hoort niet bij de browser.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILENAME = "document-ocr.json";
const PROVIDERS = Object.freeze(["tesseract", "litellm"]);
const integer = (min, max) => value => {
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`moet een geheel getal van ${min} tot ${max} zijn`);
  return n;
};
function provider(value) {
  if (!PROVIDERS.includes(value)) throw new Error(`moet een van deze waarden zijn: ${PROVIDERS.join(", ")}`);
  return value;
}
// Zelfde patroon als de uitleesdienst (OCR_MODEL_PATTERN in app.py).
function modelName(value) {
  if (value === "") return "";
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value.trim())) {
    throw new Error("moet een modelnaam uit LiteLLM zijn (letters, cijfers, punt, streepje)");
  }
  return value.trim();
}

function flag(value) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw new Error("moet aan (true) of uit (false) zijn");
}

// key: naam in het bestand voor de uitleesdienst (snake_case, zoals app.py).
const SCHEMA = Object.freeze([
  { key: "provider", env: "DOCUMENT_OCR_PROVIDER", fallback: "tesseract", parse: provider, type: "choice",
    options: [
      { value: "tesseract", label: "Tesseract op de eigen server (standaard; er gaat niets naar buiten)" },
      { value: "litellm", label: "OCR-model via LiteLLM, met Tesseract als terugval" },
    ],
    label: "Methode voor gescande pagina’s",
    hint: "Met een OCR-model via LiteLLM gaat een PDF met gescande pagina’s naar dat model. Mislukt dat, dan leest Tesseract de scan alsnog." },
  { key: "model", env: "DOCUMENT_OCR_MODEL", fallback: "", parse: modelName, type: "text",
    label: "OCR-model (naam in LiteLLM)",
    hint: "De alias uit de LiteLLM-configuratie, bijvoorbeeld een model met mode: ocr voor Azure Document Intelligence of Mistral OCR. Leeg: Tesseract." },
  { key: "max_pages", env: "DOCUMENT_OCR_MAX_PAGES", fallback: 50, parse: integer(1, 2000), type: "number", min: 1, max: 2000,
    label: "Maximaal aantal pagina’s per document voor het OCR-model",
    hint: "Een langer document leest Tesseract. Zo blijven de kosten per upload begrensd." },
  { key: "timeout_ms", env: "DOCUMENT_OCR_TIMEOUT_MS", fallback: 120000, parse: integer(5000, 240000), type: "number", min: 5000, max: 240000,
    label: "Wachttijd voor het OCR-model (milliseconden)",
    hint: "Daarna leest Tesseract de scan. Hooguit 240.000 (4 minuten)." },
  // Afbeeldingen beschrijven: grafieken en figuren in PDF's via een visionmodel.
  { key: "figures_enabled", env: "DOCUMENT_FIGURES_ENABLED", fallback: true, parse: flag, type: "boolean", group: "figures",
    label: "Afbeeldingen in PDF’s laten beschrijven",
    hint: "Pagina’s met een grafiek, schema of foto gaan als afbeelding naar het visionmodel. De beschrijving komt onder de tekst van het document. Standaard aan." },
  { key: "figures_model", env: "DOCUMENT_FIGURES_MODEL", fallback: "", parse: modelName, type: "text", group: "figures",
    label: "Visionmodel (naam in LiteLLM)",
    hint: "Een chatmodel dat afbeeldingen leest. Leeg: het visionmodel van de assistent (N8N_ORCHESTRATOR_VISION_MODEL)." },
  { key: "figures_max_pages", env: "DOCUMENT_FIGURES_MAX_PAGES", fallback: 10, parse: integer(1, 50), type: "number", min: 1, max: 50, group: "figures",
    label: "Maximaal aantal pagina’s met afbeeldingen per document",
    hint: "Verdere pagina’s worden niet beschreven. Elke pagina is één aanroep van het model." },
  { key: "figures_timeout_ms", env: "DOCUMENT_FIGURES_TIMEOUT_MS", fallback: 90000, parse: integer(5000, 180000), type: "number", min: 5000, max: 180000, group: "figures",
    label: "Totale wachttijd voor beschrijvingen (milliseconden)",
    hint: "Daarna gaat het document door zonder de overige beschrijvingen. Hooguit 180.000 (3 minuten)." },
].map(Object.freeze));
const BY_KEY = new Map(SCHEMA.map(row => [row.key, row]));

// Zonder eigen visionmodel gebruikt de uitleesdienst dat van de assistent (zoals app.py).
const VISION_FALLBACK = "N8N_ORCHESTRATOR_VISION_MODEL";
function fallbackFor(row, env) {
  if (row.key !== "figures_model") return row.fallback;
  try { return modelName(String(env[VISION_FALLBACK] ?? "").trim()); } catch { return ""; }
}

function fromEnvironment(env = process.env) {
  const values = {}, sources = {};
  for (const row of SCHEMA) {
    const raw = env[row.env];
    if (raw === undefined || String(raw).trim() === "") { values[row.key] = fallbackFor(row, env); sources[row.key] = "default"; continue; }
    try { values[row.key] = row.parse(String(raw).trim()); } catch (e) { throw new Error(`Ongeldige ${row.env}: ${e.message}`); }
    sources[row.key] = "environment";
  }
  return { values, sources };
}

function validateOverrides(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Instellingen moeten een object zijn");
  const overrides = {};
  for (const [key, value] of Object.entries(input)) {
    const row = BY_KEY.get(key);
    if (!row) throw new Error(`Onbekende instelling: ${key}`);
    // null haalt de keuze weg, zodat de omgeving of de standaard weer geldt.
    if (value === null) continue;
    try { overrides[key] = row.parse(value); } catch (e) { throw new Error(`${row.label}: ${e.message}`); }
  }
  return overrides;
}

function createDocumentOcrSettings({ dataDir, configDir, env = process.env }) {
  const privateFile = path.join(path.resolve(dataDir, "private"), FILENAME);
  const sharedDir = configDir ? path.resolve(configDir) : null;
  const sharedFile = sharedDir ? path.join(sharedDir, FILENAME) : null;
  const base = fromEnvironment(env);

  function atomicWrite(target, value, mode) {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: target === privateFile ? 0o700 : 0o755 });
    const temporary = path.join(path.dirname(target), `.document-ocr-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function readOverrides() {
    try {
      const stored = JSON.parse(fs.readFileSync(privateFile, { encoding: "utf8", flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error("version");
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === "ENOENT") return {};
      throw new Error("Opgeslagen instellingen voor tekstherkenning zijn ongeldig of onleesbaar; herstel of reset vereist");
    }
  }
  // De uitleesdienst krijgt alleen de keuzes uit het paneel; zijn eigen
  // omgevingsvariabelen vullen de rest aan. Zonder keuzes verdwijnt het bestand.
  function publish(overrides) {
    if (!sharedFile) return;
    if (!Object.keys(overrides).length) { fs.rmSync(sharedFile, { force: true }); return; }
    atomicWrite(sharedFile, { version: 1, overrides }, 0o644);
  }
  function describe() {
    const overrides = readOverrides();
    const values = { ...base.values, ...overrides };
    const sources = { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, "admin"])) };
    return {
      settings: SCHEMA.map(({ parse, fallback, ...row }) => ({ ...row, value: values[row.key], source: sources[row.key], environmentValue: base.values[row.key] })),
      method: values.provider === "litellm" && values.model ? "litellm" : "tesseract",
      figures: values.figures_enabled === true && Boolean(values.figures_model),
      published: Boolean(sharedFile),
    };
  }
  function save(input) {
    const overrides = validateOverrides(input);
    atomicWrite(privateFile, { version: 1, overrides }, 0o600);
    publish(overrides);
    return describe();
  }
  function reset() {
    fs.rmSync(privateFile, { force: true });
    publish({});
    return describe();
  }
  // Bij het starten: de gedeelde map volgt altijd de opgeslagen keuze.
  function init() {
    try { publish(readOverrides()); }
    catch (error) {
      // Een kapotte keuze stuurt nooit documenten naar buiten: het gedeelde bestand verdwijnt.
      if (sharedFile) fs.rmSync(sharedFile, { force: true });
      throw error;
    }
  }
  return { describe, save, reset, init, privateFile, sharedFile };
}

// Beheerroutes (alleen beheerderssessie; schrijven vraagt volledig beheer via admin-accounts).
function registerDocumentOcrAdminRoutes(app, { settings, isAuthenticated }) {
  const api = "/api/admin/document-ocr";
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
  const answer = (res, status) => error => res.status(status).json({ ok: false, error: { message: error.message } });
  app.get(api, (req, res) => { try { res.json({ ok: true, ...settings.describe() }); } catch (e) { answer(res, 503)(e); } });
  app.put(api, (req, res) => {
    try { res.json({ ok: true, ...settings.save(req.body?.overrides) }); }
    catch (e) { answer(res, /Onbekende instelling|moet|object/.test(e.message) ? 400 : 503)(e); }
  });
  app.delete(api, (req, res) => { try { res.json({ ok: true, ...settings.reset() }); } catch (e) { answer(res, 503)(e); } });
}

module.exports = { SCHEMA, FILENAME, PROVIDERS, fromEnvironment, validateOverrides, createDocumentOcrSettings, registerDocumentOcrAdminRoutes };
