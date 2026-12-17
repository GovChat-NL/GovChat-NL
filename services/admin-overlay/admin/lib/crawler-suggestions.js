"use strict";

// Suggested public sources for the crawler ("Voorgestelde openbare bronnen"): official knowledge
// sources of the government that an administrator can add to the crawler with one click. A
// suggestion only describes a source; nothing is crawled until the administrator adds it and saves.
// Precedence: admin panel → GOVCHAT_CRAWLER_SUGGESTIONS (a JSON list) → the list in the repository
// (defaults/crawler-suggested-sources.json). An empty list hides the block.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const rateLimit = require("express-rate-limit");
const { sameOriginWrite } = require("./admin-security");

const ENV = "GOVCHAT_CRAWLER_SUGGESTIONS";
const FILENAME = "crawler-suggestions.json";
const DEFAULT_FILE = path.join(__dirname, "..", "defaults", "crawler-suggested-sources.json");
const LIMITS = Object.freeze({ suggestions: 50, name: 100, description: 400, maintainer: 150, license: 400, url: 500, list: 20 });
// A suggested source is visited once a week by default: these are large sites that change slowly.
const DEFAULTS = Object.freeze({ interval_minutes: 10080, max_pages: 200, max_depth: 4 });
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;

function text(value, label, max, { required = true } = {}) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw new Error(`${label} moet tekst zijn`);
  const clean = value.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  if (required && !clean) throw new Error(`${label} is verplicht`);
  if ([...clean].length > max) throw new Error(`${label} is langer dan ${max} tekens`);
  return clean;
}

function webAddress(value, label, { required = true } = {}) {
  const raw = text(value, label, LIMITS.url, { required });
  if (!raw) return "";
  let url;
  try { url = new URL(raw); } catch { throw new Error(`${label} is geen geldig webadres`); }
  if (!["https:", "http:"].includes(url.protocol)) throw new Error(`${label} moet met https:// of http:// beginnen`);
  if (url.username || url.password) throw new Error(`${label} mag geen gebruikersnaam of wachtwoord bevatten`);
  return url.href;
}

function list(value, label, check) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${label} moet een lijst zijn`);
  if (value.length > LIMITS.list) throw new Error(`${label}: hooguit ${LIMITS.list}`);
  return value.map((item, index) => check(item, `${label} ${index + 1}`));
}

function domain(value, label) {
  const clean = text(value, label, 253).toLowerCase();
  if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(clean)) throw new Error(`${label} is geen geldige domeinnaam`);
  return clean;
}

function pathPrefix(value, label) {
  const clean = text(value, label, 200);
  if (!clean.startsWith("/") || /[\s?#]/.test(clean)) throw new Error(`${label} moet een pad zijn dat met / begint`);
  return clean;
}

function whole(value, label, min, max, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${label} moet een geheel getal van ${min} tot ${max} zijn`);
  return value;
}

const FIELDS = ["id", "name", "description", "start_url", "allowed_domains", "allowed_path_prefixes", "sitemap_urls", "maintainer", "license", "license_url", "checked_on", "interval_minutes", "max_pages", "max_depth"];

function validateSuggestion(item, label) {
  if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`${label}: object vereist`);
  const unknown = Object.keys(item).filter(key => !FIELDS.includes(key));
  if (unknown.length) throw new Error(`${label}: onbekend veld ${unknown[0]}`);
  const id = text(item.id, `${label}: id`, 48);
  if (!ID.test(id)) throw new Error(`${label}: id bestaat uit kleine letters, cijfers en streepjes`);
  const startUrl = webAddress(item.start_url, `${label}: startadres`);
  const host = new URL(startUrl).hostname.toLowerCase();
  const domains = list(item.allowed_domains, `${label}: domein`, domain);
  const checked = text(item.checked_on, `${label}: gecontroleerd op`, 10);
  if (!DATE.test(checked) || Number.isNaN(Date.parse(`${checked}T00:00:00Z`))) throw new Error(`${label}: gecontroleerd op moet een datum zijn als 2026-12-16`);
  return {
    id,
    name: text(item.name, `${label}: naam`, LIMITS.name),
    description: text(item.description, `${label}: omschrijving`, LIMITS.description, { required: false }),
    start_url: startUrl,
    allowed_domains: domains.length ? domains : [host],
    allowed_path_prefixes: (() => { const prefixes = list(item.allowed_path_prefixes, `${label}: pad`, pathPrefix); return prefixes.length ? prefixes : ["/"]; })(),
    sitemap_urls: list(item.sitemap_urls, `${label}: sitemap`, webAddress),
    maintainer: text(item.maintainer, `${label}: beheerder`, LIMITS.maintainer),
    license: text(item.license, `${label}: licentie of hergebruik`, LIMITS.license),
    license_url: webAddress(item.license_url, `${label}: adres van de licentie`, { required: false }),
    checked_on: checked,
    interval_minutes: whole(item.interval_minutes, `${label}: interval`, 60, 525600, DEFAULTS.interval_minutes),
    max_pages: whole(item.max_pages, `${label}: maximaal aantal pagina's`, 1, 5000, DEFAULTS.max_pages),
    max_depth: whole(item.max_depth, `${label}: maximale diepte`, 1, 10, DEFAULTS.max_depth),
  };
}

function validateSuggestions(value) {
  if (!Array.isArray(value)) throw new Error("De voorgestelde bronnen moeten een lijst zijn");
  if (value.length > LIMITS.suggestions) throw new Error(`Hooguit ${LIMITS.suggestions} voorgestelde bronnen`);
  const ids = new Set();
  return value.map((item, index) => {
    const suggestion = validateSuggestion(item, `Voorstel ${index + 1}`);
    if (ids.has(suggestion.id)) throw new Error(`Voorstel ${index + 1}: het id ${suggestion.id} komt al voor`);
    ids.add(suggestion.id);
    return suggestion;
  });
}

function repositoryDefaults(file = DEFAULT_FILE) {
  const stored = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!stored || stored.version !== 1) throw new Error("Standaardlijst met voorgestelde bronnen is ongeldig");
  return validateSuggestions(stored.suggestions);
}

function suggestionsFromEnv(env = process.env) {
  const raw = String(env[ENV] ?? "").trim();
  if (!raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error(`${ENV} is geen geldige JSON-lijst`); }
  try { return validateSuggestions(parsed); } catch (error) { throw new Error(`${ENV}: ${error.message}`); }
}

/** The crawler source a suggestion becomes. Its id is prefixed, so it cannot overwrite an own source. */
function toSource(suggestion) {
  return {
    id: `voorstel-${suggestion.id}`,
    name: suggestion.name,
    enabled: true,
    start_url: suggestion.start_url,
    sitemap_urls: [...suggestion.sitemap_urls],
    allowed_domains: [...suggestion.allowed_domains],
    allowed_path_prefixes: [...suggestion.allowed_path_prefixes],
    include_subdomains: false,
    max_pages: suggestion.max_pages,
    max_depth: suggestion.max_depth,
    interval_minutes: suggestion.interval_minutes,
  };
}

function createCrawlerSuggestionsStore({ dataDir, env = process.env, defaultsFile = DEFAULT_FILE }) {
  const directory = path.resolve(dataDir, "private");
  const filename = path.join(directory, FILENAME);
  function readOverride() {
    try { if (fs.lstatSync(filename).isSymbolicLink()) throw new Error("Opslag van de voorgestelde bronnen mag geen symlink zijn"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    let stored;
    try { stored = JSON.parse(fs.readFileSync(filename, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw new Error("Opgeslagen voorgestelde bronnen ongeldig of onleesbaar; zet de lijst terug");
    }
    try {
      if (!stored || stored.version !== 1 || Object.keys(stored).length !== 2) throw new Error("versie");
      return validateSuggestions(stored.suggestions);
    } catch { throw new Error("Opgeslagen voorgestelde bronnen ongeldig of onleesbaar; zet de lijst terug"); }
  }
  function read() {
    const override = readOverride();
    if (override) return { suggestions: override, source: "admin" };
    const fromEnv = suggestionsFromEnv(env);
    if (fromEnv) return { suggestions: fromEnv, source: "environment" };
    return { suggestions: repositoryDefaults(defaultsFile), source: "default" };
  }
  function save(value) {
    const suggestions = validateSuggestions(value);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    const temporary = path.join(directory, `.suggestions-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, suggestions }), { encoding: "utf8", mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
    return read();
  }
  function reset() {
    fs.rmSync(filename, { force: true });
    return read();
  }
  return { read, save, reset, filename };
}

function registerCrawlerSuggestionsRoutes(app, { store, isAuthenticated }) {
  const base = "/api/crawler/suggestions";
  const limit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { error: "Te veel verzoeken; probeer het zo opnieuw" } });
  const respond = (res, value) => res.json({ ...value, sources: value.suggestions.map(toSource), limits: LIMITS });
  // One guard for every method: a session is required, and a change must come
  // from the panel itself, so another site cannot use the administrator's browser.
  app.use(base, limit, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!isAuthenticated(req)) return res.status(401).json({ error: "Beheerderssessie vereist" });
    if (req.method !== "GET") {
      if (!sameOriginWrite(req)) return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
      if (req.method === "POST" && !req.is("application/json")) return res.status(415).json({ error: "JSON vereist" });
    }
    next();
  });
  app.get(base, (req, res) => {
    try { respond(res, store.read()); } catch (error) { res.status(503).json({ error: error.message }); }
  });
  app.post(base, (req, res) => {
    const suggestions = req.body?.suggestions;
    try { validateSuggestions(suggestions); } catch (error) { return res.status(400).json({ error: error.message }); }
    try { respond(res, store.save(suggestions)); } catch { res.status(503).json({ error: "De voorgestelde bronnen konden niet worden opgeslagen" }); }
  });
  app.delete(base, (req, res) => {
    try { respond(res, store.reset()); } catch (error) { res.status(503).json({ error: error.message }); }
  });
}

module.exports = { ENV, FILENAME, LIMITS, DEFAULTS, validateSuggestions, suggestionsFromEnv, repositoryDefaults, toSource, createCrawlerSuggestionsStore, registerCrawlerSuggestionsRoutes };
