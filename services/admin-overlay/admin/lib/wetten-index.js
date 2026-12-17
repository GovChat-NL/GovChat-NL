"use strict";

// Zoeken op betekenis in de index op artikelniveau van het Basiswettenbestand.
// De index (services/wetten-index) wijst alleen aan welke wetten en artikelen bij
// een vraag horen; het citaat komt altijd live uit de officiële bron via de actie
// `article`. Qdrant en LiteLLM zijn interne diensten; er gaat niets naar buiten.
const { ToolError } = require("./utility-common");

const COLLECTION = "wetten_artikelen";
const SPARSE = "woorden";
const DENSE = "betekenis";
// Gedeeld met services/wetten-index/wetten_index.py; tests/test_wetten_index.py bewaakt dat.
const STOPWORDS = new Set(`
aan al alle als bij dan dat de deze die dit door een en er haar het hij hun
ik in is je kan kunnen maar met mij na naar niet nog nu of om omdat ons ook op
over te ten ter tot u uit van veel voor waar wat wel wie wij worden wordt zal
zich zij zijn zo zou welke hoe wanneer moet mag mogen moeten heeft hebben
`.split(/\s+/).filter(Boolean));
const TOKEN = /[\p{L}\p{N}]+/gu;

function tokens(value) {
  const normal = String(value || "").normalize("NFKC").toLowerCase();
  return (normal.match(TOKEN) || []).filter((word) => [...word].length >= 2 && [...word].length <= 40 && !STOPWORDS.has(word));
}
function tokenId(word) {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(word, "utf8")) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
// Query: elk woord telt één keer; Qdrant weegt met IDF.
function sparseQuery(value) {
  const indices = [...new Set(tokens(value).map(tokenId))].sort((a, b) => a - b);
  return { indices, values: indices.map(() => 1) };
}

function settings(env = process.env) {
  const qdrant = (env.WETTEN_INDEX_QDRANT_URL || "http://qdrant:6333").replace(/\/+$/, "");
  return {
    qdrant,
    qdrantKey: env.WETTEN_INDEX_QDRANT_API_KEY || "",
    litellm: (env.LITELLM_URL || "http://litellm:4000").replace(/\/+$/, ""),
    litellmKey: env.LITELLM_API_KEY || "",
    model: (env.WETTEN_INDEX_EMBEDDING_MODEL || "").trim(),
  };
}

async function call(fetchImpl, url, { method = "GET", headers = {}, body, timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method, signal: controller.signal, redirect: "error",
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const textBody = await response.text();
    if (textBody.length > 8 * 1024 * 1024) throw new ToolError("INDEX_UNAVAILABLE", "Index response too large", 503);
    return { status: response.status, json: textBody ? JSON.parse(textBody) : null };
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError("INDEX_UNAVAILABLE", "The law index is not reachable; use search or find instead", 503);
  } finally { clearTimeout(timer); }
}

function createWettenIndex({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const config = settings(env);
  let info = null;
  const qdrantHeaders = config.qdrantKey ? { "api-key": config.qdrantKey } : {};

  async function collection() {
    if (info && now() - info.at < 300000) return info;
    const result = await call(fetchImpl, `${config.qdrant}/collections/${COLLECTION}`, { headers: qdrantHeaders });
    if (result.status === 404) throw new ToolError("INDEX_UNAVAILABLE", "The law index has not been built yet; use search or find instead", 503);
    if (result.status !== 200) throw new ToolError("INDEX_UNAVAILABLE", "The law index is not available; use search or find instead", 503);
    const params = result.json?.result?.config?.params || {};
    const dense = params.vectors && typeof params.vectors === "object" && params.vectors[DENSE] ? params.vectors[DENSE].size : null;
    const points = Number(result.json?.result?.points_count) || 0;
    if (!points) throw new ToolError("INDEX_UNAVAILABLE", "The law index is still empty; use search or find instead", 503);
    info = { at: now(), dense, points };
    return info;
  }

  async function embed(query, dimensions) {
    if (!config.model || !dimensions) return null;
    const result = await call(fetchImpl, `${config.litellm}/v1/embeddings`, {
      method: "POST", headers: { Authorization: `Bearer ${config.litellmKey}` },
      body: { model: config.model, input: [query] }, timeoutMs: 15000,
    });
    const vector = result.json?.data?.[0]?.embedding;
    // Zonder bruikbare vector valt de zoekvraag terug op alleen woorden.
    if (result.status !== 200 || !Array.isArray(vector) || vector.length !== dimensions || !vector.every(Number.isFinite)) return null;
    return vector;
  }

  async function discover(query, { limit = 5, types = null } = {}) {
    const meta = await collection();
    const sparse = sparseQuery(query);
    const dense = await embed(query, meta.dense);
    if (!sparse.indices.length && !dense) throw new ToolError("INVALID_INPUT", "query must contain a meaningful word", 400);
    const filter = Array.isArray(types) && types.length ? { must: [{ key: "type", match: { any: types } }] } : undefined;
    const candidates = 60;
    const prefetch = [];
    if (sparse.indices.length) prefetch.push({ query: sparse, using: SPARSE, limit: candidates, ...(filter ? { filter } : {}) });
    if (dense) prefetch.push({ query: dense, using: DENSE, limit: candidates, ...(filter ? { filter } : {}) });
    const body = prefetch.length > 1
      ? { prefetch, query: { fusion: "rrf" }, limit: candidates, with_payload: true }
      : { ...prefetch[0], with_payload: true };
    const result = await call(fetchImpl, `${config.qdrant}/collections/${COLLECTION}/points/query`, { method: "POST", headers: qdrantHeaders, body });
    if (result.status !== 200 || !Array.isArray(result.json?.result?.points)) throw new ToolError("INDEX_UNAVAILABLE", "The law index query failed; use search or find instead", 503);
    // Eén treffer per artikel: het hoogst geplaatste deel telt.
    const seen = new Set();
    const articles = [];
    for (const point of result.json.result.points) {
      const p = point.payload || {};
      const key = `${p.bwb_id}|${p.article}`;
      if (!/^BWBR\d{7}$/.test(p.bwb_id || "") || seen.has(key)) continue;
      seen.add(key);
      articles.push({
        bwb_id: p.bwb_id, law: String(p.law_title || "").slice(0, 300), type: p.type || null,
        article: String(p.article || "").slice(0, 40), article_title: p.article_title || null, path: p.path || null,
        snippet: String(p.text || "").replace(/\s+/g, " ").slice(0, 360),
        link: typeof p.link === "string" && p.link.startsWith("https://wetten.overheid.nl/") ? p.link : null, juriconnect: p.juriconnect || null,
        valid_from: p.valid_from || null, indexed_at: p.indexed_at || null,
      });
      if (articles.length >= limit) break;
    }
    return { mode: dense ? "hybrid" : "keyword", articles };
  }

  return { discover, collection };
}

module.exports = { tokens, tokenId, sparseQuery, createWettenIndex, COLLECTION };
