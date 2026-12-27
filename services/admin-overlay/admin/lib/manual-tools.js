"use strict";

// Public product vocabulary only. Never derive labels/IDs from private configuration.
const CATALOG = Object.freeze([
  { id: "calculator", key: "calculator", category: "action", name: "Rekenen met de calculator", passageId: "tools-rekenen", nodeId: "ToolCalculator" },
  { id: "image", key: "image", category: "action", name: "Afbeeldingen maken", passageId: "apps-afbeeldingen", nodeId: "ToolImageGeneration" },
  { id: "simplifier", key: "simplifier", category: "action", name: "Tekst vereenvoudigen", passageId: "apps-versimpelaar", appId: "versimpelaar" },
  { id: "transcript", key: "transcript", category: "action", name: "Opnamen transcriberen", passageId: "apps-transcript", appId: "transcriptie" },
  { id: "translator", key: "translator", category: "action", name: "Teksten vertalen", passageId: "apps-vertaler", appId: "vertaler" },
  { id: "anonymizer", key: "anonymizer", category: "action", name: "Documenten anonimiseren voor de Woo", passageId: "apps-anonimiseren", appId: "anonimiseren" },
  { id: "alt_texts", key: "altTexts", category: "action", name: "Alt-teksten bij afbeeldingen schrijven", passageId: "apps-alt-teksten", appId: "alt-teksten" },
  { id: "compare", key: "compare", category: "action", name: "Documenten vergelijken (was-wordt)", passageId: "apps-vergelijken", appId: "vergelijken" },
  { id: "time", key: "time", category: "action", name: "Tijd en tijdzones berekenen", passageId: "tools-tijd", nodeId: "ToolTime" },
  { id: "chart", key: "chart", category: "action", name: "Grafieken en kerncijfers maken", passageId: "tools-grafieken", nodeId: "ToolChart" },
  { id: "diagram", key: "diagram", category: "action", name: "Procesdiagrammen en beslisbomen maken", passageId: "tools-procesdiagrammen", nodeId: "ToolDiagram" },
  { id: "nos", key: "nos_news", category: "retrieval", name: "Nieuws zoeken bij NOS", sourceName: "NOS", passageId: "tools-nieuws", nodeId: "ToolNosNews" },
  { id: "l1", key: "l1_news", category: "retrieval", name: "Nieuws zoeken bij L1", sourceName: "L1 Nieuws", passageId: "tools-l1", nodeId: "ToolL1News" },
  { id: "openbesluitvorming", key: "openbesluitvorming", category: "retrieval", name: "Zoeken in OpenBesluitvorming", sourceName: "OpenBesluitvorming", passageId: "apps-openbesluitvorming", nodeId: "ToolOpenBesluitvormingSearch" },
  { id: "topdesk", key: "topdesk", category: "retrieval", name: "Zoeken in TOPdesk", sourceName: "TOPdesk", passageId: "apps-topdesk", nodeId: "ToolTopdeskKnowledgeSearch" },
  { id: "document_library", key: "document_library", category: "retrieval", name: "Centrale documenten raadplegen", sourceName: "Centrale documentbibliotheek", passageId: "tools-document-library", nodeId: "ToolDocumentLibrary" },
  { id: "holidays", key: "holidays", category: "retrieval", name: "Feestdagen opzoeken bij OpenHolidays", sourceName: "OpenHolidays API", passageId: "tools-feestdagen", nodeId: "ToolHolidays" },
  { id: "wetten", key: "wetten", category: "retrieval", name: "Geldende wetten en regelingen opzoeken", sourceName: "wetten.overheid.nl", passageId: "tools-wetten", nodeId: "ToolWetten" },
  { id: "pdok", key: "pdok", category: "retrieval", name: "Adressen en gebieden opzoeken bij PDOK", sourceName: "PDOK Locatieserver", passageId: "tools-pdok", nodeId: "ToolPdok" },
  { id: "bekendmakingen", key: "bekendmakingen", category: "retrieval", name: "Zoeken in officiële bekendmakingen", sourceName: "Officiële bekendmakingen", passageId: "tools-bekendmakingen", nodeId: "ToolBekendmakingen" },
  { id: "omgevingsloket", key: "omgevingsloket", category: "retrieval", name: "Omgevingsdocumenten opzoeken in het Omgevingsloket", sourceName: "Omgevingsloket (DSO)", passageId: "tools-omgevingsloket", nodeId: "ToolOmgevingsloket" },
  { id: "cbs_statline", key: "cbs_statline", category: "retrieval", name: "Cijfers opzoeken bij CBS StatLine", sourceName: "CBS StatLine", passageId: "tools-cbs-statline", nodeId: "ToolCbsStatline" },
  { id: "rechtspraak", key: "rechtspraak", category: "retrieval", name: "Uitspraken opzoeken bij de Rechtspraak", sourceName: "Open data van de Rechtspraak", passageId: "tools-rechtspraak", nodeId: "ToolRechtspraak" },
  { id: "kvk", key: "kvk", category: "retrieval", name: "Bedrijfsgegevens opzoeken in het Handelsregister", sourceName: "KVK Handelsregister", passageId: "tools-kvk", nodeId: "ToolKvk" },
  { id: "ruimtelijke_plannen", key: "ruimtelijke_plannen", category: "retrieval", name: "Bestemmingsplan op een adres opzoeken", sourceName: "Ruimtelijke Plannen API (DSO)", passageId: "tools-ruimtelijke-plannen", nodeId: "ToolRuimtelijkePlannen" },
  { id: "knmi", key: "knmi", category: "retrieval", name: "Weer- en klimaatgegevens van het KNMI ophalen", sourceName: "KNMI Data Platform", passageId: "tools-knmi", nodeId: "ToolKnmi" },
  { id: "erfgoed", key: "erfgoed", category: "retrieval", name: "Rijksmonumenten en beschermde gezichten opzoeken", sourceName: "Rijksdienst voor het Cultureel Erfgoed (PDOK)", passageId: "tools-erfgoed", nodeId: "ToolErfgoed" },
  { id: "ted", key: "ted", category: "retrieval", name: "Europese aanbestedingen zoeken in TED", sourceName: "TED (EU)", passageId: "tools-ted", nodeId: "ToolTed" },
  { id: "lokale_regelgeving", key: "lokale_regelgeving", category: "retrieval", name: "Lokale en provinciale regelgeving opzoeken", sourceName: "lokaleregelgeving.overheid.nl", passageId: "tools-lokale-regelgeving", nodeId: "ToolLokaleRegelgeving" },
  { id: "overheidsorganisaties", key: "overheidsorganisaties", category: "retrieval", name: "Overheidsorganisaties opzoeken", sourceName: "Register van Overheidsorganisaties", passageId: "tools-overheidsorganisaties", nodeId: "ToolOverheidsorganisaties" },
  { id: "algoritmeregister", key: "algoritmeregister", category: "retrieval", name: "Zoeken in het Algoritmeregister", sourceName: "Algoritmeregister", passageId: "tools-algoritmeregister", nodeId: "ToolAlgoritmeregister" },
  { id: "rdw", key: "rdw", category: "retrieval", name: "Voertuiggegevens opzoeken bij de RDW", sourceName: "RDW Open Data", passageId: "tools-rdw", nodeId: "ToolRdw" },
].map(Object.freeze));
const object = value => value && typeof value === "object" && !Array.isArray(value);
const SOURCE_PASSAGES = Object.freeze({ "tools-nieuws": "bron-nos", "tools-l1": "bron-l1", "tools-bekendmakingen": "bron-bekendmakingen", "apps-openbesluitvorming": "bron-openbesluitvorming", "apps-topdesk": "bron-topdesk" });
const booleanStatus = value => value === true ? "available" : value === false ? "disabled" : "unknown";
const combine = (...states) => states.includes("disabled") ? "disabled" : states.every(state => state === "available") ? "available" : "unknown";

function configuredToolAvailability({ features, tools, apps } = {}) {
  const result = {};
  for (const tool of CATALOG) {
    let state = "unknown";
    if (tool.appId) {
      // These are existing standalone apps, not invented orchestrator tools.
      if (object(apps) && typeof apps.enabled === "boolean" && Array.isArray(apps.apps)) {
        const matches = apps.apps.filter(app => object(app) && app.id === tool.appId);
        const app = matches.length === 1 ? matches[0] : null;
        state = apps.enabled === false || matches.length === 0 ? "disabled" : app && (app.enabled === undefined || typeof app.enabled === "boolean") ? booleanStatus(app.enabled !== false) : "unknown";
      }
    } else {
      const native = object(features?.toolAvailability) ? features.toolAvailability[tool.key] : "unknown";
      state = ["available", "disabled", "unknown"].includes(native) ? native : "unknown";
      if (["calculator", "time", "nos_news", "l1_news", "holidays", "chart", "diagram", "wetten", "pdok", "bekendmakingen", "omgevingsloket", "cbs_statline", "rechtspraak", "kvk", "ruimtelijke_plannen", "knmi", "erfgoed", "ted", "lokale_regelgeving", "overheidsorganisaties", "algoritmeregister", "rdw"].includes(tool.key)) state = combine(state, booleanStatus(object(tools?.tools) ? tools.tools[tool.key] : undefined));
      if (tool.key === "document_library") state = combine(state, require("./manual-features").resolveFeatureState(tools, "document_library"));
    }
    result[tool.key] = state;
  }
  return result;
}

function projectTools(document, availability = {}, reasons = {}, deniedRights = []) {
  const permitted = new Set(document.sections.flatMap(section => [section.id, ...section.items.map(item => item.id)]));
  return CATALOG.map(tool => {
    const why = reasons[tool.passageId] || [];
    let status = ["available", "disabled", "denied", "unknown"].includes(availability[tool.key]) ? availability[tool.key] : "unknown";
    // Hide configuration applicability as well as passage IDs behind admin visibility.
    if (why.some(reason => /-hidden$/.test(reason))) status = "disabled";
    else if (why.some(reason => reason.startsWith("right:") && deniedRights.includes(reason.slice(6)))) status = "denied";
    else if (status === "available" && (!permitted.has(tool.passageId) || why.length)) status = "unknown";
    const navigable = status === "available" && permitted.has(tool.passageId);
    return { id: tool.id, category: tool.category, name: tool.name, status,
      // Empty strings invalidate the current frontend's whole catalog. toc is a
      // public generic reference, never a hidden detail ID; unavailable cannot navigate.
      passageId: navigable ? tool.passageId : "toc", ...(navigable && tool.sourceName ? { sourceName: tool.sourceName } : {}) };
  });
}
module.exports = { CATALOG, SOURCE_PASSAGES, configuredToolAvailability, projectTools };
