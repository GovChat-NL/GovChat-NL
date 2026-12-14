"use strict";

// Backend-only evidence: never serialized into source HTML, models or exports.
const HEALTH_EVIDENCE = Symbol("manual-source-connection-observation");
const { SOURCE_PASSAGES } = require("./manual-tools");
const unknown = (label = "Niet getest") => ({ state: "unknown", label, checkedAt: null });
function eligibleObv(document) {
  return document?.enabled === true && document.audience === "browser" && !document.preview &&
    document.tools?.some(tool => tool.id === "openbesluitvorming" && tool.status === "available" && tool.passageId === "apps-openbesluitvorming") &&
    document.passages?.some(passage => passage.id === "bron-openbesluitvorming");
}
function projectToolHealth(document, statuses = {}) {
  if (document?.enabled !== true || document.audience !== "browser" || document.preview || !Array.isArray(document.tools)) return document;
  const permitted = new Set(document.passages.map(passage => passage.id));
  return { ...document, tools: document.tools.map(tool => {
    let health = unknown(tool.status === "disabled" ? "Niet actief" : "Niet getest");
    const sourceId = SOURCE_PASSAGES[tool.passageId];
    // Recheck visibility before touching even cached evidence. Hidden sources must
    // not reveal previous reachability or source applicability through health.
    if (tool.status === "available" && permitted.has(tool.passageId) && (!sourceId || permitted.has(sourceId)) && tool.id === "openbesluitvorming" && eligibleObv(document)) {
      const observation = statuses.openbesluitvorming?.[HEALTH_EVIDENCE];
      const at = observation?.checkedAt;
      const age = typeof at === "string" ? Date.now() - Date.parse(at) : NaN;
      if (Number.isFinite(age) && age >= 0 && age <= 30000 && ["healthy", "unhealthy"].includes(observation.state)) {
        health = { state: observation.state, label: observation.state === "healthy" ? "Bronstatus bereikbaar" : "Bronstatus niet bereikbaar",
          checkedAt: new Date(at).toISOString(), scope: "Alleen bronstatistieken; geen zoek-, RAG- of modeltest" };
      }
    }
    return { ...tool, health };
  }) };
}
module.exports = { HEALTH_EVIDENCE, eligibleObv, projectToolHealth };
