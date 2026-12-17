"use strict";

// Plaats bij een IP-adres, uit een database op de eigen server.
//
// Het beheerpaneel stuurt nooit een adres naar een externe dienst. Het leest
// een bestand in het MMDB-formaat, zoals de gratis "IP to City Lite" van DB-IP
// (CC BY 4.0) of GeoLite2 City van MaxMind. Zonder bestand blijft de kaart leeg
// en werkt de rest gewoon. Zie docs/beveiliging.md.

const fs = require("node:fs");
const { Reader } = require("mmdb-lib");
const { isPrivateAddress, plainAddress } = require("./client-address");

const LANGUAGES = Object.freeze(["nl", "en"]);
const MAX_NAME = 80;

function nameOf(names) {
  if (!names || typeof names !== "object") return "";
  for (const language of LANGUAGES) if (typeof names[language] === "string" && names[language]) return names[language].slice(0, MAX_NAME);
  const first = Object.values(names).find(value => typeof value === "string" && value);
  return first ? first.slice(0, MAX_NAME) : "";
}

function finite(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? Math.round(number * 100) / 100 : null;
}

/**
 * Een opzoeker die het bestand pas leest bij de eerste vraag, en opnieuw als
 * het bestand is vervangen (bijvoorbeeld na de maandelijkse update).
 */
function createGeoLookup({ file = "", now = () => Date.now(), recheckMs = 10 * 60_000 } = {}) {
  let reader = null;
  let loadedMtime = 0;
  let checkedAt = 0;
  let info = { available: false, file, reason: file ? "nog niet gelezen" : "geen bestand ingesteld" };

  function ensure() {
    if (!file) return null;
    if (reader && now() - checkedAt < recheckMs) return reader;
    checkedAt = now();
    // Grootte, tijdstip en inhoud komen van dezelfde geopende handle.
    let fd;
    try { fd = fs.openSync(file, "r"); } catch {
      reader = null;
      info = { available: false, file, reason: "bestand niet gevonden" };
      return null;
    }
    let stat;
    try {
      stat = fs.fstatSync(fd);
      if (reader && stat.mtimeMs === loadedMtime) return reader;
      const next = new Reader(fs.readFileSync(fd));
      reader = next;
      loadedMtime = stat.mtimeMs;
      const meta = next.metadata || {};
      const built = Number(meta.buildEpoch instanceof Date ? meta.buildEpoch.getTime() / 1000 : meta.buildEpoch);
      info = {
        available: true, file,
        type: String(meta.databaseType || "").slice(0, 80),
        builtAt: Number.isFinite(built) && built > 0 ? new Date(built * 1000).toISOString() : null,
        modifiedAt: new Date(stat.mtimeMs).toISOString(),
      };
    } catch (error) {
      reader = null;
      info = { available: false, file, reason: "bestand is geen geldige MMDB-database" };
      console.error(`[beveiliging] Plaatsdatabase onleesbaar: ${error.message}`);
    } finally {
      fs.closeSync(fd);
    }
    return reader;
  }

  /**
   * { kind: "intern" } voor een intern adres, { kind: "onbekend" } als de plaats
   * niet bekend is, anders { kind: "plaats", city, country, countryCode, lat, lon }.
   */
  function lookup(address) {
    const plain = plainAddress(address);
    if (isPrivateAddress(plain)) return { kind: "intern" };
    const db = ensure();
    if (!db) return { kind: "onbekend" };
    let record = null;
    try { record = db.get(plain); } catch { record = null; }
    if (!record) return { kind: "onbekend" };
    const countryCode = String(record.country?.iso_code || record.registered_country?.iso_code || "").toUpperCase().slice(0, 2);
    const country = nameOf(record.country?.names || record.registered_country?.names) || countryCode;
    const city = nameOf(record.city?.names);
    const lat = finite(record.location?.latitude, -90, 90);
    const lon = finite(record.location?.longitude, -180, 180);
    if (!countryCode) return { kind: "onbekend" };
    return { kind: "plaats", city, country, countryCode, lat, lon };
  }

  function status() {
    ensure();
    return { ...info };
  }

  return { lookup, status };
}

module.exports = { createGeoLookup };
