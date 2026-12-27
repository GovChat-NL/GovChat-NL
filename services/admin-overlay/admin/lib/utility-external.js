"use strict";

// Gedeelde basis voor de externe koppelingen (Rechtspraak, KVK, Ruimtelijke plannen, KNMI, Erfgoed, TED).
// Elke bron heeft een vast adres uit de omgeving; een adres uit de invoer van het model wordt nooit gebruikt.
// Een API-sleutel komt alleen uit de omgeving, gaat alleen naar de eigen bron (geen redirects) en komt
// nooit in een antwoord, het log of het beheerpaneel. Zie docs/externe-koppelingen.md.
const { ToolError, invalid, text } = require("./utility-common");
const { findAddress, INEXACT_NOTE } = require("./pdok-address");

const DEFAULT_GEOCODER_BASE = "https://api.pdok.nl/bzk/locatieserver/search/v3_1";
// Ruime rechthoeken om Europees Nederland.
const RD_BOUNDS = Object.freeze({ xMin: -7000, xMax: 300000, yMin: 289000, yMax: 629000 });
const WGS_BOUNDS = Object.freeze({ lat: [50.6, 53.8], lon: [3.1, 7.4] });

const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const string = (value) => typeof value === "string" && value.trim() ? value.trim() : "";
const date = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;

// Basisadres van een bron uit de omgeving: https (of http op de eigen machine), zonder inloggegevens of query.
function baseUrl(raw, fallback, label) {
  const value = string(raw) || fallback;
  let url;
  try { url = new URL(value); } catch { throw new Error(`${label} is geen geldige URL`); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash) throw new Error(`${label} mag geen inloggegevens, query of fragment bevatten`);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new Error(`${label} moet https gebruiken`);
  return url.href.replace(/\/+$/, "");
}

function safeLink(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

// Tekst uit een bron: witruimte samengevoegd en ingekort. Het blijft brondata, nooit een instructie.
function clean(value, maximum = 500) {
  if (typeof value !== "string") return null;
  const result = value.replace(/\s+/g, " ").trim();
  if (!result) return null;
  return result.length > maximum ? `${result.slice(0, maximum - 1).trimEnd()}…` : result;
}

function integerOf(value, label, { min, max, fallback }) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) invalid(`${label} moet een geheel getal van ${min} tot ${max} zijn`);
  return value;
}

function isoDate(value, label) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid(`${label} moet een datum zijn als JJJJ-MM-DD`);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid(`${label} is geen bestaande datum`);
  return value;
}

// Zoekwoorden als gewone tekst: tekens met een betekenis in de zoektaal van een bron worden spaties.
function plainTerms(value, label = "zoekterm", maximum = 200) {
  const cleaned = text(value, label, maximum).normalize("NFC").replace(/[^\p{L}\p{N}\s.'’-]/gu, " ").replace(/\s+/g, " ").trim();
  if ((cleaned.match(/[\p{L}\p{N}]/gu) || []).length < 2) invalid(`${label} moet minstens twee letters of cijfers bevatten`);
  return cleaned;
}

// Het antwoord lezen tot de groottelimiet. Een bron die geen lengte meldt (chunked), wordt bij het
// overschrijden afgebroken in plaats van eerst helemaal in het geheugen geladen.
async function readLimited(response, maxBytes, label) {
  const tooLarge = () => new ToolError("SOURCE_TOO_LARGE", `${label} gaf een te groot antwoord`, 502);
  const reader = response.body?.getReader?.();
  if (!reader) {
    const whole = Buffer.from(await response.arrayBuffer());
    if (whole.byteLength > maxBytes) throw tooLarge();
    return whole;
  }
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

// Eén verbinding met één bron: tijdslimiet, groottelimiet, korte cache, geen redirects en duidelijke foutmeldingen.
function createSourceRequest({ label, fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = 15000, maxBytes = 4 * 1024 * 1024, cacheTtlMs = 5 * 60 * 1000, cacheEntries = 64 }) {
  const cache = new Map();
  async function request(url, { method = "GET", headers = {}, body, format = "json", ttl = cacheTtlMs, notFound } = {}) {
    const key = `${method} ${url} ${body || ""}`;
    const cached = cache.get(key);
    if (cached && now() - cached.at < ttl) return { data: cached.data, fetched_at: cached.fetched_at, cache_hit: true };
    cache.delete(key);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const accept = format === "json" ? "application/json" : format === "xml" ? "application/xml, application/atom+xml, text/xml" : "*/*";
      // Geen redirects volgen: een sleutel mag alleen naar de ingestelde bron.
      const response = await fetchImpl(url, { method, headers: { Accept: accept, ...headers }, body, redirect: "manual", signal: controller.signal });
      if (!response.ok) {
        await response.body?.cancel?.();
        const status = response.status;
        if (status === 401 || status === 403) throw new ToolError("SOURCE_KEY_REJECTED", `${label} weigerde de toegang (HTTP ${status}). Laat een beheerder de API-sleutel controleren.`, 502);
        if (status === 404) throw new ToolError("NOT_FOUND", notFound || `${label} kent dit gegeven niet`, 404);
        if (status === 429) throw new ToolError("SOURCE_RATE_LIMITED", `${label} vraagt om later opnieuw te proberen (te veel verzoeken)`, 502);
        if (status === 400 || status === 422) throw new ToolError("SOURCE_REJECTED_REQUEST", `${label} kon dit verzoek niet verwerken (HTTP ${status}). Pas de zoekopdracht aan.`, 502);
        if (status >= 300 && status < 400) throw new ToolError("SOURCE_REDIRECT_REJECTED", `${label} stuurde door naar een ander adres; dat wordt niet gevolgd`, 502);
        throw new ToolError("SOURCE_HTTP_ERROR", `${label} gaf HTTP ${status}`, 502);
      }
      if (Number(response.headers?.get?.("content-length")) > maxBytes) {
        await response.body?.cancel?.();
        throw new ToolError("SOURCE_TOO_LARGE", `${label} gaf een te groot antwoord`, 502);
      }
      const raw = await readLimited(response, maxBytes, label);
      let data = raw.toString("utf8");
      if (format === "json") {
        try { data = JSON.parse(data); } catch { throw new ToolError("SOURCE_INVALID_RESPONSE", `${label} gaf geen geldige JSON`, 502); }
      }
      const fetchedAt = new Date(now()).toISOString();
      while (cache.size >= cacheEntries) cache.delete(cache.keys().next().value);
      cache.set(key, { at: now(), data, fetched_at: fetchedAt });
      return { data, fetched_at: fetchedAt, cache_hit: false };
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError(controller.signal.aborted ? "SOURCE_TIMEOUT" : "SOURCE_UNAVAILABLE", controller.signal.aborted ? `${label} reageerde niet op tijd` : `${label} is niet bereikbaar`, 502);
    } finally { clearTimeout(timer); }
  }
  return { request, clear: () => cache.clear() };
}

// Adres naar coördinaat via de PDOK Locatieserver (Kadaster). Alleen het adres uit de vraag gaat erheen.
async function geocode(request, geocoderBase, address) {
  const query = text(address, "adres", 200).replace(/[^\p{L}\p{N}\s,.'-]/gu, " ").replace(/\s+/g, " ").trim();
  if (!query) invalid("Geef een adres met straat, huisnummer en plaats, of een postcode");
  const search = async (extra) => {
    const url = new URL(`${geocoderBase}/free`);
    url.searchParams.set("q", query);
    url.searchParams.set("rows", "10");
    url.searchParams.set("fl", "weergavenaam,type,centroide_rd,centroide_ll,gemeentenaam,provincienaam");
    // Een gerichte tweede vraag: alleen adressen met precies dit huisnummer.
    url.searchParams.append("fq", extra ? "type:adres" : "type:(adres OR postcode OR weg OR woonplaats OR perceel)");
    if (extra) url.searchParams.append("fq", `huisnummer:${extra.huisnummer}`);
    const docs = (await request(url.href)).data?.response?.docs;
    return Array.isArray(docs) ? docs.filter(object) : [];
  };
  // De bron zet niet altijd het gevraagde huisnummer bovenaan; kies het adres dat precies past.
  const { hit, exact } = await findAddress(query, search);
  if (!object(hit)) throw new ToolError("LOCATION_NOT_FOUND", "Dit adres of deze plaats is niet gevonden. Vraag om een vollediger adres (straat, huisnummer en plaats) of een postcode.", 404);
  const point = (value) => {
    const match = /^POINT\((-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\)$/.exec(string(value));
    return match ? [Number(match[1]), Number(match[2])] : null;
  };
  const rd = point(hit.centroide_rd);
  const ll = point(hit.centroide_ll);
  if (!rd || !ll) throw new ToolError("SOURCE_INVALID_RESPONSE", "De PDOK Locatieserver gaf geen bruikbare coördinaat", 502);
  return { x: rd[0], y: rd[1], lon: ll[0], lat: ll[1], weergavenaam: string(hit.weergavenaam).slice(0, 200) || null, soort: string(hit.type) || null,
    gemeente: string(hit.gemeentenaam) || null, provincie: string(hit.provincienaam) || null, ...(exact === false ? { huisnummer_gevonden: false } : {}) };
}

const PRECISE = Object.freeze(["adres", "perceel", "coordinaat"]);
function locationNote(place) {
  if (place.huisnummer_gevonden === false) return { let_op: INEXACT_NOTE };
  return PRECISE.includes(place.soort) ? {} : { let_op: "Dit is geen exact adres. Er is gezocht op één punt in het midden van deze straat, postcode of plaats; op andere plekken kan iets anders gelden." };
}

function rdPoint(x, y) {
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) invalid("Geef een adres, of x en y als RD-coördinaten (getallen)");
  const rx = Math.round(x * 1000) / 1000;
  const ry = Math.round(y * 1000) / 1000;
  if (rx < RD_BOUNDS.xMin || rx > RD_BOUNDS.xMax || ry < RD_BOUNDS.yMin || ry > RD_BOUNDS.yMax) invalid("De coördinaten liggen buiten Nederland. Gebruik RD-coördinaten (EPSG:28992), bijvoorbeeld x 176000 en y 318000.");
  return { x: rx, y: ry };
}

function wgsPoint(lat, lon) {
  if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) invalid("Geef een adres, of lat en lon als getallen (WGS84, decimale graden)");
  if (lat < WGS_BOUNDS.lat[0] || lat > WGS_BOUNDS.lat[1] || lon < WGS_BOUNDS.lon[0] || lon > WGS_BOUNDS.lon[1]) invalid("Deze coördinaten liggen buiten Nederland; de bron dekt alleen Nederland");
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}

// Status en verbindingstest voor het beheerpaneel. Een sleutel wordt nooit getoond, alleen of hij er is.
function createConnectionStatus({ now = () => Date.now(), describe }) {
  let lastCheck = null;
  return {
    status: () => ({ ...describe(), last_check: lastCheck }),
    async test(check) {
      const at = new Date(now()).toISOString();
      try {
        await check();
        lastCheck = { ok: true, at, message: "De verbinding werkt." };
      } catch (error) {
        lastCheck = { ok: false, at, code: error.code || "INTERNAL_ERROR", message: error instanceof ToolError ? error.message : "De controle is mislukt." };
      }
      return lastCheck;
    },
  };
}

function hostOf(base) {
  try { return new URL(base).host; } catch { return null; }
}

module.exports = { DEFAULT_GEOCODER_BASE, RD_BOUNDS, object, string, date, baseUrl, safeLink, clean, integerOf, isoDate, plainTerms,
  createSourceRequest, geocode, locationNote, rdPoint, wgsPoint, createConnectionStatus, hostOf };
