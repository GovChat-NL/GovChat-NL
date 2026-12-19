"use strict";

// Voertuiggegevens uit RDW Open Data (opendata.rdw.nl, Socrata-API): de datasets Gekentekende voertuigen
// en Gekentekende voertuigen brandstof. Openbare bron zonder sleutel en zonder gegevens over eigenaren of
// houders. Er gaat alleen het kenteken heen; de tool neemt geen adres uit de invoer over.

const { ToolError, invalid } = require("./utility-common");

const ORIGIN = "https://opendata.rdw.nl";
const DATASETS = Object.freeze({ voertuig: "m9d7-ebf2", brandstof: "8ys7-d773" });
const SOURCE_NAME = "RDW Open Data (opendata.rdw.nl)";
const NOTICE = "Openbare voertuiggegevens van de RDW. De bron bevat geen gegevens over de eigenaar of houder van het voertuig. Of een voertuig een milieuzone in mag, bepalen de regels van de gemeente; de tool geeft alleen de gegevens.";

function allowedSource(url) {
  if (url.origin !== ORIGIN || url.username || url.password) return false;
  const dataset = /^\/resource\/([a-z0-9]{4}-[a-z0-9]{4})\.json$/.exec(url.pathname)?.[1];
  return Object.values(DATASETS).includes(dataset) && [...url.searchParams.keys()].every((key) => key === "kenteken");
}

// Een kenteken bestaat uit letters en cijfers; streepjes en spaties vallen weg.
function plateOf(value) {
  if (typeof value !== "string" || value.length > 20) invalid("kenteken moet een tekst zijn, zoals QQ-555-Q");
  const plate = value.toUpperCase().replace(/[\s.-]+/g, "");
  if (!/^[A-Z0-9]{4,8}$/.test(plate) || !/[A-Z]/.test(plate) || !/\d/.test(plate)) invalid("kenteken moet uit 4 tot 8 letters en cijfers bestaan, zoals QQ-555-Q");
  return plate;
}

const text = (value, maximum = 100) => (typeof value === "string" && value.trim() && !/^(niet geregistreerd|n\.v\.t\.?)$/i.test(value.trim()) ? value.trim().slice(0, maximum) : undefined);
function number(value) {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const parsed = Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) ? parsed : undefined;
}
function date(value) {
  const match = typeof value === "string" ? /^(\d{4})(\d{2})(\d{2})$/.exec(value.trim()) : null;
  return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined;
}
function yesNo(value) {
  const cleaned = text(value, 10)?.toLowerCase();
  return cleaned === "ja" ? true : cleaned === "nee" ? false : undefined;
}
const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

function vehicle(row) {
  return compact({
    voertuigsoort: text(row.voertuigsoort), merk: text(row.merk), handelsbenaming: text(row.handelsbenaming),
    inrichting: text(row.inrichting), europese_voertuigcategorie: text(row.europese_voertuigcategorie, 10),
    eerste_kleur: text(row.eerste_kleur, 40), tweede_kleur: text(row.tweede_kleur, 40),
    aantal_zitplaatsen: number(row.aantal_zitplaatsen), cilinderinhoud_cc: number(row.cilinderinhoud),
    massa_ledig_kg: number(row.massa_ledig_voertuig), toegestane_maximum_massa_kg: number(row.toegestane_maximum_massa_voertuig),
    maximale_constructiesnelheid_kmh: number(row.maximale_constructiesnelheid),
    datum_eerste_toelating: date(row.datum_eerste_toelating),
    datum_eerste_tenaamstelling_in_nederland: date(row.datum_eerste_tenaamstelling_in_nederland),
    vervaldatum_apk: date(row.vervaldatum_apk), wam_verzekerd: yesNo(row.wam_verzekerd),
    openstaande_terugroepactie: yesNo(row.openstaande_terugroepactie_indicator), taxi: yesNo(row.taxi_indicator),
    geexporteerd: yesNo(row.export_indicator), zuinigheidsklasse: text(row.zuinigheidsclassificatie, 5),
  });
}
function fuel(row) {
  return compact({
    volgnummer: number(row.brandstof_volgnummer), brandstof: text(row.brandstof_omschrijving, 40),
    emissieklasse: text(row.emissiecode_omschrijving, 20), uitlaatemissieniveau: text(row.uitlaatemissieniveau, 60),
    milieuklasse_eg_licht: text(row.milieuklasse_eg_goedkeuring_licht, 60), milieuklasse_eg_zwaar: text(row.milieuklasse_eg_goedkeuring_zwaar, 60),
    co2_gram_per_km: number(row.co2_uitstoot_gecombineerd), co2_gram_per_km_wltp: number(row.emissie_co2_gecombineerd_wltp),
    roetuitstoot: number(row.uitstoot_deeltjes_licht), nettomaximumvermogen_kw: number(row.nettomaximumvermogen),
    hybride_klasse: text(row.klasse_hybride_elektrisch_voertuig, 20),
  });
}

async function fetchDataset(client, dataset, plate) {
  const url = new URL(`${ORIGIN}/resource/${DATASETS[dataset]}.json`);
  url.searchParams.set("kenteken", plate);
  const result = await client.get(url.href, { ttl: 3600000, allowed: allowedSource });
  if (!Array.isArray(result.data) || result.data.length > 20 || result.data.some((row) => !row || typeof row !== "object")) {
    throw new ToolError("SOURCE_INVALID_RESPONSE", "Invalid RDW response", 502);
  }
  // De bron filtert op het kenteken; een rij met een ander kenteken hoort hier niet.
  return { rows: result.data.filter((row) => row.kenteken === plate), fetched_at: result.fetched_at, cache: result.cache };
}

async function rdwTool(body, client) {
  for (const key of Object.keys(body)) if (!["action", "kenteken"].includes(key)) invalid(`Unknown field: ${key}`);
  if (body.action !== undefined && body.action !== "kenteken") invalid("Unsupported action; use kenteken");
  const plate = plateOf(body.kenteken);
  const main = await fetchDataset(client, "voertuig", plate);
  const common = { source: SOURCE_NAME, source_url: `${ORIGIN}/d/${DATASETS.voertuig}`, notice: NOTICE, fetched_at: main.fetched_at, cache: main.cache };
  if (!main.rows.length) {
    return { ok: true, action: "kenteken", kenteken: plate, found: false,
      message: "Dit kenteken staat niet in de open data van de RDW. Controleer het kenteken; verzin geen voertuiggegevens.", ...common };
  }
  const fuels = await fetchDataset(client, "brandstof", plate);
  return {
    ok: true, action: "kenteken", kenteken: plate, found: true,
    voertuig: vehicle(main.rows[0]),
    brandstoffen: fuels.rows.map(fuel).sort((a, b) => (a.volgnummer ?? 0) - (b.volgnummer ?? 0)),
    ...common,
  };
}

module.exports = { rdwTool, allowedSource, plateOf, vehicle, fuel, DATASETS, SOURCE_NAME, NOTICE };
