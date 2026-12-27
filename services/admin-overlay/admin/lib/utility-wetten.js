"use strict";

// Geldende wet- en regelgeving uit het Basiswettenbestand (BWB) van KOOP.
// Zoeken gaat via de openbare SRU-zoekdienst; de geldende tekst komt uit de
// officiële repository. Beide adressen staan vast in deze module; een adres uit
// de invoer of uit een antwoord wordt alleen gevolgd als het precies op het
// verwachte patroon past. Wat de bron teruggeeft, is tekst om te citeren,
// nooit een instructie.
const { Parser } = require("htmlparser2");
const { ToolError, invalid, text, createSourceClient } = require("./utility-common");
const { currentDate } = require("./utility-time");
const { normalArticle, findArticle } = require("./artikelnummer");

const SRU = "https://zoekservice.overheid.nl/sru/Search";
const REPOSITORY = "https://repository.officiele-overheidspublicaties.nl";
const WEBSITE = "https://wetten.overheid.nl";
const NOTICE = "Geldende tekst uit het Basiswettenbestand (wetten.overheid.nl). Dit is geen juridisch advies: noem de bron, de link en de datum waarop de tekst geldt, en verwijs bij twijfel naar een jurist.";
const BWB_ID = /^BWBR\d{7}$/;
const TOESTAND = /^\/bwb\/(BWBR\d{7})\/(\d{4}-\d{2}-\d{2})_(\d+)\/xml\/\1_\2_\3\.xml$/;
const ARTICLE = /^[0-9A-Za-z][0-9A-Za-z.:/-]{0,19}$/;
const MAX_TEXT = 12000;
const MAX_FIND = 10;
const SKIP = new Set(["meta-data", "jcis", "bwb-inputbestand", "bwb-wijzigingen", "redactionele-correcties"]);

function allowedSource(url) {
  if (url.username || url.password || url.port) return false;
  if (url.origin === "https://zoekservice.overheid.nl") return url.pathname === "/sru/Search";
  return url.origin === REPOSITORY && TOESTAND.test(url.pathname) && !url.search;
}
// The search service reads CQL; only letters, digits and a few separators pass.
function cqlTerm(value) {
  return value.normalize("NFC").replace(/[^\p{L}\p{N}\s.,'()-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}
function validDate(value) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid("date must be YYYY-MM-DD");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid("date must be a real calendar date");
  if (value < "1990-01-01" || value > "2100-12-31") invalid("date must be between 1990-01-01 and 2100-12-31");
  return value;
}
function today(config, now) {
  return currentDate(config?.default_timezone || "Europe/Amsterdam", now).toString();
}
function searchURL(query, limit) {
  const url = new URL(SRU);
  url.searchParams.set("operation", "searchRetrieve");
  url.searchParams.set("version", "2.0");
  url.searchParams.set("x-connection", "BWB");
  url.searchParams.set("maximumRecords", String(limit));
  url.searchParams.set("query", query);
  return url.href;
}
function lawLink(id, date) { return `${WEBSITE}/${id}/${date}`; }
function articleLink(id, number, date) {
  return `${WEBSITE}/jci1.3:c:${id}&artikel=${encodeURIComponent(number).replace(/%3A/gi, ":")}&z=${date}&g=${date}`;
}
function plain(value, maximum) {
  return String(value || "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maximum);
}
function rejectDtd(xml) {
  if (typeof xml !== "string" || /<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid XML or forbidden DTD/entities", 502);
}

// SRU: one record per law version. Only fields the assistant needs are kept.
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
      if (["numberOfRecords", "identifier", "title", "type", "geldigheidsperiode_startdatum", "locatie_toestand", "creator"].includes(local)) { field = local; buffer = ""; }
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
  const laws = [];
  const seen = new Set();
  for (const record of records) {
    const id = record.identifier;
    if (!BWB_ID.test(id || "") || seen.has(id)) continue;
    let location = null;
    try {
      const url = new URL(record.locatie_toestand);
      const match = url.origin === REPOSITORY && !url.search && url.pathname.match(TOESTAND);
      if (match && match[1] === id) location = url.href;
    } catch { /* no usable text location */ }
    seen.add(id);
    laws.push({
      bwb_id: id, title: plain(record.title, 300), type: plain(record.type, 60) || null,
      maintainer: plain(record.creator, 200) || null,
      valid_from: /^\d{4}-\d{2}-\d{2}$/.test(record.geldigheidsperiode_startdatum || "") ? record.geldigheidsperiode_startdatum : null,
      text_location: location,
    });
  }
  return { total, laws };
}

// An official abbreviation (Woo, Awb) wins; then an exact title, formal laws
// before other regulations, and the shortest title.
function rank(laws, query) {
  const wanted = query.toLocaleLowerCase("nl");
  const score = (law) => (law.title.toLocaleLowerCase("nl") === wanted ? 0 : 2) + (law.type === "wet" ? 0 : 1);
  return [...laws].sort((a, b) => score(a) - score(b) || a.title.length - b.title.length || a.bwb_id.localeCompare(b.bwb_id));
}
async function sru(client, cql) {
  const result = await client.get(searchURL(cql, 50), { ttl: 3600000, allowed: allowedSource, format: "xml" });
  return { ...parseSearch(result.data), fetched_at: result.fetched_at, cache: result.cache };
}
async function search(client, query, date, limit) {
  const term = cqlTerm(query);
  if (!term) invalid("query must contain letters or digits");
  const valid = `overheidbwb.geldigheidsdatum==${date}`;
  if (BWB_ID.test(term)) {
    const found = await sru(client, `dcterms.identifier==${term} and ${valid}`);
    return { ...found, laws: found.laws.slice(0, limit) };
  }
  const abbreviation = /^[\p{L}\p{N}-]{2,15}$/u.test(term) ? await sru(client, `overheidbwb.afkorting=="${term}" and ${valid}`) : { total: 0, laws: [] };
  const titles = await sru(client, `overheidbwb.titel all "${term}" and ${valid}`);
  const seen = new Set();
  const laws = [...rank(abbreviation.laws, term), ...rank(titles.laws, term)].filter((law) => !seen.has(law.bwb_id) && seen.add(law.bwb_id));
  return { total: seen.size, laws: laws.slice(0, limit), fetched_at: titles.fetched_at, cache: titles.cache };
}
// Europese verordeningen gelden rechtstreeks en staan niet in het Basiswettenbestand. Zonder deze controle
// geeft "AVG" de Uitvoeringswet AVG terug, en dat is een andere tekst met andere artikelnummers.
const EUROPEAN = Object.freeze([
  { names: ["avg", "gdpr", "algemene verordening gegevensbescherming"], title: "Algemene verordening gegevensbescherming (AVG)", celex: "32016R0679", national: "Uitvoeringswet Algemene verordening gegevensbescherming" },
  { names: ["ai-verordening", "ai verordening", "ai act", "ai-act", "verordening artificiële intelligentie", "verordening kunstmatige intelligentie"], title: "AI-verordening", celex: "32024R1689", national: null },
  { names: ["dsa", "digital services act", "digitaledienstenverordening"], title: "Digitaledienstenverordening (DSA)", celex: "32022R2065", national: "Uitvoeringswet digitaledienstenverordening" },
  { names: ["data act", "dataverordening"], title: "Dataverordening (Data Act)", celex: "32023R2854", national: null },
  { names: ["eidas", "eidas-verordening"], title: "eIDAS-verordening", celex: "32014R0910", national: null },
]);
function europeanRegulation(value) {
  const wanted = value.toLocaleLowerCase("nl").replace(/\s+/g, " ").trim();
  return EUROPEAN.find((item) => item.names.includes(wanted)) || null;
}
function europeanMessage(found) {
  return `${found.title} is a European regulation and is not in the Basiswettenbestand. Do not quote it from memory; refer the user to EUR-Lex: https://eur-lex.europa.eu/legal-content/NL/TXT/?uri=CELEX:${found.celex}`
    + (found.national ? `. The Dutch implementing act is available: use law "${found.national}" if the user means that act.` : ".");
}
// "artikel 6:162 BW": het Burgerlijk Wetboek bestaat uit boeken, elk een eigen regeling. Het getal voor de
// dubbele punt is het boek.
function civilCodeBook(law, article) {
  if (!/^(bw|burgerlijk wetboek)$/i.test(law.trim())) return law;
  const book = /^(7a|10|[1-8])[:.]/i.exec(article);
  return book ? `Burgerlijk Wetboek Boek ${book[1].toUpperCase()}` : law;
}
async function resolveLaw(client, value, date) {
  const european = europeanRegulation(value);
  if (european) throw new ToolError("NOT_IN_SOURCE", europeanMessage(european), 404);
  const found = await search(client, value, date, 5);
  const law = found.laws.find((item) => item.text_location);
  if (!law) throw new ToolError("NOT_FOUND", "No law or regulation found that is valid on this date; search first and use its bwb_id", 404);
  return { law, alternatives: found.laws.filter((item) => item !== law).map(({ bwb_id, title, type }) => ({ bwb_id, title, type })) };
}

// Walk the consolidated text once and keep every top-level article as plain text.
// A paragraph number (lidnr) or list marker (li.nr in the BWB, the nr attribute of
// li in the CVDR) is put in front of the next paragraph, so "1 Het openbaar maken
// ..." and "a. de eenheid ..." stay readable.
function parseArticles(xml) {
  rejectDtd(xml);
  const articles = [];
  let skip = 0;
  let article = null;
  let depth = 0;
  let kop = null;
  let capture = null;
  let marker = "";
  let pending = "";
  let line = null;
  const finishLine = () => {
    if (article && line !== null) {
      const value = plain(line, 4000);
      if (value) article.lines.push(value);
    }
    line = null;
  };
  const parser = new Parser({
    onopentag(name, attributes) {
      if (skip || SKIP.has(name)) { skip++; return; }
      if (name === "artikel") {
        if (article) depth++;
        else { article = { number: "", title: "", lines: [] }; depth = 1; }
        return;
      }
      if (!article) return;
      if (name === "kop" && depth === 1 && !article.number && !article.lines.length) { kop = true; return; }
      if (kop && (name === "nr" || name === "titel")) { capture = name; return; }
      if (name === "lidnr" || name === "li.nr") { capture = "marker"; marker = ""; return; }
      if (name === "li" && attributes?.nr) { pending = plain(attributes.nr, 20); return; }
      if (name === "al" || name === "redactie" || name === "tussenkop") {
        finishLine();
        line = pending ? `${pending} ` : "";
        pending = "";
      }
    },
    ontext(chunk) {
      if (skip || !article) return;
      if (capture === "nr") article.number += chunk;
      else if (capture === "titel") article.title += chunk;
      else if (capture === "marker") marker += chunk;
      else if (line !== null) line += chunk;
    },
    onclosetag(name) {
      if (skip) { skip--; return; }
      if (!article) return;
      if (name === "artikel") {
        depth--;
        if (depth > 0) return;
        finishLine();
        articles.push({ number: plain(article.number, 40), title: plain(article.title, 300), text: article.lines.join("\n") });
        article = null; kop = null; capture = null; pending = "";
        return;
      }
      if (name === "kop" && kop) { kop = null; capture = null; return; }
      if (kop && (name === "nr" || name === "titel")) { capture = null; return; }
      if (name === "lidnr" || name === "li.nr") { pending = plain(marker, 20); capture = null; return; }
      if (name === "al" || name === "redactie" || name === "tussenkop") finishLine();
    },
  }, { xmlMode: true, decodeEntities: true });
  parser.end(xml);
  return articles.filter((item) => item.number);
}
function snippet(textValue, words) {
  const lower = textValue.toLocaleLowerCase("nl");
  const at = Math.max(0, Math.min(...words.map((word) => lower.indexOf(word)).filter((index) => index >= 0)) - 120);
  return `${at > 0 ? "\u2026" : ""}${textValue.slice(at, at + 360).replace(/\n/g, " ")}${at + 360 < textValue.length ? "\u2026" : ""}`;
}
async function lawText(client, law) {
  const result = await client.get(law.text_location, { ttl: 21600000, allowed: allowedSource, format: "xml" });
  return { articles: parseArticles(result.data), fetched_at: result.fetched_at, cache: result.cache };
}
function lawSummary(law, date) {
  return { bwb_id: law.bwb_id, title: law.title, type: law.type, maintainer: law.maintainer, valid_from: law.valid_from, link: lawLink(law.bwb_id, law.valid_from || date) };
}

const DISCOVER_NOTICE = "Kandidaten uit de wettenindex. De index wijst alleen aan: haal elk artikel dat je wilt noemen eerst op met action article en citeer alleen die opgehaalde tekst, met link en datum. Past geen kandidaat bij de vraag, zeg dan dat je geen passende bepaling hebt gevonden.";

async function wettenTool(body, config, client, { now = () => Date.now(), index = null } = {}) {
  const action = body.action ?? "search";
  if (!["search", "article", "find", "discover"].includes(action)) invalid("Unsupported action; use search, article, find or discover");
  const date = validDate(body.date) || today(config, now);
  const base = { ok: true, tool: "wetten", action, valid_on: date, source: "Basiswettenbestand (KOOP), wetten.overheid.nl", notice: NOTICE };
  if (action === "discover") {
    if (config?.wetten_index !== true || !index) throw new ToolError("INDEX_DISABLED", "Searching the law index is switched off; use search to find the law, then find or article", 403);
    const query = text(body.query, "query", 300);
    const limit = body.limit ?? 5;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) invalid("limit must be an integer from 1 to 10");
    const found = await index.discover(query, { limit });
    return {
      ...base, valid_on: today(config, now), notice: `${DISCOVER_NOTICE} ${NOTICE}`, query, mode: found.mode,
      index_note: body.date && body.date !== today(config, now) ? "The index holds the law that is valid today; use article with date for an earlier or later text." : undefined,
      total: found.articles.length, articles: found.articles,
    };
  }
  if (action === "search") {
    const query = text(body.query, "query", 200);
    const limit = body.limit ?? 5;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) invalid("limit must be an integer from 1 to 10");
    const found = await search(client, query, date, limit);
    const european = europeanRegulation(query);
    return { ...base, query, total: found.total, results: found.laws.map((law) => lawSummary(law, date)), ...(european ? { hint: europeanMessage(european) } : {}), fetched_at: found.fetched_at, cache: found.cache };
  }
  const lawQuery = text(body.law, "law", 200);
  if (action === "article") {
    const wanted = text(body.article, "article", 40);
    const number = normalArticle(wanted);
    if (!ARTICLE.test(number)) invalid("article must be an article number such as 5.1, 8:1 or 3a");
    const { law, alternatives } = await resolveLaw(client, civilCodeBook(lawQuery, number), date);
    const parsed = await lawText(client, law);
    // In het Burgerlijk Wetboek staat artikel 6:162 als artikel 162 in Boek 6.
    const book = /^Burgerlijk Wetboek Boek (\w+)$/i.exec(law.title);
    const inBook = book && number.toLocaleLowerCase("nl").startsWith(`${book[1].toLocaleLowerCase("nl")}:`) ? number.slice(book[1].length + 1) : null;
    const article = findArticle(parsed.articles, number) || (inBook ? findArticle(parsed.articles, inBook) : null);
    if (!article) throw new ToolError("NOT_FOUND", `Article ${number} was not found in ${law.title}; use find to search the text`, 404);
    const truncated = article.text.length > MAX_TEXT;
    return {
      ...base, law: lawSummary(law, date), other_matches: alternatives,
      article: { number: article.number, title: article.title || null, text: truncated ? `${article.text.slice(0, MAX_TEXT)}\u2026` : article.text, truncated, link: articleLink(law.bwb_id, article.number, law.valid_from || date) },
      fetched_at: parsed.fetched_at, cache: parsed.cache,
    };
  }
  const query = text(body.query, "query", 200);
  const words = query.toLocaleLowerCase("nl").split(/\s+/).filter((word) => word.length > 1).slice(0, 8);
  if (!words.length) invalid("query must contain a word of at least two characters");
  const { law, alternatives } = await resolveLaw(client, lawQuery, date);
  const parsed = await lawText(client, law);
  const hits = parsed.articles.filter((item) => {
    const haystack = `${item.title}\n${item.text}`.toLocaleLowerCase("nl");
    return words.every((word) => haystack.includes(word));
  });
  return {
    ...base, law: lawSummary(law, date), other_matches: alternatives, query, total: hits.length,
    articles: hits.slice(0, MAX_FIND).map((item) => ({ number: item.number, title: item.title || null, snippet: snippet(item.text, words), link: articleLink(law.bwb_id, item.number, law.valid_from || date) })),
    fetched_at: parsed.fetched_at, cache: parsed.cache,
  };
}
// Consolidated laws can be several megabytes; a separate client keeps the bound for the other tools.
function createWettenClient(options = {}) {
  return createSourceClient({ timeoutMs: 15000, maxBytes: 32 * 1024 * 1024, maxEntries: 8, ...options });
}

module.exports = { allowedSource, cqlTerm, validDate, plain, rejectDtd, parseSearch, parseArticles, articleLink, lawLink, europeanRegulation, civilCodeBook, wettenTool, createWettenClient, NOTICE };
