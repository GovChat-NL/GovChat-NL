"use strict";
// De interne tool waarmee de orkestrator met datasets werkt. Het model krijgt
// nooit de volledige tabel terug: het ziet de verwijzing, de kolommen en een
// begrensd aantal rijen. Een grafiek wordt hier op de server uit de opgeslagen
// cijfers opgebouwd, zodat het model geen getallen hoeft over te typen.

const { DatasetError, describe } = require("./dataset-store");
const { validateChartSpec, toMarkdown, isSpecProblem, TYPES: CHART_TYPES } = require("./chart-spec");
const { INSTRUCTION } = require("./utility-chart");

const ACTIONS = Object.freeze(["opslaan", "lijst", "bekijk", "grafiek"]);
const VIEW = Object.freeze({ default: 20, max: 50 });
const CHART = Object.freeze({ categories: 60, series: 8, label: 60 });
const SAVES_PER_HOUR = 60;
const invalid = (message) => new DatasetError("INVALID_INPUT", message);
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function onlyFields(request, allowed) {
  for (const key of Object.keys(request)) if (!allowed.includes(key)) throw invalid(`Onbekend veld: ${String(key).slice(0, 40)}`);
}

function columnIndex(dataset, name, label) {
  if (typeof name !== "string" || !name.trim()) throw invalid(`${label} moet de naam van een kolom zijn`);
  const wanted = name.trim().toLowerCase();
  const index = dataset.kolommen.findIndex((column) => column.naam.toLowerCase() === wanted);
  if (index === -1) throw invalid(`${label}: kolom "${name.trim().slice(0, 80)}" bestaat niet. Beschikbaar: ${dataset.kolommen.map((column) => column.naam).join(", ")}`);
  return index;
}

/** filter is een object van kolomnaam naar een waarde of een lijst met toegestane waarden. */
function applyFilter(dataset, filter) {
  if (filter === undefined || filter === null) return dataset.rijen;
  if (!isObject(filter)) throw invalid("filter moet een object zijn van kolomnaam naar waarde of lijst met waarden");
  const tests = Object.entries(filter).slice(0, 10).map(([name, wanted]) => {
    const index = columnIndex(dataset, name, "filter");
    const values = (Array.isArray(wanted) ? wanted : [wanted]).slice(0, 200).map((value) => String(value ?? "").trim().toLowerCase());
    return (row) => values.includes(String(row[index] ?? "").trim().toLowerCase());
  });
  return dataset.rijen.filter((row) => tests.every((test) => test(row)));
}

const label = (value) => String(value ?? "").slice(0, CHART.label).trim() || "(leeg)";

/** Bouwt de grafiekspecificatie uit de opgeslagen rijen. Er wordt niets opgeteld of geschat. */
function chartSpec(dataset, request) {
  if (!CHART_TYPES.includes(request.type) || request.type === "kerncijfers") {
    throw invalid(`type moet een van deze waarden zijn: ${CHART_TYPES.filter((type) => type !== "kerncijfers").join(", ")}`);
  }
  const x = columnIndex(dataset, request.x, "x");
  const yNames = Array.isArray(request.y) ? request.y : [request.y];
  if (!yNames.length || yNames.length > CHART.series) throw invalid(`y moet één tot ${CHART.series} kolommen noemen`);
  const y = yNames.map((name) => columnIndex(dataset, name, "y"));
  for (const index of y) if (dataset.kolommen[index].type !== "getal") throw invalid(`y: kolom "${dataset.kolommen[index].naam}" bevat geen getallen`);
  const split = request.reeks === undefined || request.reeks === null || request.reeks === "" ? -1 : columnIndex(dataset, request.reeks, "reeks");
  if (split !== -1 && y.length !== 1) throw invalid("Met reeks kun je precies één y-kolom gebruiken");
  const rows = applyFilter(dataset, request.filter);
  if (!rows.length) throw invalid("Het filter laat geen rijen over. Bekijk de dataset om te zien welke waarden voorkomen.");

  const categories = [];
  const position = new Map();
  for (const row of rows) {
    const key = label(row[x]);
    if (!position.has(key)) { position.set(key, categories.length); categories.push(key); }
    if (categories.length > CHART.categories) {
      throw invalid(`De grafiek krijgt meer dan ${CHART.categories} categorieën. Beperk de rijen met filter, bijvoorbeeld tot één regio of minder perioden.`);
    }
  }
  const series = new Map();
  const add = (name, category, value) => {
    if (!series.has(name)) {
      if (series.size >= CHART.series) throw invalid(`De grafiek krijgt meer dan ${CHART.series} reeksen. Beperk de waarden van de reekskolom met filter.`);
      series.set(name, new Array(categories.length).fill(null));
    }
    const values = series.get(name);
    if (values[category] !== null) {
      throw invalid(`Er zijn meerdere rijen voor "${categories[category]}"${split === -1 ? "" : ` in reeks "${name}"`}. Kies met filter één rij per categorie, of verdeel de rijen met reeks over meerdere lijnen.`);
    }
    values[category] = value;
  };
  for (const row of rows) {
    const category = position.get(label(row[x]));
    if (split !== -1) { if (row[y[0]] !== null) add(label(row[split]), category, row[y[0]]); }
    else for (const index of y) if (row[index] !== null) add(dataset.kolommen[index].naam.slice(0, CHART.label), category, row[index]);
  }
  if (!series.size) throw invalid("De gekozen kolommen bevatten geen getallen in de gefilterde rijen");

  const unit = request.eenheid ?? (y.length === 1 ? dataset.kolommen[y[0]].eenheid : undefined);
  const source = request.bron ?? dataset.bron?.titel;
  const spec = {
    type: request.type, titel: request.titel ?? dataset.titel.slice(0, 120), categorieen: categories,
    reeksen: [...series].map(([naam, waarden]) => ({ naam, waarden })),
  };
  for (const [key, value] of Object.entries({ ondertitel: request.ondertitel, gestapeld: request.gestapeld,
    eenheid: typeof unit === "string" && unit.length <= 12 ? unit : undefined, x_as: request.x_as, y_as: request.y_as,
    bron: typeof source === "string" ? source.slice(0, 200) : undefined })) {
    if (value !== undefined && value !== null && value !== "") spec[key] = value;
  }
  if (["cirkel", "ring"].includes(spec.type)) { delete spec.x_as; delete spec.y_as; }
  try { return validateChartSpec(spec); } catch (error) {
    if (isSpecProblem(error)) throw invalid(error.message);
    throw error;
  }
}

function createDatasetTool({ store, now = () => Date.now() }) {
  const recent = new Map();
  function reserve(userId) {
    const since = now() - 3600_000;
    const stamps = (recent.get(userId) || []).filter((stamp) => stamp > since);
    if (stamps.length >= SAVES_PER_HOUR) throw new DatasetError("RATE_LIMITED", "Er zijn in het afgelopen uur te veel datasets opgeslagen. Probeer het later opnieuw.", 429);
    stamps.push(now());
    recent.set(userId, stamps);
    if (recent.size > 5000) for (const [key, value] of recent) if (!value.some((stamp) => stamp > since)) recent.delete(key);
  }

  return function datasetTool(userId, request) {
    if (store.settings().enabled !== true) throw new DatasetError("TOOL_DISABLED", "Werken met datasets is uitgeschakeld door de beheerder.", 403);
    if (!isObject(request)) throw invalid("request moet een JSON-object zijn");
    if (!ACTIONS.includes(request.action)) throw invalid(`action moet een van deze waarden zijn: ${ACTIONS.join(", ")}`);

    if (request.action === "opslaan") {
      onlyFields(request, ["action", "titel", "kolommen", "rijen", "bron"]);
      reserve(userId);
      const dataset = store.save(userId, request);
      return { ok: true, dataset: describe(dataset),
        note: "De tabel is opgeslagen. Gebruik dataset_id in vervolgstappen (grafiek, Excel) in plaats van de cijfers over te typen. Alleen deze gebruiker kan de dataset gebruiken, tot verloopt." };
    }
    if (request.action === "lijst") {
      onlyFields(request, ["action"]);
      return { ok: true, datasets: store.list(userId).map((dataset) => describe(dataset, 0)).map(({ voorbeeld, ...rest }) => rest) };
    }
    const dataset = store.read(userId, request.dataset_id);
    if (request.action === "bekijk") {
      onlyFields(request, ["action", "dataset_id", "vanaf", "aantal", "filter"]);
      const from = request.vanaf === undefined ? 0 : request.vanaf;
      const count = request.aantal === undefined ? VIEW.default : request.aantal;
      if (!Number.isSafeInteger(from) || from < 0) throw invalid("vanaf moet een geheel getal vanaf 0 zijn");
      if (!Number.isSafeInteger(count) || count < 1 || count > VIEW.max) throw invalid(`aantal moet een geheel getal van 1 tot ${VIEW.max} zijn`);
      const rows = applyFilter(dataset, request.filter);
      const { voorbeeld, ...summary } = describe(dataset, 0);
      return { ok: true, dataset: summary, vanaf: from, rijen: rows.slice(from, from + count), aantal_gevonden: rows.length,
        ...(from + count < rows.length ? { note: `Er zijn meer rijen. Vraag de volgende op met vanaf ${from + count}, of beperk de rijen met filter.` } : {}) };
    }
    onlyFields(request, ["action", "dataset_id", "type", "x", "y", "reeks", "filter", "titel", "ondertitel", "gestapeld", "eenheid", "x_as", "y_as", "bron"]);
    const spec = chartSpec(dataset, request);
    return { ok: true, tool: "dataset", type: spec.type, markdown: toMarkdown(spec), instructie: INSTRUCTION };
  };
}

module.exports = { ACTIONS, VIEW, CHART, SAVES_PER_HOUR, applyFilter, chartSpec, createDatasetTool };
