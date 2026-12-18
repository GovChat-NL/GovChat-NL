"use strict";

// KNMI: dagwaarden van de KNMI-weerstations (neerslag, temperatuur, zonneschijn, wind) via de EDR API van het
// KNMI Data Platform, opgeteld of gemiddeld per dag, maand of jaar. Met een reeks jaren en een maandfilter
// geeft de tool ook een klimaatgemiddelde, zoals de gemiddelde julineerslag over 1991-2020. De uitvoer is
// een vaste tabel plus invoer voor de grafiektool. De API-sleutel komt alleen uit de omgeving.
// Zie docs/knmi.md.
const { ToolError, invalid, text } = require("./utility-common");
const { object, string, baseUrl, clean, isoDate, createSourceRequest, createConnectionStatus, hostOf } = require("./utility-external");

const DEFAULT_BASE = "https://api.dataplatform.knmi.nl/edr/v1";
const DEFAULT_COLLECTION = "daily-in-situ-meteorological-observations-validated";
const KEY_REQUEST_URL = "https://developer.dataplatform.knmi.nl/apis";
const DATASET_URL = "https://dataplatform.knmi.nl/";
const SOURCE_NAME = "KNMI Data Platform, EDR API (dagwaarden weerstations)";
const NOTICE = "Metingen van een KNMI-weerstation. Een station meet op één plek; elders in de gemeente kan het anders zijn geweest. Ontbrekende dagen tellen niet mee en staan in ontbrekende_dagen.";
const ACTIONS = Object.freeze(["stations", "grootheden", "metingen"]);
// Vriendelijke namen naar mogelijke parameternamen bij de bron; de eerste die de collectie kent, wordt gebruikt.
const QUANTITIES = Object.freeze({
  neerslag: { candidates: ["RH", "rh", "precipitation_amount"], aggregate: "som", label: "Neerslag" },
  temperatuur_gemiddeld: { candidates: ["TG", "tg", "air_temperature_mean"], aggregate: "gemiddelde", label: "Gemiddelde temperatuur" },
  temperatuur_minimum: { candidates: ["TN", "tn", "air_temperature_min"], aggregate: "minimum", label: "Minimumtemperatuur" },
  temperatuur_maximum: { candidates: ["TX", "tx", "air_temperature_max"], aggregate: "maximum", label: "Maximumtemperatuur" },
  zonneschijn: { candidates: ["SQ", "sq", "sunshine_duration"], aggregate: "som", label: "Zonneschijnduur" },
  wind: { candidates: ["FG", "fg", "wind_speed_mean"], aggregate: "gemiddelde", label: "Gemiddelde windsnelheid" },
  verdamping: { candidates: ["EV24", "ev24", "evaporation"], aggregate: "som", label: "Referentiegewasverdamping" },
});
const PERIODS = Object.freeze(["dag", "maand", "jaar"]);
const MAX_DAY_ROWS = 400;
const CHART = Object.freeze({ categories: 60, series: 8 });
const META_TTL_MS = 24 * 60 * 60 * 1000;

const round = (value) => Math.round(value * 100) / 100;

function stationName(feature) {
  const properties = object(feature.properties) ? feature.properties : {};
  return clean(properties.name ?? properties.naam ?? properties.title ?? properties.stationname, 80);
}

function unitOf(parameter) {
  const unit = object(parameter?.unit) ? parameter.unit : {};
  const symbol = unit.symbol;
  return clean(typeof symbol === "string" ? symbol : object(symbol) ? symbol.value : unit.label?.nl ?? unit.label?.en ?? (typeof unit.label === "string" ? unit.label : ""), 20);
}

// CoverageJSON: één Coverage of een CoverageCollection met één coverage per station.
function coverageSeries(data, names) {
  const coverage = data?.type === "CoverageCollection" ? (Array.isArray(data.coverages) ? data.coverages[0] : null) : data;
  if (!object(coverage)) throw new ToolError("SOURCE_INVALID_RESPONSE", "Het KNMI gaf een onverwacht antwoord", 502);
  const axis = coverage.domain?.axes?.t;
  const times = Array.isArray(axis?.values) ? axis.values : [];
  const parameters = { ...(object(data.parameters) ? data.parameters : {}), ...(object(coverage.parameters) ? coverage.parameters : {}) };
  const series = {};
  for (const name of names) {
    const values = coverage.ranges?.[name]?.values;
    if (!Array.isArray(values)) continue;
    series[name] = { unit: unitOf(parameters[name]), values: values.map((value) => typeof value === "number" && Number.isFinite(value) ? value : null) };
  }
  return { times: times.map((value) => String(value).slice(0, 10)), series };
}

function aggregate(kind, values) {
  const present = values.filter((value) => value !== null);
  if (!present.length) return null;
  if (kind === "som") return round(present.reduce((sum, value) => sum + value, 0));
  if (kind === "minimum") return round(Math.min(...present));
  if (kind === "maximum") return round(Math.max(...present));
  return round(present.reduce((sum, value) => sum + value, 0) / present.length);
}

function createKnmiService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const apiKey = string(env.KNMI_API_KEY);
  const collection = /^[a-z0-9-]{3,100}$/.test(string(env.KNMI_EDR_COLLECTION)) ? string(env.KNMI_EDR_COLLECTION) : DEFAULT_COLLECTION;
  let base = null;
  let configurationError = null;
  try { base = baseUrl(env.KNMI_EDR_BASE_URL, DEFAULT_BASE, "KNMI_EDR_BASE_URL"); } catch (error) { configurationError = error.message; }
  if (string(env.KNMI_EDR_COLLECTION) && collection !== string(env.KNMI_EDR_COLLECTION)) configurationError = "KNMI_EDR_COLLECTION mag alleen kleine letters, cijfers en streepjes bevatten";
  const source = createSourceRequest({ label: "Het KNMI Data Platform", fetchImpl, now, maxBytes: 8 * 1024 * 1024, cacheTtlMs: 60 * 60 * 1000, timeoutMs: 30000 });
  const connection = createConnectionStatus({ now, describe: () => ({ key_required: true, key_configured: Boolean(apiKey), key_request_url: KEY_REQUEST_URL, api_host: hostOf(base), collection, configuration_error: configurationError }) });

  function requireConfigured() {
    if (configurationError) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met het KNMI is niet goed ingesteld. Meld dit aan een beheerder.", 503);
    if (!apiKey) throw new ToolError("SOURCE_NOT_CONFIGURED", "Er is nog geen API-sleutel voor het KNMI Data Platform ingesteld. Meld dit aan een beheerder; de tool kan nu niets opzoeken.", 503);
  }
  const get = (path, query = {}, options = {}) => {
    const url = new URL(`${base}/collections/${collection}${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    return source.request(url.href, { headers: { Authorization: apiKey }, ...options });
  };
  function envelope(extra, fetchedAt) {
    return { ok: true, tool: "knmi", ...extra, notice: NOTICE, bron: { naam: SOURCE_NAME, collectie: collection, licentie: "CC BY 4.0 (KNMI)", url: DATASET_URL }, fetched_at: fetchedAt };
  }

  async function stationList() {
    const result = await get("/locations", {}, { ttl: META_TTL_MS });
    const features = result.data?.features;
    if (!Array.isArray(features)) throw new ToolError("SOURCE_INVALID_RESPONSE", "Het KNMI gaf een onverwachte stationslijst", 502);
    const stations = features.filter(object).map((feature) => ({ id: clean(String(feature.id ?? ""), 40), naam: stationName(feature),
      lat: Array.isArray(feature.geometry?.coordinates) ? feature.geometry.coordinates[1] : null, lon: Array.isArray(feature.geometry?.coordinates) ? feature.geometry.coordinates[0] : null }))
      .filter((station) => station.id && /^[A-Za-z0-9_.:-]+$/.test(station.id) && station.naam);
    return { stations, fetched_at: result.fetched_at };
  }

  async function parameterNames() {
    const result = await get("", {}, { ttl: META_TTL_MS });
    const names = object(result.data?.parameter_names) ? result.data.parameter_names : {};
    return { names, fetched_at: result.fetched_at };
  }

  function findStations(stations, query) {
    const needle = query.toLocaleLowerCase("nl");
    const exact = stations.filter((station) => station.id.toLowerCase() === needle || station.naam.toLocaleLowerCase("nl") === needle);
    return exact.length ? exact : stations.filter((station) => station.naam.toLocaleLowerCase("nl").includes(needle) || station.id.toLowerCase().endsWith(needle));
  }

  async function stations(body) {
    const query = body.zoekterm === undefined ? "" : text(body.zoekterm, "zoekterm", 80);
    const list = await stationList();
    const matches = query ? findStations(list.stations, query) : list.stations;
    return envelope({ action: "stations", aantal: Math.min(matches.length, 60), stations: matches.slice(0, 60), meer_beschikbaar: matches.length > 60,
      ...(matches.length ? {} : { hint: "Geen station met deze naam. Vraag de lijst op zonder zoekterm en kies het dichtstbijzijnde station, bijvoorbeeld Maastricht (Beek) voor Zuid-Limburg." }) }, list.fetched_at);
  }

  async function grootheden() {
    const { names, fetched_at } = await parameterNames();
    const available = Object.fromEntries(Object.entries(QUANTITIES).map(([key, spec]) => [key, spec.candidates.find((name) => Object.hasOwn(names, name)) || null]));
    const raw = Object.entries(names).slice(0, 80).map(([name, spec]) => ({ naam: name, omschrijving: clean(spec?.observedProperty?.label?.nl ?? spec?.observedProperty?.label?.en ?? spec?.description ?? "", 150), eenheid: unitOf(spec) }));
    return envelope({ action: "grootheden", vertaling: available, beschikbaar: raw }, fetched_at);
  }

  async function metingen(body, settings) {
    const stationQuery = body.station === undefined ? settings.default_station : text(body.station, "station", 80);
    if (!stationQuery) invalid("Noem een station of plaats, bijvoorbeeld De Bilt of Maastricht. Vraag zo nodig eerst de stations op.");
    const from = isoDate(body.van, "van");
    const until = isoDate(body.tot, "tot");
    if (!from || !until) invalid("Geef van en tot als JJJJ-MM-DD, bijvoorbeeld van 2024-07-01 tot 2024-07-31");
    if (from > until) invalid("van moet voor tot liggen");
    const today = new Date(now()).toISOString().slice(0, 10);
    if (from > today) invalid("De periode ligt in de toekomst; de tool geeft alleen metingen, geen verwachtingen");
    const years = (Date.parse(until) - Date.parse(from)) / (365.25 * 24 * 3600 * 1000);
    if (years > settings.max_years) invalid(`De periode is langer dan ${settings.max_years} jaar; maak hem korter`);
    const period = body.per === undefined ? "dag" : String(body.per);
    if (!PERIODS.includes(period)) invalid("per moet dag, maand of jaar zijn");
    let months = null;
    if (body.maanden !== undefined) {
      if (!Array.isArray(body.maanden) || !body.maanden.length || body.maanden.length > 12 || body.maanden.some((month) => !Number.isInteger(month) || month < 1 || month > 12)) invalid("maanden moet een lijst met maandnummers van 1 tot 12 zijn");
      months = new Set(body.maanden);
    }
    const requested = body.grootheden === undefined ? ["neerslag", "temperatuur_gemiddeld"] : body.grootheden;
    if (!Array.isArray(requested) || !requested.length || requested.length > 6 || requested.some((key) => typeof key !== "string" || !Object.hasOwn(QUANTITIES, key))) {
      invalid(`grootheden moet een lijst zijn met hooguit zes van: ${Object.keys(QUANTITIES).join(", ")}`);
    }
    const quantities = [...new Set(requested)];
    const list = await stationList();
    const candidates = findStations(list.stations, stationQuery);
    if (!candidates.length) throw new ToolError("STATION_NOT_FOUND", `Er is geen KNMI-station gevonden voor "${stationQuery.slice(0, 80)}". Vraag de stations op en kies het dichtstbijzijnde.`, 404);
    if (candidates.length > 1 && !candidates.some((station) => station.naam.toLocaleLowerCase("nl") === stationQuery.toLocaleLowerCase("nl"))) {
      throw new ToolError("STATION_AMBIGUOUS", `Er zijn meerdere stations die passen: ${candidates.slice(0, 8).map((station) => station.naam).join(", ")}. Kies er één.`, 400);
    }
    const station = candidates.find((item) => item.naam.toLocaleLowerCase("nl") === stationQuery.toLocaleLowerCase("nl")) || candidates[0];
    const { names } = await parameterNames();
    const mapping = {};
    for (const key of quantities) {
      const name = QUANTITIES[key].candidates.find((candidate) => !Object.keys(names).length || Object.hasOwn(names, candidate));
      if (!name) throw new ToolError("QUANTITY_UNAVAILABLE", `De KNMI-collectie heeft geen gegevens voor ${QUANTITIES[key].label.toLowerCase()}.`, 400);
      mapping[key] = name;
    }
    const result = await get(`/locations/${encodeURIComponent(station.id)}`, { datetime: `${from}T00:00:00Z/${until}T23:59:59Z`, "parameter-name": Object.values(mapping).join(",") });
    const { times, series } = coverageSeries(result.data, Object.values(mapping));
    // Dagen groeperen naar de gevraagde periode; het maandfilter geldt vóór het groeperen.
    const groups = new Map();
    times.forEach((day, index) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < from || day > until) return;
      if (months && !months.has(Number(day.slice(5, 7)))) return;
      const key = period === "dag" ? day : period === "maand" ? day.slice(0, 7) : day.slice(0, 4);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(index);
    });
    const keys = [...groups.keys()].sort();
    if (period === "dag" && keys.length > MAX_DAY_ROWS) invalid(`Dat zijn ${keys.length} dagen. Kies per maand of per jaar, of een kortere periode.`);
    const columns = [{ naam: period === "dag" ? "Datum" : period === "maand" ? "Maand" : "Jaar", soort: "tijd" },
      ...quantities.map((key) => ({ naam: QUANTITIES[key].label, eenheid: series[mapping[key]]?.unit || null, bewerking: period === "dag" ? null : QUANTITIES[key].aggregate }))];
    const missing = {};
    const rows = keys.map((key) => [key, ...quantities.map((quantity) => {
      const values = groups.get(key).map((index) => series[mapping[quantity]]?.values[index] ?? null);
      missing[quantity] = (missing[quantity] || 0) + values.filter((value) => value === null).length;
      return aggregate(QUANTITIES[quantity].aggregate, values);
    })]);
    // Samenvatting over de hele periode: bij per jaar of maand het gemiddelde van de perioden (klimaatgemiddelde).
    const summary = Object.fromEntries(quantities.map((quantity, offset) => {
      const values = rows.map((row) => row[offset + 1]).filter((value) => value !== null);
      const spec = QUANTITIES[quantity];
      const unit = series[mapping[quantity]]?.unit || null;
      if (!values.length) return [quantity, null];
      if (period === "dag") return [quantity, { [spec.aggregate]: aggregate(spec.aggregate, values), eenheid: unit }];
      return [quantity, { gemiddelde_per_periode: aggregate("gemiddelde", values), laagste: aggregate("minimum", values), hoogste: aggregate("maximum", values), aantal_perioden: values.length, eenheid: unit }];
    }));
    const output = { action: "metingen",
      station: { id: station.id, naam: station.naam }, periode: { van: from, tot: until, per: period, maanden: months ? [...months].sort((a, b) => a - b) : null },
      kolommen: columns, rijen: rows, aantal_rijen: rows.length, samenvatting: summary,
      ontbrekende_dagen: Object.fromEntries(Object.entries(missing).filter(([, count]) => count > 0)),
      ...(rows.length ? {} : { hint: "Geen metingen in deze periode. Het station meet mogelijk niet zo lang; kies een ander station of een andere periode." }) };
    if (rows.length > 1 && rows.length <= CHART.categories && quantities.length <= CHART.series) {
      const units = [...new Set(quantities.map((quantity) => series[mapping[quantity]]?.unit || ""))];
      output.grafiek = { categorieen: keys, reeksen: quantities.map((quantity, offset) => ({ naam: QUANTITIES[quantity].label, waarden: rows.map((row) => row[offset + 1]) })),
        bron: `KNMI, station ${station.naam}`, x_as: columns[0].naam, ...(units.length === 1 && units[0] ? { eenheid: units[0].slice(0, 20) } : {}) };
      output.grafiek_toelichting = "Geef deze velden ongewijzigd door aan govchat_chart_tool en kies zelf het type (staaf voor neerslag, lijn voor temperatuur) en een titel. Voor Excel: sla kolommen en rijen op met de datasettool.";
    }
    return envelope(output, result.fetched_at);
  }

  async function run(body, settings) {
    if (!ACTIONS.includes(body.action)) invalid(`action moet een van deze zijn: ${ACTIONS.join(", ")}`);
    requireConfigured();
    if (body.action === "stations") return stations(body);
    if (body.action === "grootheden") return grootheden();
    return metingen(body, settings);
  }

  async function test() {
    return connection.test(async () => {
      requireConfigured();
      source.clear();
      const list = await stationList();
      if (!list.stations.length) throw new ToolError("SOURCE_INVALID_RESPONSE", "Het KNMI gaf een lege stationslijst", 502);
    });
  }

  return { run, status: connection.status, test };
}

async function knmiTool(body, config, service) {
  if (!service) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met het KNMI is niet beschikbaar", 503);
  return service.run(body, config.koppelingen.knmi);
}

module.exports = { createKnmiService, knmiTool, coverageSeries, aggregate, QUANTITIES, ACTIONS, NOTICE };
