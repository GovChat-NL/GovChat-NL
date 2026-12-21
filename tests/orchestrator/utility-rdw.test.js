"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const lib = path.join(root, "services/admin-overlay/admin/lib") + "/";
const { rdwTool, allowedSource, plateOf } = require(lib + "utility-rdw");
const { createSourceClient, ToolError } = require(lib + "utility-common");

// Verzonnen kenteken QQ555Q met velden en schrijfwijze zoals de Socrata-API van RDW Open Data ze geeft.
const fixture = (name) => fs.readFileSync(path.join(root, "tests/fixtures/utility-tools/rdw", name), "utf8");
function source({ empty = false } = {}) {
  const requests = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    requests.push(url);
    if (empty) return new Response("[]", { status: 200 });
    const name = url.pathname === "/resource/m9d7-ebf2.json" ? "voertuig-QQ555Q.json" : "brandstof-QQ555Q.json";
    return new Response(fixture(name), { status: 200 });
  };
  return { requests, client: createSourceClient({ fetchImpl }) };
}
const rejects = (promise, code = "INVALID_INPUT") => assert.rejects(promise, (error) => error instanceof ToolError && error.code === code);

test("een kenteken geeft voertuiggegevens en per brandstof de emissieklasse", async () => {
  const { requests, client } = source();
  const result = await rdwTool({ action: "kenteken", kenteken: "qq-555-q" }, client);
  assert.equal(result.ok, true);
  assert.equal(result.kenteken, "QQ555Q");
  assert.equal(result.found, true);
  assert.deepEqual(result.voertuig, {
    voertuigsoort: "Bedrijfsauto", merk: "VOORBEELDMERK", handelsbenaming: "BESTELWAGEN 2.0", inrichting: "gesloten opbouw",
    europese_voertuigcategorie: "N1", eerste_kleur: "WIT", aantal_zitplaatsen: 3, cilinderinhoud_cc: 1997,
    massa_ledig_kg: 1890, toegestane_maximum_massa_kg: 3500, maximale_constructiesnelheid_kmh: 160,
    datum_eerste_toelating: "2019-03-14", datum_eerste_tenaamstelling_in_nederland: "2019-03-14", vervaldatum_apk: "2027-03-14",
    wam_verzekerd: true, openstaande_terugroepactie: false, taxi: false, geexporteerd: false, zuinigheidsklasse: "C",
  });
  assert.deepEqual(result.brandstoffen, [{
    volgnummer: 1, brandstof: "Diesel", emissieklasse: "6", uitlaatemissieniveau: "EURO 6 DG", milieuklasse_eg_licht: "715/2007*2017/1347DG",
    co2_gram_per_km: 196, co2_gram_per_km_wltp: 231, roetuitstoot: 0.0002, nettomaximumvermogen_kw: 100,
  }]);
  // Velden die naar een houder kunnen wijzen of niets toevoegen, gaan niet door.
  assert.equal(JSON.stringify(result).includes("tenaamstelling\":\"2024"), false);
  assert.equal("datum_tenaamstelling" in result.voertuig, false);
  assert.match(result.notice, /geen gegevens over de eigenaar/);
  assert.equal(result.source_url, "https://opendata.rdw.nl/d/m9d7-ebf2");
  assert.deepEqual(requests.map((url) => url.href), [
    "https://opendata.rdw.nl/resource/m9d7-ebf2.json?kenteken=QQ555Q",
    "https://opendata.rdw.nl/resource/8ys7-d773.json?kenteken=QQ555Q",
  ]);
});

test("een onbekend kenteken geeft found=false en geen tweede aanvraag", async () => {
  const { requests, client } = source({ empty: true });
  const result = await rdwTool({ kenteken: "QQ-000-Q" }, client);
  assert.equal(result.found, false);
  assert.match(result.message, /verzin geen voertuiggegevens/);
  assert.equal(requests.length, 1);
});

test("invoer: alleen een geldig kenteken, nooit een zoekvraag in de taal van de bron", async () => {
  const { client, requests } = source();
  await rejects(rdwTool({}, client));
  await rejects(rdwTool({ kenteken: "QQ555Q' OR 1=1" }, client));
  await rejects(rdwTool({ kenteken: "QQ555Q", $where: "1=1" }, client));
  await rejects(rdwTool({ kenteken: "ABCDEFGH" }, client));
  await rejects(rdwTool({ action: "eigenaar", kenteken: "QQ555Q" }, client));
  assert.equal(requests.length, 0);
  assert.equal(plateOf(" qq 555 q "), "QQ555Q");
  assert.equal(allowedSource(new URL("https://opendata.rdw.nl/resource/m9d7-ebf2.json?kenteken=QQ555Q")), true);
  assert.equal(allowedSource(new URL("https://opendata.rdw.nl/resource/m9d7-ebf2.json?$where=1=1")), false);
  assert.equal(allowedSource(new URL("https://opendata.rdw.nl/resource/abcd-1234.json?kenteken=QQ555Q")), false);
  assert.equal(allowedSource(new URL("http://opendata.rdw.nl/resource/m9d7-ebf2.json")), false);
});
