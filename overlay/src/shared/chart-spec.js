// Grafiekspecificatie voor GovChat-NL: één declaratief JSON-formaat, streng gevalideerd.
// Dit bestand draait ongewijzigd in de browser (overlay) en in Node (overlay-admin).
// services/admin-overlay/admin/lib/chart-spec.js is een identieke kopie; een test bewaakt dat.
// Een specificatie bevat alleen gegevens: geen code, geen HTML, geen URL's die worden opgehaald.
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module && module.exports) module.exports = factory();
  else root.GovChatChartSpec = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const FENCE = "grafiek";
  const TYPES = Object.freeze(["staaf", "balk", "lijn", "vlak", "cirkel", "ring", "kerncijfers"]);
  const LIMITS = Object.freeze({
    bytes: 16384, title: 120, subtitle: 200, source: 200, label: 60, unit: 12, axis: 60,
    categories: 60, series: 8, points: 480, slices: 8, tiles: 8, note: 80, magnitude: 1e15,
  });
  const FIELDS = Object.freeze({
    chart: ["type", "titel", "ondertitel", "categorieen", "reeksen", "gestapeld", "eenheid", "x_as", "y_as", "bron"],
    tiles: ["type", "titel", "ondertitel", "items", "bron"],
    series: ["naam", "waarden"],
    tile: ["label", "waarde", "eenheid", "toelichting"],
  });

  // Afkeuringen zijn gewone Error-objecten met een Nederlandse uitleg en een herkenbaar kenmerk.
  function fail(message) {
    const problem = new Error(message);
    problem.code = "INVALID_INPUT";
    problem.chartSpec = true;
    throw problem;
  }
  function isSpecProblem(value) { return Boolean(value) && value.chartSpec === true; }
  function isObject(value) { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }

  // Platte tekst: geen stuurtekens en geen onzichtbare richtings- of opmaaktekens. Tekens als < en >
  // blijven toegestaan ("< 18 jaar"): de weergave gebruikt uitsluitend tekstknopen, nooit HTML.
  const FORBIDDEN_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
  function text(value, label, maximum, { optional = false } = {}) {
    if (value === undefined || value === null || value === "") {
      if (optional) return undefined;
      fail(`${label} ontbreekt`);
    }
    if (typeof value !== "string") fail(`${label} moet tekst zijn`);
    const trimmed = value.trim();
    if (!trimmed) { if (optional) return undefined; fail(`${label} ontbreekt`); }
    if (trimmed.length > maximum) fail(`${label} is langer dan ${maximum} tekens`);
    if (FORBIDDEN_TEXT.test(trimmed)) fail(`${label} bevat niet-toegestane tekens`);
    return trimmed;
  }
  function number(value, label, { nullable = false } = {}) {
    if (value === null && nullable) return null;
    if (typeof value !== "number" || !Number.isFinite(value)) fail(`${label} moet een getal zijn`);
    if (Math.abs(value) > LIMITS.magnitude) fail(`${label} is te groot`);
    return value;
  }
  function onlyFields(object, allowed, label) {
    for (const key of Object.keys(object)) if (!allowed.includes(key)) fail(`${label}: onbekend veld "${String(key).slice(0, 40)}"`);
  }
  function assign(target, key, value) { if (value !== undefined) target[key] = value; }

  function validateTiles(input) {
    onlyFields(input, FIELDS.tiles, "Kerncijfers");
    const result = { type: "kerncijfers" };
    assign(result, "titel", text(input.titel, "titel", LIMITS.title));
    assign(result, "ondertitel", text(input.ondertitel, "ondertitel", LIMITS.subtitle, { optional: true }));
    if (!Array.isArray(input.items) || !input.items.length) fail("items moet een lijst met minstens één kerncijfer zijn");
    if (input.items.length > LIMITS.tiles) fail(`Maximaal ${LIMITS.tiles} kerncijfers`);
    result.items = input.items.map((item, index) => {
      const label = `items[${index}]`;
      if (!isObject(item)) fail(`${label} moet een object zijn`);
      onlyFields(item, FIELDS.tile, label);
      const tile = { label: text(item.label, `${label}.label`, LIMITS.label), waarde: number(item.waarde, `${label}.waarde`) };
      assign(tile, "eenheid", text(item.eenheid, `${label}.eenheid`, LIMITS.unit, { optional: true }));
      assign(tile, "toelichting", text(item.toelichting, `${label}.toelichting`, LIMITS.note, { optional: true }));
      return tile;
    });
    assign(result, "bron", text(input.bron, "bron", LIMITS.source, { optional: true }));
    return result;
  }

  // Geeft een genormaliseerde kopie terug met uitsluitend bekende velden, of gooit een afkeuring (zie fail).
  function validateChartSpec(input) {
    if (!isObject(input)) fail("De grafiek moet een JSON-object zijn");
    if (!TYPES.includes(input.type)) fail(`type moet een van deze waarden zijn: ${TYPES.join(", ")}`);
    if (input.type === "kerncijfers") return validateTiles(input);
    onlyFields(input, FIELDS.chart, "Grafiek");
    const round = input.type === "cirkel" || input.type === "ring";
    const result = { type: input.type };
    assign(result, "titel", text(input.titel, "titel", LIMITS.title));
    assign(result, "ondertitel", text(input.ondertitel, "ondertitel", LIMITS.subtitle, { optional: true }));

    if (!Array.isArray(input.categorieen) || !input.categorieen.length) fail("categorieen moet een lijst met minstens één label zijn");
    const maxCategories = round ? LIMITS.slices : LIMITS.categories;
    if (input.categorieen.length > maxCategories) {
      fail(round ? `Een ${input.type}diagram heeft maximaal ${LIMITS.slices} delen; voeg kleine delen samen tot "Overig"` : `Maximaal ${LIMITS.categories} categorieën`);
    }
    result.categorieen = input.categorieen.map((value, index) =>
      text(typeof value === "number" && Number.isFinite(value) ? String(value) : value, `categorieen[${index}]`, LIMITS.label));
    if (new Set(result.categorieen).size !== result.categorieen.length) fail("categorieen bevat dubbele labels");

    if (!Array.isArray(input.reeksen) || !input.reeksen.length) fail("reeksen moet een lijst met minstens één reeks zijn");
    if (round && input.reeksen.length !== 1) fail(`Een ${input.type}diagram heeft precies één reeks`);
    if (input.reeksen.length > LIMITS.series) fail(`Maximaal ${LIMITS.series} reeksen`);
    if (input.reeksen.length * result.categorieen.length > LIMITS.points) fail(`Maximaal ${LIMITS.points} datapunten`);
    if (input.gestapeld !== undefined && typeof input.gestapeld !== "boolean") fail("gestapeld moet true of false zijn");
    const stacked = input.gestapeld === true && !round && input.type !== "lijn" && input.reeksen.length > 1;
    const gaps = input.type === "lijn" || (input.type === "vlak" && !stacked);
    result.reeksen = input.reeksen.map((series, index) => {
      const label = `reeksen[${index}]`;
      if (!isObject(series)) fail(`${label} moet een object zijn`);
      onlyFields(series, FIELDS.series, label);
      const name = text(series.naam, `${label}.naam`, LIMITS.label, { optional: input.reeksen.length === 1 });
      if (!Array.isArray(series.waarden) || series.waarden.length !== result.categorieen.length) {
        fail(`${label}.waarden moet evenveel getallen bevatten als er categorieën zijn (${result.categorieen.length})`);
      }
      const values = series.waarden.map((value, point) => number(value, `${label}.waarden[${point}]`, { nullable: gaps }));
      if (values.every((value) => value === null)) fail(`${label}.waarden bevat geen getallen`);
      if ((round || stacked) && values.some((value) => value < 0)) {
        fail(round ? `Een ${input.type}diagram kan geen negatieve waarden tonen` : "Een gestapelde grafiek kan geen negatieve waarden tonen");
      }
      const normalized = { waarden: values };
      if (name !== undefined) normalized.naam = name;
      return normalized;
    });
    const names = result.reeksen.map((series) => series.naam).filter((name) => name !== undefined);
    if (new Set(names).size !== names.length) fail("reeksen bevat dubbele namen");
    if (round && !(result.reeksen[0].waarden.reduce((sum, value) => sum + value, 0) > 0)) fail("De som van de waarden moet groter dan nul zijn");
    if (stacked) result.gestapeld = true;
    assign(result, "eenheid", text(input.eenheid, "eenheid", LIMITS.unit, { optional: true }));
    if (!round) {
      assign(result, "x_as", text(input.x_as, "x_as", LIMITS.axis, { optional: true }));
      assign(result, "y_as", text(input.y_as, "y_as", LIMITS.axis, { optional: true }));
    }
    assign(result, "bron", text(input.bron, "bron", LIMITS.source, { optional: true }));
    return result;
  }

  // Leest de tekst van een grafiekblok. Geeft { spec } of { error } terug; gooit nooit.
  function parseChartBlock(source) {
    if (typeof source !== "string") return { error: "Geen grafiektekst" };
    if (source.length > LIMITS.bytes) return { error: "De grafiek is te groot" };
    let parsed;
    try { parsed = JSON.parse(source); } catch { return { error: "Geen geldige JSON", incomplete: true }; }
    try { return { spec: validateChartSpec(parsed) }; } catch (error) {
      return { error: isSpecProblem(error) ? error.message : "Ongeldige grafiek" };
    }
  }

  function toMarkdown(spec) { return "```" + FENCE + "\n" + JSON.stringify(spec) + "\n```"; }

  return { FENCE, TYPES, LIMITS, isSpecProblem, validateChartSpec, parseChartBlock, toMarkdown };
});
