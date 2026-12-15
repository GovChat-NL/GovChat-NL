"use strict";

// CBS StatLine-tool: tabellen zoeken, een tabel verkennen, codes opzoeken en cijfers ophalen.
// Alle inhoud van CBS is brondata. De uitvoer is een vaste tabelstructuur (kolommen, rijen, bron)
// die de grafiektool en de Office-tools zonder omtypen kunnen gebruiken.
const { ToolError, invalid, text } = require("./utility-common");
const { normalize } = require("./cbs-statline-search");
const { TABLE_ID, KEY } = require("./cbs-statline-service");

const SEARCH_LIMIT = { default: 8, max: 15 };
const CODES_LIMIT = { default: 25, max: 50 };
const TOPICS_SHOWN = 60;
const INLINE_VALUES = 20;
const MAX_FILTER_ITEMS = 200;
const MAX_TOPICS = 20;
const MAX_CELLS = 9999;
const MAX_FILTER_CHARS = 6000;
const CHART = { categories: 60, series: 8, label: 60, unit: 12, source: 200 };
const OUTPUTS = ["grafiek", "markdown"];
const LICENSE = "CC BY 4.0";

function clean(value) { return String(value ?? "").replace(/\s+/g, " ").trim(); }
function shorten(value, maximum) { const s = clean(value); return s.length > maximum ? `${s.slice(0, maximum - 1)}…` : s; }
function integer(value, label, { minimum, maximum, fallback }) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < minimum || value > maximum) invalid(`${label} moet een geheel getal van ${minimum} tot ${maximum} zijn`);
  return value;
}
function onlyFields(body, allowed) {
  for (const key of Object.keys(body)) if (!allowed.includes(key)) invalid(`Onbekend veld: ${String(key).slice(0, 40)}. Toegestaan: ${allowed.join(", ")}`);
}
function tableId(value) {
  if (typeof value !== "string" || !TABLE_ID.test(value.trim())) invalid("tabel_id ontbreekt of is ongeldig; gebruik het tabelnummer uit de actie zoeken, zoals 03759ned");
  return value.trim();
}
function sourceOf(service, id, info) {
  const language = clean(info?.Language) === "en" ? "en" : "nl";
  return {
    naam: "CBS StatLine", tabel_id: id, titel: clean(info?.Title), gewijzigd: clean(info?.Modified).slice(0, 10) || null,
    url: `${service.apiBase}/statline/#/CBS/${language}/dataset/${id}/table`, licentie: LICENSE,
    vermelding: `Bron: CBS StatLine, tabel ${id}${info?.Modified ? `, gewijzigd ${clean(info.Modified).slice(0, 10)}` : ""}`,
  };
}

function describeProperties(rows) {
  const byId = new Map(rows.map((row) => [row.ID, row]));
  const dimensions = [];
  const topics = [];
  for (const row of rows) {
    if (typeof row.Key !== "string" || !KEY.test(row.Key)) continue;
    if (row.Type === "Dimension" || row.Type === "TimeDimension" || row.Type === "GeoDimension") {
      dimensions.push({ key: row.Key, title: clean(row.Title), kind: row.Type === "TimeDimension" ? "tijd" : row.Type === "GeoDimension" ? "regio" : "categorie" });
    } else if (row.Type === "Topic") {
      const groups = [];
      for (let parent = byId.get(row.ParentID), depth = 0; parent && depth < 6; parent = byId.get(parent.ParentID), depth++) groups.unshift(clean(parent.Title));
      topics.push({ key: row.Key, title: clean(row.Title), unit: clean(row.Unit), decimals: Number.isInteger(row.Decimals) ? row.Decimals : null,
        group: groups.join(" > "), description: clean(row.Description) });
    }
  }
  return { dimensions, topics };
}

// De standaardselectie van CBS noemt per dimensie de codes die StatLine zelf als eerste toont (meestal het totaal).
function defaultSelection(info) {
  const result = new Map();
  for (const match of String(info?.DefaultSelection || "").matchAll(/\(\s*([A-Za-z][A-Za-z0-9_]*)\s+eq\s+'([^']*)'\s*\)/g)) {
    if (!result.has(match[1])) result.set(match[1], []);
    result.get(match[1]).push(match[2].trim());
  }
  return result;
}

async function loadTable(service, id) {
  const [info, rows] = await Promise.all([service.tableInfo(id), service.properties(id)]);
  if (!info) throw new ToolError("NOT_FOUND", "Deze tabel bestaat niet bij CBS StatLine", 404);
  return { info, ...describeProperties(rows), defaults: defaultSelection(info) };
}
async function loadValues(service, id, dimension) {
  const rows = await service.dimensionValues(id, dimension.key);
  return rows.filter((row) => typeof row.Key === "string").map((row) => ({ raw: row.Key, code: row.Key.trim(), title: clean(row.Title) }));
}

async function zoeken(service, body) {
  onlyFields(body, ["action", "vraag", "limiet", "taal", "inclusief_vervallen", "periode_vanaf", "periode_tot"]);
  const query = text(body.vraag, "vraag", 300);
  const limit = integer(body.limiet, "limiet", { minimum: 1, maximum: SEARCH_LIMIT.max, fallback: SEARCH_LIMIT.default });
  const settings = service.settings();
  if (body.taal !== undefined && !settings.languages.includes(body.taal)) invalid(`taal moet een van deze zijn: ${settings.languages.join(", ")}`);
  if (body.inclusief_vervallen !== undefined && typeof body.inclusief_vervallen !== "boolean") invalid("inclusief_vervallen moet true of false zijn");
  const yearFrom = integer(body.periode_vanaf, "periode_vanaf", { minimum: 1800, maximum: 2200, fallback: undefined });
  const yearTo = integer(body.periode_tot, "periode_tot", { minimum: 1800, maximum: 2200, fallback: undefined });
  const found = await service.searchTables({ query, limit, includeDiscontinued: body.inclusief_vervallen === true, yearFrom, yearTo, language: body.taal });
  return {
    ok: true, tool: "cbs_statline", action: "zoeken", zoekmethode: found.method, melding: found.notice,
    resultaten: found.tables.map((table) => ({ tabel_id: table.id, titel: table.title, periode: table.period, frequentie: table.frequency,
      status: table.status, gewijzigd: table.modified, taal: table.language, samenvatting: shorten(table.summary || table.description, 300) })),
    catalogus: { tabellen: found.total, gesynchroniseerd_op: found.synced_at },
    volgende_stap: found.tables.length
      ? "Kies de best passende tabel en vraag de opbouw op met {\"action\":\"tabel\",\"tabel_id\":\"...\"}. Past geen tabel, zoek opnieuw met andere woorden of zet inclusief_vervallen op true."
      : "Geen tabel gevonden. Zoek opnieuw met andere of algemenere woorden, of zet inclusief_vervallen op true voor niet meer bijgewerkte tabellen.",
  };
}

async function tabel(service, body) {
  onlyFields(body, ["action", "tabel_id", "zoek"]);
  const id = tableId(body.tabel_id);
  const filter = body.zoek === undefined ? "" : normalize(text(body.zoek, "zoek", 100));
  const table = await loadTable(service, id);
  const settings = service.settings();
  const dimensions = await Promise.all(table.dimensions.map(async (dimension) => {
    const values = await loadValues(service, id, dimension);
    const entry = { sleutel: dimension.key, titel: dimension.title, soort: dimension.kind, aantal_waarden: values.length };
    const defaults = (table.defaults.get(dimension.key) || []).filter((code) => values.some((value) => value.code === code));
    if (dimension.kind !== "tijd" && defaults.length === 1) entry.standaard = { code: defaults[0], titel: values.find((value) => value.code === defaults[0]).title };
    if (dimension.kind === "tijd") {
      entry.eerste = values[0] && { code: values[0].code, titel: values[0].title };
      entry.laatste = values.slice(-5).map((value) => ({ code: value.code, titel: value.title }));
      entry.tip = "Gebruik \"laatste:N\" voor de N meest recente perioden, of losse codes.";
    } else if (values.length <= INLINE_VALUES) {
      entry.waarden = values.map((value) => ({ code: value.code, titel: value.title }));
    } else {
      entry.voorbeelden = values.slice(0, 8).map((value) => ({ code: value.code, titel: value.title }));
      entry.tip = `Zoek een code met {"action":"codes","tabel_id":"${id}","dimensie":"${dimension.key}","zoek":"..."}.`;
      if (dimension.kind === "regio" && settings.default_region) {
        const region = values.find((value) => value.code.toLowerCase() === settings.default_region.toLowerCase());
        if (region) entry.standaardregio = { code: region.code, titel: region.title, toelichting: "Ingesteld door de beheerder; geldt als de gebruiker geen regio noemt." };
      }
    }
    return entry;
  }));
  const matching = filter ? table.topics.filter((topic) => normalize(`${topic.key} ${topic.title} ${topic.group}`).includes(filter)) : table.topics;
  const detailed = matching.length <= 10;
  return {
    ok: true, tool: "cbs_statline", action: "tabel", tabel_id: id, titel: clean(table.info.Title), samenvatting: shorten(table.info.Summary, 500),
    periode: clean(table.info.Period), frequentie: clean(table.info.Frequency), status: clean(table.info.OutputStatus),
    dimensies: dimensions,
    onderwerpen: matching.slice(0, TOPICS_SHOWN).map((topic) => ({ sleutel: topic.key, titel: topic.title, eenheid: topic.unit || undefined,
      groep: topic.group || undefined, toelichting: detailed && topic.description ? shorten(topic.description, 300) : undefined })),
    aantal_onderwerpen: table.topics.length,
    onderwerpen_afgekapt: matching.length > TOPICS_SHOWN || undefined,
    bron: sourceOf(service, id, table.info),
    volgende_stap: `Haal cijfers op met {"action":"cijfers","tabel_id":"${id}","onderwerpen":["sleutel"],"filters":{"dimensiesleutel":["code of titel"]}}. `
      + (matching.length > TOPICS_SHOWN ? "Er zijn meer onderwerpen dan getoond; verfijn met het veld zoek. " : "")
      + "Verzin geen codes: gebruik alleen sleutels en codes uit dit antwoord of uit de actie codes.",
  };
}

async function codes(service, body) {
  onlyFields(body, ["action", "tabel_id", "dimensie", "zoek", "limiet"]);
  const id = tableId(body.tabel_id);
  const key = text(body.dimensie, "dimensie", 100);
  const limit = integer(body.limiet, "limiet", { minimum: 1, maximum: CODES_LIMIT.max, fallback: CODES_LIMIT.default });
  const filter = body.zoek === undefined ? "" : normalize(text(body.zoek, "zoek", 100));
  const table = await loadTable(service, id);
  const dimension = table.dimensions.find((candidate) => candidate.key.toLowerCase() === key.toLowerCase());
  if (!dimension) invalid(`Onbekende dimensie. Deze tabel heeft: ${table.dimensions.map((candidate) => candidate.key).join(", ")}`);
  const values = await loadValues(service, id, dimension);
  const matching = filter ? values.filter((value) => normalize(value.title).includes(filter) || value.code.toLowerCase().startsWith(filter)) : values;
  // Een exacte titel eerst, daarna titels die met de zoektekst beginnen.
  const rank = (value) => { const title = normalize(value.title); return title === filter ? 0 : title.startsWith(filter) ? 1 : 2; };
  const sorted = filter ? matching.map((value, position) => ({ value, position })).sort((a, b) => rank(a.value) - rank(b.value) || a.position - b.position).map((entry) => entry.value) : matching;
  return { ok: true, tool: "cbs_statline", action: "codes", tabel_id: id, dimensie: dimension.key, soort: dimension.kind,
    waarden: sorted.slice(0, limit).map((value) => ({ code: value.code, titel: value.title })), aantal_gevonden: matching.length, aantal_totaal: values.length };
}

function resolveItems(dimension, values, spec) {
  const items = Array.isArray(spec) ? spec : [spec];
  if (!items.length || items.length > MAX_FILTER_ITEMS) invalid(`filters.${dimension.key} moet 1 tot ${MAX_FILTER_ITEMS} waarden bevatten`);
  const selected = new Map();
  for (const item of items) {
    if (typeof item !== "string" && typeof item !== "number") invalid(`filters.${dimension.key} mag alleen tekst bevatten`);
    const raw = String(item).trim();
    const wanted = normalize(raw);
    let matches;
    const latest = /^laatste(?::(\d{1,3}))?$/.exec(wanted);
    if (wanted === "alle") matches = values;
    else if (latest) {
      if (dimension.kind !== "tijd") invalid(`"laatste" werkt alleen bij een tijdsdimensie, niet bij ${dimension.key}`);
      matches = values.slice(-Math.max(1, Number(latest[1] || 1)));
    } else if (raw.endsWith("*") && raw.length > 1) {
      const prefix = raw.slice(0, -1).toLowerCase();
      matches = values.filter((value) => value.code.toLowerCase().startsWith(prefix));
    } else {
      matches = values.filter((value) => value.code.toLowerCase() === raw.toLowerCase());
      if (!matches.length) matches = values.filter((value) => normalize(value.title) === wanted);
      if (matches.length > 1) invalid(`"${shorten(raw, 60)}" komt meer dan eens voor in ${dimension.key}: ${matches.slice(0, 8).map((value) => `${value.code} (${value.title})`).join(", ")}. Gebruik de code.`);
    }
    if (!matches.length) {
      const near = values.filter((value) => normalize(value.title).includes(wanted)).slice(0, 8);
      invalid(`"${shorten(raw, 60)}" is geen code of titel in ${dimension.key}.${near.length ? ` Bedoelde je: ${near.map((value) => `${value.code} (${value.title})`).join(", ")}?` : ` Zoek de code op met de actie codes.`}`);
    }
    for (const value of matches) selected.set(value.raw, value);
  }
  return [...selected.values()];
}

function chooseValues(dimension, values, spec, table, settings) {
  if (spec !== undefined) return { values: resolveItems(dimension, values, spec), reason: "gevraagd" };
  if (dimension.kind === "regio" && settings.default_region) {
    const region = values.find((value) => value.code.toLowerCase() === settings.default_region.toLowerCase());
    if (region) return { values: [region], reason: "standaardregio van de beheerder" };
  }
  const defaults = (table.defaults.get(dimension.key) || []).map((code) => values.find((value) => value.code === code)).filter(Boolean);
  if (dimension.kind === "tijd") return { values: values.slice(-5), reason: "laatste vijf perioden" };
  if (defaults.length === 1) return { values: defaults, reason: "standaardselectie van CBS" };
  if (values.length === 1) return { values, reason: "enige waarde" };
  // CBS codeert een totaal als T gevolgd door cijfers; alleen een eenduidig totaal wordt vanzelf gekozen.
  const totals = values.filter((value) => /^T\d+$/.test(value.code) || /^tota+l\b/i.test(value.title));
  if (totals.length === 1) return { values: totals, reason: "totaal" };
  invalid(`Kies waarden voor dimensie ${dimension.key} (${dimension.title}) in filters. `
    + (values.length <= INLINE_VALUES ? `Mogelijk: ${values.map((value) => `${value.code} (${value.title})`).join(", ")}.` : `Zoek codes op met {"action":"codes","dimensie":"${dimension.key}","zoek":"..."}.`));
}

function formatNumber(value) { return value === null || value === undefined ? "" : String(value).replace(".", ","); }
function cell(value) { return String(value ?? "").replace(/\|/g, "/").replace(/[\r\n]+/g, " "); }

function chartInput(dimensionColumns, topicColumns, rows, source) {
  const varying = dimensionColumns.map((column, position) => ({ column, position, values: [...new Set(rows.map((row) => row[position]))] }))
    .filter((entry) => entry.values.length > 1);
  const time = varying.find((entry) => entry.column.soort === "tijd");
  const category = time || varying.slice().sort((a, b) => b.values.length - a.values.length)[0];
  if (!category) return { reden: "Er is maar één rij; gebruik voor losse cijfers het type kerncijfers van de grafiektool." };
  const others = varying.filter((entry) => entry !== category);
  const seriesKeys = [...new Set(rows.map((row) => others.map((entry) => row[entry.position]).join(" · ")))];
  const series = [];
  for (const key of seriesKeys) {
    topicColumns.forEach((topic, offset) => {
      const name = [key, topicColumns.length > 1 || !key ? topic.naam : ""].filter(Boolean).join(" · ");
      const values = category.values.map((label) => {
        const row = rows.find((candidate) => candidate[category.position] === label && others.map((entry) => candidate[entry.position]).join(" · ") === key);
        const value = row ? row[dimensionColumns.length + offset] : null;
        return typeof value === "number" ? value : null;
      });
      series.push({ naam: shorten(name, CHART.label), waarden: values });
    });
  }
  if (category.values.length > CHART.categories || series.length > CHART.series) {
    return { reden: `De selectie heeft ${category.values.length} categorieën en ${series.length} reeksen; de grafiektool kan er hooguit ${CHART.categories} en ${CHART.series} aan. Maak de selectie kleiner.` };
  }
  const units = [...new Set(topicColumns.map((topic) => topic.eenheid || ""))];
  const result = { categorieen: category.values.map((label) => shorten(label, CHART.label)), reeksen: series, bron: shorten(source.vermelding.replace(/^Bron: /, ""), CHART.source) };
  if (units.length === 1 && units[0] && units[0].length <= CHART.unit) result.eenheid = units[0];
  result.x_as = shorten(category.column.naam, CHART.label);
  return { invoer: result, toelichting: "Geef deze velden ongewijzigd door aan govchat_chart_tool en voeg zelf type (bijvoorbeeld lijn bij een tijdreeks, anders staaf of balk) en titel toe. Een ontbrekende waarde (null) kan alleen in een lijngrafiek." };
}

function markdownTable(title, dimensionColumns, topicColumns, rows, source, fixed = []) {
  const header = [...dimensionColumns.map((column) => column.naam), ...topicColumns.map((topic) => topic.eenheid ? `${topic.naam} (${topic.eenheid})` : topic.naam)].map(cell);
  const lines = [`## ${cell(shorten(title, 60))}`, "", `| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`];
  for (const row of rows) lines.push(`| ${row.map((value, position) => position < dimensionColumns.length ? cell(value) : formatNumber(value)).join(" | ")} |`);
  if (fixed.length) lines.push("", `Selectie: ${fixed.map((entry) => `${cell(entry.titel)}: ${cell(entry.waarde)}`).join("; ")}`);
  lines.push("", source.vermelding);
  return lines.join("\n");
}

async function cijfers(service, body) {
  onlyFields(body, ["action", "tabel_id", "onderwerpen", "filters", "uitvoer"]);
  const id = tableId(body.tabel_id);
  const settings = service.settings();
  const filters = body.filters === undefined ? {} : body.filters;
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) invalid("filters moet een object zijn: {\"dimensiesleutel\":[\"code of titel\"]}");
  const outputs = body.uitvoer === undefined ? [] : Array.isArray(body.uitvoer) ? body.uitvoer : [body.uitvoer];
  for (const output of outputs) if (!OUTPUTS.includes(output)) invalid(`uitvoer mag alleen bevatten: ${OUTPUTS.join(", ")}`);
  const table = await loadTable(service, id);
  for (const key of Object.keys(filters)) {
    if (!table.dimensions.some((dimension) => dimension.key.toLowerCase() === key.toLowerCase())) {
      invalid(`Onbekende dimensie in filters: ${String(key).slice(0, 60)}. Deze tabel heeft: ${table.dimensions.map((dimension) => dimension.key).join(", ")}`);
    }
  }
  let topics;
  if (body.onderwerpen === undefined) {
    if (table.topics.length > 8) invalid(`Kies onderwerpen (de meetkolommen) voor deze tabel; er zijn er ${table.topics.length}. Vraag ze op met de actie tabel.`);
    topics = table.topics;
  } else {
    const wanted = Array.isArray(body.onderwerpen) ? body.onderwerpen : [body.onderwerpen];
    if (!wanted.length || wanted.length > MAX_TOPICS) invalid(`onderwerpen moet 1 tot ${MAX_TOPICS} sleutels bevatten`);
    topics = wanted.map((item) => {
      const found = typeof item === "string" && (table.topics.find((topic) => topic.key.toLowerCase() === item.trim().toLowerCase())
        || table.topics.find((topic) => normalize(topic.title) === normalize(item)));
      if (!found) invalid(`Onbekend onderwerp: ${shorten(item, 60)}. Gebruik een sleutel uit de actie tabel.`);
      return found;
    });
    topics = [...new Set(topics)];
  }
  const applied = [];
  const clauses = [];
  let rowCount = 1;
  const labels = new Map();
  for (const dimension of table.dimensions) {
    const values = await loadValues(service, id, dimension);
    const specKey = Object.keys(filters).find((key) => key.toLowerCase() === dimension.key.toLowerCase());
    const chosen = chooseValues(dimension, values, specKey === undefined ? undefined : filters[specKey], table, settings);
    rowCount *= chosen.values.length;
    labels.set(dimension.key, new Map(values.map((value) => [value.code, value.title])));
    applied.push({ dimensie: dimension.key, keuze: chosen.reason, aantal: chosen.values.length,
      waarden: chosen.values.slice(0, 1).map((value) => ({ code: value.code, titel: value.title })) });
    if (chosen.values.length < values.length) clauses.push(`(${chosen.values.map((value) => `(${dimension.key} eq '${value.raw.replace(/'/g, "''")}')`).join(" or ")})`);
  }
  if (rowCount > settings.max_rows) {
    invalid(`Deze selectie levert ${rowCount} rijen; het maximum is ${settings.max_rows}. Beperk de selectie: ${applied.map((entry) => `${entry.dimensie} heeft nu ${entry.aantal} waarden`).join(", ")}.`);
  }
  if (rowCount * topics.length > MAX_CELLS) invalid("Deze selectie is groter dan CBS in één keer levert (10.000 cellen). Kies minder onderwerpen of minder waarden.");
  const filter = clauses.join(" and ");
  if (filter.length > MAX_FILTER_CHARS) invalid("Het filter bevat te veel losse codes. Kies minder waarden of een patroon zoals \"GM*\" in combinatie met minder andere waarden.");
  const select = [...table.dimensions.map((dimension) => dimension.key), ...topics.map((topic) => topic.key)].join(",");
  const data = await service.observations(id, { filter, select, top: rowCount + 1 });
  const source = sourceOf(service, id, table.info);
  // Een dimensie met één gekozen waarde is geen kolom: die staat één keer in vaste_selectie.
  const chosenCount = new Map(applied.map((entry) => [entry.dimensie, entry.aantal]));
  const shown = table.dimensions.filter((dimension) => chosenCount.get(dimension.key) > 1);
  const fixed = applied.filter((entry) => entry.aantal === 1).map((entry) => ({ dimensie: entry.dimensie,
    titel: table.dimensions.find((dimension) => dimension.key === entry.dimensie).title, waarde: entry.waarden[0].titel, code: entry.waarden[0].code, keuze: entry.keuze }));
  const dimensionColumns = shown.map((dimension) => ({ sleutel: dimension.key, naam: dimension.title, type: "tekst", soort: dimension.kind }));
  const topicColumns = topics.map((topic) => ({ sleutel: topic.key, naam: topic.title, type: "getal", eenheid: topic.unit || undefined, decimalen: topic.decimals ?? undefined }));
  const rows = data.slice(0, settings.max_rows).map((record) => [
    ...shown.map((dimension) => { const code = String(record[dimension.key] ?? "").trim(); return labels.get(dimension.key).get(code) || code; }),
    ...topics.map((topic) => typeof record[topic.key] === "number" && Number.isFinite(record[topic.key]) ? record[topic.key] : null),
  ]);
  const result = {
    ok: true, tool: "cbs_statline", action: "cijfers", tabel_id: id, titel: clean(table.info.Title),
    kolommen: [...dimensionColumns, ...topicColumns], rijen: rows, aantal_rijen: rows.length, afgekapt: data.length > rows.length,
    vaste_selectie: fixed,
    toegepaste_filters: applied.filter((entry) => entry.aantal > 1).map((entry) => ({ dimensie: entry.dimensie, keuze: entry.keuze, aantal: entry.aantal })),
    bron: source,
    instructie: "Noem in je antwoord altijd de bron (tabelnummer en link) en benoem een keuze die je niet zelf hebt gemaakt (zie keuze in vaste_selectie), zoals een totaal of de standaardregio. Geef alleen cijfers uit rijen; reken of schat niets bij zonder dat te zeggen. Een lege waarde (null) betekent dat CBS geen cijfer heeft.",
  };
  if (!rows.length) result.melding = "CBS heeft geen cijfers voor deze combinatie. Controleer de codes of kies een andere periode of regio.";
  if (outputs.includes("grafiek") && rows.length) {
    const chart = chartInput(dimensionColumns, topicColumns, rows, source);
    if (chart.invoer) { result.grafiek = chart.invoer; result.grafiek_toelichting = chart.toelichting; } else result.grafiek_niet_mogelijk = chart.reden;
  }
  if (outputs.includes("markdown") && rows.length) {
    result.markdown = markdownTable(clean(table.info.ShortTitle) || clean(table.info.Title), dimensionColumns, topicColumns, rows, source, fixed);
    result.markdown_toelichting = "Neem dit blok ongewijzigd over in het veld markdown van een Office-tool (Excel, Word of PowerPoint) of toon het als tabel in de chat.";
  }
  return result;
}

const ACTIONS = Object.freeze({ zoeken, tabel, codes, cijfers });

async function cbsStatlineTool(body, service) {
  if (!service) throw new ToolError("CONFIG_UNAVAILABLE", "CBS StatLine is niet geconfigureerd", 503);
  // Vaste vertakking: de naam uit de invoer kiest nooit zelf een functie.
  switch (body.action) {
    case "zoeken": return zoeken(service, body);
    case "tabel": return tabel(service, body);
    case "codes": return codes(service, body);
    case "cijfers": return cijfers(service, body);
    default: return invalid(`action moet een van deze zijn: ${Object.keys(ACTIONS).join(", ")}`);
  }
}

module.exports = { cbsStatlineTool, describeProperties, defaultSelection, resolveItems, chartInput, markdownTable, ACTIONS };
