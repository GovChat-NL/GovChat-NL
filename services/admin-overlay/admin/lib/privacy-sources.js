"use strict";

// Waar GovChat-NL gegevens van een gebruiker bewaart, per functionaliteit.
// Dit is het overzicht waarop AVG-verzoeken (inzage en verwijdering) steunen.
// Een nieuw onderdeel dat iets per gebruiker opslaat, hoort hier een regel te
// krijgen en privacyCount, privacyExport en privacyRemove te leveren;
// tests/admin/privacy-sources.test.cjs controleert dat. Zie docs/avg-verzoeken.md.

// Gegevens in het beheerpaneel zelf (map /data). Het beheerpaneel exporteert en
// verwijdert deze rechtstreeks.
const LOCAL_SOURCES = Object.freeze([
  { id: "versimpelaar", label: "Versimpelaar", description: "Opdrachten, vereenvoudigde teksten en geüploade documenten", module: "versimpelaar-service" },
  { id: "vertaler", label: "Vertaler", description: "Vertaalopdrachten, resultaten en geüploade documenten", module: "vertaler-service" },
  { id: "anonimiseren", label: "Anonimiseren", description: "Geüploade documenten, voorstellen en beslissingen", module: "anonimiseren-service" },
  { id: "altTeksten", label: "Alt-teksten", description: "Geüploade afbeeldingen en documenten, voorstellen en goedgekeurde teksten", module: "alt-teksten-service" },
  { id: "transcriptie", label: "Transcriptie", description: "Opnames, transcripten, uitwerkingen, eigen instellingen en vermeldingen in andermans deellijst", module: "transcriptie-service" },
  { id: "office", label: "Office-documenten", description: "Word-, PowerPoint- en Excel-bestanden die de assistent maakte", module: "office-store" },
  { id: "datasets", label: "Datasets", description: "Tabellen met cijfers die de assistent tijdelijk bewaarde voor een grafiek of werkmap", module: "dataset-store" },
  { id: "rondleiding", label: "Rondleiding", description: "Welke stappen van de rondleiding de gebruiker heeft gezien", module: "tour-progress" },
  { id: "feedback", label: "Feedback en ideeën", description: "Berichten die de gebruiker instuurde via Feedback en ideeën, met naam en e-mailadres als de gebruiker contact toestond", module: "feedback-form-store" },
  { id: "afbeeldingen", label: "Afbeeldingstaken", description: "Opdrachten voor afbeeldingen die nog in de wachtrij of in de bewaartermijn staan", module: "server" },
].map(Object.freeze));

// Gegevens in LibreChat (MongoDB en bestandsopslag). De werker govchat-retention
// leidt de collecties af uit de schema's van LibreChat; dit zijn de belangrijkste.
const LIBRECHAT_LABELS = Object.freeze({
  Conversation: "Gesprekken",
  Message: "Berichten",
  File: "Geüploade bestanden",
  SharedLink: "Gedeelde links naar gesprekken",
  Preset: "Opgeslagen voorinstellingen",
  PromptGroup: "Promptgroepen",
  Prompt: "Promptversies",
  Agent: "Agents",
  MemoryEntry: "Geheugen van de assistent",
  ConversationTag: "Labels bij gesprekken",
  ChatProject: "Projecten",
  Session: "Aanmeldsessies",
  Key: "Eigen sleutels",
  PluginAuth: "Instellingen van hulpmiddelen",
  Token: "Koppelingstokens",
  Balance: "Tegoed",
  Transaction: "Verbruik",
  ToolCall: "Toolaanroepen",
  AclEntry: "Toegangsrechten",
  Group: "Groepslidmaatschap",
});

// Plaatsen die niet per gebruiker te exporteren of te verwijderen zijn. Die
// noemt het beheerpaneel bij elk verzoek, zodat de beheerder ze kan meenemen.
const OUTSIDE_SCOPE = Object.freeze([
  { id: "backups", label: "Back-ups en momentopnamen", description: "Wat al in een back-up staat, blijft daar tot die back-up verloopt." },
  { id: "litellm", label: "Verbruiksregistratie in LiteLLM", description: "Kan per verzoek een gebruikers-id en verbruik bevatten, afhankelijk van de instellingen van LiteLLM." },
  { id: "n8n", label: "Mislukte uitvoeringen in n8n", description: "Kunnen de inhoud van een mislukt verzoek bevatten; ze verlopen na N8N_EXECUTION_RETENTION_HOURS." },
  { id: "logboeken", label: "Logboeken en wijzigingslogboeken", description: "Bevatten technische gegevens zoals een gebruikers-id of sessiecode en verlopen op grootte of leeftijd." },
  { id: "leveranciers", label: "Taalmodelleveranciers", description: "Wat een leverancier bewaart, valt onder de verwerkersovereenkomst met die leverancier." },
].map(Object.freeze));

function createPrivacySources(adapters) {
  for (const source of LOCAL_SOURCES) {
    const adapter = adapters[source.id];
    if (!adapter) continue;
    for (const fn of ["privacyCount", "privacyExport", "privacyRemove"]) {
      if (typeof adapter[fn] !== "function") throw new TypeError(`${source.id} mist ${fn}`);
    }
  }
  const active = LOCAL_SOURCES.filter(source => adapters[source.id]);

  function count(userId) {
    return active.map(source => {
      try { return { id: source.id, label: source.label, description: source.description, count: Number(adapters[source.id].privacyCount(userId)) || 0 }; }
      catch (error) { return { id: source.id, label: source.label, description: source.description, count: null, error: String(error.message || error).slice(0, 200) }; }
    });
  }

  async function exportAll(userId) {
    const out = [];
    for (const source of active) {
      try { out.push({ id: source.id, label: source.label, entries: await adapters[source.id].privacyExport(userId) }); }
      catch (error) { out.push({ id: source.id, label: source.label, entries: [], error: String(error.message || error).slice(0, 200) }); }
    }
    return out;
  }

  async function removeAll(userId) {
    const out = [];
    for (const source of active) {
      try { out.push({ id: source.id, label: source.label, ok: true, removed: Number(await adapters[source.id].privacyRemove(userId)) || 0 }); }
      catch (error) { out.push({ id: source.id, label: source.label, ok: false, error: String(error.message || error).slice(0, 200) }); }
    }
    return out;
  }

  return { sources: active, count, exportAll, removeAll };
}

module.exports = { LIBRECHAT_LABELS, LOCAL_SOURCES, OUTSIDE_SCOPE, createPrivacySources };
