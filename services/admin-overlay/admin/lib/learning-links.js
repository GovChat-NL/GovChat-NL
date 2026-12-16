"use strict";

// Learning resources about AI ("Meer leren over AI"): a short list of links that the chat shows
// after the tour's check questions and as a topic in the manual. GovChat-NL only links to the
// courses; it does not copy them and it does not record who follows what.
// Precedence: admin panel → GOVCHAT_LEARNING_LINKS (a JSON list) → empty. An empty list hides
// the links everywhere. The private file holds only what an administrator saved; the public file
// (/govchat-overlay/learning-links.json) holds the list in effect and where it comes from.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const rateLimit = require("express-rate-limit");

const ENV = "GOVCHAT_LEARNING_LINKS";
const FILENAME = "learning-links.json";
const LIMITS = Object.freeze({ links: 12, title: 100, description: 300, url: 500 });
const SOURCES = ["admin", "environment", "default"];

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

// Only ordinary web addresses. No user name or password in the address: a link must not carry
// anything that identifies a user or opens an account.
function address(value, label) {
  const raw = text(value, label, LIMITS.url);
  let url;
  try { url = new URL(raw); } catch { throw new Error(`${label} is geen geldig webadres`); }
  if (!["https:", "http:"].includes(url.protocol)) throw new Error(`${label} moet met https:// of http:// beginnen`);
  if (url.username || url.password) throw new Error(`${label} mag geen gebruikersnaam of wachtwoord bevatten`);
  return url.href;
}

function validateLinks(value) {
  if (!Array.isArray(value)) throw new Error("De leerlinks moeten een lijst zijn");
  if (value.length > LIMITS.links) throw new Error(`Hooguit ${LIMITS.links} leerlinks`);
  const seen = new Set();
  return value.map((item, index) => {
    const label = `Link ${index + 1}`;
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`${label}: object met title, description en url vereist`);
    const unknown = Object.keys(item).filter(key => !["title", "description", "url"].includes(key));
    if (unknown.length) throw new Error(`${label}: onbekend veld ${unknown[0]}`);
    const link = {
      title: text(item.title, `${label}: titel`, LIMITS.title),
      description: text(item.description, `${label}: omschrijving`, LIMITS.description, { required: false }),
      url: address(item.url, `${label}: adres`),
    };
    if (seen.has(link.url)) throw new Error(`${label}: dit adres staat al in de lijst`);
    seen.add(link.url);
    return link;
  });
}

function linksFromEnv(env = process.env) {
  const raw = String(env[ENV] ?? "").trim();
  if (!raw) return { links: [], source: "default" };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error(`${ENV} is geen geldige JSON-lijst`); }
  try { return { links: validateLinks(parsed), source: "environment" }; }
  catch (error) { throw new Error(`${ENV}: ${error.message}`); }
}

function validatePublic(value) {
  if (!value || value.version !== 1 || !SOURCES.includes(value.source) || Object.keys(value).sort().join(",") !== "links,source,version") throw new Error("Ongeldige publieke leerlinks");
  return { version: 1, links: validateLinks(value.links), source: value.source };
}

function createLearningLinksStore({ dataDir, publishDir, env = process.env }) {
  const directory = path.resolve(dataDir, "private");
  const publicDirectory = path.resolve(publishDir);
  if (directory === publicDirectory || directory.startsWith(publicDirectory + path.sep)) throw new Error("Opslag van de leerlinks mag niet publiek zijn");
  const filename = path.join(directory, FILENAME);
  const publicFilename = path.join(publicDirectory, FILENAME);
  function rejectSymlinks() {
    for (const target of [directory, filename, publicDirectory, publicFilename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Opslag van de leerlinks mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function atomicWrite(target, value, mode) {
    const temporary = path.join(path.dirname(target), `.learning-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode, flag: "wx" });
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  function readOverride() {
    let stored;
    try { stored = JSON.parse(fs.readFileSync(filename, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw new Error("Opgeslagen leerlinks ongeldig of onleesbaar; herstel of reset vereist");
    }
    try {
      if (!stored || stored.version !== 1 || Object.keys(stored).length !== 2) throw new Error("versie");
      return validateLinks(stored.links);
    } catch { throw new Error("Opgeslagen leerlinks ongeldig of onleesbaar; herstel of reset vereist"); }
  }
  // The list in effect, published for the chat.
  function read() {
    rejectSymlinks();
    const override = readOverride();
    const value = override ? { version: 1, links: override, source: "admin" } : { version: 1, ...linksFromEnv(env) };
    const metadata = validatePublic(value);
    fs.mkdirSync(publicDirectory, { recursive: true });
    const serialized = JSON.stringify(metadata);
    let previous;
    try { previous = fs.readFileSync(publicFilename, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (previous !== serialized) atomicWrite(publicFilename, metadata, 0o644);
    return metadata;
  }
  // An empty list saved in the panel hides the links, also when the environment has some.
  function save(value) {
    const links = validateLinks(value);
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    atomicWrite(filename, { version: 1, links }, 0o600);
    return read();
  }
  function reset() {
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    return read();
  }
  // For the manual: whether there is anything to show. Never throws.
  function hasLinks() {
    try { return read().links.length > 0; } catch { return false; }
  }
  // What the environment variable holds, for the panel: a count, or the error that makes it unusable.
  function environment() {
    try { return { links: linksFromEnv(env).links.length }; } catch (error) { return { links: 0, error: error.message }; }
  }
  return { read, save, reset, hasLinks, environment, filename, publicFilename };
}

function sameOrigin(req) {
  const origin = req.get("origin");
  const site = req.get("sec-fetch-site");
  let allowed = !origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      allowed = ["http:", "https:"].includes(parsed.protocol) && parsed.origin === origin && parsed.host === req.get("host");
    } catch { allowed = false; }
  }
  return allowed && (!site || ["same-origin", "none"].includes(site));
}

function registerLearningLinksRoutes(app, { store, isAuthenticated }) {
  const adminPath = "/api/learning-links";
  const limit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { error: "Te veel verzoeken; probeer het zo opnieuw" } });
  const respond = value => ({ ...value, limits: LIMITS, environment: store.environment() });
  app.use(adminPath, limit, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("Pragma", "no-cache");
    if (!isAuthenticated(req)) return res.status(401).json({ error: "Beheerderssessie vereist" });
    if (req.method !== "GET") {
      if (!sameOrigin(req)) return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
      if (req.method === "POST" && !req.is("application/json")) return res.status(415).json({ error: "JSON vereist" });
    }
    next();
  });
  app.get(adminPath, (req, res) => {
    try { res.json(respond(store.read())); }
    catch (error) { res.status(503).json({ error: error.message }); }
  });
  app.post(adminPath, (req, res) => {
    const links = req.body?.links;
    try { validateLinks(links); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    try { res.json(respond(store.save(links))); }
    catch { res.status(503).json({ error: "De leerlinks konden niet veilig worden opgeslagen of gepubliceerd" }); }
  });
  app.delete(adminPath, (req, res) => {
    try { res.json(respond(store.reset())); }
    catch (error) { res.status(503).json({ error: `Terugzetten mislukt: ${error.message}` }); }
  });
  // Publish what is in effect before accepting traffic.
  try { store.read(); }
  catch (error) { console.error("Leerlinks: " + error.message); }
}

module.exports = { ENV, FILENAME, LIMITS, validateLinks, linksFromEnv, validatePublic, createLearningLinksStore, registerLearningLinksRoutes };
