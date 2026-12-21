"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const defaultInstruments = require("../lib/beleidskompas/instruments/default-instruments.json");
const { checkInstrumentenkoffer } = require("../lib/beleidskompas/instruments/instrument-format");
const { scoreInstruments } = require("../lib/beleidskompas/instruments/score");

// The default instruments as liveProfiles of instrument-repository.js gives
// them, with a made-up id.
const ALL_PROFILES = checkInstrumentenkoffer(defaultInstruments).instruments.map(({ instrument_id, name, category, profile }, index) => ({
  id: String(index + 1), has_description: false, instrument_id, instrument: name, category, ...profile,
}));

// Three of the default instruments. The expected scores below are for their
// profiles.
const PROFILES = ["participatie_inspraak", "subsidies", "onteigenen"].map((id) => ALL_PROFILES.find((profile) => profile.instrument_id === id));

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

test("each scored instrument carries the id and has_description of its profile", () => {
  const profiles = [{ ...PROFILES[0], id: "7", has_description: true }, { ...PROFILES[1], id: "8" }];
  const { instruments } = scoreInstruments(profiles, {});

  assert.deepEqual(
    instruments.map(({ id, has_description, instrument_id }) => ({ id, has_description, instrument_id })),
    [{ id: "8", has_description: false, instrument_id: "subsidies" }, { id: "7", has_description: true, instrument_id: "participatie_inspraak" }],
  );
  assert.deepEqual(Object.keys(instruments[0]), ["rank", "id", "has_description", "instrument_id", "instrument", "category", "score", "points"]);
});

test("the default instruments can be scored", () => {
  const { instruments } = scoreInstruments(ALL_PROFILES, { role: "stimuleren" });

  assert.equal(instruments.length, 55);
  assert.ok(instruments.every(({ score }) => score >= 0 && score <= 100));
});
