"use strict";

// PDOK Locatieserver (Kadaster): adressen, postcodes, straten, plaatsen, gemeenten,
// provincies, waterschappen, wijken, buurten en percelen opzoeken, en bij een
// coördinaat het dichtstbijzijnde adres of het gebied waarin het punt ligt.
// Openbare bron zonder sleutel; er gaat alleen de zoekterm of het coördinaat heen.
const { ToolError, invalid, text } = require("./utility-common");
const { findAddress } = require("./pdok-address");

const BASE = "https://api.pdok.nl";
const PATH = "/bzk/locatieserver/search/v3_1";
const SOURCE_NAME = "PDOK Locatieserver (Kadaster)";
const NOTICE = "Gegevens uit de Basisregistratie Adressen en Gebouwen (BAG), de Bestuurlijke Gebieden en de Kadastrale Kaart via PDOK. Coördinaten zijn het middelpunt van het object. De tool geeft geen eigenaren, bewoners of andere persoonsgegevens.";
// Naam voor het model → type in de Locatieserver.
const TYPES = Object.freeze({
  adres: "adres", postcode: "postcode", straat: "weg", woonplaats: "woonplaats", gemeente: "gemeente",
  provincie: "provincie", waterschap: "waterschap", wijk: "wijk", buurt: "buurt", perceel: "perceel",
});
const TYPE_NAMES = Object.freeze(Object.fromEntries(Object.entries(TYPES).map(([name, type]) => [type, name])));
const AREA_TYPES = Object.freeze(["buurt", "wijk", "woonplaats", "gemeente", "waterschap", "provincie"]);
const FIELDS = ["id", "type", "weergavenaam", "straatnaam", "huisnummer", "huisletter", "huisnummertoevoeging", "postcode",
  "woonplaatsnaam", "gemeentenaam", "gemeentecode", "provincienaam", "provinciecode", "waterschapsnaam", "wijknaam", "wijkcode",
  "buurtnaam", "buurtcode", "nummeraanduiding_id", "adresseerbaarobject_id", "gekoppeld_perceel", "kadastrale_aanduiding",
  "kadastrale_gemeentenaam", "kadastrale_grootte", "centroide_ll", "centroide_rd", "afstand", "score"].join(",");
const MAX_LIMIT = 10;
// Ruime rechthoek om Europees Nederland; daarbuiten heeft de bron geen gegevens.
const BOUNDS = Object.freeze({ lat: [50.6, 53.8], lon: [3.1, 7.4] });

function allowedAPI(url) {
  return url.origin === BASE && !url.username && !url.password && [`${PATH}/free`, `${PATH}/reverse`].includes(url.pathname);
}
// De zoekterm gaat als gewone tekst naar de bron: tekens met een betekenis in de
// zoektaal van de bron (zoals : " * ( ) [ ]) worden spaties.
function plainQuery(value) {
  const cleaned = text(value, "query", 200).normalize("NFC").replace(/[^\p{L}\p{N}\s.,'’/-]/gu, " ").replace(/\s+/g, " ").trim();
  const significant = cleaned.match(/[\p{L}\p{N}]/gu) || [];
  if (significant.length < 2) invalid("query moet minstens twee letters of cijfers bevatten");
  return cleaned;
}
function typeList(value, { fallback, maximum = 6 }) {
  if (value === undefined) return fallback;
  const list = Array.isArray(value) ? value : [value];
  if (!list.length || list.length > maximum || list.some((item) => typeof item !== "string" || !Object.hasOwn(TYPES, item))) {
    invalid(`type moet een van deze waarden zijn: ${Object.keys(TYPES).join(", ")}`);
  }
  return [...new Set(list.map((item) => TYPES[item]))];
}
function limitOf(value, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) invalid(`limit moet een geheel getal van 1 tot ${MAX_LIMIT} zijn`);
  return value;
}
function coordinate(value, label, [minimum, maximum]) {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid(`${label} moet een getal zijn (WGS84, decimale graden)`);
  if (value < minimum || value > maximum) invalid(`${label} ligt buiten Nederland; de bron dekt alleen Nederland`);
  return Math.round(value * 1e6) / 1e6;
}
function point(value) {
  const match = typeof value === "string" && value.match(/^POINT\((-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\)$/);
  return match ? [Number(match[1]), Number(match[2])] : null;
}
const string = (value, maximum = 200) => typeof value === "string" && value.trim() ? value.trim().slice(0, maximum) : undefined;
function record(doc) {
  if (!doc || typeof doc !== "object" || typeof doc.weergavenaam !== "string" || !doc.weergavenaam.trim() || !Object.hasOwn(TYPE_NAMES, doc.type)) {
    throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid PDOK result", 502);
  }
  const wgs = point(doc.centroide_ll), rd = point(doc.centroide_rd);
  const huisnummer = Number.isInteger(doc.huisnummer) ? `${doc.huisnummer}${string(doc.huisletter, 5) || ""}${string(doc.huisnummertoevoeging, 10) ? `-${string(doc.huisnummertoevoeging, 10)}` : ""}` : undefined;
  const result = {
    naam: doc.weergavenaam.trim().slice(0, 300), type: TYPE_NAMES[doc.type],
    straat: string(doc.straatnaam), huisnummer, postcode: string(doc.postcode, 10), woonplaats: string(doc.woonplaatsnaam),
    gemeente: string(doc.gemeentenaam), gemeentecode: string(doc.gemeentecode, 10),
    provincie: string(doc.provincienaam), provinciecode: string(doc.provinciecode, 10),
    waterschap: string(doc.waterschapsnaam), wijk: string(doc.wijknaam), wijkcode: string(doc.wijkcode, 20),
    buurt: string(doc.buurtnaam), buurtcode: string(doc.buurtcode, 20),
    bag_nummeraanduiding_id: string(doc.nummeraanduiding_id, 32), bag_adresseerbaarobject_id: string(doc.adresseerbaarobject_id, 32),
    percelen: Array.isArray(doc.gekoppeld_perceel) ? doc.gekoppeld_perceel.filter((item) => typeof item === "string").slice(0, 10) : undefined,
    kadastrale_aanduiding: Array.isArray(doc.kadastrale_aanduiding) ? string(doc.kadastrale_aanduiding[0]) : undefined,
    kadastrale_gemeente: string(doc.kadastrale_gemeentenaam),
    oppervlakte_m2: doc.type === "perceel" && Number.isFinite(doc.kadastrale_grootte) ? doc.kadastrale_grootte : undefined,
    lat: wgs ? wgs[1] : undefined, lon: wgs ? wgs[0] : undefined,
    rd_x: rd ? rd[0] : undefined, rd_y: rd ? rd[1] : undefined,
    afstand_m: Number.isFinite(doc.afstand) ? Math.round(doc.afstand) : undefined,
  };
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length)));
}
async function request(client, endpoint, params) {
  const url = new URL(`${BASE}${PATH}/${endpoint}`);
  for (const [key, value] of params) url.searchParams.append(key, String(value));
  const result = await client.get(url.href, { ttl: 3600000, allowed: allowedAPI });
  const response = result.data?.response;
  if (!response || !Array.isArray(response.docs) || response.docs.length > 50) {
    throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid PDOK response", 502);
  }
  return { results: response.docs.map(record), fetched_at: result.fetched_at, cache: result.cache };
}

async function pdokTool(body, client) {
  const action = body.action ?? "search";
  const allowed = { search: ["action", "query", "type", "limit"], reverse: ["action", "lat", "lon", "type", "distance", "limit"] }[action];
  if (!allowed) invalid("Unsupported pdok action; use search or reverse");
  for (const key of Object.keys(body)) if (!allowed.includes(key)) invalid(`Unknown field for ${action}: ${key}`);
  let output;
  if (action === "search") {
    const query = plainQuery(body.query);
    const types = typeList(body.type, { fallback: null });
    const limit = limitOf(body.limit, 5);
    const params = [["q", query], ["rows", limit], ["fl", FIELDS]];
    if (types) params.push(["fq", `type:(${types.join(" OR ")})`]);
    output = { query, ...(await request(client, "free", params)) };
    // De bron zet het gevraagde huisnummer niet altijd bovenaan ("Limburglaan 5B-10" boven "Limburglaan 10").
    // Zoek het adres dat precies past en zet dat eerst; lukt dat niet, zeg het erbij.
    if (!types || types.includes("adres")) {
      const named = (item) => ({ ...item, weergavenaam: item.naam, gemeentenaam: item.gemeente });
      const found = await findAddress(query, async (extra) => {
        if (!extra) return output.results.map(named);
        const exact = await request(client, "free", [["q", query], ["rows", MAX_LIMIT], ["fl", FIELDS], ["fq", "type:adres"], ["fq", `huisnummer:${extra.huisnummer}`]]);
        return exact.results.map(named);
      });
      if (found.exact) {
        const { weergavenaam, gemeentenaam, ...best } = found.hit;
        output.results = [best, ...output.results.filter((item) => item.naam !== best.naam)].slice(0, limit);
      } else if (found.exact === false) output.let_op = "Het adres met dit huisnummer is niet precies gevonden. De resultaten zijn de beste treffers van de bron; controleer het adres of vraag om de postcode.";
    }
  } else {
    const lat = coordinate(body.lat, "lat", BOUNDS.lat), lon = coordinate(body.lon, "lon", BOUNDS.lon);
    // Zonder type: de gebieden waarin het punt ligt. Met type adres: het dichtstbijzijnde adres.
    const types = typeList(body.type, { fallback: AREA_TYPES });
    const distance = body.distance === undefined ? 200 : body.distance;
    if (!Number.isInteger(distance) || distance < 1 || distance > 5000) invalid("distance moet een geheel aantal meters van 1 tot 5000 zijn");
    const limit = limitOf(body.limit, Math.min(MAX_LIMIT, Math.max(types.length, 3)));
    const params = [["lat", lat], ["lon", lon], ["rows", limit], ["distance", distance], ["fl", FIELDS], ...types.map((type) => ["type", type])];
    output = { lat, lon, distance_m: distance, ...(await request(client, "reverse", params)) };
    // Van klein naar groot gebied, daarbinnen op afstand; de bron sorteert op eigen score.
    const order = ["adres", "postcode", "straat", "perceel", "buurt", "wijk", "woonplaats", "gemeente", "waterschap", "provincie"];
    output.results.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || (a.afstand_m ?? 0) - (b.afstand_m ?? 0));
  }
  const { results, fetched_at, cache, ...request_echo } = output;
  return {
    ok: true, action, ...request_echo, count: results.length, results,
    ...(results.length ? {} : { message: "Geen resultaten gevonden bij PDOK. Controleer de schrijfwijze of zoek ruimer; verzin geen adres of gebied." }),
    source: SOURCE_NAME, source_url: "https://www.pdok.nl/pdok-locatieserver", notice: NOTICE, fetched_at, cache,
  };
}

module.exports = { pdokTool, allowedAPI, plainQuery, record, TYPES, AREA_TYPES, NOTICE, SOURCE_NAME };
