"use strict";

// Which model names LiteLLM actually serves, so a Luna/Terra/Sol choice that
// LiteLLM does not know is caught before users get an empty chat reply.
// Only model ids leave this module; the key and LiteLLM's answer otherwise do not.

const DEFAULT_TTL_MS = 60_000;
const TIMEOUT_MS = 5_000;
const MAX_MODELS = 500;

function baseUrl(raw) {
  return String(raw || "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
}

/**
 * list() → { status: "ok", models: [...] } or { status: "unavailable", reason }.
 * "unavailable" never blocks: LiteLLM can be down or not configured, and the
 * model choice must stay manageable then.
 */
function createLitellmModelCatalog({ url, key, fetchImpl = fetch, ttlMs = DEFAULT_TTL_MS, now = Date.now } = {}) {
  const root = baseUrl(url);
  const apiKey = String(key || "").trim();
  let cached = null;
  async function fetchModels() {
    if (!root || !apiKey) return { status: "unavailable", reason: "LiteLLM-URL of -sleutel ontbreekt" };
    let response;
    try {
      response = await fetchImpl(`${root}/v1/models`, {
        headers: { Authorization: `Bearer ${apiKey}` }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { status: "unavailable", reason: "LiteLLM onbereikbaar" };
    }
    if (!response.ok) return { status: "unavailable", reason: `LiteLLM gaf HTTP ${response.status}` };
    const body = await response.json().catch(() => null);
    const data = Array.isArray(body?.data) ? body.data : null;
    if (!data) return { status: "unavailable", reason: "Onverwacht antwoord van LiteLLM" };
    const models = [...new Set(data.map(item => item?.id).filter(id => typeof id === "string" && id && id.length <= 128))]
      .slice(0, MAX_MODELS).sort();
    return { status: "ok", models };
  }
  async function list({ fresh = false } = {}) {
    if (!fresh && cached && now() - cached.at < ttlMs) return cached.value;
    const value = await fetchModels();
    // Cache failures briefly too, so an outage does not slow every admin request.
    cached = { at: now(), value };
    return value;
  }
  return { list };
}

/** Compare the chosen model per slot with what LiteLLM serves. */
function checkModels(config, catalog) {
  const chosen = Object.entries(config.models).map(([slot, item]) => ({ slot, litellm_model: item.litellm_model }));
  if (!catalog || catalog.status !== "ok") {
    return { status: "unavailable", reason: catalog?.reason || "Niet gecontroleerd", missing: [], available: [] };
  }
  const known = new Set(catalog.models);
  const missing = chosen.filter(item => !known.has(item.litellm_model));
  return { status: missing.length ? "missing" : "ok", missing, available: catalog.models };
}

function describeMissing(missing) {
  return missing.map(item => `${item.litellm_model} (${item.slot})`).join(", ");
}

module.exports = { createLitellmModelCatalog, checkModels, describeMissing };
