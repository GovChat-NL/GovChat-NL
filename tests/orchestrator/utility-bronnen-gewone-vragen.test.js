"use strict";

// Vragen zoals medewerkers ze stellen: een adres zonder postcode, "artikel 6.7 Awb", "de APV", "de AVG".
// De PDOK-resultaten hieronder zijn de volgorde die de Locatieserver op 27 december 2026 gaf.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const lib = path.join(__dirname, "../../services/admin-overlay/admin/lib") + "/";
const { parseAddressQuery, parseDisplayName, findAddress } = require(lib + "pdok-address");
const { geocode, locationNote, createSourceRequest } = require(lib + "utility-external");
const { pdokTool } = require(lib + "utility-pdok");
const { createSourceClient, ToolError } = require(lib + "utility-common");
const { normalArticle, findArticle } = require(lib + "artikelnummer");
const { wettenTool, europeanRegulation, civilCodeBook } = require(lib + "utility-wetten");
const { rank } = require(lib + "utility-lokale-regelgeving");

const doc = (weergavenaam, type = "adres", extra = {}) => ({ weergavenaam, type, centroide_rd: "POINT(177184.2 316618.5)", centroide_ll: "POINT(5.70212197 50.83898641)", gemeentenaam: "Maastricht", provincienaam: "Limburg", ...extra });
const LIMBURGLAAN = [doc("Limburglaan 5B-10, 6221SH Maastricht"), doc("Limburglaan 5C-10, 6221SH Maastricht"), doc("Limburglaan 10, 6229GA Maastricht"), doc("Limburglaan 10, 6004HC Weert", "adres", { gemeentenaam: "Weert" })];
const SITTARD = { first: [doc("Oude Markt 1A-1, 6131EN Sittard", "adres", { gemeentenaam: "Sittard-Geleen" }), doc("Markt, Sittard", "weg", { gemeentenaam: "Sittard-Geleen" })],
  second: [doc("Oude Markt 1A-1, 6131EN Sittard", "adres", { gemeentenaam: "Sittard-Geleen" }), doc("Markt 1, 6131EK Sittard", "adres", { gemeentenaam: "Sittard-Geleen" })] };

test("adres uit een vraag: straat, huisnummer, toevoeging, postcode en plaats", () => {
  assert.deepEqual(parseAddressQuery("Limburglaan 10, 6229 GA Maastricht"), { street: "limburglaan", number: "10", suffix: "", postcode: "6229GA", place: ["maastricht"] });
  assert.deepEqual(parseAddressQuery("Dorpsstraat 3a Mook"), { street: "dorpsstraat", number: "3", suffix: "a", postcode: null, place: ["mook"] });
  assert.equal(parseAddressQuery("Limburglaan 5B-10 Maastricht").suffix, "b10");
  assert.equal(parseAddressQuery("Plein 1992 1 Maastricht").street, "plein 1992", "het laatste getal is het huisnummer");
  assert.equal(parseAddressQuery("6229GA 10").number, "10");
  assert.equal(parseAddressQuery("Vrijthof Maastricht"), null, "zonder huisnummer blijft het gedrag van de bron");
  assert.equal(parseAddressQuery("12345"), null);
  assert.deepEqual(parseDisplayName("Limburglaan 5B-10, 6221SH Maastricht"), { street: "limburglaan", number: "5", suffix: "b10" });
  assert.equal(parseDisplayName("Markt, Sittard"), null);
});

test("het gevraagde huisnummer wint van het eerste resultaat van de bron", async () => {
  const asked = [];
  const one = await findAddress("Limburglaan 10 Maastricht", async (extra) => { asked.push(extra); return LIMBURGLAAN; });
  assert.equal(one.hit.weergavenaam, "Limburglaan 10, 6229GA Maastricht", "niet 5B-10 en niet Limburglaan 10 in Weert");
  assert.equal(one.exact, true);
  assert.deepEqual(asked, [null], "staat het adres in de eerste resultaten, dan is één vraag genoeg");
  // Markt 1 staat niet in de eerste resultaten: een tweede, gerichte vraag op het huisnummer vindt het.
  const calls = [];
  const two = await findAddress("Markt 1 Sittard", async (extra) => { calls.push(extra); return extra ? SITTARD.second : SITTARD.first; });
  assert.equal(two.hit.weergavenaam, "Markt 1, 6131EK Sittard", "niet Oude Markt 1A-1");
  assert.deepEqual(calls, [null, { huisnummer: "1" }]);
  // Het huisnummer bestaat niet: het beste resultaat van de bron, met de vlag dat het niet precies is.
  const none = await findAddress("Kerkstraat 5 Weert", async () => [doc("Kerkstraat 77V-5, Weert", "adres", { gemeentenaam: "Weert" })]);
  assert.equal(none.exact, false);
  assert.equal(none.hit.weergavenaam, "Kerkstraat 77V-5, Weert");
  // Een andere schrijfwijze van de straat is goed als de bron dat adres zelf bovenaan zet.
  const spelled = await findAddress("Burg. Cortenstraat 10 Maastricht", async () => [doc("Burgemeester Cortenstraat 10, 6226GV Maastricht")]);
  assert.equal(spelled.exact, true);
  const plain = await findAddress("Vrijthof Maastricht", async () => [doc("Vrijthof, Maastricht", "weg")]);
  assert.equal(plain.exact, null);
});

test("geocoder van de koppelingen: het juiste pand, of een waarschuwing", async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(new URL(url));
    const q = new URL(url).searchParams.get("q");
    const docs = q.startsWith("Limburglaan") ? LIMBURGLAAN : [doc("Venlo, Venlo, Limburg", "woonplaats", { gemeentenaam: "Venlo" })];
    return new Response(JSON.stringify({ response: { docs } }), { status: 200 });
  };
  const { request } = createSourceRequest({ label: "PDOK", fetchImpl });
  const found = await geocode(request, "https://api.pdok.nl/bzk/locatieserver/search/v3_1", "Limburglaan 10, Maastricht");
  assert.equal(found.weergavenaam, "Limburglaan 10, 6229GA Maastricht");
  assert.deepEqual(locationNote(found), {});
  assert.equal(urls[0].searchParams.get("rows"), "10");
  const missing = await geocode(request, "https://api.pdok.nl/bzk/locatieserver/search/v3_1", "Hoofdstraat 1 Venlo\" OR type:(*)");
  assert.equal(missing.weergavenaam, "Venlo, Venlo, Limburg");
  assert.match(locationNote(missing).let_op, /niet precies gevonden/);
  const second = urls.at(-1);
  assert.deepEqual(second.searchParams.getAll("fq"), ["type:adres", "huisnummer:1"], "het filter stelt de server zelf samen");
  assert.equal(second.searchParams.get("q"), "Hoofdstraat 1 Venlo OR type", "tekens uit de zoektaal gaan niet mee");
});

test("pdok-tool: het precieze adres staat eerst, en anders staat erbij dat het niet gevonden is", async () => {
  const raw = (name, extra = {}) => ({ type: "adres", weergavenaam: name, gemeentenaam: "Maastricht", centroide_ll: "POINT(5.7 50.84)", centroide_rd: "POINT(177184 316618)", ...extra });
  const respond = (first, second) => createSourceClient({ fetchImpl: async (url) => {
    const filtered = new URL(url).searchParams.getAll("fq").some((value) => value.startsWith("huisnummer:"));
    return new Response(JSON.stringify({ response: { docs: filtered ? second : first } }), { status: 200 });
  } });
  const exact = await pdokTool({ query: "Limburglaan 10 Maastricht", type: "adres", limit: 2 },
    respond([raw("Limburglaan 5B-10, 6221SH Maastricht"), raw("Limburglaan 5C-10, 6221SH Maastricht")], [raw("Limburglaan 10, 6229GA Maastricht"), raw("Limburglaan 10-TR, Maastricht")]));
  assert.deepEqual(exact.results.map((item) => item.naam), ["Limburglaan 10, 6229GA Maastricht", "Limburglaan 5B-10, 6221SH Maastricht"]);
  assert.equal(exact.count, 2);
  assert.equal(exact.let_op, undefined);
  assert.equal(exact.results[0].weergavenaam, undefined, "hulpvelden komen niet in het antwoord");
  const missing = await pdokTool({ query: "Kerkstraat 5 Weert" }, respond([raw("Kerkstraat 77V-5, Weert", { gemeentenaam: "Weert" })], []));
  assert.match(missing.let_op, /niet precies gevonden/);
  assert.equal(missing.results[0].naam, "Kerkstraat 77V-5, Weert");
  // Zoeken naar een gebied doet geen tweede vraag.
  let requests = 0;
  const area = await pdokTool({ query: "Maastricht 2026", type: "gemeente" }, createSourceClient({ fetchImpl: async () => { requests++; return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 }); } }));
  assert.equal(requests, 1);
  assert.equal(area.let_op, undefined);
});

test("artikelnummers: punt of dubbele punt, en een lid hoort niet bij het nummer", () => {
  assert.equal(normalArticle("Artikel 5:1, eerste lid"), "5:1");
  assert.equal(normalArticle("art. 160 lid 1 onder a"), "160");
  assert.equal(normalArticle("2.10."), "2.10");
  assert.equal(normalArticle("3a"), "3a");
  const awb = [{ number: "6:7" }, { number: "6:70" }, { number: "67" }];
  assert.equal(findArticle(awb, "6.7").number, "6:7");
  assert.equal(findArticle(awb, "6:7").number, "6:7");
  assert.equal(findArticle(awb, "6.8"), null);
  // Bestaan beide schrijfwijzen als eigen artikel, dan wordt er niet gegokt.
  const both = [{ number: "2:1" }, { number: "2.1" }];
  assert.equal(findArticle(both, "2.1").number, "2.1");
  assert.equal(findArticle([{ number: "2:1" }, { number: "2.1" }], "2,1"), null);
});

test("wetten: Europese verordeningen staan niet in de bron, en het BW bestaat uit boeken", async () => {
  let requests = 0;
  const client = { get: async () => { requests++; throw new Error("geen verzoek verwacht"); } };
  const config = { default_timezone: "Europe/Amsterdam" };
  await assert.rejects(wettenTool({ action: "article", law: "AVG", article: "6" }, config, client), (error) => {
    assert.ok(error instanceof ToolError);
    assert.equal(error.code, "NOT_IN_SOURCE");
    assert.match(error.message, /European regulation/);
    assert.match(error.message, /CELEX:32016R0679/);
    assert.match(error.message, /Uitvoeringswet Algemene verordening gegevensbescherming/);
    return true;
  });
  await assert.rejects(wettenTool({ action: "find", law: "AI Act", query: "hoog risico" }, config, client), { code: "NOT_IN_SOURCE" });
  assert.equal(requests, 0, "er gaat niets naar de bron");
  assert.equal(europeanRegulation("Uitvoeringswet Algemene verordening gegevensbescherming"), null, "de uitvoeringswet staat wel in de bron");
  assert.equal(europeanRegulation("UAVG"), null);
  assert.equal(civilCodeBook("BW", "6:162"), "Burgerlijk Wetboek Boek 6");
  assert.equal(civilCodeBook("Burgerlijk Wetboek", "7a:1576"), "Burgerlijk Wetboek Boek 7A");
  assert.equal(civilCodeBook("BW", "162"), "BW");
  assert.equal(civilCodeBook("Awb", "6:7"), "Awb");
});

test("lokale regelgeving: na een afkorting staat de regeling zelf boven regels die haar noemen", () => {
  const item = (work, title) => ({ work, title });
  const apv = rank([item("1", "Beleidsregels stadionomgevingsverbod art. 2.87 APV"), item("2", "Nadere regels APV"), item("3", "Algemene plaatselijke verordening Maastricht")], "APV");
  assert.equal(apv[0].work, "3");
  // Zonder afkorting blijft de kortste titel eerst: de basisregeling boven besluiten die erop steunen.
  const plain = rank([item("1", "Subsidieverordening Natuur- en Landschapsbeheer Limburg 2016"), item("2", "Algemene Subsidieverordening Limburg")], "subsidieverordening");
  assert.equal(plain[0].work, "2");
});
