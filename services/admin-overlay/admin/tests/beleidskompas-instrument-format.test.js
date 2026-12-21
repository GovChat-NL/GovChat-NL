"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { HttpError } = require("../lib/beleidskompas/shared/errors");
const { checkInstrument, checkLibrary } = require("../lib/beleidskompas/instruments/instrument-format");

/** An instrument in the library format, with a description that uses every kind of piece. */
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
  refused(broken((i) => { delete i.instrument_id; }), /\("Subsidies"\) heeft geen instrument_id/);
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

test("a valid library passes, and a library that breaks the format is refused with a clear message", () => {
  const other = { ...subsidies(), instrument_id: "leningen", name: "Leningen", sections: [] };
  assert.deepEqual(checkLibrary({ instruments: [subsidies(), other] }).instruments.map((i) => i.instrument_id), ["subsidies", "leningen"]);

  refused(() => checkLibrary({}), /geen lijst instruments/);
  refused(() => checkLibrary([subsidies()]), /geen lijst instruments/);
  refused(() => checkLibrary({ instruments: [subsidies(), subsidies()] }), /Instrument subsidies staat meer dan één keer/);
  refused(() => checkLibrary({ instruments: [{ ...other, instrument_id: "" }] }), /\("Leningen"\) heeft geen instrument_id/);
});
