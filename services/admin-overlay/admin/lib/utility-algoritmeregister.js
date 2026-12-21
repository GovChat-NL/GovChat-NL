"use strict";

// Algoritmeregister van de Nederlandse overheid (BZK, algoritmes.overheid.nl) via de openbare lees-API van
// het register: dezelfde API die de website gebruikt (broncode: github.com/MinBZK/algoritmeregister).
// Zonder sleutel; de aanlever-API voor organisaties gebruikt deze tool niet. Er gaat alleen de zoekterm en
// de gekozen filters heen. De tool geeft de beschrijving van algoritmes door, zonder contactadressen.

const { Parser } = require("htmlparser2");
const { ToolError, invalid } = require("./utility-common");

const ORIGIN = "https://algoritmes.overheid.nl";
const SEARCH_PATH = "/api/algoritme/NLD";
const SOURCE_NAME = "Algoritmeregister van de Nederlandse overheid (algoritmes.overheid.nl)";
const NOTICE = "Beschrijvingen zoals overheidsorganisaties ze zelf in het Algoritmeregister hebben gepubliceerd. Het register is niet volledig: niet elke organisatie heeft al haar algoritmes geregistreerd. Hergebruik van de inhoud is toegestaan.";
const ACTIONS = Object.freeze({
  search: ["action", "query", "organisatie", "organisatietype", "categorie", "limit", "pagina"],
  details: ["action", "id"],
});
// Publicatiecategorie in de bron.
const CATEGORIES = Object.freeze({
  impactvol: "Impactvolle algoritmes",
  hoog_risico_ai: "Hoog-risico AI-systeem",
  overig: "Overige algoritmes",
});
// Organisatietype in de bron (OrgType in de API van het register).
const ORGANISATION_TYPES = Object.freeze(["adviescollege", "agentschap", "brandweer", "caribisch_openbaar_lichaam", "gemeente", "grensoverschrijdend_regionaal_samenwerkingsorgaan", "hoog_college_van_staat", "interdepartementale_commissie", "kabinet_van_de_koning", "koepelorganisatie", "ministerie", "omgevingsdienst", "openbaar_lichaam_voor_beroep_en_bedrijf", "organisatie_met_overheidsbemoeienis", "organisatieonderdeel", "politie", "provincie", "regionaal_samenwerkingsverband", "rechtspraak", "regionaal_samenwerkingsorgaan", "waterschap", "zelfstandig_bestuursorgaan", "overig", "veiligheidsregio", "inspectie"]);
const MAX_LIMIT = 25;
// Velden van één registratie die de tool doorgeeft, met een leesbare naam.
const DETAIL_FIELDS = Object.freeze({
  goal: "doel", impact: "impact", proportionality: "afwegingen", decision_making_process: "besluitvorming",
  documentation: "documentatie", lawful_basis: "wettelijke_grondslag", objection_procedure: "bezwaar",
  source_data: "gebruikte_gegevens", methods_and_models: "methoden_en_modellen", human_intervention: "menselijke_tussenkomst",
  risks: "risicobeheer", monitoring: "monitoring", performance_standard: "prestatienorm",
});

function allowedSource(url) {
  if (url.origin !== ORIGIN || url.username || url.password || url.search) return false;
  return url.pathname === SEARCH_PATH || /^\/api\/algoritme\/NLD\/\d{4,12}$/.test(url.pathname);
}

// --- Invoer ---

function plainText(value, label, maximum) {
  if (typeof value !== "string" || value.length > maximum) invalid(`${label} moet een tekst van hooguit ${maximum} tekens zijn`);
  const cleaned = value.normalize("NFC").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) invalid(`${label} mag niet leeg zijn`);
  return cleaned;
}
function integer(value, label, minimum, maximum, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < minimum || value > maximum) invalid(`${label} moet een geheel getal van ${minimum} tot ${maximum} zijn`);
  return value;
}
function larsOf(value) {
  const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof id !== "string" || !/^\d{4,12}$/.test(id.trim())) invalid("id moet het nummer van een registratie zijn, zoals 88145932");
  return id.trim();
}

// --- Uitvoer ---

// HTML uit de bron wordt platte tekst: geen opmaak, geen links in de tekst, alleen leesbare zinnen.
const BLOCKS = new Set(["p", "div", "li", "br", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table"]);
function htmlText(value, maximum = 2000) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  let out = "";
  const parser = new Parser({
    ontext(text) { out += text; },
    onopentag(name) { if (name === "li") out += "\n- "; else if (BLOCKS.has(name)) out += "\n"; },
    onclosetag(name) { if (BLOCKS.has(name)) out += "\n"; },
  }, { decodeEntities: true });
  parser.write(value);
  parser.end();
  const cleaned = out.replace(/[\u0000-\u0009\u000b-\u001f\u00a0]+/g, " ").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{2,}/g, "\n").trim();
  if (!cleaned || /^(nvt|n\.v\.t\.?|geen|-)$/i.test(cleaned)) return undefined;
  return cleaned.length > maximum ? `${cleaned.slice(0, maximum - 1).trimEnd()}…` : cleaned;
}
function safeLink(value) {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password ? url.href.slice(0, 500) : undefined;
  } catch { return undefined; }
}
function list(value) {
  const items = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const cleaned = items.filter((item) => typeof item === "string").map((item) => htmlText(item, 100)).filter(Boolean).slice(0, 10);
  return cleaned.length ? cleaned : undefined;
}
function grouping(value) {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((item) => item && typeof item.title === "string" && item.title.trim()).slice(0, 15)
    .map((item) => Object.fromEntries(Object.entries({ titel: htmlText(item.title, 200), link: safeLink(item.link) }).filter(([, v]) => v)));
  return items.length ? items : undefined;
}
function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ""));
}
function summary(item) {
  if (!item || typeof item !== "object" || typeof item.lars !== "string" || !/^\d{4,12}$/.test(item.lars) || typeof item.name !== "string") {
    throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid Algoritmeregister result", 502);
  }
  return compact({
    id: item.lars, naam: htmlText(item.name, 300), organisatie: htmlText(item.organization, 200), afdeling: htmlText(item.department, 200),
    korte_omschrijving: htmlText(item.description_short, 800), status: htmlText(item.status, 60),
    publicatiecategorie: htmlText(item.publication_category, 60), onderwerpen: list(item.category),
    in_gebruik_sinds: htmlText(item.begin_date, 20), buiten_gebruik_sinds: htmlText(item.end_date, 20),
    link: `${ORIGIN}/nl/algoritme/${item.lars}`,
  });
}
function details(item) {
  const result = summary(item);
  for (const [field, name] of Object.entries(DETAIL_FIELDS)) {
    const text = htmlText(item[field]);
    if (text) result[name] = text;
  }
  return compact({
    ...result,
    leverancier: htmlText(item.provider, 200),
    wetten: grouping(item.lawful_basis_grouping),
    impacttoetsen: grouping(item.impacttoetsen_grouping) || list(item.impacttoetsen),
    bronnen: grouping(item.source_data_grouping),
    website: safeLink(item.website), verwerkingsregister: safeLink(item.process_index_url),
    gepubliceerd_op: typeof item.create_dt === "string" ? item.create_dt.slice(0, 10) : undefined,
  });
}

const CODE_PATTERN = /^[a-z]{2,5}\d{1,8}$/;
function organisationEntry(item) {
  const code = typeof item.key === "string" && CODE_PATTERN.test(item.key) ? item.key : undefined;
  return compact({ naam: htmlText(item.label, 200), code, aantal: item.count });
}
// Zoekt de code van een organisatie bij haar naam. Een code (zoals gm0935) gaat ongewijzigd door.
async function organisationCode(name, client) {
  if (CODE_PATTERN.test(name.toLowerCase())) return { code: name.toLowerCase(), candidates: [] };
  const lookup = { page: 1, limit: 1, searchtext: name, sort_option: "sort_name" };
  const fetched = await client.get(`${ORIGIN}${SEARCH_PATH}`, { ttl: 3600000, allowed: allowedSource, body: lookup });
  const organisations = fetched.data?.filter_data?.organisation;
  if (!Array.isArray(organisations)) throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid Algoritmeregister response", 502);
  const candidates = organisations.filter((item) => typeof item?.label === "string" && Number.isSafeInteger(item.count))
    .map(organisationEntry).filter((item) => item.naam && item.code);
  const wanted = name.toLocaleLowerCase("nl");
  const match = candidates.find((item) => item.naam.toLocaleLowerCase("nl") === wanted);
  return { code: match?.code, candidates: candidates.slice(0, 25), fetched_at: fetched.fetched_at, cache: fetched.cache };
}

async function algoritmeregisterTool(body, client) {
  const action = body.action ?? "search";
  const allowed = ACTIONS[action];
  if (!allowed) invalid("Unsupported action; use search or details");
  for (const key of Object.keys(body)) if (!allowed.includes(key)) invalid(`Unknown field for ${action}: ${key}`);
  const common = { source: SOURCE_NAME, source_url: ORIGIN, notice: NOTICE };
  if (action === "details") {
    const id = larsOf(body.id);
    let fetched;
    try { fetched = await client.get(`${ORIGIN}${SEARCH_PATH}/${id}`, { ttl: 3600000, allowed: allowedSource }); }
    catch (error) {
      if (error instanceof ToolError && error.message === "Source returned HTTP 404") {
        throw new ToolError("NOT_FOUND", "Er is geen gepubliceerde registratie met dit id in het Algoritmeregister", 404);
      }
      throw error;
    }
    if (!fetched.data || typeof fetched.data !== "object" || Array.isArray(fetched.data)) {
      throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid Algoritmeregister response", 502);
    }
    return { ok: true, action, algoritme: details(fetched.data), ...common, fetched_at: fetched.fetched_at, cache: fetched.cache };
  }
  const request = { page: integer(body.pagina, "pagina", 1, 100, 1), limit: integer(body.limit, "limit", 1, MAX_LIMIT, 10), sort_option: "sort_name" };
  if (body.query !== undefined) request.searchtext = plainText(body.query, "query", 200);
  const organisationName = body.organisatie === undefined ? undefined : plainText(body.organisatie, "organisatie", 200);
  if (body.organisatietype !== undefined) {
    if (!ORGANISATION_TYPES.includes(body.organisatietype)) invalid(`organisatietype moet een van deze waarden zijn: ${ORGANISATION_TYPES.join(", ")}`);
    request.organisationtype = body.organisatietype;
  }
  if (body.categorie !== undefined) {
    if (!Object.hasOwn(CATEGORIES, body.categorie)) invalid(`categorie moet een van deze waarden zijn: ${Object.keys(CATEGORIES).join(", ")}`);
    request.publicationcategory = CATEGORIES[body.categorie];
  }
  if (!request.searchtext && !organisationName && !request.organisationtype && !request.publicationcategory) {
    invalid("Geef een zoekterm (query) of een filter (organisatie, organisatietype of categorie)");
  }
  if (organisationName) {
    // Het register filtert op de organisatiecode (zoals ws0665), niet op de naam. Een naam zoekt de tool
    // eerst op in de organisaties die bij die naam als zoekterm horen; alleen een exacte naam telt.
    const found = await organisationCode(organisationName, client);
    if (!found.code) {
      return compact({
        ok: true, action, query: request.searchtext, organisatie: organisationName, pagina: request.page, total: 0, count: 0, results: [],
        organisaties_in_treffers: found.candidates.length ? found.candidates : undefined,
        message: found.candidates.length
          ? "Er staat geen organisatie met precies deze naam in het Algoritmeregister. Kies een naam of code uit organisaties_in_treffers en zoek opnieuw; trek geen conclusie dat de organisatie geen algoritmes gebruikt."
          : "Deze organisatie staat niet in het Algoritmeregister. Het register is niet volledig: trek geen conclusie dat de organisatie geen algoritmes gebruikt.",
        ...common, search_url: `${ORIGIN}/nl/algoritme`, fetched_at: found.fetched_at, cache: found.cache,
      });
    }
    request.organisation = found.code;
  }
  const fetched = await client.get(`${ORIGIN}${SEARCH_PATH}`, { ttl: 900000, allowed: allowedSource, body: request });
  const data = fetched.data;
  if (!data || !Array.isArray(data.results) || data.results.length > 100 || !Number.isSafeInteger(data.total_count)) {
    throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid Algoritmeregister response", 502);
  }
  const results = data.results.map(summary);
  // De organisaties in de treffers, met hun exacte naam: daarmee kan het model verder filteren.
  const organisations = Array.isArray(data.filter_data?.organisation)
    ? data.filter_data.organisation.filter((item) => typeof item?.label === "string" && Number.isSafeInteger(item.count)).slice(0, 25)
      .map(organisationEntry).filter((item) => item.naam)
    : undefined;
  return compact({
    ok: true, action, query: request.searchtext, organisatie: organisationName, organisatiecode: request.organisation, organisatietype: request.organisationtype,
    categorie: request.publicationcategory, pagina: request.page, total: data.total_count, count: results.length, results,
    organisaties_in_treffers: organisations?.length ? organisations : undefined,
    message: results.length ? undefined : "Geen registraties gevonden in het Algoritmeregister. Zoek ruimer of met andere woorden; trek geen conclusie dat een organisatie geen algoritmes gebruikt.",
    ...common, search_url: `${ORIGIN}/nl/algoritme`, fetched_at: fetched.fetched_at, cache: fetched.cache,
  });
}

module.exports = { algoritmeregisterTool, allowedSource, htmlText, summary, details, CATEGORIES, ORGANISATION_TYPES, SOURCE_NAME, NOTICE };
