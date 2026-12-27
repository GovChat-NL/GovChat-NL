"use strict";

// Rechtspraak: uitspraken opzoeken via de open data van de Rechtspraak (data.rechtspraak.nl). Daar staan ook de
// uitspraken van de Afdeling bestuursrechtspraak van de Raad van State, met een ECLI. De Raad van State heeft
// zelf geen open API. Geen sleutel nodig; er gaan alleen filters en een ECLI naar de bron, nooit het gesprek.
// De open data kent geen zoeken op tekst: de tool haalt de nieuwste uitspraken binnen de filters op en zoekt
// lokaal in titel en inhoudsindicatie. Zie docs/rechtspraak.md.
const { XMLParser, XMLValidator } = require("fast-xml-parser");
const { ToolError, invalid, text } = require("./utility-common");
const { baseUrl, clean, integerOf, isoDate, plainTerms, createSourceRequest, createConnectionStatus, hostOf } = require("./utility-external");

const DEFAULT_BASE = "https://data.rechtspraak.nl";
const DEEPLINK = "https://deeplink.rechtspraak.nl/uitspraak?id=";
const SOURCE_NAME = "Open data van de Rechtspraak (data.rechtspraak.nl)";
const NOTICE = "Dit zijn uitspraken uit de open data van de Rechtspraak, met ECLI en link. Het is geen juridisch advies: een uitspraak gaat over één zaak, en latere uitspraken of wetswijzigingen kunnen anders uitvallen. Lees de uitspraak zelf voordat je erop vertrouwt.";
const ACTIONS = Object.freeze(["zoeken", "uitspraak"]);
const CREATOR = "http://standaarden.overheid.nl/owms/terms/";
const INSTANTIES = Object.freeze({
  raad_van_state: { uri: `${CREATOR}Raad_van_State`, naam: "Raad van State" },
  centrale_raad_van_beroep: { uri: `${CREATOR}Centrale_Raad_van_Beroep`, naam: "Centrale Raad van Beroep" },
  college_van_beroep_voor_het_bedrijfsleven: { uri: `${CREATOR}College_van_Beroep_voor_het_bedrijfsleven`, naam: "College van Beroep voor het bedrijfsleven" },
  hoge_raad: { uri: `${CREATOR}Hoge_Raad_der_Nederlanden`, naam: "Hoge Raad" },
});
const SUBJECT = "http://psi.rechtspraak.nl/rechtsgebied#";
const RECHTSGEBIEDEN = Object.freeze({
  bestuursrecht: "bestuursrecht",
  omgevingsrecht: "bestuursrecht_omgevingsrecht",
  ambtenarenrecht: "bestuursrecht_ambtenarenrecht",
  belastingrecht: "bestuursrecht_belastingrecht",
  bestuursprocesrecht: "bestuursrecht_bestuursprocesrecht",
  socialezekerheidsrecht: "bestuursrecht_socialezekerheidsrecht",
  vreemdelingenrecht: "bestuursrecht_vreemdelingenrecht",
  mededingingsrecht: "bestuursrecht_mededingingsrecht",
  onderwijsrecht: "bestuursrecht_onderwijsenstudiefinanciering",
  subsidierecht: "bestuursrecht_subsidierecht",
  overig_bestuursrecht: "bestuursrecht_overigebestuursrecht",
});
const ECLI = /^ECLI:NL:[A-Z]{2,6}:\d{4}:[A-Z0-9.]{1,25}$/;
const PAGE_SIZE = 1000;
// Met een zoekterm hooguit drie pagina's van 1000 uitspraken: de open data kent geen zoeken op tekst.
const MAX_PAGES = 3;
const TTL_MS = 30 * 60 * 1000;
// Zoektermen tot en met deze lengte moeten een heel woord zijn (zie zoeken).
const SHORT_TERM = 3;

function parseXml(xml, label) {
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true) throw new ToolError("SOURCE_INVALID_RESPONSE", `${label} gaf geen geldige XML`, 502);
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, processEntities: true, parseTagValue: false, trimValues: true,
    isArray: (name) => ["entry", "Description", "subject", "zaaknummer", "link"].includes(name) });
  try { return parser.parse(xml); } catch { throw new ToolError("SOURCE_INVALID_RESPONSE", `${label} gaf geen geldige XML`, 502); }
}

// Tekst uit een XML-knoop, ook als die geneste elementen of attributen heeft.
function textOf(node) {
  if (node === undefined || node === null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object") return Object.entries(node).filter(([key]) => !key.startsWith("@")).map(([, value]) => textOf(value)).join(" ");
  return "";
}

const dateOf = (node) => /^\d{4}-\d{2}-\d{2}/.test(textOf(node).trim()) ? textOf(node).trim().slice(0, 10) : null;

function ecliOf(value) {
  const ecli = text(value, "ecli", 60).toUpperCase().replace(/\s+/g, "");
  if (!ECLI.test(ecli)) invalid("ecli moet een ECLI-nummer uit een eerder resultaat zijn, zoals ECLI:NL:RVS:2024:1234");
  return ecli;
}

function summarizeEntry(entry) {
  const ecli = clean(textOf(entry.id), 60);
  if (!ecli || !ECLI.test(ecli) || entry["@deleted"]) return null;
  return { ecli, titel: clean(textOf(entry.title), 300), inhoudsindicatie: clean(textOf(entry.summary), 600), bijgewerkt: /^\d{4}-\d{2}-\d{2}/.test(textOf(entry.updated).trim()) ? textOf(entry.updated).trim().slice(0, 10) : null, url: DEEPLINK + encodeURIComponent(ecli) };
}

function createRechtspraakService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let base = null;
  let configurationError = null;
  try { base = baseUrl(env.RECHTSPRAAK_API_BASE_URL, DEFAULT_BASE, "RECHTSPRAAK_API_BASE_URL"); } catch (error) { configurationError = error.message; }
  const source = createSourceRequest({ label: "De open data van de Rechtspraak", fetchImpl, now, cacheTtlMs: TTL_MS });
  const connection = createConnectionStatus({ now, describe: () => ({ key_required: false, key_configured: null, api_host: hostOf(base), configuration_error: configurationError }) });

  function requireConfigured() {
    if (configurationError) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met de Rechtspraak is niet goed ingesteld. Meld dit aan een beheerder.", 503);
  }

  function envelope(extra, fetchedAt) {
    return { ok: true, tool: "rechtspraak", ...extra, notice: NOTICE, bron: { naam: SOURCE_NAME, licentie: "Openbare uitspraken; hergebruik vrij volgens de voorwaarden van de Rechtspraak" }, fetched_at: fetchedAt };
  }

  async function zoeken(body, settings) {
    const instantieKey = body.instantie === undefined ? "raad_van_state" : String(body.instantie).trim().toLowerCase();
    const instantie = INSTANTIES[instantieKey];
    if (!instantie) invalid(`instantie moet een van deze zijn: ${Object.keys(INSTANTIES).join(", ")}`);
    let subject = null;
    if (body.rechtsgebied !== undefined) {
      subject = RECHTSGEBIEDEN[String(body.rechtsgebied).trim().toLowerCase()];
      if (!subject) invalid(`rechtsgebied moet een van deze zijn: ${Object.keys(RECHTSGEBIEDEN).join(", ")}`);
    }
    const terms = body.zoekterm === undefined ? [] : plainTerms(body.zoekterm).toLocaleLowerCase("nl").split(" ").filter((term) => term.length > 1);
    const today = new Date(now()).toISOString().slice(0, 10);
    const until = isoDate(body.tot, "tot") || today;
    let from = isoDate(body.van, "van");
    if (!from) {
      const start = new Date(`${until}T00:00:00Z`);
      start.setUTCMonth(start.getUTCMonth() - settings.default_months);
      from = start.toISOString().slice(0, 10);
    }
    if (from > until) invalid("van moet voor tot liggen");
    const limit = Math.min(integerOf(body.limiet, "limiet", { min: 1, max: 25, fallback: settings.max_results }), settings.max_results);
    const pageUrl = (from_, max) => {
      const url = new URL(`${base}/uitspraken/zoeken`);
      url.searchParams.append("type", "Uitspraak");
      url.searchParams.append("creator", instantie.uri);
      if (subject) url.searchParams.append("subject", SUBJECT + subject);
      url.searchParams.append("date", from);
      url.searchParams.append("date", until);
      url.searchParams.append("return", "DOC");
      url.searchParams.append("sort", "DESC");
      url.searchParams.append("max", String(max));
      if (from_) url.searchParams.append("from", String(from_));
      return url.href;
    };
    // Een zoekterm moet aan het begin van een woord staan: "dwangsom" vindt ook dwangsommen. Een korte term
    // (tot en met drie tekens, meestal een afkorting) moet het hele woord zijn: "woo" vindt Woo-verzoek, niet
    // woont of woonwagen.
    const patterns = terms.map((term) => new RegExp(`(^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${term.length <= SHORT_TERM ? "(?![\\p{L}\\p{N}])" : ""}`, "u"));
    const matchesTerms = (item) => {
      const haystack = `${item.titel || ""} ${item.inhoudsindicatie || ""}`.toLocaleLowerCase("nl");
      return patterns.every((pattern) => pattern.test(haystack));
    };
    const entries = [];
    const matches = [];
    let fetchedAt = null;
    let exhausted = false;
    for (let page = 0; page < (terms.length ? MAX_PAGES : 1); page++) {
      const result = await source.request(pageUrl(page * PAGE_SIZE, terms.length ? PAGE_SIZE : limit + 1), { format: "xml" });
      fetchedAt ||= result.fetched_at;
      const feed = parseXml(result.data, "De open data van de Rechtspraak").feed;
      if (!feed || typeof feed !== "object") throw new ToolError("SOURCE_INVALID_RESPONSE", "De open data van de Rechtspraak gaf een onverwacht antwoord", 502);
      const raw = feed.entry || [];
      const items = raw.map(summarizeEntry).filter(Boolean);
      entries.push(...items);
      matches.push(...(terms.length ? items.filter(matchesTerms) : items));
      // Zonder zoekterm is er één uitspraak meer gevraagd dan de limiet: daaraan is te zien of er meer zijn.
      if (!terms.length || raw.length < PAGE_SIZE) { exhausted = true; break; }
      if (matches.length > limit) break;
    }
    // Staan niet alle woorden in één uitspraak, dan volgen de uitspraken met de meeste van de woorden.
    // "Woo dwangsom" geeft anders niets, terwijl er over beide veel uitspraken zijn.
    let widened = false;
    if (!matches.length && terms.length > 1) {
      const count = (item) => {
        const haystack = `${item.titel || ""} ${item.inhoudsindicatie || ""}`.toLocaleLowerCase("nl");
        return patterns.filter((pattern) => pattern.test(haystack)).length;
      };
      const partial = entries.map((item, index) => ({ item, index, hits: count(item) })).filter((entry) => entry.hits > 0)
        .sort((a, b) => b.hits - a.hits || a.index - b.index);
      matches.push(...partial.slice(0, limit + 1).map((entry) => entry.item));
      widened = matches.length > 0;
    }
    const result = { fetched_at: fetchedAt };
    const scanned = entries.length;
    return envelope({ action: "zoeken",
      zoekopdracht: { instantie: instantie.naam, rechtsgebied: body.rechtsgebied === undefined ? null : String(body.rechtsgebied).trim().toLowerCase(), zoekterm: terms.join(" ") || null, van: from, tot: until },
      aantal: Math.min(matches.length, limit), uitspraken: matches.slice(0, limit), meer_beschikbaar: matches.length > limit,
      ...(widened ? { verruimd: "Geen uitspraak bevat alle zoekwoorden in de titel of de inhoudsindicatie. Dit zijn uitspraken met een deel van de woorden; beoordeel per uitspraak of hij bij de vraag past en zeg erbij dat de zoekvraag is verruimd." } : {}),
      doorzocht: scanned, ...(terms.length && !exhausted && matches.length <= limit ? { let_op: `Alleen de ${scanned} meest recent bijgewerkte uitspraken in deze periode zijn doorzocht. Maak de periode korter of kies een rechtsgebied voor een volledig beeld.` } : {}),
      ...(matches.length ? {} : { hint: "Geen uitspraken gevonden. De zoekterm moet letterlijk in de titel of de inhoudsindicatie staan; probeer een ander of korter woord, een langere periode of laat het rechtsgebied weg." }) }, result.fetched_at);
  }

  async function uitspraak(body, settings) {
    const ecli = ecliOf(body.ecli);
    const url = new URL(`${base}/uitspraken/content`);
    url.searchParams.set("id", ecli);
    const result = await source.request(url.href, { format: "xml", notFound: "Deze ECLI is niet gevonden in de open data van de Rechtspraak" });
    const root = parseXml(result.data, "De open data van de Rechtspraak")["open-rechtspraak"];
    if (!root || typeof root !== "object") throw new ToolError("SOURCE_INVALID_RESPONSE", "De open data van de Rechtspraak gaf een onverwacht antwoord", 502);
    const descriptions = root.RDF?.Description || [];
    const meta = descriptions.find((item) => !item["@about"]) || descriptions[0] || {};
    const subjects = (meta.subject || []).map((item) => clean(textOf(item), 120)).filter(Boolean);
    const decision = root.uitspraak;
    const sections = decision && typeof decision === "object" ? [].concat(decision.section || []) : [];
    const beslissing = sections.find((section) => section?.["@role"] === "beslissing");
    const whole = clean(textOf(decision), 2_000_000) || "";
    const full = whole.length > settings.max_text_chars ? whole.slice(0, settings.max_text_chars + 1) : whole;
    // Uitspraken van de Raad van State hebben geen secties; de beslissing staat dan na het kopje Beslissing.
    const heading = whole.lastIndexOf(" Beslissing ");
    const decisionText = beslissing ? clean(textOf(beslissing), 3000) : heading > 0 ? clean(whole.slice(heading + 12, heading + 2500).split(/ (Aldus vastgesteld|Aldus gewezen|Uitgesproken in het openbaar|BIJLAGE) /)[0], 2000) : null;
    const truncated = full.length > settings.max_text_chars;
    return envelope({ action: "uitspraak", uitspraak: {
      ecli, url: DEEPLINK + encodeURIComponent(ecli),
      instantie: clean(textOf(meta.creator), 150), uitspraakdatum: dateOf(meta.date), publicatiedatum: dateOf(meta.issued),
      zaaknummers: (meta.zaaknummer || []).map((item) => clean(textOf(item), 80)).filter(Boolean).slice(0, 10),
      rechtsgebieden: subjects.slice(0, 10), procedure: clean(textOf(meta.procedure), 150),
      inhoudsindicatie: clean(textOf(root.inhoudsindicatie), 3000),
      beslissing: decisionText,
      tekst: truncated ? full.slice(0, settings.max_text_chars) : full || null, tekst_afgekapt: truncated,
    } }, result.fetched_at);
  }

  async function run(body, settings) {
    if (!ACTIONS.includes(body.action)) invalid(`action moet een van deze zijn: ${ACTIONS.join(", ")}`);
    requireConfigured();
    return body.action === "zoeken" ? zoeken(body, settings) : uitspraak(body, settings);
  }

  async function test() {
    return connection.test(async () => {
      requireConfigured();
      source.clear();
      const url = new URL(`${base}/uitspraken/zoeken`);
      url.searchParams.set("creator", INSTANTIES.raad_van_state.uri);
      url.searchParams.set("max", "1");
      const result = await source.request(url.href, { format: "xml" });
      if (!parseXml(result.data, "De open data van de Rechtspraak").feed) throw new ToolError("SOURCE_INVALID_RESPONSE", "De open data van de Rechtspraak gaf een onverwacht antwoord", 502);
    });
  }

  return { run, status: connection.status, test };
}

async function rechtspraakTool(body, config, service) {
  if (!service) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met de Rechtspraak is niet beschikbaar", 503);
  return service.run(body, config.koppelingen.rechtspraak);
}

module.exports = { createRechtspraakService, rechtspraakTool, INSTANTIES, RECHTSGEBIEDEN, ACTIONS, NOTICE };
