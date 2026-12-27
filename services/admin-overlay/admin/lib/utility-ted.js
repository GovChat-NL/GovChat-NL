"use strict";

// TED: Europese aanbestedingen (aankondigingen en gunningen boven de Europese drempels) zoeken via de open
// zoek-API van Tenders Electronic Daily van de EU (api.ted.europa.eu, v3). Geen sleutel. Alleen de zoekwoorden
// en filters gaan naar de bron, nooit het gesprek. Nederlandse aanbestedingen boven de drempels staan via
// TenderNed ook in TED. Zie docs/ted-aanbestedingen.md.
const { ToolError, invalid } = require("./utility-common");
const { object, string, baseUrl, safeLink, clean, integerOf, isoDate, plainTerms, createSourceRequest, createConnectionStatus, hostOf } = require("./utility-external");

const DEFAULT_BASE = "https://api.ted.europa.eu";
const SEARCH_PATH = "/v3/notices/search";
const NOTICE_URL = "https://ted.europa.eu/nl/notice/-/detail/";
const SOURCE_NAME = "TED, Tenders Electronic Daily (Publicatiebureau van de Europese Unie)";
const NOTICE = "Aankondigingen uit TED, het Europese publicatieblad voor aanbestedingen boven de Europese drempels. Kleinere opdrachten staan alleen op TenderNed of bij de aanbestedende dienst. Controleer de voorwaarden en termijnen altijd in de aankondiging zelf.";
const ACTIONS = Object.freeze(["zoeken"]);
const FIELDS = Object.freeze(["publication-number", "notice-title", "buyer-name", "buyer-country", "publication-date", "notice-type", "classification-cpv"]);
// Soorten aankondigingen (eForms): aankondiging van een opdracht, gunning, vooraankondiging.
const KINDS = Object.freeze({
  aankondiging: ["cn-standard", "cn-social", "cn-desg"],
  gunning: ["can-standard", "can-social", "can-desg", "can-tran", "can-modif"],
  vooraankondiging: ["pin-only", "pin-buyer", "pin-rtl", "pin-tran", "pin-cfc-standard", "pin-cfc-social"],
  marktconsultatie: ["pmc"],
});
const LANGUAGES = Object.freeze(["nld", "eng", "deu", "fra"]);
const COUNTRY = /^[A-Z]{3}$/;
const CPV = /^\d{8}$/;

// TED geeft meertalige velden als { nld: "...", eng: "..." } of { nld: ["..."] }.
function pick(value, maximum = 300) {
  if (typeof value === "string") return clean(value, maximum);
  if (Array.isArray(value)) return pick(value[0], maximum);
  if (!object(value)) return null;
  for (const language of LANGUAGES) if (value[language] !== undefined) return pick(value[language], maximum);
  const first = Object.values(value)[0];
  return first === undefined ? null : pick(first, maximum);
}
function list(value, maximum = 10) {
  return [...new Set((Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]).map((item) => clean(String(item), 40)).filter(Boolean))].slice(0, maximum);
}
function kindOf(type) {
  const value = string(Array.isArray(type) ? type[0] : type).toLowerCase();
  const found = Object.entries(KINDS).find(([, types]) => types.includes(value));
  return found ? found[0] : value || null;
}
const compactDate = (value) => value.replace(/-/g, "");

function createTedService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let base = null;
  let configurationError = null;
  try { base = baseUrl(env.TED_API_BASE_URL, DEFAULT_BASE, "TED_API_BASE_URL"); } catch (error) { configurationError = error.message; }
  const source = createSourceRequest({ label: "TED", fetchImpl, now, cacheTtlMs: 15 * 60 * 1000 });
  const connection = createConnectionStatus({ now, describe: () => ({ key_required: false, key_configured: null, api_host: hostOf(base), configuration_error: configurationError }) });

  function requireConfigured() {
    if (configurationError) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met TED is niet goed ingesteld. Meld dit aan een beheerder.", 503);
  }
  function search(query, limit) {
    return source.request(base + SEARCH_PATH, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, fields: FIELDS, limit, page: 1, scope: "ALL", paginationMode: "PAGE_NUMBER", checkQuerySyntax: false }) });
  }

  // De zoekvraag wordt hier opgebouwd uit gecontroleerde onderdelen; vrije tekst van het model komt er alleen
  // als losse woorden (letters en cijfers) in.
  function buildQuery(body, settings) {
    const parts = [];
    const filters = {};
    if (body.zoekterm !== undefined) {
      // Woorden die in de zoektaal van TED een operator zijn (AND, OR, NOT), gaan er niet in.
      const words = plainTerms(body.zoekterm).split(" ").map((word) => word.replace(/[^\p{L}\p{N}-]/gu, "").toLocaleLowerCase("nl"))
        .filter((word) => /[\p{L}\p{N}]{2,}/u.test(word) && !["and", "or", "not"].includes(word)).slice(0, 8);
      if (words.length) { parts.push(`FT~(${words.join(" ")})`); filters.zoekterm = words.join(" "); }
    }
    const countryRaw = body.land === undefined ? settings.default_country : String(body.land).trim().toUpperCase();
    if (countryRaw) {
      if (!COUNTRY.test(countryRaw)) invalid("land moet een landcode van drie letters zijn, zoals NLD, BEL of DEU");
      parts.push(`buyer-country IN (${countryRaw})`);
      filters.land = countryRaw;
    }
    if (body.cpv !== undefined) {
      const codes = (Array.isArray(body.cpv) ? body.cpv : [body.cpv]).map((code) => String(code).replace(/-\d$/, "").trim());
      if (!codes.length || codes.length > 5 || codes.some((code) => !CPV.test(code))) invalid("cpv moet een of meer CPV-codes van acht cijfers zijn, zoals 31158100");
      parts.push(`classification-cpv IN (${codes.join(" ")})`);
      filters.cpv = codes;
    }
    if (body.soort !== undefined) {
      const kind = String(body.soort).trim().toLowerCase();
      if (!KINDS[kind]) invalid(`soort moet een van deze zijn: ${Object.keys(KINDS).join(", ")}`);
      parts.push(`notice-type IN (${KINDS[kind].join(" ")})`);
      filters.soort = kind;
    }
    const today = new Date(now()).toISOString().slice(0, 10);
    let from = isoDate(body.van, "van");
    const until = isoDate(body.tot, "tot");
    if (!from) {
      const start = new Date(`${until || today}T00:00:00Z`);
      start.setUTCFullYear(start.getUTCFullYear() - 2);
      from = start.toISOString().slice(0, 10);
    }
    if (until && from > until) invalid("van moet voor tot liggen");
    parts.push(`publication-date>=${compactDate(from)}`);
    if (until) parts.push(`publication-date<=${compactDate(until)}`);
    filters.van = from;
    filters.tot = until || null;
    if (body.koper !== undefined) {
      // De koper gaat mee in de zoekvraag aan de bron, zodat ook oudere aankondigingen van die koper meetellen.
      const words = plainTerms(body.koper, "koper", 80).split(" ").map((word) => word.replace(/[^\p{L}\p{N}-]/gu, "").toLocaleLowerCase("nl"))
        .filter((word) => /[\p{L}\p{N}]{2,}/u.test(word) && !["and", "or", "not"].includes(word)).slice(0, 6);
      if (!words.length) invalid("koper moet (een deel van) de naam van de aanbestedende dienst zijn");
      parts.push(`buyer-name~(${words.join(" ")})`);
      filters.koper = words.join(" ");
    }
    if (!filters.zoekterm && !filters.cpv) invalid("Geef een zoekterm of een CPV-code; zoeken op alleen land of periode is te breed");
    return { query: `${parts.join(" AND ")} SORT BY publication-date DESC`, filters };
  }

  async function zoeken(body, settings) {
    const { query, filters } = buildQuery(body, settings);
    const limit = Math.min(integerOf(body.limiet, "limiet", { min: 1, max: 25, fallback: settings.max_results }), settings.max_results);
    const result = await search(query, limit);
    const notices = result.data?.notices;
    if (!object(result.data) || !Array.isArray(notices)) throw new ToolError("SOURCE_INVALID_RESPONSE", "TED gaf een onverwacht antwoord", 502);
    const items = notices.filter(object).map((notice) => {
      const number = clean(string(Array.isArray(notice["publication-number"]) ? notice["publication-number"][0] : notice["publication-number"]), 30);
      if (!number || !/^\d{1,8}-\d{4}$/.test(number)) return null;
      const htmlLink = object(notice.links?.html) ? safeLink(notice.links.html.NLD || notice.links.html.ENG || Object.values(notice.links.html)[0]) : null;
      return { publicatienummer: number, titel: pick(notice["notice-title"]), koper: pick(notice["buyer-name"], 200), land: list(notice["buyer-country"], 3)[0] || null,
        publicatiedatum: /^\d{4}-\d{2}-\d{2}/.test(string(Array.isArray(notice["publication-date"]) ? notice["publication-date"][0] : notice["publication-date"]))
          ? string(Array.isArray(notice["publication-date"]) ? notice["publication-date"][0] : notice["publication-date"]).slice(0, 10) : null,
        soort: kindOf(notice["notice-type"]), cpv: list(notice["classification-cpv"], 5), url: htmlLink || NOTICE_URL + number };
    }).filter(Boolean);
    const matches = items;
    const total = Number.isSafeInteger(result.data.totalNoticeCount) ? result.data.totalNoticeCount : null;
    return { ok: true, tool: "ted", action: "zoeken", zoekopdracht: { koper: null, ...filters },
      aantal: Math.min(matches.length, limit), aanbestedingen: matches.slice(0, limit),
      totaal_bij_bron: total, meer_beschikbaar: matches.length > limit || (total !== null && total > limit),
      ...(matches.length ? {} : { hint: "Geen aanbestedingen gevonden. Probeer een ander woord (ook in het Engels), een CPV-code, een langere periode of laat het land of de koper weg." }),
      notice: NOTICE, bron: { naam: SOURCE_NAME, licentie: "Hergebruik toegestaan (beschikking 2011/833/EU)" }, fetched_at: result.fetched_at };
  }

  async function run(body, settings) {
    if (!ACTIONS.includes(body.action)) invalid(`action moet een van deze zijn: ${ACTIONS.join(", ")}`);
    requireConfigured();
    return zoeken(body, settings);
  }

  async function test() {
    return connection.test(async () => {
      requireConfigured();
      source.clear();
      const result = await search(`buyer-country IN (NLD) AND publication-date>=${compactDate(new Date(now() - 30 * 86400000).toISOString().slice(0, 10))}`, 1);
      if (!Array.isArray(result.data?.notices)) throw new ToolError("SOURCE_INVALID_RESPONSE", "TED gaf een onverwacht antwoord", 502);
    });
  }

  return { run, status: connection.status, test };
}

async function tedTool(body, config, service) {
  if (!service) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met TED is niet beschikbaar", 503);
  return service.run(body, config.koppelingen.ted);
}

module.exports = { createTedService, tedTool, KINDS, ACTIONS, NOTICE };
