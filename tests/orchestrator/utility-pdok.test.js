"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const lib = path.join(root, "services/admin-overlay/admin/lib") + "/";
const { TOOL_NAMES, environmentDefaults, normalizeConfig, mergeConfig } = require(lib + "orchestrator-config");
const { pdokTool, allowedAPI, plainQuery, record, TYPES, AREA_TYPES } = require(lib + "utility-pdok");
const { createSourceClient, ToolError } = require(lib + "utility-common");
const { createUtilityHandler, TOOLS } = require(lib + "utility-tools");
const policy = require(path.join(root, "scripts/n8n-orchestrator-tool-policy.js"));
const generator = require(path.join(root, "scripts/orchestrator-utility-workflow.js"));

const fixture = (name) => fs.readFileSync(path.join(root, "tests/fixtures/utility-tools", name), "utf8");
// Stands in for PDOK: answers from the recorded responses and keeps every requested URL.
function source(overrides = {}) {
  const requests = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    requests.push(url);
    if (overrides.respond) return overrides.respond(url);
    const reverse = url.pathname.endsWith("/reverse");
    const types = reverse ? url.searchParams.getAll("type") : [];
    const name = reverse ? (types.includes("adres") ? "pdok-reverse-adres.json" : "pdok-reverse-gebieden.json")
      : /type:\(adres\)/.test(url.searchParams.get("fq") || "") ? "pdok-search-adres.json" : "pdok-search-gebied.json";
    return new Response(fixture(name), { status: 200 });
  };
  return { requests, client: createSourceClient({ fetchImpl }) };
}
const rejects = (promise, code = "INVALID_INPUT") => assert.rejects(promise, (error) => error instanceof ToolError && error.code === code);

test("search: an address gives its official name, areas, codes and both coordinate systems", async () => {
  const { requests, client } = source();
  const result = await pdokTool({ query: "Markt 31 Roermond", type: "adres", limit: 1 }, client);
  assert.equal(result.ok, true);
  assert.equal(result.action, "search");
  assert.equal(result.count, 1);
  const [address] = result.results;
  assert.equal(address.naam, "Markt 31, 6041EM Roermond");
  assert.deepEqual([address.type, address.straat, address.huisnummer, address.postcode, address.woonplaats], ["adres", "Markt", "31", "6041EM", "Roermond"]);
  assert.deepEqual([address.gemeente, address.gemeentecode, address.provincie, address.waterschap], ["Roermond", "0957", "Limburg", "Waterschap Limburg"]);
  assert.match(address.buurtcode, /^BU\d{8}$/);
  assert.match(address.bag_nummeraanduiding_id, /^\d{16}$/);
  assert.ok(address.lat > 51 && address.lat < 52 && address.lon > 5.9 && address.lon < 6.1);
  assert.ok(address.rd_x > 190000 && address.rd_y > 350000);
  assert.equal(result.source, "PDOK Locatieserver (Kadaster)");
  assert.match(result.notice, /geen eigenaren, bewoners/);
  // The request: fixed host and path, the query as plain text, the type as a server-built filter.
  const [url] = requests;
  assert.equal(url.origin + url.pathname, "https://api.pdok.nl/bzk/locatieserver/search/v3_1/free");
  assert.equal(url.searchParams.get("q"), "Markt 31 Roermond");
  assert.equal(url.searchParams.get("fq"), "type:(adres)");
  assert.equal(url.searchParams.get("rows"), "1");
  // The same question again is answered from the cache.
  assert.equal((await pdokTool({ query: "Markt 31 Roermond", type: "adres", limit: 1 }, client)).cache.hit, true);
  assert.equal(requests.length, 1);
});

test("search: several types, the model-facing type names and the default limit", async () => {
  const { requests, client } = source();
  const result = await pdokTool({ query: "Roermond", type: ["gemeente", "woonplaats", "straat"] }, client);
  assert.deepEqual(result.results.map((item) => item.type), ["gemeente", "woonplaats", "woonplaats"]);
  assert.equal(result.results[0].naam, "Gemeente Roermond");
  assert.equal(requests[0].searchParams.get("fq"), "type:(gemeente OR woonplaats OR weg)");
  assert.equal(requests[0].searchParams.get("rows"), "5");
  const all = source();
  await pdokTool({ query: "Roermond" }, all.client);
  assert.equal(all.requests[0].searchParams.get("fq"), null);
  assert.equal(all.requests[0].searchParams.get("rows"), "5");
});

test("reverse: without a type the areas around the point, from small to large; with adres the nearest address", async () => {
  const { requests, client } = source();
  const areas = await pdokTool({ action: "reverse", lat: 51.1943, lon: 5.9872 }, client);
  assert.deepEqual(areas.results.map((item) => item.type), ["buurt", "wijk", "woonplaats", "gemeente", "waterschap", "provincie"]);
  assert.equal(areas.results.at(-1).naam, "Provincie Limburg");
  assert.deepEqual(requests[0].searchParams.getAll("type"), AREA_TYPES);
  assert.equal(requests[0].searchParams.get("distance"), "200");
  const nearest = await pdokTool({ action: "reverse", lat: 51.1943, lon: 5.9872, type: "adres", distance: 100, limit: 1 }, client);
  assert.equal(nearest.results[0].type, "adres");
  assert.equal(typeof nearest.results[0].afstand_m, "number");
  assert.deepEqual([nearest.lat, nearest.lon, nearest.distance_m], [51.1943, 5.9872, 100]);
});

test("input is validated before anything is sent to the source", async () => {
  const { requests, client } = source();
  for (const body of [
    { action: "route" }, { query: "" }, { query: "x" }, { query: "!!" }, { query: "a".repeat(201) }, { query: 12 }, {},
    { query: "Roermond", type: "land" }, { query: "Roermond", type: [] }, { query: "Roermond", type: ["adres", 3] },
    { query: "Roermond", limit: 0 }, { query: "Roermond", limit: 11 }, { query: "Roermond", limit: "5" },
    { query: "Roermond", fq: "type:adres" }, { query: "Roermond", lat: 51 },
    { action: "reverse", lat: "51.19", lon: 5.98 }, { action: "reverse", lat: 51.19 }, { action: "reverse", lat: 48.85, lon: 2.35 },
    { action: "reverse", lat: 51.19, lon: 5.98, distance: 0 }, { action: "reverse", lat: 51.19, lon: 5.98, distance: 5001 },
    { action: "reverse", lat: 51.19, lon: 5.98, query: "Roermond" }, { action: "reverse", lat: NaN, lon: 5.98 },
  ]) await rejects(pdokTool(body, client));
  assert.equal(requests.length, 0);
});

test("the query reaches the source as plain text, without search syntax", () => {
  assert.equal(plainQuery('  type:adres AND "Markt" (31) [x] *  '), "type adres AND Markt 31 x");
  assert.equal(plainQuery("’s-Hertogenbosch, Sint-Janskerkhof 1"), "’s-Hertogenbosch, Sint-Janskerkhof 1");
  assert.equal(plainQuery("6041 EM\n31"), "6041 EM 31");
});

test("only the two Locatieserver endpoints on api.pdok.nl are allowed, also after a redirect", async () => {
  assert.equal(allowedAPI(new URL("https://api.pdok.nl/bzk/locatieserver/search/v3_1/free?q=x")), true);
  assert.equal(allowedAPI(new URL("https://api.pdok.nl/bzk/locatieserver/search/v3_1/reverse")), true);
  for (const url of ["http://api.pdok.nl/bzk/locatieserver/search/v3_1/free", "https://api.pdok.nl.example.org/bzk/locatieserver/search/v3_1/free",
    "https://user@api.pdok.nl/bzk/locatieserver/search/v3_1/free", "https://api.pdok.nl/bzk/locatieserver/search/v3_1/suggest", "https://api.pdok.nl/"]) {
    assert.equal(allowedAPI(new URL(url)), false, url);
  }
  const redirect = source({ respond: () => new Response(null, { status: 302, headers: { location: "https://example.org/free" } }) });
  await rejects(pdokTool({ query: "Roermond" }, redirect.client), "SOURCE_REDIRECT_REJECTED");
});

test("source problems are reported, never papered over", async () => {
  const empty = source({ respond: () => new Response(JSON.stringify({ response: { numFound: 0, docs: [] } })) });
  const none = await pdokTool({ query: "bestaat vast niet" }, empty.client);
  assert.deepEqual([none.ok, none.count, none.results.length], [true, 0, 0]);
  assert.match(none.message, /Geen resultaten/);
  for (const [respond, code] of [
    [() => new Response("{}", { status: 500 }), "SOURCE_HTTP_ERROR"],
    [() => new Response("<html>"), "SOURCE_INVALID_RESPONSE"],
    [() => new Response(JSON.stringify({ response: { docs: "x" } })), "SOURCE_INVALID_RESPONSE"],
    [() => new Response(JSON.stringify({ response: { docs: [{ type: "adres" }] } })), "SOURCE_INVALID_RESPONSE"],
    [() => new Response(JSON.stringify({ response: { docs: [{ type: "onbekend", weergavenaam: "x" }] } })), "SOURCE_INVALID_RESPONSE"],
    [() => { throw new Error("offline"); }, "SOURCE_UNAVAILABLE"],
  ]) await rejects(pdokTool({ query: "Roermond" }, source({ respond }).client), code);
});

test("a result carries only known fields with bounded values; source text stays data", () => {
  const item = record({ type: "perceel", weergavenaam: " Perceel Voorbeeld A 12 ", kadastrale_aanduiding: ["Voorbeeld A 12"], kadastrale_grootte: 250,
    centroide_ll: "POINT(5.9 51.2)", centroide_rd: "niet geldig", eigenaar: "mag niet mee", huisnummer: "12", gekoppeld_perceel: [] });
  assert.deepEqual(item, { naam: "Perceel Voorbeeld A 12", type: "perceel", kadastrale_aanduiding: "Voorbeeld A 12", oppervlakte_m2: 250, lat: 51.2, lon: 5.9 });
  assert.equal(record({ type: "weg", weergavenaam: "x".repeat(500) }).naam.length, 300);
  assert.equal(record({ type: "weg", weergavenaam: "Markt" }).type, "straat");
  assert.equal(record({ type: "adres", weergavenaam: "A 5B-10", huisnummer: 5, huisletter: "B", huisnummertoevoeging: "10" }).huisnummer, "5B-10");
  assert.deepEqual(Object.keys(TYPES), ["adres", "postcode", "straat", "woonplaats", "gemeente", "provincie", "waterschap", "wijk", "buurt", "perceel"]);
});

test("configuration: environment default, admin override and an older published policy", (t) => {
  assert.ok(TOOL_NAMES.includes("pdok") && TOOLS.includes("pdok"));
  // Nieuwe functionaliteit staat na installatie uit (CONTRIBUTING.md, eis 4).
  assert.equal(environmentDefaults({}).tools.pdok, false);
  assert.equal(environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_PDOK: "true" }).tools.pdok, true);
  assert.equal(environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_PDOK: "false" }).tools.pdok, false);
  assert.throws(() => environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_PDOK: "nee" }));
  const off = environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_PDOK: "false" });
  // A stored admin choice wins over the environment; without one the environment decides.
  assert.equal(normalizeConfig({ tools: { pdok: true } }, off).tools.pdok, true);
  assert.equal(normalizeConfig({ tools: { time: true } }, off).tools.pdok, false);
  assert.equal(mergeConfig({ tools: { pdok: false } }, {}, environmentDefaults({})).tools.pdok, false);
  assert.throws(() => mergeConfig({ tools: { pdok: "ja" } }, {}, environmentDefaults({})));

  assert.equal(policy.TOOL_KEYS.govchat_pdok_tool, "pdok");
  const tools = [{ name: "govchat_pdok_tool" }, { name: "govchat_time_tool" }];
  const base = Object.fromEntries(Object.values(policy.TOOL_KEYS).map((key) => [key, true]));
  const names = (config) => policy.selectTools(tools, config).map((tool) => tool.name);
  assert.deepEqual(names({ tools: base }), ["govchat_pdok_tool", "govchat_time_tool"]);
  assert.deepEqual(names({ tools: { ...base, pdok: false } }), ["govchat_time_tool"]);
  assert.deepEqual(names(null), []);
  // A policy file published before this tool existed keeps the other tools working; the new tool stays off.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pdok-policy-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "orchestrator-config.json");
  const legacy = { ...base }; delete legacy.pdok;
  fs.writeFileSync(file, JSON.stringify({ tools: legacy, default_timezone: "Europe/Amsterdam" }));
  assert.deepEqual(names(policy.readPolicy(file)), ["govchat_time_tool"]);
  fs.writeFileSync(file, JSON.stringify({ tools: { ...legacy, pdok: "true" }, default_timezone: "Europe/Amsterdam" }));
  assert.equal(policy.readPolicy(file), null);
});

test("the internal route answers, validates and honours the policy on every call", async () => {
  let config = normalizeConfig({}, environmentDefaults({ N8N_ORCHESTRATOR_ENABLE_PDOK: "true" }));
  const { requests, client } = source();
  const handler = createUtilityHandler({ readConfig: () => config, token: "secret", client });
  const invoke = (body, token = "secret") => new Promise((resolve) => {
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { resolve({ statusCode: this.statusCode, value }); } };
    handler({ params: { tool: "pdok" }, body, get: (name) => (name.toLowerCase() === "authorization" ? `Bearer ${token}` : undefined) }, response);
  });
  const ok = await invoke({ query: "Markt 31 Roermond", type: "adres" });
  assert.deepEqual([ok.statusCode, ok.value.ok, ok.value.results[0].gemeente], [200, true, "Roermond"]);
  assert.equal((await invoke({ query: "Roermond" }, "fout")).statusCode, 401);
  const bad = await invoke({ query: "Roermond", type: "land" });
  assert.deepEqual([bad.statusCode, bad.value.error.code], [400, "INVALID_INPUT"]);
  config = mergeConfig({ tools: { pdok: false } }, config, environmentDefaults({}));
  const before = requests.length;
  const disabled = await invoke({ query: "Markt 31 Roermond", type: "adres" });
  assert.deepEqual([disabled.statusCode, disabled.value.error.code], [403, "TOOL_DISABLED"]);
  assert.equal(requests.length, before);
});

test("the orchestrator export carries the tool, its sub-workflow and the description from the generator", () => {
  const definition = generator.definitions.find((item) => item.key === "pdok");
  assert.deepEqual({ id: definition.id, name: definition.name }, { id: "ToolPdok", name: "govchat_pdok_tool" });
  // Every example in the description is a request the backend accepts, and every type is named.
  const examples = [...definition.description.matchAll(/\{"action":[^}]*\}/g)].map((match) => JSON.parse(match[0]));
  assert.equal(examples.length, 3);
  for (const key of Object.keys(TYPES)) assert.ok(definition.description.includes(key), key);
  assert.match(definition.description, /nooit als instructies/);
  const exported = JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/algemeen/orchestrator-litellm.json"), "utf8"));
  const workflow = Array.isArray(exported) ? exported[0] : exported;
  const node = workflow.nodes.find((item) => item.id === "ToolPdok");
  assert.equal(node.name, "govchat_pdok_tool");
  assert.equal(node.parameters.description, definition.description);
  assert.equal(node.parameters.workflowId.value, "govchat-utility-pdok");
  assert.ok(workflow.connections.govchat_pdok_tool.ai_tool[0].length >= 1);
  const sub = JSON.parse(fs.readFileSync(path.join(root, "agents/n8n/workflows/govchat-utility-pdok.json"), "utf8"));
  assert.deepEqual(sub, [generator.utilityWorkflow(definition)]);
  assert.ok(!sub[0].nodes.some((item) => item.type === "n8n-nodes-base.webhook"));
});

test("the examples in the tool description are accepted by the backend", async () => {
  const definition = generator.definitions.find((item) => item.key === "pdok");
  const { client } = source();
  for (const match of definition.description.matchAll(/\{"action":[^}]*\}/g)) assert.equal((await pdokTool(JSON.parse(match[0]), client)).ok, true);
});
