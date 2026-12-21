"use strict";

// Register van Overheidsorganisaties (BZK, organisaties.overheid.nl) via de open SRU 2.0-zoekdienst van
// KOOP (zoekservice.overheid.nl, verbinding OO). Openbare bron onder CC-0 zonder sleutel. De tool geeft
// alleen de officiële organisatiegegevens door (naam, soort, adressen, link), nooit functies of namen
// van medewerkers. Het model levert losse velden aan; alleen deze module bouwt de CQL-zoekvraag.
// Voor een filter op provincie haalt de tool bij de PDOK Locatieserver (Kadaster) op welke gemeenten
// en woonplaatsen in die provincie liggen: het register zelf legt de provincie niet bij elke organisatie vast.

const { XMLParser, XMLValidator } = require("fast-xml-parser");
const { ToolError, invalid } = require("./utility-common");

const SRU_URL = "https://zoekservice.overheid.nl/sru/Search";
const PDOK_URL = "https://api.pdok.nl/bzk/locatieserver/search/v3_1/free";
const REGISTER_ORIGIN = "https://organisaties.overheid.nl";
const SOURCE_NAME = "Register van Overheidsorganisaties (BZK, organisaties.overheid.nl)";
const NOTICE = "Officiële gegevens uit het Register van Overheidsorganisaties (CC-0). De tool geeft algemene adressen en de link naar de registerpagina; telefoonnummers, e-mailadressen en websites staan op die pagina. Namen en functies van medewerkers geeft de tool bewust niet door.";
const FIELDS = ["action", "query", "type", "provincie", "limit"];
const MAX_LIMIT = 50;
// Met een provincie haalt de tool alle organisaties van het gevraagde soort op en filtert zelf.
// Daarboven wordt het antwoord van de bron te groot; dan is een zoekterm nodig.
const MAX_PROVINCE_SCAN = 500;

// Naam voor het model → organisatietype in het register.
const TYPES = Object.freeze({
  gemeente: "Gemeente",
  provincie: "Provincie",
  waterschap: "Waterschap",
  ministerie: "Ministerie",
  zbo: "Zelfstandig bestuursorgaan",
  agentschap: "Agentschap",
  gemeenschappelijke_regeling: "Gemeenschappelijke regeling",
  regionaal_samenwerkingsorgaan: "Regionaal samenwerkingsorgaan",
  grensoverschrijdend_samenwerkingsorgaan: "Grensoverschrijdend regionaal samenwerkingsorgaan",
  adviescollege: "Adviescollege",
  inspectie: "Inspectie",
  rechtspraak: "Rechtspraak",
  politie: "Politie",
  brandweer: "Brandweer",
  hoog_college_van_staat: "Hoog College van Staat",
  openbaar_lichaam_beroep_en_bedrijf: "Openbaar lichaam voor beroep en bedrijf",
  caribisch_openbaar_lichaam: "Caribisch openbaar lichaam",
  externe_commissie: "Externe commissie",
  interdepartementale_commissie: "Interdepartementale commissie",
  koepelorganisatie: "Koepelorganisatie",
  organisatieonderdeel: "Organisatieonderdeel",
  organisatie_met_overheidsbemoeienis: "Organisatie met overheidsbemoeienis",
  kabinet_van_de_koning: "Kabinet van de Koning",
});
// Provincienaam (zoals het model hem schrijft) → code in TOOI en PDOK.
const PROVINCES = Object.freeze({
  groningen: ["pv20", "Groningen"], "fryslân": ["pv21", "Fryslân"], friesland: ["pv21", "Fryslân"], drenthe: ["pv22", "Drenthe"],
  overijssel: ["pv23", "Overijssel"], flevoland: ["pv24", "Flevoland"], gelderland: ["pv25", "Gelderland"], utrecht: ["pv26", "Utrecht"],
  "noord-holland": ["pv27", "Noord-Holland"], "zuid-holland": ["pv28", "Zuid-Holland"], zeeland: ["pv29", "Zeeland"],
  "noord-brabant": ["pv30", "Noord-Brabant"], brabant: ["pv30", "Noord-Brabant"], limburg: ["pv31", "Limburg"],
});

function allowedSource(url) {
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  return (url.hostname === "zoekservice.overheid.nl" && url.pathname === "/sru/Search") ||
    (url.hostname === "api.pdok.nl" && url.pathname === "/bzk/locatieserver/search/v3_1/free");
}

// --- Invoer ---

// De zoekterm gaat als gewone tekst in een CQL-zin tussen aanhalingstekens: alleen letters, cijfers en
// enkele leestekens blijven over, zodat de invoer de zoekvraag niet kan veranderen.
function plainQuery(value) {
  if (typeof value !== "string" || value.length > 200) invalid("query moet een tekst van hooguit 200 tekens zijn");
  const cleaned = value.normalize("NFC").replace(/[^\p{L}\p{N}\s.,'’&/-]/gu, " ").replace(/\s+/g, " ").trim();
  if ((cleaned.match(/[\p{L}\p{N}]/gu) || []).length < 2) invalid("query moet minstens twee letters of cijfers bevatten");
  return cleaned;
}
function typeOf(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !Object.hasOwn(TYPES, value)) invalid(`type moet een van deze waarden zijn: ${Object.keys(TYPES).join(", ")}`);
  return value;
}
function provinceOf(value) {
  if (value === undefined) return undefined;
  const key = typeof value === "string" ? value.trim().toLocaleLowerCase("nl").replace(/^provincie\s+/, "").replace(/\s+/g, "-") : "";
  if (!Object.hasOwn(PROVINCES, key)) invalid("provincie moet een van de twaalf provincies zijn, zoals Limburg of Noord-Brabant");
  const [code, name] = PROVINCES[key];
  return { code, name };
}
function limitOf(value) {
  if (value === undefined) return 10;
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) invalid(`limit moet een geheel getal van 1 tot ${MAX_LIMIT} zijn`);
  return value;
}

// --- XML van de SRU-dienst ---

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: true, removeNSPrefix: true, processEntities: true,
  parseTagValue: false, trimValues: true });
const tagOf = (node) => Object.keys(node).find((key) => key !== ":@");
const childrenOf = (node) => (node && Array.isArray(node[tagOf(node)]) ? node[tagOf(node)] : []);
const find = (nodes, name) => nodes.find((node) => tagOf(node) === name);
const findAll = (nodes, name) => nodes.filter((node) => tagOf(node) === name);
function textOf(node, maximum = 300) {
  if (!node) return undefined;
  const raw = childrenOf(node).filter((child) => tagOf(child) === "#text").map((child) => String(child["#text"])).join(" ");
  const cleaned = raw.replace(/[\s\u0000-\u001f]+/g, " ").trim().slice(0, maximum);
  return cleaned || undefined;
}
function parseSru(xml) {
  if (typeof xml !== "string" || /<!\s*(DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true) {
    throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid SRU XML", 502);
  }
  let parsed;
  try { parsed = parser.parse(xml); } catch { throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid SRU XML", 502); }
  if (find(parsed, "diagnostics")) throw new ToolError("SOURCE_REJECTED_QUERY", "De zoekdienst kon de zoekvraag niet verwerken", 502);
  const response = find(parsed, "searchRetrieveResponse");
  if (!response) throw new ToolError("SOURCE_INVALID_RESPONSE", "Source is not an SRU response", 502);
  const nodes = childrenOf(response);
  const total = Number(textOf(find(nodes, "numberOfRecords")));
  if (!Number.isSafeInteger(total) || total < 0) throw new ToolError("SOURCE_INVALID_RESPONSE", "SRU response without record count", 502);
  const records = findAll(childrenOf(find(nodes, "records") || { records: [] }), "record").map((record) => {
    const data = childrenOf(find(childrenOf(record), "recordData") || { x: [] });
    const original = childrenOf(find(childrenOf(find(data, "gzd") || { x: [] }), "originalData") || { x: [] });
    return find(original, "record");
  }).filter(Boolean);
  return { total, records };
}
// Een adresblok kan meer adressen na elkaar bevatten; elk adres begint met adresType.
function addresses(block) {
  const list = [];
  let current = null;
  for (const node of childrenOf(block)) {
    const tag = tagOf(node);
    if (tag === "adresType" || !current) { current = {}; list.push(current); }
    if (tag !== "adresType") current[tag] = textOf(node, 200);
  }
  return list.filter((item) => item.plaats || item.straat || item.postbus).slice(0, 10).map((item) => {
    const street = item.straat ? [item.straat, [item.huisnummer, item.toevoeging].filter(Boolean).join(" ")].filter(Boolean).join(" ") : undefined;
    const postbus = item.postbus ? `Postbus ${item.postbus}` : item.antwoordnummer ? `Antwoordnummer ${item.antwoordnummer}` : undefined;
    const town = [item.postcode, item.plaats].filter(Boolean).join(" ");
    const province = /\/provincie\/(pv\d{2})$/.exec(item.provincie || "")?.[1];
    return {
      adres: [street || postbus, town, item.land && item.land !== "Nederland" ? item.land : undefined].filter(Boolean).join(", "),
      toelichting: item.toelichting, plaats: item.plaats, provinciecode: province,
    };
  });
}
function organisation(record) {
  const nodes = childrenOf(record);
  const naam = textOf(find(nodes, "naam"));
  if (!naam) throw new ToolError("SOURCE_INVALID_RESPONSE", "Register record without name", 502);
  const link = textOf(find(nodes, "url"), 500);
  const tooi = textOf(find(nodes, "resourceIdentifier"), 200);
  const top = textOf(find(childrenOf(find(nodes, "topOrganisatie") || { x: [] }), "naam"));
  const visit = find(nodes, "bezoekAdres"), post = find(nodes, "postAdres");
  const result = {
    naam, afkorting: textOf(find(nodes, "afkorting"), 100), soort: textOf(find(nodes, "organisatieType"), 100),
    onderdeel_van: top && top !== naam ? top : undefined,
    link: link && link.startsWith(`${REGISTER_ORIGIN}/`) ? link : undefined,
    tooi: tooi && tooi.startsWith("https://identifier.overheid.nl/tooi/id/") ? tooi : undefined,
    actief_sinds: textOf(find(nodes, "startDatum"), 10), opgeheven: textOf(find(nodes, "eindDatum"), 10),
    bijgewerkt: textOf(find(nodes, "datumMutatie"), 10),
    bezoekadressen: visit ? addresses(visit) : [], postadressen: post ? addresses(post) : [],
  };
  return result;
}

// --- Provincie ---

async function provinceArea(client, province) {
  const area = { gemeentecodes: new Set(), plaatsen: new Set() };
  for (let start = 0; start < 1000; start += 100) {
    const url = new URL(PDOK_URL);
    for (const [key, value] of [["q", "*:*"], ["fq", "type:woonplaats"], ["fq", `provinciecode:${province.code.toUpperCase()}`],
      ["fl", "woonplaatsnaam,gemeentenaam,gemeentecode"], ["rows", 100], ["start", start]]) url.searchParams.append(key, String(value));
    const result = await client.get(url.href, { ttl: 86400000, allowed: allowedSource });
    const response = result.data?.response;
    if (!response || !Array.isArray(response.docs) || !Number.isSafeInteger(response.numFound)) {
      throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid PDOK response", 502);
    }
    for (const doc of response.docs) {
      if (typeof doc?.gemeentecode === "string" && /^\d{4}$/.test(doc.gemeentecode)) area.gemeentecodes.add(`gm${doc.gemeentecode}`);
      for (const name of [doc?.woonplaatsnaam, doc?.gemeentenaam]) if (typeof name === "string" && name.trim()) area.plaatsen.add(normalizePlace(name));
    }
    if (start + 100 >= response.numFound) break;
  }
  if (!area.gemeentecodes.size) throw new ToolError("SOURCE_INVALID_RESPONSE", "PDOK returned no municipalities for this province", 502);
  return area;
}
function normalizePlace(value) {
  return String(value).toLocaleLowerCase("nl").replace(/\s*\([a-z]+\)$/i, "").replace(/\s+[a-z]{1,2}$/i, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
// Een gemeente hoort bij een provincie volgens haar gemeentecode. Een andere organisatie volgt de
// provincie van haar adres, of anders de plaats van dat adres: zo ligt de vestiging in de provincie,
// maar het werkgebied kan groter zijn.
function inProvince(item, province, area) {
  const tooi = /\/tooi\/id\/(gemeente|provincie)\/((?:gm|pv)\d{2,4})$/.exec(item.tooi || "");
  if (tooi) return tooi[1] === "gemeente" ? area.gemeentecodes.has(tooi[2]) : tooi[2] === province.code;
  for (const address of [...item.bezoekadressen, ...item.postadressen]) {
    if (address.provinciecode) { if (address.provinciecode === province.code) return true; continue; }
    if (address.plaats && area.plaatsen.has(normalizePlace(address.plaats))) return true;
  }
  return false;
}

function sruUrl(cql, maximumRecords) {
  const url = new URL(SRU_URL);
  for (const [key, value] of [["version", "2.0"], ["operation", "searchRetrieve"], ["x-connection", "OO"], ["query", cql],
    ["maximumRecords", maximumRecords]]) url.searchParams.set(key, String(value));
  return url.href;
}

async function overheidsorganisatiesTool(body, client) {
  for (const key of Object.keys(body)) if (!FIELDS.includes(key)) invalid(`Unknown field: ${key}`);
  if (body.action !== undefined && body.action !== "search") invalid("Unsupported action; use search");
  const query = body.query === undefined ? undefined : plainQuery(body.query);
  const type = typeOf(body.type);
  const province = provinceOf(body.provincie);
  const limit = limitOf(body.limit);
  if (!query && !type) invalid("Geef een zoekterm (query), een soort organisatie (type) of allebei");
  const parts = [];
  if (query) parts.push(`(naam all "${query}" OR afkorting="${query}")`);
  if (type) parts.push(`type="${TYPES[type]}"`);
  const cql = parts.join(" AND ");
  const scan = province ? MAX_PROVINCE_SCAN : limit;
  const fetched = await client.get(sruUrl(cql, scan), { ttl: 21600000, allowed: allowedSource, format: "xml" });
  const parsed = parseSru(fetched.data);
  if (province && parsed.total > MAX_PROVINCE_SCAN) {
    invalid(`Er zijn ${parsed.total} organisaties van dit soort; dat is te veel om op provincie te filteren. Voeg een zoekterm toe.`);
  }
  let results = parsed.records.map(organisation);
  let total = parsed.total;
  if (province) {
    const area = await provinceArea(client, province);
    results = results.filter((item) => inProvince(item, province, area));
    total = results.length;
  }
  results = results.slice(0, limit).map(({ bezoekadressen, postadressen, ...item }) => ({
    ...item,
    bezoekadressen: bezoekadressen.map(({ adres, toelichting }) => ({ adres, toelichting })),
    postadressen: postadressen.map(({ adres, toelichting }) => ({ adres, toelichting })),
  })).map((item) => Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length))));
  return {
    ok: true, action: "search", query, type, provincie: province?.name, total, count: results.length, results,
    ...(province ? { provincie_toelichting: `Gemeenten volgens hun gemeentecode; andere organisaties volgens het adres van hun vestiging in ${province.name}. Het werkgebied van een organisatie kan groter zijn dan de provincie van haar adres.` } : {}),
    ...(results.length ? {} : { message: "Geen organisaties gevonden in het register. Probeer een kortere naam, de afkorting of een ander soort; verzin geen organisatie of adres." }),
    source: SOURCE_NAME, source_url: REGISTER_ORIGIN, notice: NOTICE, fetched_at: fetched.fetched_at, cache: fetched.cache,
  };
}

module.exports = { overheidsorganisatiesTool, allowedSource, plainQuery, parseSru, organisation, inProvince, normalizePlace, TYPES, PROVINCES, SOURCE_NAME, NOTICE };
