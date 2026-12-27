"use strict";

// Tellingen per plaats voor de kaart op de pagina Beveiliging.
//
// Privacy:
// - Een IP-adres wordt direct opgezocht en daarna weggegooid. Op schijf staan
//   alleen tellingen per dag, laag en plaats.
// - Om verschillende adressen te tellen houdt het paneel per dag een
//   versleutelde vingerafdruk in het geheugen, met een sleutel die elke dag
//   nieuw is en nooit wordt opgeslagen. Na middernacht of een herstart is die
//   weg.
// - Een plaats met minder verschillende adressen dan de minimale
//   groepsgrootte wordt niet als plaats getoond, maar opgeteld bij het land.
//   Alleen voor mislukte aanmeldingen op het beheerpaneel kan de beheerder
//   kiezen om steden altijd te tonen: dat zijn vrijwel altijd aanvallers.
// - Tellingen ouder dan de bewaartermijn worden verwijderd.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const FILENAME = "security-geo.json";
const LAYERS = Object.freeze({
  beheer_gelukt: "Aanmeldingen beheerpaneel",
  beheer_mislukt: "Mislukte aanmeldingen beheerpaneel",
  chat_bezoek: "Bezoek aan de chat en apps",
  chat_gelukt: "Aanmeldingen chat",
  chat_mislukt: "Mislukte aanmeldingen chat",
});
const TIMEZONE = "Europe/Amsterdam";
const MAX_KEYS_PER_DAY = 5000;

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });
function dayOf(ms) { return dayFormat.format(new Date(ms)); }

function keyOf(place) {
  if (place.kind === "intern") return "intern";
  if (place.kind !== "plaats") return "onbekend";
  return `${place.countryCode}|${place.city || ""}`;
}

function createSecurityGeo({ dataDir, lookup, now = () => Date.now(), saveDelayMs = 30_000 }) {
  const directory = path.resolve(dataDir, "private");
  const filename = path.join(directory, FILENAME);
  let state = read();
  let today = "";
  let salt = null;
  let seen = new Map(); // "laag key" → Set van vingerafdrukken (alleen geheugen)
  let timer = null;

  function read() {
    try {
      const stored = JSON.parse(fs.readFileSync(filename, "utf8"));
      if (stored && stored.version === 1 && stored.days && typeof stored.days === "object") return stored;
    } catch (error) {
      if (error.code !== "ENOENT") console.error(`[beveiliging] Tellingen per plaats onleesbaar; begint opnieuw: ${error.code || error.message}`);
    }
    return { version: 1, days: {}, places: {} };
  }

  function write() {
    timer = null;
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
      fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, filename);
    } catch (error) {
      console.error(`[beveiliging] Tellingen per plaats niet opgeslagen: ${error.code || error.message}`);
    }
  }

  function scheduleSave() {
    if (timer) return;
    timer = setTimeout(write, saveDelayMs);
    timer.unref?.();
  }

  function rollDay(ms) {
    const day = dayOf(ms);
    if (day === today) return day;
    today = day;
    salt = crypto.randomBytes(32);
    seen = new Map();
    return day;
  }

  /** Telt één gebeurtenis. Het adres wordt niet bewaard. */
  function record(layer, address, at = now()) {
    if (!Object.hasOwn(LAYERS, layer)) throw new TypeError(`Onbekende laag: ${layer}`);
    const day = rollDay(at);
    let place;
    try { place = lookup(address); } catch { place = { kind: "onbekend" }; }
    const key = keyOf(place);
    const bucket = state.days[day] || (state.days[day] = {});
    const rows = bucket[layer] || (bucket[layer] = {});
    if (!rows[key] && Object.keys(rows).length >= MAX_KEYS_PER_DAY) return;
    const row = rows[key] || (rows[key] = { n: 0, u: 0 });
    row.n += 1;
    const fingerprint = crypto.createHmac("sha256", salt).update(String(address || "")).digest("base64url").slice(0, 16);
    const seenKey = `${layer} ${key}`;
    const set = seen.get(seenKey) || new Set();
    if (!set.has(fingerprint)) { set.add(fingerprint); row.u += 1; }
    seen.set(seenKey, set);
    if (place.kind === "plaats" && !state.places[key]) {
      state.places[key] = { city: place.city, country: place.country, countryCode: place.countryCode, lat: place.lat, lon: place.lon };
    }
    scheduleSave();
  }

  /** Verwijdert dagen buiten de bewaartermijn. */
  function prune(retentionDays, at = now()) {
    const oldest = dayOf(at - retentionDays * 86_400_000);
    let changed = false;
    for (const day of Object.keys(state.days)) if (day < oldest) { delete state.days[day]; changed = true; }
    const used = new Set(Object.values(state.days).flatMap(layers => Object.values(layers).flatMap(rows => Object.keys(rows))));
    for (const key of Object.keys(state.places)) if (!used.has(key)) { delete state.places[key]; changed = true; }
    if (changed) scheduleSave();
  }

  /**
   * Punten voor de kaart over de laatste `days` dagen.
   * Een plaats onder de groepsgrootte telt mee bij "<land> (overige plaatsen)".
   */
  function summary({ days = 7, minGroup = 5, alwaysShowAdminFailures = true, at = now() } = {}) {
    const from = dayOf(at - (days - 1) * 86_400_000);
    const layers = {};
    for (const layer of Object.keys(LAYERS)) {
      const totals = new Map();
      for (const [day, byLayer] of Object.entries(state.days)) {
        if (day < from) continue;
        for (const [key, row] of Object.entries(byLayer[layer] || {})) {
          const total = totals.get(key) || { n: 0, u: 0 };
          total.n += row.n;
          // Verschillende adressen per dag opgeteld: een bovengrens, nooit minder dan het echte aantal.
          total.u += row.u;
          totals.set(key, total);
        }
      }
      const exempt = layer === "beheer_mislukt" && alwaysShowAdminFailures;
      const points = [];
      const countries = new Map();
      let intern = 0, onbekend = 0, count = 0;
      for (const [key, total] of totals) {
        count += total.n;
        if (key === "intern") { intern += total.n; continue; }
        if (key === "onbekend") { onbekend += total.n; continue; }
        const place = state.places[key];
        if (!place) { onbekend += total.n; continue; }
        if ((exempt || total.u >= minGroup) && place.city && place.lat !== null && place.lon !== null) {
          points.push({ city: place.city, country: place.country, countryCode: place.countryCode, lat: place.lat, lon: place.lon, count: total.n });
        } else {
          const entry = countries.get(place.countryCode) || { country: place.country, countryCode: place.countryCode, count: 0 };
          entry.count += total.n;
          countries.set(place.countryCode, entry);
        }
      }
      points.sort((a, b) => b.count - a.count || a.city.localeCompare(b.city, "nl"));
      layers[layer] = {
        label: LAYERS[layer], count, intern, onbekend, points,
        countries: [...countries.values()].sort((a, b) => b.count - a.count),
      };
    }
    return { days, minGroup, from, layers };
  }

  /** Tellingen per dag voor één laag: [{ day, n, u }], in de volgorde van `dayKeys`. */
  function daily(layer, dayKeys) {
    return dayKeys.map((day) => {
      const rows = state.days[day]?.[layer] || {};
      let n = 0, u = 0;
      for (const row of Object.values(rows)) { n += row.n; u += row.u; }
      return { day, n, u };
    });
  }

  function flush() { if (timer) { clearTimeout(timer); write(); } }

  return { record, prune, summary, daily, flush, filename };
}

module.exports = { LAYERS, createSecurityGeo, dayOf };
