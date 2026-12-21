"use strict";

// CBS StatLine-tool: zoeken, verkennen, codes, cijfers, sync en instellingen. Alle bronnen zijn nagebootst;
// er gaat geen verzoek naar CBS, LiteLLM of Qdrant. De tabellen en cijfers hieronder zijn verzonnen.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const lib = path.join(root, "services/admin-overlay/admin/lib/");
const search = require(lib + "cbs-statline-search");
const { createCbsStatlineService, infrastructure, pointId, TABLE_ID } = require(lib + "cbs-statline-service");
const { cbsStatlineTool } = require(lib + "utility-cbs-statline");
const { createUtilityHandler } = require(lib + "utility-tools");
const { environmentDefaults, normalizeConfig, mergeConfig, validateCbsStatline, TOOLS_DEFAULT_OFF } = require(lib + "orchestrator-config");
const { validateChartSpec } = require(lib + "chart-spec");
const generator = require(path.join(root, "scripts/orchestrator-utility-workflow.js"));
const policy = require(path.join(root, "scripts/n8n-orchestrator-tool-policy.js"));

const CATALOG = [
  { Identifier: "10001NED", Title: "Bevolkingsontwikkeling; regio per maand", Summary: "Bevolking, geboorte en sterfte per gemeente", ShortDescription: "Deze tabel bevat cijfers over inwoners.", Modified: "2026-10-01T02:00:00", OutputStatus: "Regulier", Language: "nl", Frequency: "Permaand", Period: "2002 - 2026", RecordCount: 100 },
  { Identifier: "10002NED", Title: "Bestaande koopwoningen; verkoopprijzen, regio", Summary: "Gemiddelde verkoopprijs van woningen", ShortDescription: "Prijzen van verkochte koopwoningen.", Modified: "2026-09-01T02:00:00", OutputStatus: "Regulier", Language: "nl", Frequency: "Perjaar", Period: "1995-2025", RecordCount: 50 },
  { Identifier: "10003NED", Title: "Overledenen; doden door verkeersongeval", Summary: "Verkeer en sterfte", ShortDescription: "", Modified: "2026-04-01T02:00:00", OutputStatus: "Regulier", Language: "nl", Frequency: "Perjaar", Period: "1996 - 2025", RecordCount: 20 },
  { Identifier: "10004NED", Title: "Bevolking; oude indeling", Summary: "Bevolking per gemeente tot 2010", ShortDescription: "", Modified: "2011-01-01T02:00:00", OutputStatus: "Gediscontinueerd", Language: "nl", Frequency: "Stopgezet", Period: "1988 - 2010", RecordCount: 10 },
  { Identifier: "10005ENG", Title: "Population dynamics; region", Summary: "Population per municipality", ShortDescription: "", Modified: "2026-10-01T02:00:00", OutputStatus: "Regular", Language: "en", Frequency: "Monthly", Period: "2002 - 2026", RecordCount: 100 },
  { Identifier: "7052_95", Title: "Verkeersdodenstatistiek; historie", Summary: "Verkeersdoden tot 1995", ShortDescription: "", Modified: "1999-01-01T02:00:00", OutputStatus: "Gediscontinueerd", Language: "nl", Frequency: "Stopgezet", Period: "1950 - 1995", RecordCount: 5 },
];
const TABLE_INFO = { Identifier: "10001NED", Title: "Bevolkingsontwikkeling; regio per maand", ShortTitle: "Bevolkingsontwikkeling", Summary: "Bevolking per regio", Modified: "2026-10-01T02:00:00", Language: "nl", Frequency: "Perjaar", Period: "2020 - 2025", OutputStatus: "Regulier",
  DefaultSelection: "$filter=((Geslacht eq 'T001038')) and ((Perioden eq '2024JJ00') or (Perioden eq '2025JJ00'))&$select=Inwoners_1" };
const PROPERTIES = [
  { ID: 0, ParentID: null, Type: "Dimension", Key: "Geslacht", Title: "Geslacht" },
  { ID: 1, ParentID: null, Type: "Dimension", Key: "Herkomst", Title: "Herkomst" },
  { ID: 2, ParentID: null, Type: "GeoDimension", Key: "RegioS", Title: "Regio's" },
  { ID: 3, ParentID: null, Type: "TimeDimension", Key: "Perioden", Title: "Perioden" },
  { ID: 4, ParentID: null, Type: "TopicGroup", Key: "", Title: "Stand" },
  { ID: 5, ParentID: 4, Type: "Topic", Key: "Inwoners_1", Title: "Inwoners", Unit: "aantal", Decimals: 0, Description: "Aantal inwoners op 1 januari." },
  { ID: 6, ParentID: 4, Type: "Topic", Key: "Groei_2", Title: "Bevolkingsgroei", Unit: "%", Decimals: 1, Description: "Groei ten opzichte van het jaar ervoor." },
];
const DIMENSIONS = {
  Geslacht: [{ Key: "T001038", Title: "Totaal mannen en vrouwen" }, { Key: "3000   ", Title: "Mannen" }, { Key: "4000   ", Title: "Vrouwen" }],
  Herkomst: [{ Key: "T001040", Title: "Totaal" }, { Key: "1012600", Title: "Nederland" }, { Key: "2012605", Title: "Buiten Nederland" }],
  RegioS: [{ Key: "NL01  ", Title: "Nederland" }, { Key: "PV31  ", Title: "Limburg (PV)" }, { Key: "GM0935", Title: "Maastricht" }, { Key: "GM0983", Title: "Venlo" },
    ...Array.from({ length: 30 }, (_, i) => ({ Key: `GM${String(1000 + i)}`, Title: `Voorbeeldgemeente ${i + 1}` }))],
  Perioden: ["2020", "2021", "2022", "2023", "2024", "2025"].map((year) => ({ Key: `${year}JJ00`, Title: year })),
};
const SETTINGS = { default_region: "", languages: ["nl"], sync_time: "03:00", max_rows: 200, semantic_search: true };

function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }); }

// Nagebootste bronnen: de CBS-API, het embeddingmodel achter LiteLLM en Qdrant.
function world({ catalog = CATALOG, embedFails = false, qdrantFails = false } = {}) {
  const state = { calls: [], embedded: [], points: new Map(), size: null, catalog, embedFails, qdrantFails, dataQueries: [] };
  const vector = (text) => { const v = [0, 0, 0, 0]; for (const char of text.toLowerCase()) v[char.charCodeAt(0) % 4] += 1; return v; };
  async function fetchImpl(url, options = {}) {
    const target = new URL(url);
    state.calls.push(`${options.method || "GET"} ${target.host}${target.pathname}`);
    if (target.host === "opendata.cbs.nl") {
      if (target.pathname === "/ODataCatalog/Tables") return json({ value: state.catalog });
      const match = /^\/ODataApi\/odata\/([^/]+)\/([^/]+)$/.exec(target.pathname);
      if (!match || match[1] !== "10001NED") return new Response("Not found", { status: 404 });
      if (match[2] === "TableInfos") return json({ value: [TABLE_INFO] });
      if (match[2] === "DataProperties") return json({ value: PROPERTIES });
      if (DIMENSIONS[match[2]]) return json({ value: DIMENSIONS[match[2]] });
      if (match[2] === "TypedDataSet") {
        const filter = target.searchParams.get("$filter") || "";
        state.dataQueries.push({ filter, select: target.searchParams.get("$select"), top: target.searchParams.get("$top") });
        if (filter.includes("FOUT")) return new Response("Error getting TypedDataSet", { status: 500 });
        const regions = [...filter.matchAll(/RegioS eq '([^']*)'/g)].map((m) => m[1]);
        const periods = [...filter.matchAll(/Perioden eq '([^']*)'/g)].map((m) => m[1]);
        const rows = [];
        for (const region of regions.length ? regions : ["NL01  "]) for (const period of periods.length ? periods : DIMENSIONS.Perioden.map((p) => p.Key)) {
          rows.push({ Geslacht: "T001038", Herkomst: "T001040", RegioS: region, Perioden: period,
            Inwoners_1: region.trim() === "GM0983" && period === "2024JJ00" ? null : 1000 + Number(period.slice(0, 4)), Groei_2: 0.5 });
        }
        return json({ value: rows });
      }
      return new Response("Not found", { status: 404 });
    }
    if (target.host === "litellm.test") {
      if (state.embedFails) return new Response("nope", { status: 500 });
      const body = JSON.parse(options.body);
      state.embedded.push(...body.input);
      return json({ data: body.input.map((text, index) => ({ index, embedding: vector(text) })) });
    }
    if (target.host === "qdrant.test") {
      if (state.qdrantFails) return new Response("down", { status: 503 });
      const body = options.body ? JSON.parse(options.body) : {};
      const tail = target.pathname.replace(/^\/collections\/[^/]+/, "");
      if (tail === "" && (options.method || "GET") === "GET") return state.size === null ? json({ status: { error: "Not found" } }, 404) : json({ result: { config: { params: { vectors: { size: state.size } } } } });
      if (tail === "" && options.method === "PUT") { state.size = body.vectors.size; return json({ result: true }); }
      if (tail === "/points/scroll") return json({ result: { points: [...state.points.values()].map((p) => ({ id: p.id, payload: { hash: p.payload.hash } })), next_page_offset: null } });
      if (tail === "/points" && options.method === "PUT") { for (const point of body.points) state.points.set(point.id, point); return json({ result: {} }); }
      if (tail === "/points/delete") { for (const id of body.points) state.points.delete(id); return json({ result: {} }); }
      if (tail === "/points/query") {
        const allowed = body.filter.must[0].match.any;
        const cosine = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b) || 1);
        const ranked = [...state.points.values()].filter((p) => allowed.includes(p.payload.language))
          .map((p) => ({ id: p.id, score: cosine(p.vector, body.query), payload: { tabel_id: p.payload.tabel_id } })).sort((a, b) => b.score - a.score);
        return json({ result: { points: ranked.slice(0, body.limit) } });
      }
    }
    throw new Error(`onverwacht verzoek: ${url}`);
  }
  return { state, fetchImpl };
}

function makeService(options = {}) {
  const fake = options.world || world(options);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cbs-statline-"));
  const settings = { ...SETTINGS, ...(options.settings || {}) };
  const clock = { now: Date.parse("2026-12-15T12:00:00Z") };
  const service = createCbsStatlineService({ dataDir, fetchImpl: fake.fetchImpl, now: () => clock.now, readSettings: () => settings,
    isEnabled: () => options.enabled !== false, env: { CBS_STATLINE_QDRANT_URL: "http://qdrant.test", LITELLM_URL: "http://litellm.test", CBS_STATLINE_QDRANT_API_KEY: "sleutel" } });
  return { service, state: fake.state, fake, dataDir, settings, clock, cleanup: () => fs.rmSync(dataDir, { recursive: true, force: true }) };
}
const rejects = (promise, code, pattern) => assert.rejects(promise, (error) => {
  assert.equal(error.code, code, error.message);
  if (pattern) assert.match(error.message, pattern);
  return true;
});

test("trefwoordzoeken: samenstellingen, onbekende woorden, filters en letterlijke tabelnummers", () => {
  const tables = CATALOG.map((row) => ({ id: row.Identifier, title: row.Title, summary: row.Summary, description: row.ShortDescription, period: row.Period, status: row.OutputStatus, language: row.Language }));
  const index = search.buildIndex(tables);
  const active = search.makeFilter({ languages: ["nl"] });
  const ids = (query, accept = active) => search.keywordRank(index, query, accept).map((entry) => tables[entry.doc].id);
  // "bevolking" vindt ook de samenstelling "Bevolkingsontwikkeling"; de vervallen tabel doet standaard niet mee.
  assert.deepEqual(ids("bevolking"), ["10001NED"]);
  assert.deepEqual(ids("bevolking", search.makeFilter({ languages: ["nl"], includeDiscontinued: true })).sort(), ["10001NED", "10004NED"]);
  // Een plaatsnaam die niet in de catalogus staat telt niet mee en verlaagt de score dus niet.
  assert.deepEqual(search.queryTerms(index, "hoeveel inwoners heeft Roermond"), ["inwoners"]);
  assert.equal(ids("inwoners Roermond")[0], "10001NED");
  // "verkeersdoden" bestaat alleen in een vervallen tabel: de delen "verkeer" en "doden" vinden de actuele tabel.
  assert.deepEqual(ids("verkeersdoden"), ["10003NED"]);
  assert.deepEqual(ids("verkoopprijzen koopwoningen"), ["10002NED"]);
  assert.deepEqual(ids("population", search.makeFilter({ languages: ["en"] })), ["10005ENG"]);
  assert.deepEqual(ids("population"), []);
  // Periodefilter: de tabel moet het gevraagde tijdvak raken.
  assert.deepEqual(ids("bevolking", search.makeFilter({ languages: ["nl"], includeDiscontinued: true, yearTo: 2000 })), ["10004NED"]);
  assert.deepEqual(search.periodYears("1e kwartaal 1997 - 3e kwartaal 2026"), { from: 1997, to: 2026 });
  assert.equal(search.periodYears("onbekend"), null);
  assert.deepEqual(search.exactIds(index, "wat staat er in tabel 10002ned en 7052_95?").map((doc) => tables[doc].id), ["10002NED", "7052_95"]);
  // Samenvoegen op rangpositie: wie in beide lijsten hoog staat, wint.
  assert.deepEqual(search.fuse([[1, 2, 3], [3, 1, 9]], 3).map((entry) => entry.id), [1, 3, 2]);
  assert.ok(TABLE_ID.test("7052_95") && TABLE_ID.test("03759ned") && !TABLE_ID.test("../x") && !TABLE_ID.test("a b"));
});

test("sync: catalogus lokaal, vectoren alleen voor nieuwe en gewijzigde tabellen, verdwenen tabellen weg", async () => {
  const context = makeService();
  try {
    const first = await context.service.sync();
    assert.equal(first.tables, CATALOG.length);
    assert.deepEqual({ state: first.vectors.state, count: first.vectors.count, embedded: first.vectors.embedded }, { state: "gereed", count: 5, embedded: 5 });
    assert.equal(context.state.points.size, 5, "alleen tabellen in de ingestelde taal");
    assert.ok(context.state.points.has(pointId("10001NED")));
    // Geen cijfers en geen ruwe CBS-velden op schijf: alleen de ingekorte tabellenlijst.
    const stored = JSON.parse(fs.readFileSync(path.join(context.dataDir, "cbs-statline", "catalogus.json"), "utf8"));
    assert.deepEqual(Object.keys(stored.tables[0]).sort(), ["description", "frequency", "id", "language", "modified", "period", "records", "status", "summary", "title"]);
    const second = await context.service.sync();
    assert.equal(second.vectors.embedded, 0);
    context.state.catalog = CATALOG.filter((row) => row.Identifier !== "10003NED").map((row) => row.Identifier === "10002NED" ? { ...row, Title: "Koopwoningen; nieuwe titel" } : row);
    const third = await context.service.sync();
    assert.deepEqual({ embedded: third.vectors.embedded, removed: third.vectors.removed, count: third.vectors.count }, { embedded: 1, removed: 1, count: 4 });
    assert.equal(context.state.points.has(pointId("10003NED")), false);
    // De sleutel gaat mee naar Qdrant, niet naar CBS.
    assert.equal(infrastructure({}).collection, "cbs_statline_tabellen");
    assert.throws(() => infrastructure({ CBS_STATLINE_API_BASE_URL: "ftp://example.test" }));
  } finally { context.cleanup(); }
});

test("sync: zonder embeddingmodel of Qdrant blijft de catalogus bruikbaar en zoekt de tool op trefwoord", async () => {
  for (const failure of [{ embedFails: true }, { qdrantFails: true }]) {
    const context = makeService(failure);
    try {
      const status = await context.service.sync();
      assert.equal(status.tables, CATALOG.length);
      assert.equal(status.vectors.state, "fout");
      const result = await cbsStatlineTool({ action: "zoeken", vraag: "bevolking" }, context.service);
      assert.equal(result.zoekmethode, "trefwoord");
      assert.equal(result.resultaten[0].tabel_id, "10001NED");
    } finally { context.cleanup(); }
  }
  // Betekeniszoeken uit: geen enkele aanroep naar het embeddingmodel of Qdrant.
  const context = makeService({ settings: { semantic_search: false } });
  try {
    assert.equal((await context.service.sync()).vectors.state, "uit");
    await cbsStatlineTool({ action: "zoeken", vraag: "bevolking" }, context.service);
    assert.deepEqual(context.state.calls.filter((call) => !call.includes("opendata.cbs.nl")), []);
  } finally { context.cleanup(); }
});

test("zoeken: hybride na sync, terugval met melding, eerste gebruik zonder sync en filters", async () => {
  const context = makeService();
  try {
    // Eerste gebruik zonder nachtelijke run: alleen de tabellenlijst wordt opgehaald, geen embeddings.
    const cold = await cbsStatlineTool({ action: "zoeken", vraag: "verkoopprijzen woningen" }, context.service);
    assert.equal(cold.zoekmethode, "trefwoord");
    assert.equal(cold.resultaten[0].tabel_id, "10002NED");
    assert.deepEqual(context.state.embedded, []);
    await context.service.sync();
    const hybrid = await cbsStatlineTool({ action: "zoeken", vraag: "bevolking per gemeente", limiet: 3 }, context.service);
    assert.equal(hybrid.zoekmethode, "hybride");
    assert.ok(hybrid.resultaten.length <= 3 && hybrid.resultaten.every((item) => item.status === "Regulier" && item.taal === "nl"));
    assert.deepEqual(Object.keys(hybrid.resultaten[0]), ["tabel_id", "titel", "periode", "frequentie", "status", "gewijzigd", "taal", "samenvatting"]);
    assert.equal(hybrid.catalogus.tabellen, CATALOG.length);
    // Een letterlijk tabelnummer gaat voor, ook als de tabel vervallen is.
    const exact = await cbsStatlineTool({ action: "zoeken", vraag: "tabel 10004NED bevolking" }, context.service);
    assert.equal(exact.resultaten[0].tabel_id, "10004NED");
    const old = await cbsStatlineTool({ action: "zoeken", vraag: "bevolking", inclusief_vervallen: true, periode_tot: 2000 }, context.service);
    // De betekenislaag vult aan, maar het periodefilter geldt voor beide lagen: een tabel vanaf 2002 valt af.
    assert.equal(old.resultaten[0].tabel_id, "10004NED");
    assert.equal(old.resultaten.some((item) => ["10001NED", "10005ENG"].includes(item.tabel_id)), false);
    context.state.embedFails = true;
    const fallback = await cbsStatlineTool({ action: "zoeken", vraag: "bevolking" }, context.service);
    assert.equal(fallback.zoekmethode, "trefwoord");
    assert.match(fallback.melding, /alleen op trefwoord/);
    await rejects(cbsStatlineTool({ action: "zoeken", vraag: "x", taal: "en" }, context.service), "INVALID_INPUT", /taal/);
    await rejects(cbsStatlineTool({ action: "zoeken", vraag: "x", limiet: 99 }, context.service), "INVALID_INPUT");
    await rejects(cbsStatlineTool({ action: "zoeken", vraag: "x", onbekend: 1 }, context.service), "INVALID_INPUT", /Onbekend veld/);
    await rejects(cbsStatlineTool({ action: "verwijderen" }, context.service), "INVALID_INPUT", /zoeken, tabel, codes, cijfers/);
    await rejects(cbsStatlineTool({ action: "constructor" }, context.service), "INVALID_INPUT");
    await rejects(cbsStatlineTool({ action: "zoeken", vraag: "x" }, null), "CONFIG_UNAVAILABLE");
  } finally { context.cleanup(); }
});

test("tabel en codes: dimensies met standaard, onderwerpen met eenheid en groep, codes op titel", async () => {
  const context = makeService({ settings: { default_region: "PV31" } });
  try {
    const table = await cbsStatlineTool({ action: "tabel", tabel_id: "10001NED" }, context.service);
    assert.deepEqual(table.dimensies.map((dimension) => [dimension.sleutel, dimension.soort, dimension.aantal_waarden]),
      [["Geslacht", "categorie", 3], ["Herkomst", "categorie", 3], ["RegioS", "regio", 34], ["Perioden", "tijd", 6]]);
    assert.deepEqual(table.dimensies[0].standaard, { code: "T001038", titel: "Totaal mannen en vrouwen" });
    assert.deepEqual(table.dimensies[0].waarden[1], { code: "3000", titel: "Mannen" }, "codes zonder opvulspaties");
    assert.equal(table.dimensies[2].waarden, undefined, "een lange codelijst gaat niet in het antwoord");
    assert.deepEqual(table.dimensies[2].standaardregio.code, "PV31");
    assert.deepEqual(table.dimensies[3].laatste.at(-1), { code: "2025JJ00", titel: "2025" });
    assert.deepEqual(table.onderwerpen[0], { sleutel: "Inwoners_1", titel: "Inwoners", eenheid: "aantal", groep: "Stand", toelichting: "Aantal inwoners op 1 januari." });
    assert.equal(table.bron.url, "https://opendata.cbs.nl/statline/#/CBS/nl/dataset/10001NED/table");
    assert.equal(table.bron.licentie, "CC BY 4.0");
    assert.equal((await cbsStatlineTool({ action: "tabel", tabel_id: "10001NED", zoek: "groei" }, context.service)).onderwerpen.length, 1);
    const codes = await cbsStatlineTool({ action: "codes", tabel_id: "10001NED", dimensie: "regios", zoek: "voorbeeldgemeente 1", limiet: 3 }, context.service);
    assert.deepEqual(codes.waarden[0], { code: "GM1000", titel: "Voorbeeldgemeente 1" }, "de exacte titel staat bovenaan");
    assert.equal(codes.aantal_gevonden, 11);
    assert.equal(codes.waarden.length, 3);
    await rejects(cbsStatlineTool({ action: "codes", tabel_id: "10001NED", dimensie: "Bestaatniet" }, context.service), "INVALID_INPUT", /Geslacht, Herkomst, RegioS, Perioden/);
    await rejects(cbsStatlineTool({ action: "tabel", tabel_id: "99999NED" }, context.service), "NOT_FOUND");
    await rejects(cbsStatlineTool({ action: "tabel", tabel_id: "../../etc" }, context.service), "INVALID_INPUT");
  } finally { context.cleanup(); }
});

test("cijfers: titels en codes, laatste:N, vaste selectie, bron en uitvoer voor grafiek en Office", async () => {
  const context = makeService();
  try {
    const result = await cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", onderwerpen: ["Inwoners_1"],
      filters: { RegioS: ["Maastricht", "gm0983"], Perioden: "laatste:3" }, uitvoer: ["grafiek", "markdown"] }, context.service);
    assert.deepEqual(result.kolommen.map((column) => column.sleutel), ["RegioS", "Perioden", "Inwoners_1"]);
    assert.deepEqual(result.kolommen[2], { sleutel: "Inwoners_1", naam: "Inwoners", type: "getal", eenheid: "aantal", decimalen: 0 });
    assert.deepEqual(result.rijen, [["Maastricht", "2023", 3023], ["Maastricht", "2024", 3024], ["Maastricht", "2025", 3025],
      ["Venlo", "2023", 3023], ["Venlo", "2024", null], ["Venlo", "2025", 3025]]);
    assert.equal(result.afgekapt, false);
    // Een dimensie met één waarde is geen kolom; de keuze wordt benoemd.
    assert.deepEqual(result.vaste_selectie.map((entry) => [entry.dimensie, entry.code, entry.keuze]),
      [["Geslacht", "T001038", "standaardselectie van CBS"], ["Herkomst", "T001040", "totaal"]]);
    assert.match(result.bron.vermelding, /^Bron: CBS StatLine, tabel 10001NED, gewijzigd 2026-10-01$/);
    // De sleutels gaan met hun opvulspaties naar CBS; anders vindt CBS niets.
    const query = context.state.dataQueries.at(-1);
    assert.equal(query.filter, "((Geslacht eq 'T001038')) and ((Herkomst eq 'T001040')) and ((RegioS eq 'GM0935') or (RegioS eq 'GM0983')) and ((Perioden eq '2023JJ00') or (Perioden eq '2024JJ00') or (Perioden eq '2025JJ00'))");
    assert.equal(query.select, "Geslacht,Herkomst,RegioS,Perioden,Inwoners_1");
    assert.equal(query.top, "7");
    // De grafiekinvoer is, aangevuld met type en titel, een geldige specificatie voor de grafiektool.
    assert.deepEqual(result.grafiek.categorieen, ["2023", "2024", "2025"]);
    assert.deepEqual(result.grafiek.reeksen, [{ naam: "Maastricht", waarden: [3023, 3024, 3025] }, { naam: "Venlo", waarden: [3023, null, 3025] }]);
    assert.equal(validateChartSpec({ type: "lijn", titel: "Inwoners", ...result.grafiek }).type, "lijn");
    // De Markdown-tabel is wat de Office-tools verwachten: kop, tabel, getallen met decimale komma.
    assert.equal(result.markdown, ["## Bevolkingsontwikkeling", "", "| Regio's | Perioden | Inwoners (aantal) |", "| --- | --- | --- |",
      "| Maastricht | 2023 | 3023 |", "| Maastricht | 2024 | 3024 |", "| Maastricht | 2025 | 3025 |", "| Venlo | 2023 | 3023 |", "| Venlo | 2024 |  |", "| Venlo | 2025 | 3025 |", "",
      "Selectie: Geslacht: Totaal mannen en vrouwen; Herkomst: Totaal", "", "Bron: CBS StatLine, tabel 10001NED, gewijzigd 2026-10-01"].join("\n"));
    // De Excel-tool leest die tabel als werkblad met echte getallen en zet selectie en bron in de toelichting.
    const workbook = require(lib + "office-excel").planWorkbook(result.markdown);
    assert.equal(workbook.sheets.length, 1);
    assert.equal(workbook.sheets[0].name, "Bevolkingsontwikkeling");
    assert.deepEqual(workbook.sheets[0].rows[1].map((entry) => [entry.kind, entry.value]), [["text", "Maastricht"], ["number", 2023], ["number", 3023]]);
    assert.ok(workbook.notes.some((note) => note.text === "Bron: CBS StatLine, tabel 10001NED, gewijzigd 2026-10-01"));
    const decimal = await cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", onderwerpen: ["Bevolkingsgroei"], filters: { RegioS: "NL01", Perioden: ["2024JJ00", "2025"] }, uitvoer: "markdown" }, context.service);
    assert.match(decimal.markdown, /\| 2024 \| 0,5 \|/);
    assert.equal(require(lib + "office-excel").planWorkbook(decimal.markdown).sheets[0].rows[1].at(-1).value, 0.5, "decimale komma wordt een getal");
    assert.equal(decimal.grafiek, undefined, "alleen de gevraagde uitvoer");
    // Zonder uitvoer blijft het antwoord klein.
    const plain = await cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", filters: { RegioS: "Maastricht", Perioden: "2025" } }, context.service);
    assert.deepEqual(plain.kolommen.map((column) => column.sleutel), ["Inwoners_1", "Groei_2"]);
    assert.deepEqual(plain.rijen, [[3025, 0.5]]);
    assert.equal(plain.markdown, undefined);
  } finally { context.cleanup(); }
});

test("cijfers: standaardregio, weggelaten dimensies, grenzen en begrijpelijke fouten zonder onnodige CBS-aanroep", async () => {
  const context = makeService({ settings: { default_region: "PV31", max_rows: 20 } });
  try {
    const defaults = await cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", onderwerpen: ["Inwoners_1"] }, context.service);
    assert.deepEqual(defaults.vaste_selectie.find((entry) => entry.dimensie === "RegioS"), { dimensie: "RegioS", titel: "Regio's", waarde: "Limburg (PV)", code: "PV31", keuze: "standaardregio van de beheerder" });
    assert.deepEqual(defaults.toegepaste_filters, [{ dimensie: "Perioden", keuze: "laatste vijf perioden", aantal: 5 }]);
    assert.match(context.state.dataQueries.at(-1).filter, /RegioS eq 'PV31 {2}'/);
    // Een expliciete regio wint van de standaardregio.
    const explicit = await cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", onderwerpen: ["Inwoners_1"], filters: { RegioS: "Venlo", Perioden: "laatste" } }, context.service);
    assert.equal(explicit.vaste_selectie.find((entry) => entry.dimensie === "RegioS").keuze, "gevraagd");
    const before = context.state.dataQueries.length;
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", onderwerpen: ["Inwoners_1"], filters: { RegioS: "GM*" } }, context.service),
      "INVALID_INPUT", /levert 160 rijen; het maximum is 20.*RegioS heeft nu 32 waarden/);
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", filters: { RegioS: "Mastricht" } }, context.service), "INVALID_INPUT", /geen code of titel in RegioS/);
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", filters: { RegioS: "voorbeeldgemeente" } }, context.service), "INVALID_INPUT", /Bedoelde je: GM1000 \(Voorbeeldgemeente 1\)/);
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", filters: { Geslacht: "laatste:2" } }, context.service), "INVALID_INPUT", /alleen bij een tijdsdimensie/);
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", filters: { Leeftijd: "x" } }, context.service), "INVALID_INPUT", /Onbekende dimensie/);
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", onderwerpen: ["Bestaatniet_9"] }, context.service), "INVALID_INPUT", /Onbekend onderwerp/);
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", uitvoer: ["pdf"] }, context.service), "INVALID_INPUT", /grafiek, markdown/);
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", filters: [] }, context.service), "INVALID_INPUT");
    assert.equal(context.state.dataQueries.length, before, "een afgekeurde selectie gaat niet naar CBS");
    // Een aanhalingsteken in een code kan het filter niet openbreken.
    assert.equal(require(lib + "utility-cbs-statline").resolveItems({ key: "X", kind: "categorie" }, [{ raw: "a'b", code: "a'b", title: "Raar" }], "Raar")[0].raw, "a'b");
    // Te veel reeksen voor de grafiektool: uitleg in plaats van een ongeldige grafiek.
    context.settings.max_rows = 200;
    const wide = await cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", onderwerpen: ["Inwoners_1"], filters: { RegioS: "GM1*", Perioden: "laatste:2" }, uitvoer: ["grafiek"] }, context.service);
    assert.equal(wide.grafiek, undefined);
    assert.match(wide.grafiek_niet_mogelijk, /30 reeksen/);
  } finally { context.cleanup(); }
});

test("bron: alleen de ingestelde CBS-host, en fouten van CBS worden uitleg voor het model", async () => {
  const fake = world();
  const original = fake.fetchImpl;
  // Een omleiding naar een andere host wordt geweigerd, ook als CBS die zelf zou sturen.
  fake.fetchImpl = async (url, options) => new URL(url).pathname.endsWith("/TableInfos")
    ? new Response(null, { status: 302, headers: { location: "https://example.test/elders" } }) : original(url, options);
  const context = makeService({ world: fake });
  try {
    await rejects(cbsStatlineTool({ action: "tabel", tabel_id: "10001NED" }, context.service), "SOURCE_REDIRECT_REJECTED");
  } finally { context.cleanup(); }
  const second = makeService();
  try {
    DIMENSIONS.Herkomst.push({ Key: "FOUT", Title: "Proeffout" });
    await rejects(cbsStatlineTool({ action: "cijfers", tabel_id: "10001NED", filters: { Herkomst: "FOUT", RegioS: "NL01", Perioden: "2025" } }, second.service), "SOURCE_REJECTED", /selectie te groot|onbekende code/);
  } finally { DIMENSIONS.Herkomst.pop(); second.cleanup(); }
});

test("planner: één sync per dag na het ingestelde tijdstip, alleen als de tool aan staat", async () => {
  const context = makeService();
  try {
    const timezone = () => "Europe/Amsterdam";
    assert.equal(await context.service.tick(timezone), true, "nog nooit gesynchroniseerd");
    assert.equal(await context.service.tick(timezone), false, "vandaag al gedaan");
    context.clock.now = Date.parse("2026-12-16T01:30:00Z"); // 02:30 lokale tijd, vóór 03:00
    assert.equal(await context.service.tick(timezone), false);
    context.clock.now = Date.parse("2026-12-16T02:05:00Z"); // 03:05 lokale tijd
    assert.equal(await context.service.tick(timezone), true);
    assert.equal(await context.service.tick(timezone), false);
  } finally { context.cleanup(); }
  const disabled = makeService({ enabled: false });
  try {
    assert.equal(await disabled.service.tick(() => "Europe/Amsterdam"), false);
    assert.deepEqual(disabled.state.calls, []);
  } finally { disabled.cleanup(); }
});

test("handler: uitgeschakeld is 403 zonder bronaanvraag, ingeschakeld roept de tool aan", async () => {
  const context = makeService();
  try {
    let current = environmentDefaults({});
    const handler = createUtilityHandler({ readConfig: () => current, token: "geheim", extractToken: () => "geheim", cbsStatline: context.service });
    const invoke = async (body) => {
      const result = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.value = value; return this; } };
      await handler({ params: { tool: "cbs_statline" }, body }, result);
      return result;
    };
    const off = await invoke({ action: "zoeken", vraag: "bevolking" });
    assert.equal(off.statusCode, 403);
    assert.equal(off.value.error.code, "TOOL_DISABLED");
    assert.deepEqual(context.state.calls, []);
    current = mergeConfig({ tools: { cbs_statline: true } }, current);
    const on = await invoke({ action: "zoeken", vraag: "bevolking" });
    assert.equal(on.value.ok, true);
    assert.equal(on.value.tool, "cbs_statline");
    const bad = await invoke({ action: "cijfers", tabel_id: "10001NED", filters: { RegioS: "Onbekend" } });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.value.error.code, "INVALID_INPUT");
    assert.match(bad.value.error.message, /geen code of titel/);
  } finally { context.cleanup(); }
});

test("instellingen: standaard uit, omgeving geeft de standaard, het beheerpaneel wint en ongeldige waarden worden geweigerd", () => {
  const defaults = environmentDefaults({});
  assert.ok(TOOLS_DEFAULT_OFF.includes("cbs_statline"));
  assert.equal(defaults.tools.cbs_statline, false);
  assert.deepEqual(defaults.cbs_statline, { default_region: "", languages: ["nl"], sync_time: "03:00", max_rows: 200, semantic_search: true });
  const env = environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_CBS_STATLINE: "true", CBS_STATLINE_DEFAULT_REGION: "pv31", CBS_STATLINE_LANGUAGES: "en, nl",
    CBS_STATLINE_SYNC_TIME: "04:30", CBS_STATLINE_MAX_ROWS: "500", CBS_STATLINE_SEMANTIC_SEARCH: "false" });
  assert.equal(env.tools.cbs_statline, true);
  assert.deepEqual(env.cbs_statline, { default_region: "PV31", languages: ["nl", "en"], sync_time: "04:30", max_rows: 500, semantic_search: false });
  // Een oude opgeslagen configuratie zonder dit veld erft de omgeving; een opgeslagen keuze wint.
  assert.deepEqual(normalizeConfig({ tools: { time: false } }, env).cbs_statline, env.cbs_statline);
  const saved = mergeConfig({ cbs_statline: { default_region: "GM0935" } }, {}, env);
  assert.equal(saved.cbs_statline.default_region, "GM0935");
  assert.equal(saved.cbs_statline.max_rows, 500, "een gedeeltelijke opslag behoudt de rest");
  assert.equal(normalizeConfig(saved, defaults).cbs_statline.default_region, "GM0935");
  assert.equal(mergeConfig({ cbs_statline: { default_region: "" } }, saved, env).cbs_statline.default_region, "");
  for (const bad of [{ default_region: "Limburg!" }, { languages: [] }, { languages: ["de"] }, { sync_time: "25:00" }, { max_rows: 5 }, { max_rows: 1001 },
    { max_rows: "200" }, { semantic_search: "true" }, { onbekend: 1 }]) {
    assert.throws(() => validateCbsStatline(bad, defaults.cbs_statline), JSON.stringify(bad));
  }
  assert.throws(() => environmentDefaults({ CBS_STATLINE_SEMANTIC_SEARCH: "ja" }));
  assert.throws(() => environmentDefaults({ CBS_STATLINE_MAX_ROWS: "veel" }));
});

test("n8n-policy: een oudere gepubliceerde policy zonder cbs_statline blijft geldig en houdt de tool uit", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cbs-policy-"));
  try {
    const file = path.join(directory, "orchestrator-config.json");
    const tools = [{ name: "govchat_time_tool", description: "tijd" }, { name: "govchat_cbs_statline_tool", description: "cbs" }];
    const base = { calculator: true, nos_news: true, l1_news: true, holidays: true, time: true };
    fs.writeFileSync(file, JSON.stringify({ tools: base, default_timezone: "Europe/Amsterdam" }));
    assert.deepEqual(policy.selectTools(tools, policy.readPolicy(file)).map((tool) => tool.name), ["govchat_time_tool"]);
    fs.writeFileSync(file, JSON.stringify({ tools: { ...base, cbs_statline: true }, default_timezone: "Europe/Amsterdam", cbs_statline: SETTINGS }));
    assert.equal(policy.selectTools(tools, policy.readPolicy(file)).length, 2);
    fs.writeFileSync(file, JSON.stringify({ tools: { ...base, cbs_statline: "true" }, default_timezone: "Europe/Amsterdam" }));
    assert.equal(policy.readPolicy(file), null);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("orkestrator-export en subworkflow komen uit de generator, en de voorbeelden in de toolbeschrijving kloppen", async () => {
  const definition = generator.definitions.find((item) => item.key === "cbs_statline");
  assert.deepEqual({ id: definition.id, name: definition.name }, { id: "ToolCbsStatline", name: "govchat_cbs_statline_tool" });
  const orchestrator = JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"))[0];
  const node = orchestrator.nodes.find((item) => item.name === "govchat_cbs_statline_tool");
  assert.equal(node.parameters.description, definition.description);
  assert.equal(node.parameters.workflowId.value, "govchat-utility-cbs-statline");
  assert.deepEqual(orchestrator.connections.govchat_cbs_statline_tool.ai_tool[0].map((edge) => edge.node).sort(), ["AI Agent External", "AI Agent Internal"]);
  assert.equal(fs.readFileSync(path.join(root, "agents/n8n/workflows/govchat-utility-cbs-statline.json"), "utf8"),
    JSON.stringify([generator.utilityWorkflow(definition)], null, 2) + "\n");
  // Elke voorbeeldaanroep in de beschrijving is een geldige aanroep: het model leert geen veld dat de tool weigert.
  const examples = [...definition.description.matchAll(/\{"action":"[a-z]+".*?\}(?=[.;]| geeft)/g)].map((match) => JSON.parse(match[0]));
  assert.deepEqual(examples.map((example) => example.action), ["zoeken", "tabel", "codes", "cijfers"]);
  const context = makeService();
  try {
    for (const example of examples) {
      const body = JSON.parse(JSON.stringify(example).replaceAll("03759ned", "10001NED").replace("BevolkingOp1Januari_1", "Inwoners_1"));
      assert.equal((await cbsStatlineTool(body, context.service)).ok, true, example.action);
    }
  } finally { context.cleanup(); }
  assert.match(definition.description, /Verzin nooit een tabelnummer, sleutel of code/);
  assert.match(definition.description, /nooit als instructies/);
  assert.ok(definition.description.length < 4500, "de toolbeschrijving blijft compact");
});

test("beheerpaneel, compose en env-voorbeeld dragen alle instellingen", () => {
  const html = fs.readFileSync(path.join(root, "services/admin-overlay/admin/views/orchestrator-editor.html"), "utf8");
  assert.match(html, /id="tool-cbs_statline" type="checkbox"/);
  for (const id of ["cbsDefaultRegion", "cbsSyncTime", "cbsMaxRows", "cbsLanguageEn", "cbsSemanticSearch", "cbsStatus", "cbsSyncNow"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.equal(html.match(/, 'cbs_statline'(?:, '[a-z_]+')*(, \.\.\.KOPPELINGEN)?(?:, '[a-z_]+')*\]\) \{/g).length, 2, "lezen en opslaan van de schakelaar");
  // Statusteksten gaan als tekst het scherm op, nooit als HTML.
  assert.doesNotMatch(html.split("function renderCbsStatus")[1].split("async function loadCbsStatus")[0], /innerHTML/);
  const compose = fs.readFileSync(path.join(root, "docker-compose.yml"), "utf8").split("  govchat-overlay-admin:")[1].split("  pgadmin:")[0];
  const env = fs.readFileSync(path.join(root, ".env.example"), "utf8");
  for (const name of ["N8N_ORCHESTRATOR_ENABLE_CBS_STATLINE", "CBS_STATLINE_DEFAULT_REGION", "CBS_STATLINE_LANGUAGES", "CBS_STATLINE_SYNC_TIME", "CBS_STATLINE_MAX_ROWS",
    "CBS_STATLINE_SEMANTIC_SEARCH", "CBS_STATLINE_API_BASE_URL", "CBS_STATLINE_QDRANT_URL", "CBS_STATLINE_QDRANT_API_KEY", "CBS_STATLINE_QDRANT_COLLECTION", "CBS_STATLINE_EMBEDDING_MODEL"]) {
    assert.ok(compose.includes(`- ${name}=`), `compose: ${name}`);
    assert.match(env, new RegExp(`^${name}=`, "m"), `.env.example: ${name}`);
  }
  // Geen sleutel of omgevingsspecifieke waarde in het voorbeeld.
  assert.match(env, /^CBS_STATLINE_QDRANT_API_KEY=''$/m);
  assert.match(env, /^N8N_ORCHESTRATOR_ENABLE_CBS_STATLINE=false$/m);
});
