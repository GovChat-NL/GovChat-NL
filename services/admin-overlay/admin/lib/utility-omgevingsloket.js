"use strict";

// Omgevingsloket: omgevingsdocumenten opzoeken via de open API "Omgevingsinformatie ontsluiten" (v2) van het
// Digitaal Stelsel Omgevingswet (DSO-LV). Adressen worden met de PDOK Locatieserver omgezet naar een
// RD-coördinaat. De API-sleutel komt uitsluitend uit de omgeving en gaat nooit naar het model of het log.
// Zie docs/omgevingsloket.md.
const { ToolError, invalid, text } = require("./utility-common");
const { findAddress, INEXACT_NOTE } = require("./pdok-address");

const DEFAULT_API_BASE = "https://service.omgevingswet.overheid.nl";
const API_PATH = "/publiek/omgevingsinformatie/api/ontsluiten/v2";
const DEFAULT_GEOCODER_BASE = "https://api.pdok.nl/bzk/locatieserver/search/v3_1";
const CONTENT_CRS = "http://www.opengis.net/def/crs/EPSG/0/28992";
const VIEWER_URL = "https://omgevingswet.overheid.nl/regels-op-de-kaart";
const KEY_REQUEST_URL = "https://developer.omgevingswet.overheid.nl/formulieren/api-key-aanvragen-0/";
const SOURCE_NAME = "Omgevingsloket (DSO-LV), API Omgevingsinformatie ontsluiten v2";
const NOTICE = "Dit overzicht laat zien welke omgevingsdocumenten er zijn of op een locatie gelden. Het is geen juridisch advies en geen vergunningcheck. De regels zelf staan in het document; raadpleeg dat via de link of via Regels op de kaart.";
const LAYERS = Object.freeze({ gemeente: "GEMEENTE", provincie: "PROVINCIE", waterschap: "WATERSCHAP", rijk: "RIJK" });
const LAYER_ORDER = Object.freeze(["GEMEENTE", "WATERSCHAP", "PROVINCIE", "RIJK"]);
const ACTIONS = Object.freeze(["zoeken", "locatie", "document"]);
const PAGE_SIZE = 200;
const MAX_PAGES = 5;
const MAX_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_ENTRIES = 64;
// RD-coördinaten binnen Nederland (ruime begrenzing van het RD-stelsel).
const RD_BOUNDS = Object.freeze({ xMin: -7000, xMax: 300000, yMin: 289000, yMax: 629000 });

const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const string = (value) => typeof value === "string" && value.trim() ? value.trim() : "";
const date = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;

function baseUrl(raw, fallback, label) {
  const value = string(raw) || fallback;
  let url;
  try { url = new URL(value); } catch { throw new Error(`${label} is geen geldige URL`); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash) throw new Error(`${label} mag geen inloggegevens, query of fragment bevatten`);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new Error(`${label} moet https gebruiken`);
  return url.href.replace(/\/+$/, "");
}

// identificatie (/akn/nl/act/...) naar de vorm die de API in het pad verwacht; IMRO-nummers blijven zoals ze zijn.
function uriIdentification(id) {
  const value = text(id, "id", 300);
  if (/^NL\.IMRO\.[A-Za-z0-9._-]+$/.test(value)) return value;
  if (/^\/akn\/[A-Za-z0-9/_.@;:-]+$/.test(value)) return value.replace(/[^A-Za-z0-9]/g, "_");
  if (/^_akn_[A-Za-z0-9_]+$/.test(value)) return value;
  return invalid("id moet een identificatie uit een eerder resultaat zijn, zoals /akn/nl/act/pv31/2024/omgevingsverordening of NL.IMRO.0000.voorbeeld-vg01");
}

function safeLink(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

// De voorbeelden in de specificatie tonen sommige velden plat op het document en het schema onder een
// metadata-object. Beide vormen worden gelezen, zodat een kleine afwijking bij de bron geen fout geeft.
function summarize(doc) {
  if (!object(doc)) return null;
  const ow = object(doc.omgevingsdocumentMetadata) ? doc.omgevingsdocumentMetadata : {};
  const imro = object(doc.imroDocumentMetadata) ? doc.imroDocumentMetadata : {};
  const authority = object(doc.aangeleverdDoorEen) ? doc.aangeleverdDoorEen : {};
  const id = string(doc.identificatie);
  const title = string(doc.titel) || string(ow.officieleTitel) || string(doc.opschrift);
  if (!id || !title) return null;
  const legacy = id.startsWith("NL.IMRO.") || doc.imroDocumentMetadata !== undefined || doc.imroVersie !== undefined;
  const flag = (name) => doc[name] === true || ow[name] === true;
  let status;
  if (legacy) status = string(imro.planstatusInfo?.planstatus) || string(doc.status) || string(imro.regelStatus) || string(doc.statusRegel) || "onbekend";
  else status = flag("isOntwerp") ? "ontwerp" : flag("isToekomstig") ? "toekomstig" : "geldend";
  const result = {
    id, titel: title.slice(0, 300), soort: string(doc.type) || "onbekend",
    organisatie: string(authority.naam) || null, organisatie_code: string(authority.code).toLowerCase() || null,
    bestuurslaag: string(authority.bestuurslaag).toLowerCase() || null,
    regime: legacy ? "ruimtelijke plannen (oud recht, IMRO)" : "Omgevingswet",
    status, geldig_vanaf: date(doc.geldigVanaf), in_werking_vanaf: date(doc.inwerkingVanaf),
  };
  if (date(doc.geldigTot)) result.geldig_tot = date(doc.geldigTot);
  const link = safeLink(doc.publicatieUrl ?? ow.publicatieUrl);
  if (link) result.publicatie_url = link;
  return result;
}

function details(doc) {
  const summary = summarize(doc);
  if (!summary) throw new ToolError("SOURCE_INVALID_RESPONSE", "Het Omgevingsloket gaf een onverwacht antwoord", 502);
  const ow = object(doc.omgevingsdocumentMetadata) ? doc.omgevingsdocumentMetadata : {};
  const imro = object(doc.imroDocumentMetadata) ? doc.imroDocumentMetadata : {};
  const extra = { versie: Number.isSafeInteger(doc.versie) ? doc.versie : null };
  if (string(ow.officieleTitel)) extra.officiele_titel = string(ow.officieleTitel).slice(0, 500);
  if (string(ow.besluitCiteertitel)) extra.citeertitel_besluit = string(ow.besluitCiteertitel).slice(0, 300);
  if (date(ow.publicatiedatum)) extra.publicatiedatum = date(ow.publicatiedatum);
  if (date(ow.beginInzagetermijn) || date(ow.eindeInzagetermijn)) extra.inzagetermijn = { begin: date(ow.beginInzagetermijn), einde: date(ow.eindeInzagetermijn) };
  const related = (list) => (Array.isArray(list) ? list : []).map((item) => object(item) ? {
    id: string(item.identificatie) || string(item.expressionId) || null, titel: string(item.titel).slice(0, 300) || null,
    soort: string(item.type) || null } : null).filter((item) => item && (item.id || item.titel)).slice(0, 10);
  const drafts = related(ow.gerelateerdeOntwerpen);
  if (drafts.length) extra.ontwerpen = drafts;
  const versions = related(ow.gerelateerdeVersies ?? imro.gerelateerdeVersies);
  if (versions.length) extra.andere_versies = versions;
  const planstatus = imro.planstatusInfo;
  if (object(planstatus) && string(planstatus.planstatus)) extra.planstatus = { status: string(planstatus.planstatus), datum: date(planstatus.datum) };
  if (string(imro.statusDossier ?? doc.statusDossier)) extra.dossierstatus = string(imro.statusDossier ?? doc.statusDossier).slice(0, 200);
  if (date(imro.eindeRechtsgeldigheid)) extra.einde_rechtsgeldigheid = date(imro.eindeRechtsgeldigheid);
  return { ...summary, ...extra };
}

function limitOf(body, settings) {
  const maximum = settings.max_results;
  if (body.limiet === undefined) return maximum;
  if (!Number.isInteger(body.limiet) || body.limiet < 1 || body.limiet > 50) invalid("limiet moet een geheel getal van 1 tot 50 zijn");
  return Math.min(body.limiet, maximum);
}

function layerOf(body) {
  if (body.bestuurslaag === undefined) return undefined;
  const layer = LAYERS[String(body.bestuurslaag).trim().toLowerCase()];
  if (!layer) invalid("bestuurslaag moet gemeente, provincie, waterschap of rijk zijn");
  return layer;
}

function createOmgevingsloketService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const apiKey = string(env.OMGEVINGSLOKET_API_KEY);
  let apiBase = null;
  let geocoderBase = null;
  let configurationError = null;
  try {
    apiBase = baseUrl(env.OMGEVINGSLOKET_API_BASE_URL, DEFAULT_API_BASE, "OMGEVINGSLOKET_API_BASE_URL");
    geocoderBase = baseUrl(env.OMGEVINGSLOKET_GEOCODER_URL, DEFAULT_GEOCODER_BASE, "OMGEVINGSLOKET_GEOCODER_URL");
  } catch (error) { configurationError = error.message; }
  const cache = new Map();
  let lastCheck = null;

  async function request(url, { method = "GET", headers = {}, body, label }) {
    const key = `${method} ${url} ${body || ""}`;
    const cached = cache.get(key);
    if (cached && now() - cached.at < CACHE_TTL_MS) return { data: cached.data, fetched_at: cached.fetched_at, cache_hit: true };
    cache.delete(key);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      // Geen redirects volgen: de sleutel mag alleen naar de ingestelde bron.
      const response = await fetchImpl(url, { method, headers: { Accept: "application/json", ...headers }, body, redirect: "manual", signal: controller.signal });
      if (!response.ok) {
        await response.body?.cancel?.();
        const status = response.status;
        if (status === 401 || status === 403) throw new ToolError("SOURCE_KEY_REJECTED", `${label} weigerde de API-sleutel (HTTP ${status}). Laat een beheerder de sleutel controleren.`, 502);
        if (status === 404) throw new ToolError("NOT_FOUND", `${label} kent dit document of deze locatie niet`, 404);
        if (status === 429) throw new ToolError("SOURCE_RATE_LIMITED", `${label} vraagt om later opnieuw te proberen (te veel verzoeken)`, 502);
        if (status === 400 || status === 422) throw new ToolError("SOURCE_REJECTED_REQUEST", `${label} kon dit verzoek niet verwerken (HTTP ${status}). Pas de zoekopdracht aan.`, 502);
        throw new ToolError("SOURCE_HTTP_ERROR", `${label} gaf HTTP ${status}`, 502);
      }
      const raw = Buffer.from(await response.arrayBuffer());
      if (raw.byteLength > MAX_BYTES) throw new ToolError("SOURCE_TOO_LARGE", `${label} gaf een te groot antwoord`, 502);
      let data;
      try { data = JSON.parse(raw.toString("utf8")); } catch { throw new ToolError("SOURCE_INVALID_RESPONSE", `${label} gaf geen geldige JSON`, 502); }
      const fetchedAt = new Date(now()).toISOString();
      while (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value);
      cache.set(key, { at: now(), data, fetched_at: fetchedAt });
      return { data, fetched_at: fetchedAt, cache_hit: false };
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError(controller.signal.aborted ? "SOURCE_TIMEOUT" : "SOURCE_UNAVAILABLE", controller.signal.aborted ? `${label} reageerde niet op tijd` : `${label} is niet bereikbaar`, 502);
    } finally { clearTimeout(timer); }
  }

  function requireConfigured() {
    if (configurationError) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met het Omgevingsloket is niet goed ingesteld. Meld dit aan een beheerder.", 503);
    if (!apiKey) throw new ToolError("SOURCE_NOT_CONFIGURED", "Er is nog geen API-sleutel voor het Omgevingsloket ingesteld. Meld dit aan een beheerder; de tool kan nu niets opzoeken.", 503);
  }

  function api(path, { method = "GET", query = {}, body, crs = false }) {
    const url = new URL(apiBase + API_PATH + path);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    const headers = { "x-api-key": apiKey };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (crs) headers["Content-Crs"] = CONTENT_CRS;
    return request(url.href, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), label: "Het Omgevingsloket" });
  }

  // Haalt pagina's op tot de limiet is bereikt of de bron geen pagina's meer heeft. `keep` filtert lokaal.
  async function search(body, { limit, keep = () => true, crs = false, scanAll = false }) {
    const documents = [];
    const types = new Map();
    let total = null;
    let scanned = 0;
    let pages = 0;
    let fetchedAt = null;
    let exhausted = false;
    const size = scanAll ? PAGE_SIZE : Math.min(PAGE_SIZE, Math.max(limit, 20));
    for (let page = 0; page < (scanAll ? MAX_PAGES : 1); page++) {
      const result = await api("/documenten/_zoek", { method: "POST", query: { page, size }, body, crs });
      fetchedAt ||= result.fetched_at;
      pages++;
      const list = result.data?._embedded?.documenten;
      if (!object(result.data) || (list !== undefined && !Array.isArray(list))) throw new ToolError("SOURCE_INVALID_RESPONSE", "Het Omgevingsloket gaf een onverwacht antwoord", 502);
      const info = object(result.data.page) ? result.data.page : {};
      if (Number.isSafeInteger(info.totalElements)) total = info.totalElements;
      for (const raw of list || []) {
        scanned++;
        const item = summarize(raw);
        if (!item || !keep(item)) continue;
        types.set(item.soort, (types.get(item.soort) || 0) + 1);
        documents.push(item);
      }
      const totalPages = Number.isSafeInteger(info.totalPages) ? info.totalPages : null;
      if (!(list || []).length || (totalPages !== null ? page + 1 >= totalPages : (list || []).length < size)) { exhausted = true; break; }
    }
    return { documents, types: Object.fromEntries([...types].sort((a, b) => b[1] - a[1])), total, scanned, pages, exhausted, fetched_at: fetchedAt };
  }

  function envelope(extra, fetchedAt) {
    return { ok: true, tool: "omgevingsloket", ...extra, notice: NOTICE,
      bron: { naam: SOURCE_NAME, licentie: "CC BY 4.0", regels_op_de_kaart: VIEWER_URL }, fetched_at: fetchedAt };
  }

  function filters(body, settings) {
    const layer = layerOf(body);
    const kind = body.soort === undefined ? "" : text(body.soort, "soort", 80).toLocaleLowerCase("nl");
    let organisation = body.organisatie === undefined ? "" : text(body.organisatie, "organisatie", 120).toLocaleLowerCase("nl");
    if (organisation === "eigen") {
      if (!settings.default_authority) invalid("Er is geen eigen organisatie ingesteld. Noem de organisatie bij naam, bijvoorbeeld \"provincie Limburg\".");
      organisation = settings.default_authority;
    }
    const keep = (item) => (settings.include_legacy_plans || item.regime === "Omgevingswet")
      && (!kind || item.soort.toLocaleLowerCase("nl") === kind)
      && (!organisation || item.organisatie_code === organisation || (item.organisatie || "").toLocaleLowerCase("nl").includes(organisation));
    return { layer, kind, organisation, keep, local: Boolean(kind || organisation) || !settings.include_legacy_plans };
  }

  async function zoeken(body, settings) {
    const term = body.zoekterm === undefined ? "" : text(body.zoekterm, "zoekterm", 200);
    const { layer, kind, organisation, keep, local } = filters(body, settings);
    if (!term && !layer && !kind && !organisation) invalid("Geef minstens een zoekterm, bestuurslaag, soort of organisatie");
    if (!term && !layer) invalid("Zoeken op alleen soort of organisatie is te breed. Voeg een zoekterm of een bestuurslaag toe.");
    const limit = limitOf(body, settings);
    const payload = {};
    if (term) payload._find = term;
    if (layer) payload.bestuurslaag = layer;
    const found = await search(payload, { limit, keep, scanAll: local });
    const complete = found.exhausted || (!local && found.total !== null && found.total <= found.scanned);
    return envelope({ action: "zoeken", zoekopdracht: { zoekterm: term || null, bestuurslaag: layer?.toLowerCase() || null, soort: kind || null, organisatie: organisation || null },
      aantal: Math.min(found.documents.length, limit), documenten: found.documents.slice(0, limit),
      meer_beschikbaar: found.documents.length > limit || !complete,
      totaal_bij_bron: found.total, gevonden_soorten: found.types,
      ...(found.documents.length ? {} : { hint: "Geen documenten gevonden. De bron zoekt in de titel en de identificatie; probeer een korter of ander woord uit de titel, of laat soort of organisatie weg." }) }, found.fetched_at);
  }

  async function geocode(address) {
    // Alleen letters, cijfers en gewone leestekens: tekens uit de zoektaal van de bron gaan er niet heen.
    const query = address.replace(/[^\p{L}\p{N}\s,.'-]/gu, " ").replace(/\s+/g, " ").trim();
    if (!query) invalid("Geef een adres met straat, huisnummer en plaats, of een postcode");
    const search = async (extra) => {
      const url = new URL(geocoderBase + "/free");
      url.searchParams.set("q", query);
      url.searchParams.set("rows", "10");
      url.searchParams.set("fl", "weergavenaam,type,centroide_rd,gemeentenaam,provincienaam");
      // Een gerichte tweede vraag: alleen adressen met precies dit huisnummer.
      url.searchParams.append("fq", extra ? "type:adres" : "type:(adres OR postcode OR weg OR woonplaats OR perceel)");
      if (extra) url.searchParams.append("fq", `huisnummer:${extra.huisnummer}`);
      const docs = (await request(url.href, { label: "De PDOK Locatieserver" })).data?.response?.docs;
      return Array.isArray(docs) ? docs.filter(object) : [];
    };
    // De bron zet niet altijd het gevraagde huisnummer bovenaan; kies het adres dat precies past.
    const { hit, exact } = await findAddress(query, search);
    if (!object(hit)) throw new ToolError("LOCATION_NOT_FOUND", "Dit adres of deze plaats is niet gevonden. Vraag om een vollediger adres (straat, huisnummer en plaats) of een postcode.", 404);
    const match = /^POINT\((-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\)$/.exec(string(hit.centroide_rd));
    if (!match) throw new ToolError("SOURCE_INVALID_RESPONSE", "De PDOK Locatieserver gaf geen bruikbare coördinaat", 502);
    return { x: Number(match[1]), y: Number(match[2]), weergavenaam: string(hit.weergavenaam).slice(0, 200), soort: string(hit.type),
      gemeente: string(hit.gemeentenaam) || null, provincie: string(hit.provincienaam) || null, ...(exact === false ? { huisnummer_gevonden: false } : {}) };
  }

  async function locatie(body, settings) {
    let place;
    if (body.adres !== undefined) {
      if (body.x !== undefined || body.y !== undefined) invalid("Geef een adres of RD-coördinaten, niet allebei");
      if (!settings.address_lookup) throw new ToolError("ADDRESS_LOOKUP_DISABLED", "Zoeken op adres is door de beheerder uitgezet. Vraag de gebruiker om RD-coördinaten (x en y) of zoek op naam met de actie zoeken.", 403);
      place = await geocode(text(body.adres, "adres", 200));
    } else {
      if (typeof body.x !== "number" || typeof body.y !== "number" || !Number.isFinite(body.x) || !Number.isFinite(body.y)) invalid("Geef een adres, of x en y als RD-coördinaten (getallen)");
      place = { x: body.x, y: body.y, weergavenaam: null, soort: "coordinaat", gemeente: null, provincie: null };
    }
    // De bron accepteert hooguit drie decimalen (millimeters).
    const x = Math.round(place.x * 1000) / 1000;
    const y = Math.round(place.y * 1000) / 1000;
    if (x < RD_BOUNDS.xMin || x > RD_BOUNDS.xMax || y < RD_BOUNDS.yMin || y > RD_BOUNDS.yMax) invalid("De coördinaten liggen buiten Nederland. Gebruik RD-coördinaten (EPSG:28992), bijvoorbeeld x 176000 en y 318000.");
    const { layer, kind, organisation, keep } = filters(body, settings);
    const limit = limitOf(body, settings);
    const payload = { geometrie: { type: "Point", coordinates: [x, y] } };
    if (layer) payload.bestuurslaag = layer;
    const found = await search(payload, { limit, keep, crs: true, scanAll: true });
    const rank = (item) => (item.regime === "Omgevingswet" ? 0 : 10) + (LAYER_ORDER.indexOf((item.bestuurslaag || "").toUpperCase()) + 1 || 9);
    const sorted = found.documents.map((item, index) => ({ item, index })).sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index).map((entry) => entry.item);
    const perLayer = {};
    for (const item of found.documents) perLayer[item.bestuurslaag || "onbekend"] = (perLayer[item.bestuurslaag || "onbekend"] || 0) + 1;
    const precise = ["adres", "perceel", "coordinaat"].includes(place.soort);
    return envelope({ action: "locatie",
      locatie: { gevonden_als: place.weergavenaam, soort: place.soort, gemeente: place.gemeente, provincie: place.provincie, rd: { x, y },
        ...(place.huisnummer_gevonden === false ? { let_op: INEXACT_NOTE } : precise ? {} : { let_op: "Dit is geen exact adres. Er is gezocht op één punt in het midden van deze straat, postcode of plaats; op andere plekken kunnen andere documenten gelden." }) },
      zoekopdracht: { bestuurslaag: layer?.toLowerCase() || null, soort: kind || null, organisatie: organisation || null },
      aantal: Math.min(sorted.length, limit), documenten: sorted.slice(0, limit),
      meer_beschikbaar: sorted.length > limit || !found.exhausted, aantal_per_bestuurslaag: perLayer, gevonden_soorten: found.types }, found.fetched_at);
  }

  async function document(body) {
    const id = uriIdentification(body.id);
    const result = await api(`/documenten/${encodeURIComponent(id)}`, {});
    return envelope({ action: "document", document: details(result.data) }, result.fetched_at);
  }

  async function run(body, settings) {
    const action = body.action;
    if (!ACTIONS.includes(action)) invalid(`action moet een van deze zijn: ${ACTIONS.join(", ")}`);
    requireConfigured();
    if (action === "zoeken") return zoeken(body, settings);
    if (action === "locatie") return locatie(body, settings);
    return document(body);
  }

  function status() {
    let host = null;
    try { host = new URL(apiBase).host; } catch { /* configuratiefout staat hieronder */ }
    return { key_configured: Boolean(apiKey), api_host: host, configuration_error: configurationError, key_request_url: KEY_REQUEST_URL, last_check: lastCheck };
  }

  // Kleinste zinvolle verzoek aan de bron, zodat een beheerder de sleutel en de verbinding kan controleren.
  async function test() {
    const at = new Date(now()).toISOString();
    try {
      requireConfigured();
      cache.clear();
      const result = await api("/documenten/_zoek", { method: "POST", query: { page: 0, size: 1 }, body: { _find: "omgevingsvisie", bestuurslaag: "PROVINCIE" } });
      if (!object(result.data)) throw new ToolError("SOURCE_INVALID_RESPONSE", "Het Omgevingsloket gaf een onverwacht antwoord", 502);
      lastCheck = { ok: true, at, message: "De verbinding werkt en de sleutel is geaccepteerd." };
    } catch (error) {
      lastCheck = { ok: false, at, code: error.code || "INTERNAL_ERROR", message: error instanceof ToolError ? error.message : "De controle is mislukt." };
    }
    return lastCheck;
  }

  return { run, status, test };
}

async function omgevingsloketTool(body, config, service) {
  if (!service) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met het Omgevingsloket is niet beschikbaar", 503);
  return service.run(body, config.omgevingsloket);
}

module.exports = { createOmgevingsloketService, omgevingsloketTool, uriIdentification, summarize, ACTIONS, CONTENT_CRS, NOTICE, KEY_REQUEST_URL };
