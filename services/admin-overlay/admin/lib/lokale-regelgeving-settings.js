"use strict";

// Instellingen van de tool voor lokale regelgeving. Los van de tool zelf, zodat
// orchestrator-config.js ze kan laden zonder kringverwijzing via utility-time.js.
// Omgevingsvariabelen zijn de standaard; wat in het beheerpaneel is opgeslagen, wint.
const ORGANISATIETYPEN = Object.freeze(["gemeente", "provincie", "waterschap"]);
const MAX_ORGANISATIONS = 5;

function parseOrganisation(value) {
  if (typeof value !== "string") throw new Error("organisation must be a string");
  const cleaned = value.replace(/[\s\u0000-\u001f]+/g, " ").trim();
  if (!cleaned || cleaned.length > 160 || /[\x22\x5c]/.test(cleaned)) throw new Error("Invalid organisation");
  const match = cleaned.match(/^([a-z]+):\s*(.+)$/i);
  if (!match) return cleaned;
  const type = match[1].toLocaleLowerCase("nl");
  if (!ORGANISATIETYPEN.includes(type)) throw new Error(`Unknown organisation type: ${type}`);
  return `${type}:${match[2].trim()}`;
}
function validateLokaleRegelgeving(input = {}, defaults) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Lokale regelgeving settings must be an object");
  for (const key of Object.keys(input)) if (!["own_organisations", "default_own"].includes(key)) throw new Error(`Unknown lokale regelgeving setting: ${key}`);
  const own = input.own_organisations ?? defaults?.own_organisations ?? [];
  if (!Array.isArray(own) || own.length > MAX_ORGANISATIONS) throw new Error(`own_organisations must be a list of at most ${MAX_ORGANISATIONS} items`);
  const defaultOwn = input.default_own ?? defaults?.default_own ?? true;
  if (typeof defaultOwn !== "boolean") throw new Error("default_own must be boolean");
  return { own_organisations: [...new Set(own.map(parseOrganisation))], default_own: defaultOwn };
}
function lokaleRegelgevingDefaults(env = process.env) {
  const input = {};
  const own = env.N8N_LOKALE_REGELGEVING_OWN_ORGANISATIONS;
  if (own !== undefined && own !== "") input.own_organisations = String(own).split(";").map((item) => item.trim()).filter(Boolean);
  const defaultOwn = env.N8N_LOKALE_REGELGEVING_DEFAULT_OWN;
  if (defaultOwn !== undefined && defaultOwn !== "") {
    if (defaultOwn !== "true" && defaultOwn !== "false") throw new Error("Invalid boolean default for N8N_LOKALE_REGELGEVING_DEFAULT_OWN");
    input.default_own = defaultOwn === "true";
  }
  return validateLokaleRegelgeving(input);
}

module.exports = { ORGANISATIETYPEN, MAX_ORGANISATIONS, validateLokaleRegelgeving, lokaleRegelgevingDefaults };
