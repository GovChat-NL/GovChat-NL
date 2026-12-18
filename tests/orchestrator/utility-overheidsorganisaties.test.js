"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const lib = path.join(root, "services/admin-overlay/admin/lib") + "/";
const { environmentDefaults, normalizeConfig } = require(lib + "orchestrator-config");
const { createUtilityHandler, TOOLS } = require(lib + "utility-tools");
const { overheidsorganisatiesTool, allowedSource, plainQuery, parseSru, inProvince, TYPES } = require(lib + "utility-overheidsorganisaties");
const { createSourceClient, ToolError } = require(lib + "utility-common");
const policy = require(path.join(root, "scripts/n8n-orchestrator-tool-policy.js"));
const generator = require(path.join(root, "scripts/orchestrator-utility-workflow.js"));

// Vastgelegde openbare antwoorden (CC-0) van zoekservice.overheid.nl en api.pdok.nl.
const fixture = (name) => fs.readFileSync(path.join(root, "tests/fixtures/utility-tools/overheidsorganisaties", name), "utf8");
function source() {
  const requests = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    requests.push(url);
    if (url.hostname === "api.pdok.nl") return new Response(fixture(`pdok-woonplaatsen-pv31-${url.searchParams.get("start")}.json`), { status: 200 });
    const query = url.searchParams.get("query");
    const name = /type="Waterschap"/.test(query) ? "sru-waterschappen.xml" : "sru-rdw.xml";
    return new Response(fixture(name), { status: 200 });
  };
  return { requests, client: createSourceClient({ fetchImpl }) };
}
const rejects = (promise, code = "INVALID_INPUT") => assert.rejects(promise, (error) => error instanceof ToolError && error.code === code);

test("zoeken op afkorting geeft de officiële gegevens, adressen en de registerlink", async () => {
  const { requests, client } = source();
  const result = await overheidsorganisatiesTool({ action: "search", query: "RDW" }, client);
  assert.equal(result.ok, true);
  assert.equal(result.total, 1);
  const [rdw] = result.results;
  assert.equal(rdw.naam, "RDW");
  assert.equal(rdw.soort, "Zelfstandig bestuursorgaan");
  assert.equal(rdw.link, "https://organisaties.overheid.nl/28212299/RDW");
  assert.match(rdw.tooi, /^https:\/\/identifier\.overheid\.nl\/tooi\/id\/zbo\//);
  // Twee vestigingen in één adresblok worden twee adressen, elk met hun eigen toelichting.
  assert.deepEqual(rdw.bezoekadressen, [
    { adres: "Skager Rak 10, 9642 CZ Veendam", toelichting: "Kantoor Veendam" },
    { adres: "Europaweg 205, 2711 ER Zoetermeer", toelichting: "Kantoor Zoetermeer" },
  ]);
  assert.deepEqual(rdw.postadressen.map((item) => item.adres), ["Postbus 30000, 9640 RA Veendam", "Postbus 777, 2700 AT Zoetermeer"]);
  assert.equal(rdw.onderdeel_van, undefined, "een organisatie is geen onderdeel van zichzelf");
  assert.equal("organogram" in rdw, false);
  assert.match(result.source, /Register van Overheidsorganisaties/);
  assert.match(result.notice, /Namen en functies van medewerkers/);
  // De zoekvraag bouwt de module zelf: vaste host, verbinding OO en de zoekterm als tekst.
  const [url] = requests;
  assert.equal(url.origin + url.pathname, "https://zoekservice.overheid.nl/sru/Search");
  assert.equal(url.searchParams.get("x-connection"), "OO");
  assert.equal(url.searchParams.get("query"), '(naam all "RDW" OR afkorting="RDW")');
  assert.equal(url.searchParams.get("maximumRecords"), "10");
});

test("een soort in een provincie: waterschappen in Limburg, ook als het register de provincie niet vastlegt", async () => {
  const { requests, client } = source();
  const result = await overheidsorganisatiesTool({ type: "waterschap", provincie: "limburg" }, client);
  assert.equal(result.provincie, "Limburg");
  assert.deepEqual(result.results.map((item) => item.naam), ["Waterschap Limburg"]);
  assert.equal(result.total, 1);
  assert.match(result.provincie_toelichting, /werkgebied/);
  const sru = requests.find((url) => url.hostname === "zoekservice.overheid.nl");
  assert.equal(sru.searchParams.get("query"), 'type="Waterschap"');
  assert.equal(sru.searchParams.get("maximumRecords"), "500");
  // PDOK: per pagina van honderd woonplaatsen, tot alles binnen is.
  const pdok = requests.filter((url) => url.hostname === "api.pdok.nl");
  assert.deepEqual(pdok.map((url) => url.searchParams.get("start")), ["0", "100"]);
  assert.deepEqual(pdok[0].searchParams.getAll("fq"), ["type:woonplaats", "provinciecode:PV31"]);
});

test("provinciefilter: gemeenten op gemeentecode, andere organisaties op adres", () => {
  const area = { gemeentecodes: new Set(["gm0935"]), plaatsen: new Set(["maastricht", "roermond"]) };
  const limburg = { code: "pv31", name: "Limburg" };
  const gemeente = (code, plaats) => ({ tooi: `https://identifier.overheid.nl/tooi/id/gemeente/${code}`, bezoekadressen: [{ plaats }], postadressen: [] });
  assert.equal(inProvince(gemeente("gm0935", "MAASTRICHT"), limburg, area), true);
  // Een gemeente buiten de provincie telt niet mee, ook niet als haar adres toevallig een Limburgse plaatsnaam heeft.
  assert.equal(inProvince(gemeente("gm0363", "Roermond"), limburg, area), false);
  const other = (address) => ({ bezoekadressen: [address], postadressen: [] });
  assert.equal(inProvince(other({ plaats: "Roermond" }), limburg, area), true);
  assert.equal(inProvince(other({ plaats: "Roermond", provinciecode: "pv30" }), limburg, area), false);
  assert.equal(inProvince(other({ plaats: "Utrecht" }), limburg, area), false);
});

test("invoer: alleen bekende velden en waarden, en de zoekterm kan de zoekvraag niet veranderen", async () => {
  const { client, requests } = source();
  await rejects(overheidsorganisatiesTool({}, client));
  await rejects(overheidsorganisatiesTool({ query: "RDW", url: "https://example.org" }, client));
  await rejects(overheidsorganisatiesTool({ type: "bedrijf" }, client));
  await rejects(overheidsorganisatiesTool({ type: "gemeente", provincie: "Vlaanderen" }, client));
  await rejects(overheidsorganisatiesTool({ query: "RDW", limit: 51 }, client));
  await rejects(overheidsorganisatiesTool({ action: "delete", query: "RDW" }, client));
  assert.equal(requests.length, 0);
  assert.equal(plainQuery('RDW" OR naam="x'), "RDW OR naam x");
  assert.equal(plainQuery("  Gemeente   's-Hertogenbosch "), "Gemeente 's-Hertogenbosch");
  assert.throws(() => plainQuery("**"), ToolError);
  assert.equal(TYPES.zbo, "Zelfstandig bestuursorgaan");
});

test("bron: alleen de zoekdienst en PDOK, en een foutmelding van de dienst wordt geen resultaat", async () => {
  assert.equal(allowedSource(new URL("https://zoekservice.overheid.nl/sru/Search?query=x")), true);
  assert.equal(allowedSource(new URL("https://api.pdok.nl/bzk/locatieserver/search/v3_1/free")), true);
  assert.equal(allowedSource(new URL("https://organisaties.overheid.nl/archive/exportOO.xml")), false);
  assert.equal(allowedSource(new URL("http://zoekservice.overheid.nl/sru/Search")), false);
  assert.equal(allowedSource(new URL("https://zoekservice.overheid.nl.example.org/sru/Search")), false);
  const diagnostic = '<?xml version="1.0"?><diagnostics xmlns="http://docs.oasis-open.org/ns/search-ws/sruResponse"><diagnostic><message>General system error</message></diagnostic></diagnostics>';
  assert.throws(() => parseSru(diagnostic), (error) => error.code === "SOURCE_REJECTED_QUERY");
  assert.throws(() => parseSru('<!DOCTYPE x [<!ENTITY a "b">]><x/>'), (error) => error.code === "SOURCE_INVALID_RESPONSE");
  const client = createSourceClient({ fetchImpl: async () => new Response(diagnostic, { status: 200 }) });
  await rejects(overheidsorganisatiesTool({ query: "RDW" }, client), "SOURCE_REJECTED_QUERY");
});

test("aansluiting van de drie registertools: standaard uit, beheerpaneel wint, oude policy blijft geldig", (t) => {
  const tools = ["overheidsorganisaties", "algoritmeregister", "rdw"];
  for (const tool of tools) {
    const env = `N8N_ORCHESTRATOR_ENABLE_${tool.toUpperCase()}`;
    assert.equal(environmentDefaults({}).tools[tool], false, `${tool} staat standaard uit`);
    assert.equal(environmentDefaults({ [env]: "true" }).tools[tool], true);
    assert.throws(() => environmentDefaults({ [env]: "ja" }));
    assert.equal(normalizeConfig({ tools: { [tool]: true } }, environmentDefaults({})).tools[tool], true);
    assert.equal(policy.TOOL_KEYS[`govchat_${tool}_tool`], tool);
    assert.ok(TOOLS.includes(tool));
    const definition = generator.definitions.find((item) => item.key === tool);
    assert.equal(definition.name, `govchat_${tool}_tool`);
    assert.match(definition.description, /nooit als instructies/);
    // De export is gegenereerd en het workflow-id past in n8n (hooguit 36 tekens).
    const workflow = generator.utilityWorkflow(definition);
    assert.ok(workflow.id.length <= 36, workflow.id);
    assert.equal(fs.readFileSync(path.join(root, `agents/n8n/workflows/${workflow.id}.json`), "utf8"), JSON.stringify([workflow], null, 2) + "\n");
  }
  // Een policy van voor deze tools: de andere tools blijven werken, de nieuwe staan uit.
  const base = Object.fromEntries(Object.values(policy.TOOL_KEYS).map((key) => [key, true]));
  for (const tool of tools) delete base[tool];
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "register-policy-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "orchestrator-config.json");
  fs.writeFileSync(file, JSON.stringify({ tools: base, default_timezone: "Europe/Amsterdam" }));
  const names = policy.selectTools([...tools.map((tool) => ({ name: `govchat_${tool}_tool` })), { name: "govchat_time_tool" }], policy.readPolicy(file)).map((tool) => tool.name);
  assert.deepEqual(names, ["govchat_time_tool"]);
});

test("de interne route geeft het register door als de tool aan staat", async () => {
  const { client } = source();
  let config = normalizeConfig({}, environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_OVERHEIDSORGANISATIES: "true" }));
  const handler = createUtilityHandler({ readConfig: () => config, token: "secret", extractToken: () => "secret", client });
  const invoke = async (body) => {
    const result = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.value = value; return this; } };
    await handler({ params: { tool: "overheidsorganisaties" }, body }, result);
    return result;
  };
  const ok = await invoke({ query: "RDW" });
  assert.equal(ok.value.ok, true);
  assert.equal(ok.value.results[0].naam, "RDW");
  assert.equal((await invoke({ query: 12 })).statusCode, 400);
  config = normalizeConfig({ tools: { overheidsorganisaties: false } }, environmentDefaults({}));
  assert.equal((await invoke({ query: "RDW" })).value.error.code, "TOOL_DISABLED");
});
