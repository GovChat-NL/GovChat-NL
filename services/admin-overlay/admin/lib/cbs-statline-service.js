"use strict";

// CBS StatLine: client voor de open OData-API, de nachtelijke kopie van de catalogus en de zoekindex.
// De cijfers zelf worden nooit bewaard: alleen de tabellenlijst (metadata) staat lokaal en, als
// zoeken op betekenis aan staat, als vectoren in Qdrant.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { ToolError, createSourceClient } = require("./utility-common");
const search = require("./cbs-statline-search");

const CATALOG_VERSION = 1;
const CATALOG_FIELDS = "Identifier,Title,Summary,ShortDescription,Modified,OutputStatus,Language,Frequency,Period,RecordCount";
const DESCRIPTION_CHARS = 600;
const EMBED_BATCH = 32;
const EMBED_TEXT_CHARS = 1500;
const VECTOR_CANDIDATES = 50;
const TABLE_ID = /^[0-9A-Za-z][0-9A-Za-z_-]{2,19}$/;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,99}$/;

function infrastructure(env = process.env) {
  const base = new URL(String(env.CBS_STATLINE_API_BASE_URL || "https://opendata.cbs.nl").trim());
  if (base.protocol !== "https:" && base.protocol !== "http:") throw new Error("CBS_STATLINE_API_BASE_URL moet een http(s)-adres zijn");
  return {
    apiBase: base.origin,
    apiHost: base.host,
    qdrantUrl: String(env.CBS_STATLINE_QDRANT_URL || "http://qdrant:6333").trim().replace(/\/+$/, ""),
    qdrantKey: String(env.CBS_STATLINE_QDRANT_API_KEY || "").trim(),
    collection: String(env.CBS_STATLINE_QDRANT_COLLECTION || "cbs_statline_tabellen").trim(),
    litellmUrl: String(env.LITELLM_URL || "http://litellm:4000").trim().replace(/\/+$/, "").replace(/\/v1$/, ""),
    litellmKey: String(env.LITELLM_API_KEY || "").trim(),
    embeddingModel: String(env.CBS_STATLINE_EMBEDDING_MODEL || env.CRAWLER_EMBEDDING_MODEL || "govchat-embedding").trim(),
  };
}

function pointId(tableId) {
  const hex = crypto.createHash("sha1").update(`cbs-statline:${tableId.toLowerCase()}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function atomicWrite(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode: 0o600, flag: "wx" });
    fs.renameSync(temporary, target);
  } finally { fs.rmSync(temporary, { force: true }); }
}

function trimmed(value) { return String(value ?? "").replace(/\s+/g, " ").trim(); }

function catalogRecord(row) {
  return {
    id: trimmed(row.Identifier), title: trimmed(row.Title), summary: trimmed(row.Summary),
    description: trimmed(row.ShortDescription).slice(0, DESCRIPTION_CHARS), period: trimmed(row.Period),
    frequency: trimmed(row.Frequency), status: trimmed(row.OutputStatus), language: trimmed(row.Language),
    modified: trimmed(row.Modified).slice(0, 10), records: Number(row.RecordCount) || 0,
  };
}

function createCbsStatlineService({ dataDir, env = process.env, fetchImpl = (...args) => globalThis.fetch(...args), now = () => Date.now(),
  readSettings, isEnabled = () => true, log = () => {} }) {
  const infra = infrastructure(env);
  const directory = path.join(dataDir, "cbs-statline");
  const catalogFile = path.join(directory, "catalogus.json");
  const statusFile = path.join(directory, "status.json");
  const allowed = (url) => url.protocol === new URL(infra.apiBase).protocol && url.host === infra.apiHost;
  const catalogClient = createSourceClient({ fetchImpl, now, timeoutMs: 120000, maxBytes: 64 * 1024 * 1024, maxEntries: 1 });
  const tableClient = createSourceClient({ fetchImpl, now, timeoutMs: 30000, maxBytes: 8 * 1024 * 1024, maxEntries: 128 });
  let catalog = null;
  let index = null;
  let status = readStatus();
  let syncing = null;
  let timer = null;

  function readStatus() {
    try {
      const stored = JSON.parse(fs.readFileSync(statusFile, "utf8"));
      if (stored && typeof stored === "object" && !Array.isArray(stored)) return stored;
    } catch { /* geen status: nog nooit gesynchroniseerd */ }
    return { synced_at: null, tables: 0, vectors: { state: "leeg", count: 0, model: null }, error: null };
  }
  function writeStatus(patch) {
    status = { ...status, ...patch };
    try { atomicWrite(statusFile, status); } catch (error) { log(`[cbs-statline] status niet opgeslagen: ${error.message}`); }
    return status;
  }
  function setCatalog(value) {
    catalog = value;
    index = search.buildIndex(value.tables);
  }
  function loadCatalog() {
    if (catalog) return true;
    try {
      const stored = JSON.parse(fs.readFileSync(catalogFile, "utf8"));
      if (stored?.version !== CATALOG_VERSION || !Array.isArray(stored.tables)) return false;
      setCatalog(stored);
      return true;
    } catch { return false; }
  }

  async function api(pathname, query, { ttl = 3600000, client = tableClient } = {}) {
    const url = new URL(infra.apiBase + pathname);
    url.searchParams.set("$format", "json");
    for (const [key, value] of Object.entries(query || {})) if (value !== undefined) url.searchParams.set(key, value);
    try {
      const result = await client.get(url.href, { ttl, allowed });
      if (!result.data || !Array.isArray(result.data.value)) throw new ToolError("SOURCE_INVALID_RESPONSE", "CBS gaf een onverwacht antwoord", 502);
      return result.data.value;
    } catch (error) {
      if (error instanceof ToolError && error.code === "SOURCE_HTTP_ERROR" && /HTTP 404/.test(error.message)) {
        throw new ToolError("NOT_FOUND", "Deze tabel of dimensie bestaat niet bij CBS StatLine", 404);
      }
      if (error instanceof ToolError && error.code === "SOURCE_HTTP_ERROR" && /HTTP 500/.test(error.message)) {
        throw new ToolError("SOURCE_REJECTED", "CBS weigerde de opvraging. Meestal is de selectie te groot of bevat het filter een onbekende code; maak de selectie kleiner.", 502);
      }
      throw error;
    }
  }

  async function fetchCatalog() {
    const rows = await api("/ODataCatalog/Tables", { $select: CATALOG_FIELDS }, { ttl: 0, client: catalogClient });
    const tables = rows.map(catalogRecord).filter((table) => TABLE_ID.test(table.id) && table.title);
    if (!tables.length) throw new ToolError("SOURCE_INVALID_RESPONSE", "CBS gaf een lege catalogus terug", 502);
    const value = { version: CATALOG_VERSION, synced_at: new Date(now()).toISOString(), tables };
    atomicWrite(catalogFile, value);
    setCatalog(value);
    writeStatus({ synced_at: value.synced_at, tables: tables.length, error: null });
    return value;
  }

  async function json(url, { method = "GET", headers = {}, body, timeoutMs = 60000, label }) {
    let response;
    try {
      response = await fetchImpl(url, { method, headers: { "Content-Type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch { throw new Error(`${label} is niet bereikbaar`); }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* geen JSON */ }
    if (!response.ok) { const error = new Error(`${label} gaf HTTP ${response.status}`); error.status = response.status; throw error; }
    return data;
  }
  function qdrant(pathname, options = {}) {
    return json(`${infra.qdrantUrl}/collections/${encodeURIComponent(infra.collection)}${pathname}`,
      { ...options, headers: infra.qdrantKey ? { "api-key": infra.qdrantKey } : {}, label: "Qdrant" });
  }
  async function embed(texts) {
    const data = await json(`${infra.litellmUrl}/v1/embeddings`, { method: "POST", label: "Het embeddingmodel",
      headers: infra.litellmKey ? { Authorization: `Bearer ${infra.litellmKey}` } : {}, body: { model: infra.embeddingModel, input: texts } });
    const vectors = (data?.data || []).slice().sort((a, b) => a.index - b.index).map((entry) => entry.embedding);
    if (vectors.length !== texts.length || vectors.some((vector) => !Array.isArray(vector) || !vector.length || vector.some((x) => !Number.isFinite(x)))) {
      throw new Error("Het embeddingmodel gaf een ongeldig antwoord");
    }
    return vectors;
  }
  function textHash(table) {
    return crypto.createHash("sha256").update(`${infra.embeddingModel}\n${search.searchText(table)}`).digest("hex");
  }

  // Alleen nieuwe en gewijzigde tabellen worden opnieuw ingebed; verdwenen tabellen worden verwijderd.
  async function syncVectors(tables) {
    const wanted = new Map(tables.map((table) => [pointId(table.id), table]));
    let size = null;
    try { size = (await qdrant(""))?.result?.config?.params?.vectors?.size ?? null; }
    catch (error) { if (error.status !== 404) throw error; }
    const existing = new Map();
    if (size !== null) {
      let offset;
      do {
        const page = await qdrant("/points/scroll", { method: "POST", body: { limit: 1000, offset, with_payload: ["hash"], with_vector: false } });
        for (const point of page?.result?.points || []) existing.set(point.id, point.payload?.hash);
        offset = page?.result?.next_page_offset ?? undefined;
      } while (offset !== undefined && offset !== null);
    }
    const changed = [...wanted.entries()].filter(([id, table]) => existing.get(id) !== textHash(table));
    let embedded = 0;
    for (let start = 0; start < changed.length; start += EMBED_BATCH) {
      const batch = changed.slice(start, start + EMBED_BATCH);
      const vectors = await embed(batch.map(([, table]) => search.searchText(table).slice(0, EMBED_TEXT_CHARS)));
      if (size === null) {
        size = vectors[0].length;
        await qdrant("", { method: "PUT", body: { vectors: { size, distance: "Cosine" } } });
      }
      if (vectors[0].length !== size) throw new Error("Het embeddingmodel heeft een andere vectorlengte dan de bestaande collectie; kies een nieuwe collectienaam");
      await qdrant("/points?wait=true", { method: "PUT", body: { points: batch.map(([id, table], i) => ({ id, vector: vectors[i],
        payload: { tabel_id: table.id, hash: textHash(table), language: table.language, active: search.isActive(table.status) } })) } });
      embedded += batch.length;
    }
    const stale = [...existing.keys()].filter((id) => !wanted.has(id));
    for (let start = 0; start < stale.length; start += 500) {
      await qdrant("/points/delete?wait=true", { method: "POST", body: { points: stale.slice(start, start + 500) } });
    }
    return { count: wanted.size, embedded, removed: stale.length };
  }

  function settings() { return readSettings(); }

  async function sync() {
    if (syncing) return syncing;
    syncing = (async () => {
      const started = now();
      try {
        const value = await fetchCatalog();
        const current = settings();
        if (!current.semantic_search) {
          writeStatus({ vectors: { state: "uit", count: status.vectors?.count || 0, model: status.vectors?.model || null }, duration_ms: now() - started });
          return status;
        }
        try {
          const result = await syncVectors(value.tables.filter((table) => current.languages.includes(table.language)));
          writeStatus({ vectors: { state: "gereed", count: result.count, embedded: result.embedded, removed: result.removed, model: infra.embeddingModel, synced_at: new Date(now()).toISOString() },
            duration_ms: now() - started });
        } catch (error) {
          // Zonder vectoren blijft zoeken op trefwoord werken; de fout staat in het beheerpaneel.
          log(`[cbs-statline] vectorsync mislukt: ${error.message}`);
          writeStatus({ vectors: { state: "fout", count: status.vectors?.count || 0, model: status.vectors?.model || null, error: String(error.message).slice(0, 300) },
            duration_ms: now() - started });
        }
        return status;
      } catch (error) {
        log(`[cbs-statline] catalogussync mislukt: ${error.message}`);
        writeStatus({ error: String(error.message).slice(0, 300), failed_at: new Date(now()).toISOString() });
        throw error;
      } finally { syncing = null; }
    })();
    return syncing;
  }

  async function ensureCatalog() {
    if (loadCatalog()) return catalog;
    // Eerste gebruik zonder nachtelijke run: haal alleen de tabellenlijst op, vectoren volgen bij de sync.
    return fetchCatalog();
  }

  async function semanticRank(query, current, accept) {
    const [vector] = await embed([query]);
    const must = [{ key: "language", match: { any: current.languages } }];
    const data = await qdrant("/points/query", { method: "POST", timeoutMs: 15000,
      body: { query: vector, limit: VECTOR_CANDIDATES, with_payload: ["tabel_id"], filter: { must } } });
    const ranked = [];
    for (const point of data?.result?.points || []) {
      const doc = index.byId.get(search.normalize(point.payload?.tabel_id));
      if (doc !== undefined && accept(index.tables[doc])) ranked.push(doc);
    }
    return ranked;
  }

  async function searchTables({ query, limit, includeDiscontinued = false, yearFrom, yearTo, language }) {
    await ensureCatalog();
    const current = settings();
    const languages = language ? [language] : current.languages;
    const accept = search.makeFilter({ languages, includeDiscontinued, yearFrom, yearTo });
    const exact = search.exactIds(index, query, search.makeFilter({ languages: undefined, includeDiscontinued: true }));
    const keyword = search.keywordRank(index, query, accept).slice(0, VECTOR_CANDIDATES).map((entry) => entry.doc);
    let method = "trefwoord";
    let notice;
    let rankings = [keyword];
    if (current.semantic_search && status.vectors?.count > 0) {
      try {
        const semantic = await semanticRank(query, { ...current, languages }, accept);
        rankings = [keyword, semantic];
        method = "hybride";
      } catch (error) {
        log(`[cbs-statline] zoeken op betekenis mislukt: ${error.message}`);
        notice = "Zoeken op betekenis was niet beschikbaar; er is alleen op trefwoord gezocht.";
      }
    }
    const fused = search.fuse(rankings, limit).map((entry) => entry.id).filter((doc) => !exact.includes(doc));
    const docs = [...exact, ...fused].slice(0, limit);
    return { method, notice, synced_at: catalog.synced_at, total: catalog.tables.length, tables: docs.map((doc) => index.tables[doc]) };
  }

  function tablePath(id, entity) { return `/ODataApi/odata/${id}/${entity}`; }
  async function tableInfo(id) { return (await api(tablePath(id, "TableInfos")))[0] || null; }
  function properties(id) { return api(tablePath(id, "DataProperties")); }
  function dimensionValues(id, key) { return api(tablePath(id, key), { $select: "Key,Title" }); }
  function observations(id, { filter, select, top }) {
    return api(tablePath(id, "TypedDataSet"), { $filter: filter || undefined, $select: select, $top: String(top) }, { ttl: 300000 });
  }

  function localClock(timezone) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(now())).map((part) => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  }
  // Eén controle per minuut: synchroniseer één keer per dag, zodra het ingestelde tijdstip voorbij is.
  async function tick(timezone) {
    if (!isEnabled() || syncing) return false;
    const zone = timezone();
    const clock = localClock(zone);
    const last = status.synced_at ? new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(status.synced_at)) : null;
    const due = !status.synced_at || (last !== clock.date && clock.time >= settings().sync_time);
    if (!due || (status.failed_at && now() - Date.parse(status.failed_at) < 3600000)) return false;
    try { await sync(); } catch { /* de fout staat in de status */ }
    return true;
  }
  function startScheduler({ timezone, intervalMs = 60000 }) {
    if (timer) return;
    timer = setInterval(() => { tick(timezone).catch(() => {}); }, intervalMs);
    timer.unref?.();
  }
  function stopScheduler() { if (timer) clearInterval(timer); timer = null; }

  function publicStatus() {
    return { ...status, syncing: Boolean(syncing), collection: infra.collection, embedding_model: infra.embeddingModel, api: infra.apiBase };
  }

  return { settings, sync, ensureCatalog, searchTables, tableInfo, properties, dimensionValues, observations, status: publicStatus,
    tick, startScheduler, stopScheduler, apiBase: infra.apiBase };
}

module.exports = { createCbsStatlineService, infrastructure, pointId, catalogRecord, TABLE_ID, KEY };
