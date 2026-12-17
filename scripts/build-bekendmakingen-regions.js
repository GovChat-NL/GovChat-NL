#!/usr/bin/env node
"use strict";

// Maakt services/admin-overlay/admin/lib/bekendmakingen-regions.json: per provincie de gemeenten,
// gespeld zoals de SRU-dienst van KOOP ze als organisatie (dt.creator) kent. Nodig omdat de bron zelf geen
// betrouwbaar filter "ligt in provincie" heeft.
//
// Bronnen: CBS-tabel "Gebieden in Nederland" (gemeente -> provincie) en de facet dt.creator van de SRU-dienst.
// Draai dit opnieuw na een gemeentelijke herindeling (meestal per 1 januari):
//   node scripts/build-bekendmakingen-regions.js 86247NED 2026
// Het eerste argument is het CBS-tabelnummer van het gewenste jaar, het tweede het jaar zelf.

const fs = require("node:fs");
const path = require("node:path");

const [table = "86247NED", year = "2026"] = process.argv.slice(2);
if (!/^[0-9]{5}NED$/.test(table) || !/^20[0-9]{2}$/.test(year)) throw new Error("Gebruik: build-bekendmakingen-regions.js <CBS-tabel> <jaar>");
const target = path.resolve(__dirname, "../services/admin-overlay/admin/lib/bekendmakingen-regions.json");
const normalise = (name) => name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} gaf HTTP ${response.status}`);
  return response.text();
}

async function main() {
  const rows = JSON.parse(await get(`https://opendata.cbs.nl/ODataApi/odata/${table}/TypedDataSet?$format=json`)).value;
  if (!Array.isArray(rows) || rows.length < 300) throw new Error("Onverwacht antwoord van CBS");
  const codeKey = Object.keys(rows[0]).find((key) => typeof rows[0][key] === "string" && /^PV[0-9]{2}\s*$/.test(rows[0][key]));
  if (!codeKey) throw new Error("Provinciekolom niet gevonden in de CBS-tabel");
  const nameKey = `Naam_${Number(codeKey.split("_")[1]) + 1}`;

  const query = `c.product-area==officielepublicaties AND w.organisatietype==gemeente AND w.jaargang=="${year}"`;
  const xml = await get(`https://repository.overheid.nl/sru?query=${encodeURIComponent(query)}&maximumRecords=1&facetLimit=${encodeURIComponent("600:dt.creator")}`);
  const decode = (text) => text.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"); // &amp; als laatste, anders wordt &amp;lt; dubbel gedecodeerd
  const creators = [...xml.matchAll(/<facet:actualTerm>([^<]*)<\/facet:actualTerm>/g)].map((match) => decode(match[1]));
  const byName = new Map(creators.map((creator) => [normalise(creator), creator]));
  // KOOP laat de provincieaanduiding soms weg ("Stein") of schrijft haar anders ("Bergen (L)").
  const byBareName = new Map();
  for (const creator of creators) {
    const bare = normalise(creator.replace(/\s*\([^)]*\)\s*$/, ""));
    byBareName.set(bare, byBareName.has(bare) ? null : creator);
  }

  const provinces = {};
  const used = new Set();
  const missing = [];
  for (const row of rows) {
    const gemeente = row.Naam_2.trim();
    const provincie = row[nameKey].trim();
    const bare = normalise(gemeente.replace(/\s*\([^)]*\)\s*$/, ""));
    const suffix = (gemeente.match(/\(([A-Z])[A-Z]?\)\s*$/) || [])[1];
    const match = byName.get(normalise(gemeente))
      || (suffix && creators.find((creator) => normalise(creator.replace(/\s*\([^)]*\)\s*$/, "")) === bare && new RegExp(`\\(${suffix}[A-Z]?\\.?\\)$`).test(creator)))
      || byBareName.get(bare);
    if (!match || used.has(match)) { missing.push(`${gemeente} (${provincie})`); continue; }
    used.add(match);
    (provinces[provincie] ||= []).push(match);
  }
  if (missing.length) throw new Error(`Geen eenduidige organisatienaam bij KOOP voor: ${missing.join(", ")}`);
  const unused = creators.filter((creator) => !used.has(creator));
  if (unused.length) console.warn(`Organisaties bij KOOP zonder CBS-gemeente (opgeheven of herindeeld): ${unused.join(", ")}`);

  const output = {
    toelichting: "Gegenereerd door scripts/build-bekendmakingen-regions.js; niet met de hand aanpassen.",
    bronnen: [`CBS StatLine ${table} (Gebieden in Nederland ${year})`, "KOOP SRU, facet dt.creator"],
    jaar: Number(year),
    provincies: Object.fromEntries(Object.keys(provinces).sort((a, b) => a.localeCompare(b, "nl"))
      .map((provincie) => [provincie, provinces[provincie].sort((a, b) => a.localeCompare(b, "nl"))])),
  };
  fs.writeFileSync(target, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`${Object.values(output.provincies).flat().length} gemeenten in ${Object.keys(output.provincies).length} provincies -> ${path.relative(process.cwd(), target)}`);
}

main().catch((error) => { console.error(error.message); process.exit(1); });
