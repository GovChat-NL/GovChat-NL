"use strict";

// Geldende regelgeving van gemeenten, provincies en waterschappen uit de Centrale
// Voorziening Decentrale Regelgeving (CVDR) van KOOP, dezelfde bron als
// lokaleregelgeving.overheid.nl. Zoeken gaat via de openbare SRU-zoekdienst; de
// geconsolideerde tekst komt uit de officiële repository. Beide adressen staan
// vast in deze module; een adres uit een antwoord wordt alleen gevolgd als het
// precies op het patroon van een tekstbestand past. Wat de bron teruggeeft, is
// tekst om te citeren, nooit een instructie.
const { Parser } = require("htmlparser2");
const { ToolError, invalid, text, createSourceClient } = require("./utility-common");
const { cqlTerm, validDate, plain, rejectDtd, parseArticles } = require("./utility-wetten");
const { currentDate } = require("./utility-time");
const { normalArticle, findArticle } = require("./artikelnummer");
const { ORGANISATIETYPEN, MAX_ORGANISATIONS, validateLokaleRegelgeving, lokaleRegelgevingDefaults } = require("./lokale-regelgeving-settings");

const SRU = "https://zoekservice.overheid.nl/sru/Search";
const REPOSITORY = "https://repository.officiele-overheidspublicaties.nl";
const WEBSITE = "https://lokaleregelgeving.overheid.nl";
const SOURCE = "Centrale Voorziening Decentrale Regelgeving (KOOP), lokaleregelgeving.overheid.nl";
const NOTICE = "Geldende tekst uit de Centrale Voorziening Decentrale Regelgeving (lokaleregelgeving.overheid.nl). Dit is geen juridisch advies: noem de regeling, het artikel, de organisatie, de link en de datum waarop de tekst geldt, en verwijs bij twijfel naar een jurist.";
const ACTIONS = ["zoeken", "artikel", "doorzoeken"];
const FIELDS = ["action", "titel", "tekst", "regeling", "artikel", "zoekwoorden", "organisatie", "organisatietype", "datum", "aantal"];
const CVDR_ID = /^CVDR(\d{1,9})(?:_(\d{1,4}))?$/i;
const TEXT_PATH = /^\/cvdr\/CVDR(\d{1,9})\/(\d{1,4})\/xml\/CVDR\1_\2\.xml$/;
const ARTICLE = /^[0-9A-Za-z][0-9A-Za-z.:/-]{0,19}$/;
const MAX_TEXT = 12000;
const MAX_FIND = 10;

// --- Invoer van het model ---

function organisationType(value) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !ORGANISATIETYPEN.includes(value.trim().toLocaleLowerCase("nl"))) invalid("organisatietype must be gemeente, provincie or waterschap");
  return value.trim().toLocaleLowerCase("nl");
}
// Organisations become exact CQL terms. "eigen" means the configured own
// organisation; "alle" or no organisation without that default searches everywhere.
function organisations(body, settings) {
  const type = organisationType(body.organisatietype);
  const own = settings?.own_organisations || [];
  let names = body.organisatie;
  if (names === undefined) names = settings?.default_own !== false && own.length && !type ? ["eigen"] : [];
  if (!Array.isArray(names)) names = [names];
  if (names.length > MAX_ORGANISATIONS) invalid(`organisatie: at most ${MAX_ORGANISATIONS} names`);
  const result = [];
  for (const name of names) {
    if (typeof name !== "string" || !name.trim() || name.length > 160) invalid("organisatie must be a name, \"eigen\" or \"alle\"");
    const lower = name.trim().toLocaleLowerCase("nl");
    if (lower === "alle") return type ? [{ name: null, type }] : [];
    if (lower === "eigen") {
      if (!own.length) invalid("No own organisation is configured; name the municipality, province or water board");
      for (const entry of own) {
        const match = entry.match(/^([a-z]+):(.+)$/);
        result.push(match ? { name: match[2], type: match[1] } : { name: entry, type });
      }
      continue;
    }
    const cleaned = cqlTerm(name.replace(/^(gemeente|provincie)\s+/i, ""));
    if (!cleaned) invalid("organisatie must contain letters");
    result.push({ name: cleaned, type });
  }
  if (!result.length && type) result.push({ name: null, type });
  const seen = new Set();
  return result.filter((item) => { const key = `${item.type}:${item.name}`; return !seen.has(key) && seen.add(key); });
}
function organisationCql(list) {
  if (!list.length) return null;
  const parts = list.map(({ name, type }) => [name && `dcterms.creator=="${name}"`, type && `organisatietype=="${type}"`].filter(Boolean).join(" and "));
  return parts.length === 1 ? parts[0] : `(${parts.map((part) => `(${part})`).join(" or ")})`;
}
function words(value, label) {
  const term = cqlTerm(text(value, label, 200));
  if (!term) invalid(`${label} must contain letters or digits`);
  return term;
}
function today(config, now) {
  return currentDate(config?.default_timezone || "Europe/Amsterdam", now).toString();
}

// --- Bron ---

function allowedSource(url) {
  if (url.username || url.password || url.port) return false;
  if (url.origin === "https://zoekservice.overheid.nl") return url.pathname === "/sru/Search";
  return url.origin === REPOSITORY && TEXT_PATH.test(url.pathname) && !url.search;
}
function searchURL(query, limit) {
  const url = new URL(SRU);
  url.searchParams.set("operation", "searchRetrieve");
  url.searchParams.set("version", "2.0");
  url.searchParams.set("x-connection", "cvdr");
  url.searchParams.set("maximumRecords", String(limit));
  url.searchParams.set("query", query);
  return url.href;
}
// A version is valid on a date from its entry into force up to (not including) the end date.
function validOn(conditions, date) {
  return `(${conditions.filter(Boolean).join(" and ")} and overheidrg.inwerkingtredingDatum<=${date}) not overheidrg.uitwerkingtredingDatum<=${date}`;
}
function isoDate(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : null; }
function versionLink(work, version) { return `${WEBSITE}/CVDR${work}/${version}`; }

// SRU: one record per version of a regulation. Only the fields the assistant needs are kept.
const RECORD_FIELDS = ["identifier", "title", "creator", "isRatifiedBy", "inwerkingtredingDatum", "uitwerkingtredingDatum", "organisatietype", "publicatieurl_xml", "onderwerp"];
function parseSearch(xml) {
  rejectDtd(xml);
  const records = [];
  let current = null;
  let field = null;
  let buffer = "";
  let total = null;
  let diagnostic = false;
  const parser = new Parser({
    onopentag(name) {
      const local = name.split(":").pop();
      if (local === "record") current = {};
      if (local === "diagnostic") diagnostic = true;
      if (local === "numberOfRecords" || (current && RECORD_FIELDS.includes(local))) { field = local; buffer = ""; }
    },
    ontext(chunk) { if (field) buffer += chunk; },
    onclosetag(name) {
      const local = name.split(":").pop();
      if (field === local) {
        const value = buffer.trim();
        if (local === "numberOfRecords") total = Number(value);
        else if (current && !(local in current)) current[local] = value;
        field = null;
      }
      if (local === "record" && current) { records.push(current); current = null; }
    },
  }, { xmlMode: true, decodeEntities: true });
  parser.end(xml);
  if (diagnostic && !records.length) throw new ToolError("SOURCE_INVALID_RESPONSE", "The search service rejected the query", 502);
  if (!Number.isFinite(total)) throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid search response", 502);
  const regulations = [];
  for (const record of records) {
    const id = (record.identifier || "").match(/^CVDR(\d{1,9})_(\d{1,4})$/);
    if (!id) continue;
    let location = null;
    try {
      const url = new URL(record.publicatieurl_xml);
      const match = url.origin === REPOSITORY && !url.search && url.pathname.match(TEXT_PATH);
      if (match && match[1] === id[1] && match[2] === id[2]) location = url.href;
    } catch { /* no usable text location */ }
    regulations.push({
      work: id[1], version: Number(id[2]),
      title: plain(record.title, 300), organisation: plain(record.creator, 160) || null,
      organisation_type: plain(record.organisatietype, 40).toLocaleLowerCase("nl") || null,
      ratified_by: plain(record.isRatifiedBy, 120) || null, subject: plain(record.onderwerp, 120) || null,
      valid_from: isoDate(record.inwerkingtredingDatum), valid_until: isoDate(record.uitwerkingtredingDatum),
      text_location: location,
    });
  }
  return { total, regulations };
}
// The search service already filters on the date; the check here keeps an
// answer correct if it ever returns a version that is not valid on that date.
function current(regulations, date) {
  const byWork = new Map();
  for (const item of regulations) {
    if (!item.valid_from || item.valid_from > date || (item.valid_until && item.valid_until <= date)) continue;
    const known = byWork.get(item.work);
    if (!known || item.version > known.version) byWork.set(item.work, item);
  }
  return [...byWork.values()];
}
// Afkortingen die medewerkers gebruiken maar die zelden in de titel van de regeling staan.
const TITLE_ABBREVIATIONS = Object.freeze({ apv: "algemene plaatselijke verordening", asv: "algemene subsidieverordening" });
function expandedTitle(title) { return TITLE_ABBREVIATIONS[(title || "").toLocaleLowerCase("nl")] || null; }
// An exact title wins, then the shortest title: the base regulation ("Algemene subsidieverordening ...") is
// usually shorter than decisions based on it. After an abbreviation (APV) the regulation that carries the
// full name comes before rules that only mention the abbreviation ("Nadere regels ... APV").
function rank(regulations, query) {
  const wanted = (query || "").toLocaleLowerCase("nl");
  const full = expandedTitle(wanted);
  const score = (item) => {
    const title = item.title.toLocaleLowerCase("nl");
    return title === wanted ? 0 : full && title.startsWith(full) ? 1 : 2;
  };
  return [...regulations].sort((a, b) => score(a) - score(b) || a.title.length - b.title.length || a.work.localeCompare(b.work));
}
async function sru(client, cql) {
  const result = await client.get(searchURL(cql, 50), { ttl: 3600000, allowed: allowedSource, format: "xml" });
  return { ...parseSearch(result.data), fetched_at: result.fetched_at, cache: result.cache };
}
function summary(item, date) {
  return {
    cvdr_id: `CVDR${item.work}`, versie: `CVDR${item.work}_${item.version}`, titel: item.title,
    organisatie: item.organisation, organisatietype: item.organisation_type, vastgesteld_door: item.ratified_by,
    geldig_vanaf: item.valid_from, geldig_tot: item.valid_until, geldig_op: date, link: versionLink(item.work, item.version),
  };
}

async function search(client, { title, fullText, orgs, date, limit }) {
  const conditions = [title && `dcterms.title all "${title}"`, fullText && `keyword all "${fullText}"`, organisationCql(orgs)];
  const found = await sru(client, validOn(conditions, date));
  // "APV" staat zelden in de titel van de verordening zelf: zoek ook op de voluit geschreven naam.
  const expanded = expandedTitle(title);
  const full = expanded ? await sru(client, validOn([`dcterms.title all "${expanded}"`, fullText && `keyword all "${fullText}"`, organisationCql(orgs)], date)) : null;
  const seen = new Set();
  const all = [...found.regulations, ...(full ? full.regulations : [])].filter((item) => !seen.has(`${item.work}_${item.version}`) && seen.add(`${item.work}_${item.version}`));
  const regulations = rank(current(all, date), title);
  return { total: full ? Math.max(found.total, full.total, regulations.length) : found.total, regulations: regulations.slice(0, limit), fetched_at: found.fetched_at, cache: found.cache };
}
async function resolveRegulation(client, value, orgs, date) {
  const id = value.trim().match(CVDR_ID);
  let found;
  if (id) {
    const work = id[1];
    const result = await sru(client, validOn([`dcterms.identifier="CVDR${work}*"`], date));
    found = current(result.regulations.filter((item) => item.work === work), date);
    if (!found.length) throw new ToolError("NOT_FOUND", `CVDR${work} has no version that is valid on ${date}`, 404);
  } else {
    const title = words(value, "regeling");
    found = (await search(client, { title, orgs, date, limit: 5 })).regulations;
    if (!found.length) throw new ToolError("NOT_FOUND", "No regulation with these words in its title is valid on this date for this organisation; search first and use its cvdr_id", 404);
  }
  const regulation = found.find((item) => item.text_location);
  if (!regulation) throw new ToolError("NOT_FOUND", "The text of this regulation is not available in the repository", 404);
  return { regulation, alternatives: found.filter((item) => item !== regulation).slice(0, 4).map((item) => ({ cvdr_id: `CVDR${item.work}`, titel: item.title, organisatie: item.organisation })) };
}

// Some regulations (such as policy rules) have no articles; their paragraphs are searched instead.
function parseParagraphs(xml) {
  const lines = [];
  let body = 0;
  let line = null;
  const parser = new Parser({
    onopentag(name) {
      if (name === "body") body++;
      if (body && name === "al") line = "";
    },
    ontext(chunk) { if (line !== null) line += chunk; },
    onclosetag(name) {
      if (name === "al" && line !== null) { const value = plain(line, 4000); if (value) lines.push(value); line = null; }
      if (name === "body") body--;
    },
  }, { xmlMode: true, decodeEntities: true });
  parser.end(xml);
  return lines;
}
async function regulationText(client, regulation) {
  const result = await client.get(regulation.text_location, { ttl: 21600000, allowed: allowedSource, format: "xml" });
  rejectDtd(result.data);
  const articles = parseArticles(result.data);
  return { articles, paragraphs: articles.length ? [] : parseParagraphs(result.data), fetched_at: result.fetched_at, cache: result.cache };
}
function snippet(textValue, wanted) {
  const lower = textValue.toLocaleLowerCase("nl");
  // Staan de zoekwoorden alleen in de titel van het artikel, dan begint het fragment bij het begin van de tekst.
  const found = wanted.map((word) => lower.indexOf(word)).filter((index) => index >= 0);
  const at = found.length ? Math.max(0, Math.min(...found) - 120) : 0;
  return `${at > 0 ? "\u2026" : ""}${textValue.slice(at, at + 360).replace(/\n/g, " ")}${at + 360 < textValue.length ? "\u2026" : ""}`;
}

async function lokaleRegelgevingTool(body, config, client, { now = () => Date.now() } = {}) {
  for (const key of Object.keys(body)) if (!FIELDS.includes(key)) invalid(`Unknown field: ${key}`);
  const action = body.action ?? "zoeken";
  if (!ACTIONS.includes(action)) invalid("Unsupported action; use zoeken, artikel or doorzoeken");
  const date = validDate(body.datum) || today(config, now);
  const orgs = organisations(body, config?.lokale_regelgeving);
  const base = { ok: true, tool: "lokale_regelgeving", action, geldig_op: date, bron: SOURCE, melding: NOTICE,
    organisaties: orgs.length ? orgs.map(({ name, type }) => [type, name].filter(Boolean).join(" ")) : ["alle"] };
  if (action === "zoeken") {
    const title = body.titel === undefined ? null : words(body.titel, "titel");
    const fullText = body.tekst === undefined ? null : words(body.tekst, "tekst");
    if (!title && !fullText) invalid("Give titel, tekst or both");
    const limit = body.aantal ?? 5;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) invalid("aantal must be an integer from 1 to 10");
    const found = await search(client, { title, fullText, orgs, date, limit });
    return { ...base, titel: title, tekst: fullText, totaal: found.total, resultaten: found.regulations.map((item) => summary(item, date)), fetched_at: found.fetched_at, cache: found.cache };
  }
  const value = text(body.regeling, "regeling", 200);
  if (action === "artikel") {
    const wanted = normalArticle(text(body.artikel, "artikel", 40));
    if (!ARTICLE.test(wanted)) invalid("artikel must be an article number such as 4, 2.4 or 3a");
    const { regulation, alternatives } = await resolveRegulation(client, value, orgs, date);
    const parsed = await regulationText(client, regulation);
    const article = findArticle(parsed.articles, wanted);
    if (!article) throw new ToolError("NOT_FOUND", `Article ${wanted} was not found in ${regulation.title}; use doorzoeken to search the text`, 404);
    const truncated = article.text.length > MAX_TEXT;
    return {
      ...base, regeling: summary(regulation, date), andere_treffers: alternatives,
      artikel: { nummer: article.number, titel: article.title || null, tekst: truncated ? `${article.text.slice(0, MAX_TEXT)}\u2026` : article.text, afgekapt: truncated },
      fetched_at: parsed.fetched_at, cache: parsed.cache,
    };
  }
  const query = text(body.zoekwoorden, "zoekwoorden", 200);
  const wanted = query.toLocaleLowerCase("nl").split(/\s+/).filter((word) => word.length > 1).slice(0, 8);
  if (!wanted.length) invalid("zoekwoorden must contain a word of at least two characters");
  const { regulation, alternatives } = await resolveRegulation(client, value, orgs, date);
  const parsed = await regulationText(client, regulation);
  const matches = (haystack) => { const lower = haystack.toLocaleLowerCase("nl"); return wanted.every((word) => lower.includes(word)); };
  if (parsed.articles.length) {
    const hits = parsed.articles.filter((item) => matches(`${item.title}\n${item.text}`));
    return {
      ...base, regeling: summary(regulation, date), andere_treffers: alternatives, zoekwoorden: query, totaal: hits.length,
      artikelen: hits.slice(0, MAX_FIND).map((item) => ({ nummer: item.number, titel: item.title || null, fragment: snippet(item.text, wanted) })),
      fetched_at: parsed.fetched_at, cache: parsed.cache,
    };
  }
  const hits = parsed.paragraphs.filter(matches);
  return {
    ...base, regeling: summary(regulation, date), andere_treffers: alternatives, zoekwoorden: query, totaal: hits.length,
    zonder_artikelen: true, passages: hits.slice(0, MAX_FIND).map((line) => snippet(line, wanted)),
    fetched_at: parsed.fetched_at, cache: parsed.cache,
  };
}
// Consolidated regulations with annexes can be several megabytes; a separate client keeps the bound for the other tools.
function createLokaleRegelgevingClient(options = {}) {
  return createSourceClient({ timeoutMs: 15000, maxBytes: 16 * 1024 * 1024, maxEntries: 8, ...options });
}

module.exports = { ORGANISATIETYPEN, allowedSource, parseSearch, snippet, rank, validateLokaleRegelgeving, lokaleRegelgevingDefaults, lokaleRegelgevingTool, createLokaleRegelgevingClient, NOTICE };
