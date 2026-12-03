"use strict";

const { HEALTH_EVIDENCE, eligibleObv } = require("./manual-tool-health");

// Only a fixed, operator-owned service URL. No model/browser URL or credentials
// are accepted. TOPdesk deliberately has no service-credential aggregate reader:
// manual applicability is NOT the separate Graph/company/source authorization.
const SOURCE_IDS = Object.freeze({ "bron-openbesluitvorming": "openbesluitvorming", "bron-topdesk": "topdesk", "bron-nos": "nos", "bron-l1": "l1", "bron-documenten": "documents" });
const unknown = () => ({ indexedItems: null, lastUpdatedAt: null, lastSuccessfulSyncAt: null, nextPlannedAt: null, observedAt: null });
const timestamp = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) && Date.parse(value) <= Date.now() ? new Date(value).toISOString() : null;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const fresh = value => timestamp(value) && Date.now() - Date.parse(value) <= 30000;
function serviceUrl(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) return null;
    return url.origin + "/query";
  } catch { return null; }
}
async function boundedJson(response) {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > 32768) {
    response.body?.cancel().catch(() => {});
    throw new Error("Status unavailable");
  }
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32768) throw new Error("Status oversized");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { reader.cancel().catch(() => {}); }
}
function createSourceStatus({ env = process.env, fetchImpl = fetch } = {}) {
  const url = serviceUrl(env.GOVCHAT_MANUAL_OBV_STATS_URL);
  const token = env.GOVCHAT_MANUAL_OBV_STATS_TOKEN;
  const cache = new Map();
  async function query(operation) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new DOMException('Status request timed out', 'TimeoutError');
        reject(error);
        controller.abort(error);
      }, 1500);
    });
    try {
      // Bound the entire fetch/body/cleanup operation even when a transport or
      // stream implementation does not promptly settle after AbortController.
      return await Promise.race([deadline, (async () => {
        const response = await fetchImpl(url, { method: "POST", redirect: "error", signal: controller.signal,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ operation }) });
        if (!response.ok) {
          response.body?.cancel().catch(() => {});
          return { failedAt: new Date().toISOString() };
        }
        return { data: await boundedJson(response) };
      })()]);
    } catch (error) {
      // Missing config/malformed JSON/oversize/unknown errors are NOT outages.
      // Only explicit transport failure or the bounded timeout is red. No error
      // messages, headers, URLs, tokens or private response scope leave this reader.
      const code = error?.cause?.code || error?.code;
      return ["TimeoutError", "AbortError"].includes(error?.name) || ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "UND_ERR_SOCKET"].includes(code)
        ? { failedAt: new Date().toISOString() } : {};
    } finally { clearTimeout(timer); }
  }
  async function observe() {
    const [totalResult, stateResult] = await Promise.all([query("count"), query("status")]);
    const total = totalResult.data, state = stateResult.data;
    const status = unknown();
    let checkedAt = null;
    if (total?.operation === "count" && ["qdrant_exact_metadata", "ingest_materialized_metadata"].includes(total.source_kind) && total.exact === true && total.truncated === false && total.cached === false && fresh(total.query_as_of) && count(total.matched_documents) !== null) {
      status.indexedItems = count(total.matched_documents);
      status.observedAt = timestamp(total.query_as_of);
      checkedAt = status.observedAt;
    }
    if (state?.operation === "status" && state.source_kind === "sqlite_readonly_checkpoint" && state.exact === true && state.status?.available === true && fresh(state.query_as_of)) {
      status.lastUpdatedAt = timestamp(state.status.last_updated_checkpoint_at);
      status.lastSuccessfulSyncAt = timestamp(state.status.last_successful_full_sync_at);
      checkedAt = timestamp(state.query_as_of);
    }
    const failedAt = totalResult.failedAt || stateResult.failedAt;
    if (failedAt || checkedAt) Object.defineProperty(status, HEALTH_EVIDENCE, { value: Object.freeze({ state: failedAt ? "unhealthy" : "healthy", checkedAt: failedAt || checkedAt }) });
    // No verified scheduler contract in the existing API. Do not invent next run.
    return Object.freeze(status);
  }
  async function read(document, { probeAllowed = true, cacheKey } = {}) {
    const result = {};
    for (const passage of document.passages || []) if (Object.hasOwn(SOURCE_IDS, passage.id)) result[SOURCE_IDS[passage.id]] = unknown();
    if (!probeAllowed || (Array.isArray(document.tools) && !eligibleObv(document)) || !Object.hasOwn(result, "openbesluitvorming") || !url || typeof token !== "string" || !token || /[\r\n]/.test(token)) return result;
    // No shared private-source cache: caller supplies an authenticated account +
    // publication key. Unscoped internal/direct reads deliberately do not cache.
    const scoped = typeof cacheKey === "string" && cacheKey.length > 0 && cacheKey.length <= 512;
    const now = Date.now();
    for (const [key, entry] of cache) if (entry.expires <= now) cache.delete(key);
    let entry = scoped ? cache.get(cacheKey) : null;
    if (!entry) {
      entry = { expires: now + 20000, promise: observe() };
      if (scoped) {
        if (cache.size >= 128) cache.delete(cache.keys().next().value);
        cache.set(cacheKey, entry);
      }
    }
    result.openbesluitvorming = await entry.promise;
    return result;
  }
  return { read };
}
function renderStatus(id, statuses = {}) {
  const source = SOURCE_IDS[id];
  if (!source || !Object.hasOwn(statuses, source)) return "";
  const status = statuses[source] || {};
  const value = n => n === null ? "niet beschikbaar / onbekend" : String(n);
  // Validate again at the compiler boundary: only numbers and ISO timestamps.
  const rows = [
    [source === "nos" || source === "l1" ? "Aantal geïndexeerde items (geen volledig nieuwsarchief)" : "Aantal beschikbare geïndexeerde items binnen de ingestelde brondekking", count(status.indexedItems)],
    ["Laatste checkpointupdate (niet hetzelfde als volledige synchronisatie)", timestamp(status.lastUpdatedAt)],
    ["Laatste aantoonbaar geslaagde volledige synchronisatie", timestamp(status.lastSuccessfulSyncAt)],
    ["Geplande volgende update", null],
  ];
  const observed = timestamp(status.observedAt);
  return "<h4>Actueel bronoverzicht</h4><ul>" + rows.map(([label, v]) => `<li>${label}: ${value(v)}</li>`).join("") + "</ul>" + (observed ? `<p>Geteld op: ${observed}. Dit is geen garantie dat de hele oorspronkelijke bron is geïndexeerd.</p>` : "<p>Er is geen geverifieerde actuele telling beschikbaar. Ontbrekende status bewijst niet dat de bron leeg is.</p>");
}
module.exports = { createSourceStatus, renderStatus, SOURCE_IDS };
