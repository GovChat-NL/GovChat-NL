"use strict";

// Functionaliteiten: losse pakketten bovenop de kern (zie docs/functionaliteiten.md).
//
// Elke functionaliteit heeft een eigen map in functionaliteiten/ met een
// functionaliteit.json. Die zegt welke workflows, apps en Compose-profielen bij
// de functionaliteit horen. Eén schakelaar bepaalt welke aan staan:
//   GOVCHAT_FUNCTIONALITEITEN in .env ('alle', leeg, of een kommalijst)
//   en daarboven een opgeslagen keuze in GovChat Admin.
// Staat een functionaliteit uit, dan worden haar workflows niet gepubliceerd en
// biedt de orkestrator haar tools niet aan (n8n-bootstrap), en verdwijnt haar
// app uit het app-menu (GovChat Admin). Containers volgen COMPOSE_PROFILES.
//
// Dit bestand wordt ook door n8n-bootstrap geladen; het gebruikt alleen de
// standaardbibliotheek van Node.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ID = /^[a-z][a-z0-9-]{1,39}$/;
const WORKFLOW_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const API_PATH = /^\/api\/(?:internal\/)?[a-z0-9][a-z0-9-]*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const ORCHESTRATOR_ID = "govchat-orchestrator-litellm";
const ALLE = "alle";
const MANIFEST = "functionaliteit.json";
// Versie van de afspraken over functionaliteit.json. Een manifest met een andere
// versie wordt geweigerd, zodat een oudere kern geen nieuwer pakket half begrijpt.
const CONTRACT = 1;
const RANGE_PART = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/;

/** Klopt versie met een bereik als ">=1.0.0 <2.0.0"? Alleen deze eenvoudige vorm. */
function satisfies(version, range) {
  const parse = (value) => value.split(".").map(Number);
  const compare = (a, b) => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  return range.trim().split(/\s+/).every((part) => {
    const match = RANGE_PART.exec(part);
    if (!match) return false;
    const diff = compare(parse(version), parse(match[2]));
    return { ">=": diff >= 0, "<=": diff <= 0, ">": diff > 0, "<": diff < 0, "=": diff === 0 }[match[1] || "="];
  });
}

function validRange(value) {
  return typeof value === "string" && value.trim() !== "" && value.trim().split(/\s+/).every((part) => RANGE_PART.test(part));
}

function stringList(value, field, pattern) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !pattern.test(item))) {
    throw new Error(`${field} moet een lijst met geldige namen zijn`);
  }
  return [...new Set(value)];
}

/** Controleert één manifest en geeft een genormaliseerde kopie. */
function validateManifest(raw, where = MANIFEST) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${where}: geen object`);
  if (!ID.test(raw.id || "")) throw new Error(`${where}: id ontbreekt of is ongeldig`);
  for (const field of ["naam", "beschrijving"]) {
    if (typeof raw[field] !== "string" || !raw[field].trim()) throw new Error(`${where}: ${field} ontbreekt`);
  }
  if (raw.contract !== CONTRACT) throw new Error(`${where}: contract moet ${CONTRACT} zijn`);
  if (!SEMVER.test(raw.versie || "")) throw new Error(`${where}: versie moet MAJOR.MINOR.PATCH zijn`);
  if (typeof raw.kern !== "string" || !raw.kern.trim()) throw new Error(`${where}: kern (werkt met welke versies) ontbreekt`);
  if (raw.standaard !== "uit") throw new Error(`${where}: standaard moet "uit" zijn`);
  const workflows = stringList(raw.workflows, `${where}: workflows`, WORKFLOW_ID);
  if (workflows.includes(ORCHESTRATOR_ID)) throw new Error(`${where}: de orkestrator is geen functionaliteit`);
  const vereist = raw.vereist === undefined ? {} : raw.vereist;
  if (!vereist || typeof vereist !== "object" || Array.isArray(vereist)
    || Object.entries(vereist).some(([id, range]) => !ID.test(id) || id === raw.id || !validRange(range))) {
    throw new Error(`${where}: vereist moet een object zijn met andere functionaliteiten en een versiebereik, zoals {"versimpelaar": ">=1.0.0 <2.0.0"}`);
  }
  return {
    id: raw.id,
    naam: raw.naam.trim(),
    beschrijving: raw.beschrijving.trim(),
    versie: raw.versie,
    kern: raw.kern.trim(),
    contract: CONTRACT,
    standaard: "uit",
    vereist: { ...vereist },
    workflows,
    apps: stringList(raw.apps, `${where}: apps`, ID),
    profielen: stringList(raw.profielen, `${where}: profielen`, ID),
    api: stringList(raw.api, `${where}: api`, API_PATH),
    data: raw.data && typeof raw.data === "object" && !Array.isArray(raw.data) ? raw.data : {},
  };
}

/** Leest alle manifests uit een map; een ontbrekende map betekent: geen functionaliteiten. */
function loadManifests(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const manifests = [];
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(dir, entry.name, MANIFEST);
    if (!fs.existsSync(file)) continue;
    const manifest = validateManifest(JSON.parse(fs.readFileSync(file, "utf8")), `${entry.name}/${MANIFEST}`);
    if (manifest.id !== entry.name) throw new Error(`${entry.name}/${MANIFEST}: id moet gelijk zijn aan de mapnaam`);
    manifests.push(manifest);
  }
  checkDependencies(manifests);
  return manifests;
}

/** Elke vereiste functionaliteit bestaat, heeft een passende versie, en er is geen kring. */
function checkDependencies(manifests) {
  const byId = new Map(manifests.map((item) => [item.id, item]));
  for (const item of manifests) {
    for (const [id, range] of Object.entries(item.vereist)) {
      const other = byId.get(id);
      if (!other) throw new Error(`${item.id}: vereist ${id}, maar die functionaliteit bestaat niet`);
      if (!satisfies(other.versie, range)) throw new Error(`${item.id}: vereist ${id} ${range}, maar die heeft versie ${other.versie}`);
    }
  }
  const visiting = new Set();
  const done = new Set();
  const visit = (id, trail) => {
    if (done.has(id)) return;
    if (visiting.has(id)) throw new Error(`Functionaliteiten vereisen elkaar in een kring: ${[...trail, id].join(" -> ")}`);
    visiting.add(id);
    for (const next of Object.keys(byId.get(id).vereist)) visit(next, [...trail, id]);
    visiting.delete(id);
    done.add(id);
  };
  for (const item of manifests) visit(item.id, []);
}

/**
 * Leest de keuze. Niet gezet of 'alle': alles aan (zo blijft een bestaande
 * installatie gelijk). Leeg: alles uit. Anders een kommalijst met id's.
 */
function parseSelection(value, manifests, field = "GOVCHAT_FUNCTIONALITEITEN") {
  const known = manifests.map((item) => item.id);
  if (value === undefined || value === null) return known;
  if (Array.isArray(value)) {
    if (value.some((item) => typeof item !== "string")) throw new Error(`${field} moet een lijst met namen zijn`);
  }
  const raw = Array.isArray(value) ? value : String(value).split(/[\s,]+/);
  const ids = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
  if (ids.length === 1 && ids[0] === ALLE) return known;
  for (const id of ids) {
    if (!known.includes(id)) throw new Error(`${field} noemt een onbekende functionaliteit: ${id.slice(0, 40)}`);
  }
  const chosen = known.filter((id) => ids.includes(id));
  for (const id of chosen) {
    const missing = Object.keys(manifests.find((item) => item.id === id).vereist || {}).filter((other) => !chosen.includes(other));
    if (missing.length) throw new Error(`${field}: ${id} kan alleen aan als ook ${missing.join(", ")} aan staat`);
  }
  return chosen;
}

/** Workflows van functionaliteiten die uit staan, behalve als een functionaliteit die aan staat ze ook gebruikt. */
function disabledWorkflows(manifests, enabled) {
  const on = new Set(enabled);
  const keep = new Set(manifests.filter((item) => on.has(item.id)).flatMap((item) => item.workflows));
  return [...new Set(manifests.filter((item) => !on.has(item.id)).flatMap((item) => item.workflows))].filter((id) => !keep.has(id));
}

/** Apps van functionaliteiten die uit staan. */
function hiddenApps(manifests, enabled) {
  const on = new Set(enabled);
  const keep = new Set(manifests.filter((item) => on.has(item.id)).flatMap((item) => item.apps));
  return [...new Set(manifests.filter((item) => !on.has(item.id)).flatMap((item) => item.apps))].filter((id) => !keep.has(id));
}

/** Haalt de apps van uitgezette functionaliteiten uit een apps.json-configuratie. */
function filterApps(config, manifests, enabled) {
  if (!config || !Array.isArray(config.apps)) return config;
  const hidden = new Set(hiddenApps(manifests, enabled));
  if (!hidden.size) return config;
  return { ...config, apps: config.apps.filter((app) => !(app && hidden.has(app.id))) };
}

/** API-paden van functionaliteiten die uit staan; GovChat Admin weigert die met 404. */
function blockedApiPaths(manifests, enabled) {
  const on = new Set(enabled);
  const keep = new Set(manifests.filter((item) => on.has(item.id)).flatMap((item) => item.api));
  return [...new Set(manifests.filter((item) => !on.has(item.id)).flatMap((item) => item.api))].filter((p) => !keep.has(p));
}

/**
 * Express-middleware: een verzoek aan de API van een uitgezette functionaliteit
 * krijgt 404. Bij een onleesbare opgeslagen keuze geldt alles als uit, zodat er
 * niets onbedoeld aan gaat.
 */
function blockDisabledApi(store) {
  return (req, res, next) => {
    if (!store.manifests.length) return next();
    const state = store.current();
    const blocked = state ? blockedApiPaths(store.manifests, state.aan) : store.manifests.flatMap((item) => item.api);
    const hit = blocked.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`));
    if (!hit) return next();
    res.set("Cache-Control", "no-store");
    return res.status(404).json({ error: "Deze functionaliteit staat uit" });
  };
}

/** Compose-profielen die de functionaliteiten die aan staan nodig hebben. */
function requiredProfiles(manifests, enabled) {
  const on = new Set(enabled);
  return [...new Set(manifests.filter((item) => on.has(item.id)).flatMap((item) => item.profielen))].sort();
}

function createFunctionaliteitenStore({ dataDir, manifests, env = process.env }) {
  const directory = path.resolve(dataDir, "private");
  const filename = path.join(directory, "functionaliteiten.json");
  function rejectSymlinks() {
    for (const target of [directory, filename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error("Opslag mag geen symlink zijn"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  function environment() { return parseSelection(env.GOVCHAT_FUNCTIONALITEITEN, manifests); }
  function describe(enabled, source) {
    return {
      aan: enabled,
      source,
      environment: environment(),
      uitgezetteWorkflows: disabledWorkflows(manifests, enabled),
      verborgenApps: hiddenApps(manifests, enabled),
      profielen: requiredProfiles(manifests, enabled),
    };
  }
  function read() {
    rejectSymlinks();
    let raw;
    try { raw = fs.readFileSync(filename, "utf8"); }
    catch (error) {
      if (error.code === "ENOENT") return describe(environment(), "environment");
      throw new Error("Opgeslagen keuze onleesbaar");
    }
    let stored;
    try { stored = JSON.parse(raw); } catch { stored = null; }
    if (!stored || stored.version !== 1 || Object.keys(stored).sort().join() !== "aan,version" || !Array.isArray(stored.aan)) {
      throw new Error("Opgeslagen keuze ongeldig; herstel of reset vereist");
    }
    // Een functionaliteit die niet meer bestaat, valt stil weg; een nieuwe staat uit tot iemand hem aanzet.
    const known = new Set(manifests.map((item) => item.id));
    return describe(parseSelection(stored.aan.filter((id) => known.has(id)), manifests, "Opgeslagen keuze"), "admin");
  }
  function current() {
    try { return read(); } catch { return null; }
  }
  function save(aan) {
    const valid = parseSelection(aan, manifests, "Keuze");
    rejectSymlinks();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    const temporary = path.join(directory, `.functionaliteiten-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, aan: valid }), { encoding: "utf8", mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
    return read();
  }
  function reset() {
    rejectSymlinks();
    fs.rmSync(filename, { force: true });
    return read();
  }
  return { read, current, save, reset, filename, manifests };
}

function registerFunctionaliteitenRoutes(app, { store, isAuthenticated, token, extractToken, rateLimit, requireAdminPage, sendView, onChange = () => {}, audit = () => {} }) {
  if (requireAdminPage && sendView) app.get("/functionaliteiten", requireAdminPage, (req, res) => sendView(res, "functionaliteiten.html", {}));
  const adminPath = "/api/functionaliteiten";
  const runtimePath = "/api/internal/functionaliteiten";
  function noStore(req, res, next) { res.set("Cache-Control", "no-store"); next(); }
  function adminAuth(req, res, next) {
    if (!isAuthenticated(req)) return res.status(401).json({ error: "Beheerderssessie vereist" });
    if (req.method !== "GET") {
      const origin = req.get("origin");
      const site = req.get("sec-fetch-site");
      let allowed = !origin;
      if (origin) {
        try { const parsed = new URL(origin); allowed = ["http:", "https:"].includes(parsed.protocol) && parsed.host === req.get("host"); }
        catch { allowed = false; }
      }
      if (!allowed || (site && !["same-origin", "none"].includes(site))) return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
      if (req.method === "POST" && !req.is("application/json")) return res.status(415).json({ error: "JSON vereist" });
    }
    next();
  }
  function runtimeAuth(req, res, next) {
    if (!token) return res.status(503).json({ error: "Interne authenticatie is niet geconfigureerd" });
    const supplied = Buffer.from(String(extractToken(req) || ""));
    const expected = Buffer.from(token);
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return res.status(401).json({ error: "Ongeldig intern token" });
    next();
  }
  const middleware = [noStore];
  if (rateLimit) {
    middleware.unshift(rateLimit({ standardHeaders: "draft-7", legacyHeaders: false, validate: { xForwardedForHeader: false },
      windowMs: 60_000, limit: 60, message: { error: "Te veel verzoeken; probeer het zo opnieuw" } }));
  }
  app.use(adminPath, ...middleware, adminAuth);
  app.use(runtimePath, ...middleware, runtimeAuth);
  const failure = (res) => res.status(503).json({ error: "Keuze ongeldig of onleesbaar; herstel of reset vereist" });
  const list = () => store.manifests.map(({ id, naam, beschrijving, versie, kern, workflows, apps, profielen, api, data }) =>
    ({ id, naam, beschrijving, versie, kern, workflows, apps, profielen, api, data }));
  app.get(adminPath, (req, res) => {
    try { res.json({ ...store.read(), functionaliteiten: list() }); } catch { failure(res); }
  });
  app.get(runtimePath, (req, res) => {
    try {
      const { aan, source, uitgezetteWorkflows } = store.read();
      res.json({ aan, source, uitgezetteWorkflows });
    } catch { failure(res); }
  });
  app.post(adminPath, (req, res) => {
    const aan = req.body && req.body.aan;
    if (!Array.isArray(aan)) return res.status(400).json({ error: "aan moet een lijst zijn" });
    try { parseSelection(aan, store.manifests, "Keuze"); } catch (error) { return res.status(400).json({ error: error.message }); }
    let result;
    try { result = store.save(aan); } catch { return res.status(503).json({ error: "Keuze kon niet veilig worden opgeslagen" }); }
    audit(req, "functionaliteiten.save", { aan: result.aan });
    onChange(result);
    res.json({ ...result, functionaliteiten: list() });
  });
  app.delete(adminPath, (req, res) => {
    let result;
    try { result = store.reset(); } catch { return failure(res); }
    audit(req, "functionaliteiten.reset", {});
    onChange(result);
    res.json({ ...result, functionaliteiten: list() });
  });
}

module.exports = {
  CONTRACT,
  satisfies,
  ALLE, MANIFEST, blockDisabledApi, blockedApiPaths, createFunctionaliteitenStore, disabledWorkflows, filterApps, hiddenApps, loadManifests,
  parseSelection, registerFunctionaliteitenRoutes, requiredProfiles, validateManifest,
};
