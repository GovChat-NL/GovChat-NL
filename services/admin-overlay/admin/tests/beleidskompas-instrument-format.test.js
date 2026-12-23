"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { HttpError } = require("../lib/beleidskompas/shared/errors");
const { checkInstrument, checkInstrumentenkoffer, checkUniqueNames, plain } = require("../lib/beleidskompas/instruments/instrument-format");

/** An instrument in the instrumentenkoffer format, with a description that uses every kind of piece. */
function subsidies() {
  return {
    instrument_id: "subsidies",
    name: "Subsidies",
    category: "Financieel",
    profile: {
      intervention_reasons: { marktfalen: 70, publiek_goed_dienst: 60, sociale_rechtvaardigheid: 55, externe_effecten: 65, bescherming_burgers: 30 },
      roles: ["stimuleren"],
      steering: 40,
      legal_basis: "bovenwettelijk",
      stakeholders: ["inwoners"],
    },
    sections: [
      {
        title: "Voor- en nadelen van het instrument",
        label: "D",
        pieces: [
          { type: "text", text: "Een subsidie stimuleert." },
          { type: "list", ordered: true, items: ["Aanvragen", "Beoordelen"] },
          { type: "table", header: ["Voordelen", "Nadelen"], rows: [["Snel", "Duur"]] },
          { type: "image", file: "subsidies-proces.png", caption: "Het proces" },
          { type: "note", text: "Let op de staatssteunregels." },
        ],
        sections: [{ title: "Verdieping", pieces: [{ type: "table", rows: [["a"]] }, { type: "image", file: "x.png" }] }],
      },
    ],
  };
}

/** Asserts that `run` answers 400 with a message that matches `message`. */
function refused(run, message) {
  assert.throws(run, (err) => err instanceof HttpError && err.status === 400 && message.test(err.message));
}

test("a valid instrument comes back in its stored form, without fields the format does not know", () => {
  const input = subsidies();
  input.extra = "weg";
  input.profile.extra = 1;
  input.sections[0].extra = true;
  input.sections[0].pieces[0].extra = "weg";

  const stored = checkInstrument(input);
  const expected = subsidies();
  // What a section or piece leaves out is stored with its empty value.
  expected.sections[0].sections = [{
    title: "Verdieping", label: "",
    pieces: [{ type: "table", header: [], rows: [["a"]] }, { type: "image", file: "x.png", caption: "" }],
    sections: [],
  }];
  assert.deepEqual(stored, expected);
});

test("an instrument without sections has an empty description", () => {
  const input = subsidies();
  delete input.sections;
  delete input.category;
  const stored = checkInstrument(input);
  assert.deepEqual(stored.sections, []);
  assert.equal(stored.category, "");
});

test("an instrument that breaks the format is refused with a message that names the instrument and the field", () => {
  const broken = (change) => () => {
    const input = subsidies();
    change(input);
    return checkInstrument(input);
  };
  refused(broken((i) => { i.name = " "; }), /subsidies: name/);
  refused(broken((i) => { delete i.profile; }), /subsidies: profile /);
  refused(broken((i) => { delete i.profile.intervention_reasons.marktfalen; }), /subsidies: profile\.intervention_reasons\.marktfalen .*0 tot en met 100/);
  refused(broken((i) => { i.profile.intervention_reasons.marktfalen = 101; }), /profile\.intervention_reasons\.marktfalen/);
  refused(broken((i) => { i.profile.steering = -1; }), /subsidies: profile\.steering/);
  refused(broken((i) => { i.profile.steering = "40"; }), /subsidies: profile\.steering/);
  refused(broken((i) => { i.profile.roles = ["loslaten"]; }), /subsidies: profile\.roles .*faciliteren/);
  refused(broken((i) => { i.profile.roles = []; }), /subsidies: profile\.roles/);
  refused(broken((i) => { i.profile.legal_basis = "soms"; }), /subsidies: profile\.legal_basis .*wettelijk/);
  refused(broken((i) => { delete i.profile.stakeholders; }), /subsidies: profile\.stakeholders/);
  refused(broken((i) => { delete i.sections[0].title; }), /subsidies: sections\[0\]\.title/);
  refused(broken((i) => { delete i.sections[0].sections[0].title; }), /subsidies: sections\[0\]\.sections\[0\]\.title/);
  refused(broken((i) => { i.sections[0].pieces[1].type = "video"; }), /subsidies: sections\[0\]\.pieces\[1\]\.type .*text, list, table, image of note/);
  refused(broken((i) => { delete i.sections[0].pieces[3].file; }), /subsidies: sections\[0\]\.pieces\[3\]\.file/);
  refused(broken((i) => { i.sections[0].pieces[2].rows = [[1]]; }), /subsidies: sections\[0\]\.pieces\[2\]\.rows/);
});

test("an instrument without instrument_id stays without one, a given key is kept", () => {
  const input = subsidies();
  delete input.instrument_id;
  assert.equal("instrument_id" in checkInstrument(input), false);
  assert.equal("instrument_id" in checkInstrument({ ...input, instrument_id: " " }), false);
  assert.equal(checkInstrument({ ...subsidies(), instrument_id: " Eigen-Sleutel " }).instrument_id, "Eigen-Sleutel");

  // Without a key the message names the instrument by its name.
  refused(() => checkInstrument({ ...input, steering: 1, profile: { ...input.profile, steering: 101 } }), /Instrument Subsidies: profile\.steering/);
  refused(() => checkInstrument({ ...input, name: "?! –" }), /Instrument "\?! –" heeft geen instrument_id, en de naam heeft geen letters of cijfers/);
  refused(() => checkInstrument({ ...input, name: " " }), /Een instrument heeft geen naam/);
  refused(() => { const i = subsidies(); delete i.name; delete i.instrument_id; checkInstrument(i); }, /Een instrument heeft geen naam/);
});

test("names are compared without case, accents and extra spaces, and a name occurs once", () => {
  assert.equal(plain("  Financiële   PRIKKEL "), plain("financiele prikkel"));
  assert.notEqual(plain("Subsidie"), plain("Subsidies"));
  const named = (...names) => names.map((name) => ({ name }));
  checkUniqueNames(named("A", "B"));
  refused(() => checkUniqueNames(named("Coöperatie", "Leningen", " cooperatie ")), /Er staan twee instrumenten met de naam " cooperatie " in de instrumentenkoffer/);
});

test("a valid instrumentenkoffer file passes, and a file that breaks the format is refused with a clear message", () => {
  const other = { ...subsidies(), instrument_id: "leningen", name: "Leningen", sections: [] };
  assert.deepEqual(checkInstrumentenkoffer({ instruments: [subsidies(), other] }).instruments.map((i) => i.instrument_id), ["subsidies", "leningen"]);

  refused(() => checkInstrumentenkoffer({}), /geen lijst instruments/);
  refused(() => checkInstrumentenkoffer([subsidies()]), /geen lijst instruments/);
  refused(() => checkInstrumentenkoffer({ instruments: [subsidies(), { ...subsidies(), name: "Andere naam" }] }), /Instrument subsidies staat meer dan één keer/);
  // Two instruments with the same name are refused, also without keys.
  refused(() => checkInstrumentenkoffer({ instruments: [subsidies(), subsidies()] }), /Er staan twee instrumenten met de naam "Subsidies" in de instrumentenkoffer/);
  refused(() => checkInstrumentenkoffer({ instruments: [other, { ...other, instrument_id: "", name: " LENINGEN" }] }), /Er staan twee instrumenten met de naam "LENINGEN"/);
  // Instruments without a key do not count as the same key.
  const keyless = (name) => ({ ...other, instrument_id: undefined, name });
  assert.equal(checkInstrumentenkoffer({ instruments: [keyless("A"), keyless("B")] }).instruments.length, 2);
});
