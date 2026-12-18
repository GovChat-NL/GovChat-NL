"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const lib = path.join(root, "services/admin-overlay/admin/lib") + "/";
const { algoritmeregisterTool, allowedSource, htmlText, ORGANISATION_TYPES } = require(lib + "utility-algoritmeregister");
const { createSourceClient, ToolError } = require(lib + "utility-common");

// Openbare registraties uit het Algoritmeregister, in de vorm van de lees-API van het register
// (schema's AlgoritmeQueryResponse en AlgoritmeVersionGetOne in github.com/MinBZK/algoritmeregister).
const fixture = (name) => fs.readFileSync(path.join(root, "tests/fixtures/utility-tools/algoritmeregister", name), "utf8");
function source({ status = 200, redirect } = {}) {
  const requests = [];
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(input);
    requests.push({ url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : undefined, headers: options.headers });
    if (redirect) return new Response(null, { status: 302, headers: { location: redirect } });
    if (status !== 200) return new Response("{}", { status });
    if (url.pathname === "/api/algoritme/NLD") {
      const body = JSON.parse(options.body);
      // Het opzoeken van een organisatie: zoeken op haar naam, met één treffer.
      if (body.limit === 1 && !body.organisation) return new Response(fixture("organisatie-opzoeken-waterschap-limburg.json"), { status: 200 });
      return new Response(fixture("zoeken-waterschap-limburg.json"), { status: 200 });
    }
    return new Response(fixture("registratie-88145932.json"), { status: 200 });
  };
  return { requests, client: createSourceClient({ fetchImpl }) };
}
const rejects = (promise, code = "INVALID_INPUT") => assert.rejects(promise, (error) => error instanceof ToolError && error.code === code);

test("zoeken stuurt de filters als JSON en geeft korte registraties met link", async () => {
  const { requests, client } = source();
  const result = await algoritmeregisterTool({ action: "search", query: "afvoer", organisatietype: "waterschap", categorie: "overig", limit: 3 }, client);
  assert.equal(result.ok, true);
  assert.equal(result.total, 5);
  assert.equal(result.count, 5, "zoveel treffers geeft de bron terug");
  const [first] = result.results;
  assert.equal(first.id, "88145932");
  assert.equal(first.naam, "Datagedreven Verwachtingen afvoer beken");
  assert.equal(first.organisatie, "Waterschap Limburg");
  assert.equal(first.link, "https://algoritmes.overheid.nl/nl/algoritme/88145932");
  assert.equal(first.publicatiecategorie, "Overige algoritmes");
  assert.deepEqual(first.onderwerpen, ["Organisatie en bedrijfsvoering"]);
  assert.equal("contact_email" in first, false);
  assert.deepEqual(result.organisaties_in_treffers, [{ naam: "Waterschap Limburg", code: "ws0665", aantal: 5 }]);
  assert.match(result.notice, /niet volledig/);
  const [request] = requests;
  assert.equal(request.method, "POST");
  assert.equal(request.url.href, "https://algoritmes.overheid.nl/api/algoritme/NLD");
  assert.equal(request.headers["Content-Type"], "application/json");
  assert.deepEqual(request.body, { page: 1, limit: 3, sort_option: "sort_name", searchtext: "afvoer", organisationtype: "waterschap", publicationcategory: "Overige algoritmes" });
  // Dezelfde zoekvraag komt uit de cache; een andere zoekvraag niet.
  assert.equal((await algoritmeregisterTool({ query: "afvoer", organisatietype: "waterschap", categorie: "overig", limit: 3 }, client)).cache.hit, true);
  assert.equal((await algoritmeregisterTool({ query: "afvoer", limit: 3 }, client)).cache.hit, false);
  assert.equal(requests.length, 2);
});

test("details geven de beschrijving als platte tekst, zonder contactadres", async () => {
  const { requests, client } = source();
  const result = await algoritmeregisterTool({ action: "details", id: "88145932" }, client);
  assert.equal(requests[0].url.href, "https://algoritmes.overheid.nl/api/algoritme/NLD/88145932");
  assert.equal(requests[0].method, "GET");
  const item = result.algoritme;
  assert.equal(item.naam, "Datagedreven Verwachtingen afvoer beken");
  assert.match(item.doel, /^Het doel van het algoritme is om snel inzicht/);
  assert.doesNotMatch(item.doel, /<p>|&nbsp;/);
  assert.match(item.wettelijke_grondslag, /Waterschapswet en de Waterwet/);
  assert.match(item.menselijke_tussenkomst, /beslissingsondersteunend/);
  assert.equal(item.leverancier, "Open source model (GR4H)");
  assert.equal(item.website, undefined, "nvt is geen website");
  assert.equal(JSON.stringify(result).includes("info@"), false);
});

test("een onbekend id is een nette fout, geen verzonnen registratie", async () => {
  const { client } = source({ status: 404 });
  await rejects(algoritmeregisterTool({ action: "details", id: "12345678" }, client), "NOT_FOUND");
});

test("invoer: alleen bekende velden en waarden", async () => {
  const { client, requests } = source();
  await rejects(algoritmeregisterTool({}, client));
  await rejects(algoritmeregisterTool({ action: "search", organisatietype: "bedrijf" }, client));
  await rejects(algoritmeregisterTool({ action: "search", categorie: "hoog" }, client));
  await rejects(algoritmeregisterTool({ action: "search", query: "x", limit: 26 }, client));
  await rejects(algoritmeregisterTool({ action: "search", query: "x", url: "https://example.org" }, client));
  await rejects(algoritmeregisterTool({ action: "details", id: "../../admin" }, client));
  await rejects(algoritmeregisterTool({ action: "publish", id: "1" }, client));
  assert.equal(requests.length, 0);
  assert.ok(ORGANISATION_TYPES.includes("provincie") && ORGANISATION_TYPES.includes("veiligheidsregio"));
});

test("bron: alleen de lees-API, en een zoekvraag volgt geen doorverwijzing", async () => {
  assert.equal(allowedSource(new URL("https://algoritmes.overheid.nl/api/algoritme/NLD")), true);
  assert.equal(allowedSource(new URL("https://algoritmes.overheid.nl/api/algoritme/NLD/88145932")), true);
  assert.equal(allowedSource(new URL("https://algoritmes.overheid.nl/aanleverapi/v1_0/organizations/x/algorithms")), false);
  assert.equal(allowedSource(new URL("https://algoritmes.overheid.nl/api/algoritme/ENG")), false);
  assert.equal(allowedSource(new URL("https://algoritmes.overheid.nl/api/algoritme/NLD?x=1")), false);
  const { client } = source({ redirect: "https://algoritmes.overheid.nl/api/algoritme/NLD" });
  await rejects(algoritmeregisterTool({ query: "subsidie" }, client), "SOURCE_REDIRECT_REJECTED");
  assert.equal(htmlText("<p>Een</p><ul><li>twee</li></ul>"), "Een\n- twee");
  assert.equal(htmlText("<p>nvt</p>"), undefined);
});

test("een organisatienaam wordt eerst omgezet in de code waarop het register filtert", async () => {
  const { requests, client } = source();
  const result = await algoritmeregisterTool({ action: "search", organisatie: "waterschap  Limburg", limit: 5 }, client);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].body, { page: 1, limit: 1, searchtext: "waterschap Limburg", sort_option: "sort_name" });
  assert.deepEqual(requests[1].body, { page: 1, limit: 5, sort_option: "sort_name", organisation: "ws0665" });
  assert.equal(result.organisatie, "waterschap Limburg");
  assert.equal(result.organisatiecode, "ws0665");
  assert.equal(result.total, 5);
  assert.equal(result.results[0].link, "https://algoritmes.overheid.nl/nl/algoritme/88145932");
  assert.ok(result.results.every((item) => item.organisatie === "Waterschap Limburg"));
});

test("een code gaat zonder opzoeken door; een naam die niet exact past geeft keuzes, geen treffers", async () => {
  const { requests, client } = source();
  await algoritmeregisterTool({ organisatie: "WS0665", limit: 5 }, client);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.organisation, "ws0665");
  const result = await algoritmeregisterTool({ organisatie: "Limburg" }, client);
  assert.equal(requests.length, 2, "alleen het opzoeken, geen zoekvraag met een gegokte organisatie");
  assert.equal(result.count, 0);
  assert.deepEqual(result.organisaties_in_treffers.map((item) => item.code), ["pv31", "ws0665"]);
  assert.match(result.message, /geen organisatie met precies deze naam/);
});
