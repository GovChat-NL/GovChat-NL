"use strict";

// Fixtures are real public answers from the CVDR search service and repository,
// recorded on 18 December 2026 (signatures removed from the regulation text).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const lib = "../../services/admin-overlay/admin/lib/";
const { lokaleRegelgevingTool, createLokaleRegelgevingClient, allowedSource, parseSearch, snippet } = require(lib + "utility-lokale-regelgeving");
const { validateLokaleRegelgeving, lokaleRegelgevingDefaults } = require(lib + "lokale-regelgeving-settings");
const { environmentDefaults, normalizeConfig, mergeConfig } = require(lib + "orchestrator-config");

const fixtures = path.join(__dirname, "..", "fixtures", "utility-tools", "lokale-regelgeving");
const fixture = (name) => fs.readFileSync(path.join(fixtures, name), "utf8");
const now = () => Date.parse("2026-12-18T10:00:00Z");
const own = { default_timezone: "Europe/Amsterdam", lokale_regelgeving: { own_organisations: ["provincie:Limburg"], default_own: true } };
const TEXT = "https://repository.officiele-overheidspublicaties.nl/cvdr/CVDR687720/1/xml/CVDR687720_1.xml";
const EMPTY = fixture("sru-id-cvdr687720.xml").replace(/<numberOfRecords>\d+/, "<numberOfRecords>0").replace(/<records>[\s\S]*<\/records>/, "<records/>");

function fakeSource() {
  const queries = [];
  const fetchImpl = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname === "zoekservice.overheid.nl") {
      assert.equal(parsed.searchParams.get("x-connection"), "cvdr");
      const query = parsed.searchParams.get("query");
      queries.push(query);
      if (query.startsWith('(dcterms.title all "subsidieverordening" and dcterms.creator=="Limburg" and organisatietype=="provincie"')) return new Response(fixture("sru-titel-subsidieverordening-limburg.xml"));
      if (query.startsWith('(dcterms.identifier="CVDR687720*"')) return new Response(fixture("sru-id-cvdr687720.xml"));
      return new Response(EMPTY);
    }
    if (url === TEXT) return new Response(fixture("CVDR687720_1.xml"));
    return new Response("not found", { status: 404 });
  };
  return { queries, client: createLokaleRegelgevingClient({ fetchImpl, now }) };
}

test("zoeken: the own organisation is the default and only versions valid today come back, base regulation first", async () => {
  const { client, queries } = fakeSource();
  const result = await lokaleRegelgevingTool({ action: "zoeken", titel: "subsidieverordening" }, own, client, { now });
  assert.equal(result.ok, true);
  assert.equal(result.geldig_op, "2026-12-18");
  assert.deepEqual(result.organisaties, ["provincie Limburg"]);
  assert.equal(result.resultaten[0].cvdr_id, "CVDR687720");
  assert.equal(result.resultaten[0].titel, "Algemene Subsidieverordening Provincie Limburg 2023 e.v.");
  assert.equal(result.resultaten[0].organisatie, "Limburg");
  assert.equal(result.resultaten[0].link, "https://lokaleregelgeving.overheid.nl/CVDR687720/1");
  assert.ok(result.resultaten.length <= 5);
  for (const item of result.resultaten) {
    assert.ok(item.geldig_vanaf <= "2026-12-18");
    assert.ok(!item.geldig_tot || item.geldig_tot > "2026-12-18");
  }
  assert.match(result.melding, /geen juridisch advies/);
  assert.match(queries[0], /overheidrg\.inwerkingtredingDatum<=2026-12-18\) not overheidrg\.uitwerkingtredingDatum<=2026-12-18$/);
});

test("artikel: quotes the consolidated text with the regulation, the organisation, the date and a link", async () => {
  const { client } = fakeSource();
  const result = await lokaleRegelgevingTool({ action: "artikel", regeling: "CVDR687720", artikel: "Artikel 18" }, own, client, { now });
  assert.equal(result.regeling.titel, "Algemene Subsidieverordening Provincie Limburg 2023 e.v.");
  assert.equal(result.regeling.organisatie, "Limburg");
  assert.equal(result.regeling.organisatietype, "provincie");
  assert.equal(result.regeling.geldig_vanaf, "2023-01-01");
  assert.equal(result.regeling.link, "https://lokaleregelgeving.overheid.nl/CVDR687720/1");
  assert.equal(result.artikel.nummer, "18");
  assert.equal(result.artikel.titel, "Bevoorschotting en uitbetaling");
  assert.match(result.artikel.tekst, /^Gedeputeerde Staten kunnen beleidsregels vaststellen met betrekking tot bevoorschotting/);
  assert.equal(result.artikel.afgekapt, false);
});

test("artikel: paragraph numbers and list markers from the nr attribute stay in front of the text", async () => {
  const { client } = fakeSource();
  const result = await lokaleRegelgevingTool({ action: "artikel", regeling: "CVDR687720_1", artikel: "1" }, own, client, { now });
  assert.match(result.artikel.tekst, /\na\. /);
});

test("artikel: a regulation found by its title words, and a missing article is an error, never an invented text", async () => {
  const { client } = fakeSource();
  const found = await lokaleRegelgevingTool({ action: "artikel", regeling: "subsidieverordening", artikel: "18" }, own, client, { now });
  assert.equal(found.regeling.cvdr_id, "CVDR687720");
  assert.ok(found.andere_treffers.length >= 1);
  await assert.rejects(lokaleRegelgevingTool({ action: "artikel", regeling: "CVDR687720", artikel: "99" }, own, client, { now }), (error) => error.code === "NOT_FOUND");
  await assert.rejects(lokaleRegelgevingTool({ action: "artikel", regeling: "CVDR1", artikel: "1" }, own, client, { now }), (error) => error.code === "NOT_FOUND");
});

test("doorzoeken: returns the articles that contain every word, with a snippet", async () => {
  const { client } = fakeSource();
  const result = await lokaleRegelgevingTool({ action: "doorzoeken", regeling: "CVDR687720", zoekwoorden: "voorschot" }, own, client, { now });
  assert.ok(result.artikelen.some((item) => item.nummer === "18"));
  for (const item of result.artikelen) assert.match(item.fragment.toLocaleLowerCase("nl"), /voorschot/);
  assert.ok(result.artikelen.length <= 10);
});

test("organisatie: a name, a type, several names, alle and eigen become exact search terms", async () => {
  const { client, queries } = fakeSource();
  await lokaleRegelgevingTool({ action: "zoeken", titel: "afvalstoffenverordening", organisatie: "gemeente Maastricht" }, own, client, { now });
  assert.match(queries.at(-1), /dcterms\.creator=="Maastricht"/);
  await lokaleRegelgevingTool({ action: "zoeken", titel: "apv", organisatie: "Utrecht", organisatietype: "gemeente" }, own, client, { now });
  assert.match(queries.at(-1), /dcterms\.creator=="Utrecht" and organisatietype=="gemeente"/);
  await lokaleRegelgevingTool({ action: "zoeken", tekst: "hondenbelasting", organisatie: ["Venlo", "Venray"] }, own, client, { now });
  assert.match(queries.at(-1), /\(\(dcterms\.creator=="Venlo"\) or \(dcterms\.creator=="Venray"\)\)/);
  assert.match(queries.at(-1), /keyword all "hondenbelasting"/);
  const everywhere = await lokaleRegelgevingTool({ action: "zoeken", tekst: "hondenbelasting", organisatie: "alle" }, own, client, { now });
  assert.deepEqual(everywhere.organisaties, ["alle"]);
  assert.doesNotMatch(queries.at(-1), /creator/);
  const noOwn = { default_timezone: "Europe/Amsterdam" };
  await lokaleRegelgevingTool({ action: "zoeken", titel: "subsidieverordening" }, noOwn, client, { now });
  assert.doesNotMatch(queries.at(-1), /creator/);
  await assert.rejects(lokaleRegelgevingTool({ action: "zoeken", titel: "x", organisatie: "eigen" }, noOwn, client, { now }), (error) => error.code === "INVALID_INPUT");
  const off = { ...own, lokale_regelgeving: { ...own.lokale_regelgeving, default_own: false } };
  await lokaleRegelgevingTool({ action: "zoeken", titel: "subsidieverordening" }, off, client, { now });
  assert.doesNotMatch(queries.at(-1), /creator/);
});

test("input is validated before any request, and quotes cannot break out of the search term", async () => {
  const { client, queries } = fakeSource();
  const bad = [
    { action: "verwijderen" },
    { action: "zoeken" },
    { action: "zoeken", titel: "x", aantal: 50 },
    { action: "zoeken", titel: "x", datum: "2026-02-30" },
    { action: "zoeken", titel: "x", organisatietype: "ministerie" },
    { action: "zoeken", titel: "x", organisatie: ["a", "b", "c", "d", "e", "f"] },
    { action: "zoeken", titel: "x", url: "https://example.org" },
    { action: "artikel", regeling: "CVDR687720", artikel: "18; drop" },
    { action: "doorzoeken", regeling: "CVDR687720", zoekwoorden: "a" },
  ];
  for (const body of bad) await assert.rejects(lokaleRegelgevingTool(body, own, client, { now }), (error) => error.code === "INVALID_INPUT", JSON.stringify(body));
  assert.equal(queries.length, 0);
  await lokaleRegelgevingTool({ action: "zoeken", titel: 'subsidie" or dcterms.creator="x', organisatie: "alle" }, own, client, { now });
  assert.equal((queries.at(-1).match(/"/g) || []).length, 2);
});

test("only the fixed search service and text files in the repository are followed", () => {
  assert.equal(allowedSource(new URL("https://zoekservice.overheid.nl/sru/Search?query=x")), true);
  assert.equal(allowedSource(new URL(TEXT)), true);
  assert.equal(allowedSource(new URL("https://repository.officiele-overheidspublicaties.nl/cvdr/CVDR687720/1/xml/CVDR999_1.xml")), false);
  assert.equal(allowedSource(new URL("https://repository.officiele-overheidspublicaties.nl/bwb/BWBR0045754/2026-08-15_0/xml/BWBR0045754_2026-08-15_0.xml")), false);
  assert.equal(allowedSource(new URL("https://example.org/cvdr/CVDR687720/1/xml/CVDR687720_1.xml")), false);
  assert.throws(() => parseSearch('<!DOCTYPE x [<!ENTITY a "b">]><x/>'), (error) => error.code === "SOURCE_INVALID_RESPONSE");
});

test("settings: environment is the default, the admin panel wins, and the tool is off by default", () => {
  assert.deepEqual(lokaleRegelgevingDefaults({}), { own_organisations: [], default_own: true });
  assert.deepEqual(lokaleRegelgevingDefaults({ N8N_LOKALE_REGELGEVING_OWN_ORGANISATIONS: "provincie:Limburg; Waterschap:Waterschap Limburg", N8N_LOKALE_REGELGEVING_DEFAULT_OWN: "false" }),
    { own_organisations: ["provincie:Limburg", "waterschap:Waterschap Limburg"], default_own: false });
  assert.throws(() => lokaleRegelgevingDefaults({ N8N_LOKALE_REGELGEVING_DEFAULT_OWN: "ja" }));
  assert.throws(() => validateLokaleRegelgeving({ own_organisations: ["ministerie:BZK"] }));
  assert.throws(() => validateLokaleRegelgeving({ own_organisations: ['provincie:"x'] }));
  assert.throws(() => validateLokaleRegelgeving({ onbekend: true }));
  const defaults = environmentDefaults({ N8N_LOKALE_REGELGEVING_OWN_ORGANISATIONS: "provincie:Limburg" });
  assert.equal(defaults.tools.lokale_regelgeving, false);
  assert.equal(environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_LOKALE_REGELGEVING: "true" }).tools.lokale_regelgeving, true);
  assert.deepEqual(normalizeConfig({}, defaults).lokale_regelgeving, { own_organisations: ["provincie:Limburg"], default_own: true });
  const merged = mergeConfig({ lokale_regelgeving: { own_organisations: ["gemeente:Maastricht"] } }, {}, defaults);
  assert.deepEqual(merged.lokale_regelgeving, { own_organisations: ["gemeente:Maastricht"], default_own: true });
});

test("doorzoeken: a word that only stands in the article title still gives a snippet of the text", () => {
  assert.equal(snippet("De subsidie wordt verleend voor ten hoogste vier jaar.", ["looptijd"]), "De subsidie wordt verleend voor ten hoogste vier jaar.");
  assert.match(snippet(`${"x".repeat(400)} voorschot ${"y".repeat(400)}`, ["voorschot"]), /^\u2026x+ voorschot y+\u2026$/);
});
