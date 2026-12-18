"use strict";

// Erfgoed: is een plek een rijksmonument, of ligt die in een beschermd stads- of dorpsgezicht of in
// UNESCO-werelderfgoed? Via de open dataset Beschermde Gebieden Cultuurhistorie van de Rijksdienst voor het
// Cultureel Erfgoed (RCE) op PDOK (OGC API Features). Geen sleutel; alleen een coördinaat gaat naar PDOK,
// en voor een adres eerst het adres naar de PDOK Locatieserver. De dataset bevat geen eigenaren.
// Dit is de eerste bron uit het issue over leefomgevingsdata. Zie docs/erfgoed.md.
const { ToolError, invalid } = require("./utility-common");
const { object, string, date, baseUrl, safeLink, clean, integerOf, createSourceRequest, geocode, locationNote, wgsPoint, createConnectionStatus, hostOf, DEFAULT_GEOCODER_BASE } = require("./utility-external");

const DEFAULT_BASE = "https://api.pdok.nl/rce/beschermde-gebieden-cultuurhistorie/ogc/v1";
const POINTS = "rce_inspire_points";
const POLYGONS = "rce_inspire_polygons";
const SOURCE_NAME = "Rijksdienst voor het Cultureel Erfgoed, Beschermde Gebieden Cultuurhistorie (via PDOK)";
const REGISTER_URL = "https://monumentenregister.cultureelerfgoed.nl";
const NOTICE = "Overzicht uit de open data van de Rijksdienst voor het Cultureel Erfgoed. Gemeentelijke en provinciale monumenten staan hier niet in; vraag die na bij de gemeente of provincie. Of een verbouwing vergunningplichtig is, volgt hier niet uit: kijk in het Omgevingsloket.";
const ACTIONS = Object.freeze(["locatie"]);
const NAMESPACES = Object.freeze({
  "nlps-rijksmonumenten": "rijksmonument",
  "nlps-stadsendorpsgezichten": "beschermd stads- of dorpsgezicht",
  "nlps-werelderfgoed": "UNESCO-werelderfgoed",
});
const RADIUS = Object.freeze({ min: 0, max: 250, default: 25 });
const EARTH = 6371008.8;

function distance(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.sqrt(a));
}

// Punt in (multi)polygoon met de even-oneven regel; gaten tellen mee.
function inRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function contains(geometry, lon, lat) {
  if (!object(geometry)) return false;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  return (Array.isArray(polygons) ? polygons : []).some((rings) => Array.isArray(rings) && rings.length
    && inRing(lon, lat, rings[0]) && !rings.slice(1).some((hole) => inRing(lon, lat, hole)));
}

function describe(feature) {
  const properties = object(feature.properties) ? feature.properties : {};
  const namespace = string(properties.namespace);
  const link = safeLink(properties.ci_citation);
  const number = /\/monumenten\/(\d+)/.exec(link || "")?.[1] || null;
  const classes = string(properties.siteprotectionclassification).split(";").map((item) => item.split("/").pop()).filter(Boolean);
  return {
    soort: NAMESPACES[namespace] || clean(namespace, 60) || "onbekend",
    naam: clean(properties.text, 200),
    monumentnummer: number,
    beschermd_sinds: date(properties.legalfoundationdate),
    kenmerk: classes.includes("archaeological") ? (classes.includes("cultural") ? "cultuurhistorisch en archeologisch" : "archeologisch") : classes.includes("cultural") ? "cultuurhistorisch" : null,
    url: link,
  };
}

function createErfgoedService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let base = null;
  let geocoderBase = null;
  let configurationError = null;
  try {
    base = baseUrl(env.ERFGOED_API_BASE_URL, DEFAULT_BASE, "ERFGOED_API_BASE_URL");
    geocoderBase = baseUrl(env.KOPPELINGEN_GEOCODER_URL, DEFAULT_GEOCODER_BASE, "KOPPELINGEN_GEOCODER_URL");
  } catch (error) { configurationError = error.message; }
  const source = createSourceRequest({ label: "PDOK (Rijksdienst voor het Cultureel Erfgoed)", fetchImpl, now, cacheTtlMs: 60 * 60 * 1000 });
  const pdok = createSourceRequest({ label: "De PDOK Locatieserver", fetchImpl, now });
  const connection = createConnectionStatus({ now, describe: () => ({ key_required: false, key_configured: null, api_host: hostOf(base), configuration_error: configurationError }) });

  function requireConfigured() {
    if (configurationError) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met de erfgoedgegevens is niet goed ingesteld. Meld dit aan een beheerder.", 503);
  }

  async function items(collection, bbox, limit) {
    const url = new URL(`${base}/collections/${collection}/items`);
    url.searchParams.set("f", "json");
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("bbox", bbox.map((value) => value.toFixed(6)).join(","));
    const result = await source.request(url.href);
    const features = result.data?.features;
    if (!Array.isArray(features)) throw new ToolError("SOURCE_INVALID_RESPONSE", "PDOK gaf een onverwacht antwoord voor de erfgoedgegevens", 502);
    return { features: features.filter(object), more: (result.data.links || []).some((link) => link?.rel === "next"), fetched_at: result.fetched_at };
  }

  async function locatie(body, settings) {
    let place;
    if (body.adres !== undefined) {
      if (body.lat !== undefined || body.lon !== undefined) invalid("Geef een adres of lat en lon, niet allebei");
      if (!settings.address_lookup) throw new ToolError("ADDRESS_LOOKUP_DISABLED", "Zoeken op adres is door de beheerder uitgezet. Vraag de gebruiker om coördinaten (lat en lon).", 403);
      place = await geocode(pdok.request, geocoderBase, body.adres);
    } else place = { ...wgsPoint(body.lat, body.lon), weergavenaam: null, soort: "coordinaat", gemeente: null, provincie: null };
    const { lat, lon } = wgsPoint(place.lat, place.lon);
    const radius = integerOf(body.straal, "straal", { min: RADIUS.min, max: RADIUS.max, fallback: RADIUS.default });
    const limit = Math.min(integerOf(body.limiet, "limiet", { min: 1, max: 50, fallback: settings.max_results }), settings.max_results);
    // Rechthoek om de cirkel (in graden); daarna exact filteren op afstand of ligging in het vlak.
    const dLat = (Math.max(radius, 1) / EARTH) * (180 / Math.PI);
    const dLon = dLat / Math.cos((lat * Math.PI) / 180);
    const box = [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
    const [points, polygons] = await Promise.all([items(POINTS, box, 500), items(POLYGONS, box, 200)]);
    const found = new Map();
    for (const feature of points.features) {
      const coordinates = feature.geometry?.coordinates;
      if (feature.geometry?.type !== "Point" || !Array.isArray(coordinates)) continue;
      const meters = Math.round(distance(lat, lon, coordinates[1], coordinates[0]));
      if (meters > radius) continue;
      const item = describe(feature);
      const key = item.url || feature.id;
      if (!found.has(key) || found.get(key).afstand_m > meters) found.set(key, { ...item, afstand_m: meters, op_deze_plek: meters <= 5 });
    }
    const areas = [];
    for (const feature of polygons.features) {
      if (!contains(feature.geometry, lon, lat)) continue;
      const item = describe(feature);
      if (item.soort === "rijksmonument") found.set(item.url || feature.id, { ...item, afstand_m: 0, op_deze_plek: true });
      else areas.push(item);
    }
    const monuments = [...found.values()].sort((a, b) => a.afstand_m - b.afstand_m);
    return { ok: true, tool: "erfgoed", action: "locatie",
      locatie: { gevonden_als: place.weergavenaam, soort: place.soort, gemeente: place.gemeente, provincie: place.provincie, lat, lon, ...locationNote(place) },
      straal_m: radius, aantal_monumenten: Math.min(monuments.length, limit), monumenten: monuments.slice(0, limit), meer_beschikbaar: monuments.length > limit || points.more,
      beschermde_gebieden: areas.slice(0, 10),
      toelichting: "op_deze_plek is true als het monument op het opgegeven punt ligt (binnen 5 meter of binnen de contour). De dataset noemt bij monumenten meestal geen naam; de link gaat naar het monumentenregister met omschrijving en adres.",
      notice: NOTICE, bron: { naam: SOURCE_NAME, licentie: "CC BY 4.0", register: REGISTER_URL }, fetched_at: points.fetched_at };
  }

  async function run(body, settings) {
    if (!ACTIONS.includes(body.action)) invalid(`action moet een van deze zijn: ${ACTIONS.join(", ")}`);
    requireConfigured();
    return locatie(body, settings);
  }

  async function test() {
    return connection.test(async () => {
      requireConfigured();
      source.clear();
      await items(POINTS, [5.1, 52.08, 5.13, 52.1], 1);
    });
  }

  return { run, status: connection.status, test };
}

async function erfgoedTool(body, config, service) {
  if (!service) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met de erfgoedgegevens is niet beschikbaar", 503);
  return service.run(body, config.koppelingen.erfgoed);
}

module.exports = { createErfgoedService, erfgoedTool, contains, distance, ACTIONS, NOTICE };
