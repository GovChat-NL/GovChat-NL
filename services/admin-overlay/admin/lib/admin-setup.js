"use strict";

// Inrichtingsoverzicht op het dashboard van GovChat Admin: per onderdeel of het
// al is ingesteld, nog op de GovChat-standaard staat, of bewust standaard is
// gelaten. De controles lezen dezelfde bronnen als de pagina's zelf (zie
// server.js); dit bestand houdt alleen de lijst en de keuze "bewust zo gelaten" bij.
//
// "Bewust zo gelaten" is in te stellen met GOVCHAT_ADMIN_SETUP_ACCEPTED (een
// lijst met sleutels) en op het dashboard. Het dashboard gaat voor.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILENAME = "admin-setup.json";
const ENV = "GOVCHAT_ADMIN_SETUP_ACCEPTED";

// De vaste lijst. `page` is de pagina waar je het onderdeel instelt; de test
// controleert dat elke pagina bestaat. De controles zelf geeft server.js mee.
const ITEMS = Object.freeze([
  { key: "naam", label: "Naam van de assistent", page: "orchestrator-editor",
    hint: "De naam waaronder de assistent in de chat antwoordt." },
  { key: "masterprompt", label: "Instructie van de assistent", page: "orchestrator-editor",
    hint: "De masterprompt met de toon en de afspraken van je organisatie." },
  { key: "contact", label: "Organisatie en contactgegevens in de handleiding", page: "help-editor",
    hint: "De naam van je organisatie en het adres van de servicedesk die gebruikers in de handleiding zien." },
  { key: "transparantie", label: "Privacy en beleid in de handleiding", page: "help-editor",
    hint: "Het privacyadres en de link naar het AI-beleid in de transparantieverklaring." },
  { key: "rondleiding", label: "Rondleiding voor nieuwe gebruikers", page: "tour-editor",
    hint: "De teksten en controlevragen die nieuwe gebruikers zien." },
  { key: "apps", label: "Apps en startscherm", page: "apps-editor",
    hint: "Welke apps aan staan en wat er op het startscherm staat." },
  { key: "toegang", label: "Toegang tot apps", page: "app-access-editor",
    hint: "Of alle apps voor iedereen zijn, of alleen voor bepaalde groepen." },
  { key: "beheerders", label: "Eigen accounts voor beheerders", page: "beheerders",
    hint: "Beheerders melden aan met hun eigen account in plaats van één gedeeld wachtwoord." },
].map(Object.freeze));
const KEYS = new Set(ITEMS.map(item => item.key));

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function parseAccepted(raw) {
  const out = new Set();
  for (const part of String(raw ?? "").split(/[,;\s]+/)) {
    const key = part.trim().toLowerCase();
    if (!key) continue;
    if (!KEYS.has(key)) { console.warn(`[govchat-admin] ${ENV}: onbekend onderdeel "${key.slice(0, 40)}" genegeerd`); continue; }
    out.add(key);
  }
  return out;
}

function createSetupOverview({ dataDir, env = process.env, checks = {}, now = () => new Date() }) {
  const file = path.join(dataDir, FILENAME);

  function readStored() {
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch { return {}; }
    try {
      const data = JSON.parse(text);
      const out = {};
      for (const [key, value] of Object.entries(data && typeof data.accepted === "object" && data.accepted ? data.accepted : {})) {
        if (!KEYS.has(key) || !value || typeof value.accepted !== "boolean") continue;
        out[key] = { accepted: value.accepted, at: typeof value.at === "string" ? value.at.slice(0, 40) : "", by: typeof value.by === "string" ? value.by.slice(0, 120) : "" };
      }
      return out;
    } catch (error) {
      console.error(`[govchat-admin] ${FILENAME} is ongeldig en wordt genegeerd: ${error.message}`);
      return {};
    }
  }

  function describe({ visible = () => true } = {}) {
    const fromEnv = parseAccepted(env[ENV]);
    const stored = readStored();
    const items = ITEMS.filter(item => visible(item.page)).map(item => {
      let configured = null;
      try { configured = Boolean(checks[item.key] ? checks[item.key]() : false); }
      catch (error) { console.warn(`[govchat-admin] Inrichting ${item.key} niet te bepalen: ${error.message}`); configured = null; }
      const choice = stored[item.key];
      const accepted = choice ? choice.accepted : fromEnv.has(item.key);
      const source = choice ? "admin" : fromEnv.has(item.key) ? "environment" : "default";
      const state = configured === null ? "onbekend" : configured ? "ingesteld" : accepted ? "bewust" : "standaard";
      return { key: item.key, label: item.label, page: item.page, hint: item.hint, state, accepted, source,
        acceptedAt: choice && choice.accepted ? choice.at : "", acceptedBy: choice && choice.accepted ? choice.by : "" };
    });
    const open = items.filter(item => item.state === "standaard" || item.state === "onbekend").length;
    return { items, open, total: items.length, env: ENV };
  }

  // `accepted`: true (bewust zo gelaten), false (toch aandacht nodig) of null
  // (terug naar de waarde uit GOVCHAT_ADMIN_SETUP_ACCEPTED).
  function setAccepted(key, accepted, actor = "") {
    // Sleutel en keuze komen uit de vaste lijst, niet rechtstreeks uit het verzoek.
    const item = ITEMS.find(entry => entry.key === key);
    if (!item) throw badRequest("Onbekend onderdeel");
    if (accepted !== null && typeof accepted !== "boolean") throw badRequest("accepted moet true, false of null zijn");
    const stored = readStored();
    if (accepted === null) delete stored[item.key];
    else stored[item.key] = { accepted: accepted === true, at: now().toISOString(), by: String(actor || "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 120) };
    fs.mkdirSync(dataDir, { recursive: true });
    if (!Object.keys(stored).length) { fs.rmSync(file, { force: true }); return; }
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, accepted: stored }, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  return { file, describe, setAccepted };
}

module.exports = { ITEMS, ENV, createSetupOverview, parseAccepted };
