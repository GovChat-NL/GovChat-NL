"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { parseInstrumentProfiles, readInstrumentProfiles } = require("../lib/beleidskompas/instruments/instrument-profiles");
const { scoreInstruments } = require("../lib/beleidskompas/instruments/score");

// The header and three rows of instrument_profielen_scoremodel.csv.
// The test keeps its own copy of these rows. A newer profiles file with
// other numbers then leaves the expected scores below as they are.
const PROFILES_CSV =
  [
    '"sectie","instrument","instrument_id","categorie","binding","wettelijke_en_provinciale_kaders","marktfalen","publiek_goed_dienst","sociale_rechtvaardigheid","externe_effecten","bescherming_burgers","rolprofiel","belanghebbenden","sturing_op_doelrealisatie_score"',
    '"4.3","Participatie en inspraak","participatie_inspraak","Communicatie","deels/bestuurlijk","beide","35","70","80","60","60","faciliteren, regisseren","inwoners, gemeenten_overheden","30"',
    '"5.2","Subsidies","subsidies","Financieel","juridisch bindend","beide","85","65","85","85","35","stimuleren","inwoners, bedrijven_instellingen, gemeenten_overheden","38"',
    '"6.3","Onteigenen","onteigenen","Grond & Vastgoed","juridisch bindend","wettelijk","45","90","40","70","85","reguleren","inwoners, bedrijven_instellingen, gemeenten_overheden","100"',
  ].join("\n");

const PROFILES = parseInstrumentProfiles(PROFILES_CSV);

function scoresById(answers) {
  return Object.fromEntries(scoreInstruments(PROFILES, answers).instruments.map((scored) => [scored.instrument_id, scored.score]));
}

// The expected scores come from the scoring code of the original
// Instrumentenkiezer, run on the same answers and the same profiles.
test("an instrument scores higher the better its profile fits the answers", () => {
  const lightTouch = {
    intervention_reasons: ["marktfalen"],
    legal_basis: "beide",
    stakeholders: ["bedrijven_instellingen"],
    role: "stimuleren",
    steering: "passief",
  };
  assert.deepEqual(scoresById(lightTouch), { subsidies: 93, participatie_inspraak: 72, onteigenen: 51 });

  const enforcing = {
    intervention_reasons: ["externe_effecten", "bescherming_burgers"],
    legal_basis: "wettelijk",
    stakeholders: ["inwoners", "bedrijven_instellingen"],
    role: "reguleren",
    steering: "zeer_actief",
  };
  assert.deepEqual(scoresById(enforcing), { onteigenen: 95, subsidies: 58, participatie_inspraak: 58 });

  // Without answers every instrument is scored as neutral.
  assert.deepEqual(scoresById({}), { subsidies: 66, participatie_inspraak: 64, onteigenen: 55 });

  const [best] = scoreInstruments(PROFILES, lightTouch).instruments;
  assert.equal(best.instrument_id, "subsidies");
  assert.deepEqual(best.points, {
    intervention_reasons: 85,
    legal_basis: 100,
    role: 100,
    steering: 87,
    stakeholders: 100,
  });

  assert.throws(() => scoreInstruments(PROFILES, { role: "loslaten" }), { status: 400 });
});

test("a profile with a value the scoring does not know is refused", () => {
  assert.throws(() => parseInstrumentProfiles(PROFILES_CSV.replace('"stimuleren"', '"stimuleeren"')), /subsidies.*rolprofiel/);
  assert.throws(() => parseInstrumentProfiles(PROFILES_CSV.replace('"rolprofiel"', '"rollen"')), /rolprofiel/);
});

test("the profiles file can be read and scored", () => {
  const { instruments } = scoreInstruments(readInstrumentProfiles(), { role: "stimuleren" });

  assert.ok(instruments.length > 0);
  assert.ok(instruments.every(({ score }) => score >= 0 && score <= 100));
});
