"use strict";

// Zoeken in de CBS StatLine-catalogus: trefwoordrangschikking (BM25) over de lokale kopie,
// samen te voegen met een ranglijst op betekenis (embeddings). Geen netwerk en geen opslag:
// dit bestand rekent alleen, zodat het zonder draaiende stack te testen is.

const STOPWORDS = new Set(("de het een en van in op te voor met naar per aan bij uit over tot door als is zijn was of dat die dit deze om ook "
  + "er nog niet wel dan maar hoe wat welke hoeveel waar wanneer heeft hebben had wordt worden staat staan tabel cijfers aantal "
  + "the of and in to for by on with per a an is are what how many which has have table").split(" "));
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const RRF_K = 60;
const TITLE_WEIGHT = 3;
const PARTIAL_WEIGHT = 0.5;
const PARTIAL_MIN_LENGTH = 5;
const PARTIAL_MAX_TERMS = 200;

function normalize(text) {
  return String(text ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function tokenize(text) {
  const tokens = [];
  for (const raw of normalize(text).split(/[^a-z0-9]+/)) {
    if (raw.length < 2 || STOPWORDS.has(raw)) continue;
    tokens.push(raw);
  }
  return tokens;
}

// "1988 - 2026", "2010-2025", "1e kwartaal 1997 - 3e kwartaal 2026": het eerste en het laatste jaartal.
function periodYears(period) {
  const years = (String(period ?? "").match(/\b(1[89]\d\d|20\d\d)\b/g) || []).map(Number);
  return years.length ? { from: Math.min(...years), to: Math.max(...years) } : null;
}

function isActive(status) { return status === "Regulier" || status === "Regular"; }

function searchText(table) {
  return [table.title, table.summary, String(table.description || "").slice(0, 600)].filter(Boolean).join("\n");
}

function buildIndex(tables) {
  const postings = new Map();
  const lengths = new Float64Array(tables.length);
  const byId = new Map();
  let total = 0;
  tables.forEach((table, doc) => {
    byId.set(normalize(table.id), doc);
    const counts = new Map();
    const add = (text, weight) => { for (const token of tokenize(text)) counts.set(token, (counts.get(token) || 0) + weight); };
    add(table.title, TITLE_WEIGHT);
    add(table.summary, 1);
    add(String(table.description || "").slice(0, 600), 1);
    let length = 0;
    for (const [token, count] of counts) {
      length += count;
      let list = postings.get(token);
      if (!list) postings.set(token, list = []);
      list.push(doc, count);
    }
    lengths[doc] = length;
    total += length;
  });
  return { tables, postings, lengths, byId, average: tables.length ? total / tables.length : 0, vocabulary: [...postings.keys()] };
}

// Nederlandse samenstellingen: "bevolking" moet ook "bevolkingsontwikkeling" vinden. Een zoekwoord
// telt daarom ook mee voor indexwoorden waar het in voorkomt, met een lager gewicht dan een exacte treffer.
function expandTerm(index, term) {
  const terms = [];
  if (index.postings.has(term)) terms.push([term, 1]);
  if (term.length >= PARTIAL_MIN_LENGTH) {
    let found = 0;
    for (const candidate of index.vocabulary) {
      if (candidate !== term && candidate.includes(term)) {
        terms.push([candidate, PARTIAL_WEIGHT]);
        if (++found >= PARTIAL_MAX_TERMS) break;
      }
    }
  }
  return terms;
}

// "verkeersdoden" staat zelf niet in de catalogus, "verkeer" en "doden" wel. Een zoekwoord zonder
// treffer wordt daarom gesplitst in twee bekende woorden, met een optionele tussenklank.
function splitCompound(index, term) {
  for (let cut = 4; cut <= term.length - 4; cut++) {
    const head = term.slice(0, cut);
    const tail = term.slice(cut);
    if (!index.postings.has(tail)) continue;
    for (const candidate of [head, head.replace(/s$/, ""), head.replace(/en$/, ""), head.replace(/e$/, "")]) {
      if (candidate.length >= 3 && index.postings.has(candidate)) return [candidate, tail];
    }
  }
  return null;
}

// Zoekwoorden die nergens in de catalogus voorkomen (een plaatsnaam, een jaartal) tellen niet mee:
// de regio en de periode kiest het model pas binnen de gevonden tabel.
function queryTerms(index, query) {
  const terms = [];
  for (const term of new Set(tokenize(query))) {
    if (index.postings.has(term)) { terms.push(term); continue; }
    const parts = splitCompound(index, term);
    if (parts) terms.push(...parts);
    else if (expandTerm(index, term).length) terms.push(term);
  }
  return [...new Set(terms)];
}

function keywordRank(index, query, accept = () => true) {
  const scores = new Map();
  const matched = new Map();
  const queryTermList = queryTerms(index, query);
  const count = index.tables.length;
  // Per zoekwoord telt per tabel alleen het best scorende indexwoord, anders wint een tabel
  // door één woord vaak te herhalen in verschillende samenstellingen.
  function scoreTerm(queryTerm) {
    const best = new Map();
    for (const [term, weight] of expandTerm(index, queryTerm)) {
      const list = index.postings.get(term);
      const documents = list.length / 2;
      const idf = Math.log(1 + (count - documents + 0.5) / (documents + 0.5));
      for (let i = 0; i < list.length; i += 2) {
        const doc = list[i];
        if (!accept(index.tables[doc])) continue;
        const frequency = list[i + 1];
        const norm = frequency + BM25_K1 * (1 - BM25_B + BM25_B * index.lengths[doc] / (index.average || 1));
        const score = weight * idf * frequency * (BM25_K1 + 1) / norm;
        if (score > (best.get(doc) || 0)) best.set(doc, score);
      }
    }
    return best;
  }
  queryTermList.forEach((queryTerm, position) => {
    let best = scoreTerm(queryTerm);
    if (!best.size) {
      // Het woord komt alleen voor in tabellen die buiten het filter vallen: probeer de delen.
      const parts = splitCompound(index, queryTerm);
      if (parts) {
        const [head, tail] = parts.map(scoreTerm);
        best = new Map();
        for (const [doc, score] of head) if (tail.has(doc)) best.set(doc, (score + tail.get(doc)) / 2);
      }
    }
    for (const [doc, score] of best) {
      scores.set(doc, (scores.get(doc) || 0) + score);
      matched.set(doc, (matched.get(doc) || 0) | (1 << Math.min(position, 30)));
    }
  });
  const total = queryTermList.length || 1;
  const ranked = [...scores.entries()].map(([doc, score]) => {
    let bits = matched.get(doc), hits = 0;
    while (bits) { hits += bits & 1; bits >>>= 1; }
    // Een tabel die meer van de zoekwoorden dekt gaat voor op een tabel die hoog scoort op één woord.
    const coverage = Math.min(hits, total) / total;
    return { doc, score: score * coverage * coverage };
  });
  ranked.sort((a, b) => b.score - a.score || a.doc - b.doc);
  return ranked;
}

// Reciprocal rank fusion: alleen de rangpositie telt, zodat BM25-scores en cosinusafstanden
// niet op één schaal gebracht hoeven te worden.
function fuse(rankings, limit) {
  const scores = new Map();
  for (const ranking of rankings) {
    ranking.forEach((id, position) => scores.set(id, (scores.get(id) || 0) + 1 / (RRF_K + position + 1)));
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id, score]) => ({ id, score }));
}

function makeFilter({ languages, includeDiscontinued = false, yearFrom, yearTo } = {}) {
  return function accept(table) {
    if (languages && !languages.includes(table.language)) return false;
    if (!includeDiscontinued && !isActive(table.status)) return false;
    if (yearFrom !== undefined || yearTo !== undefined) {
      const years = periodYears(table.period);
      if (!years) return false;
      if (yearFrom !== undefined && years.to < yearFrom) return false;
      if (yearTo !== undefined && years.from > yearTo) return false;
    }
    return true;
  };
}

// Tabelnummers die letterlijk in de vraag staan (zoals 03759ned of 83583NED) gaan altijd voor.
function exactIds(index, query, accept = () => true) {
  const found = [];
  for (const candidate of normalize(query).match(/\b[0-9][0-9a-z_-]{3,12}\b/g) || []) {
    const doc = index.byId.get(candidate);
    if (doc !== undefined && accept(index.tables[doc]) && !found.includes(doc)) found.push(doc);
  }
  return found;
}

module.exports = { normalize, tokenize, periodYears, isActive, searchText, buildIndex, keywordRank, fuse, makeFilter, exactIds, queryTerms, RRF_K };
