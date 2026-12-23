// Unit tests for format/instrument-scores.js. Run with `node --test` in this
// folder (or `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { instrumentScoresHTML, readInstrumentScores } from "../format/instrument-scores.js";

const WEIGHTS = { steering: 30, role: 24, intervention_reasons: 22, legal_basis: 14, stakeholders: 10 };

// Three of the five answers were given. The legal basis and the
// stakeholders were not.
const ANSWERS = { steering: "zeer_actief", role: "stimuleren", intervention_reasons: ["marktfalen", "externe_effecten"], stakeholders: [] };

/** An instrument as the tool returns it. Every instrument in these tests
 *  has the same points per answer. */
function instrument(name, score) {
  return { instrument: name, score, points: { steering: 81, role: 100, intervention_reasons: 85, legal_basis: 60, stakeholders: 60 } };
}

/** The message of the chat that holds the scores of `instruments`.
 *  `answers` and `assumedAnswers` are what the tool returned about the
 *  answers. */
function scoresMessage(instruments, { answers = ANSWERS, assumedAnswers = {} } = {}) {
  return { kind: "instrumenten", text: "Uitkomst.", data: { answers, assumed_answers: assumedAnswers, weights: WEIGHTS, instruments } };
}

/** The card for `instruments`. */
function cardOf(instruments, aboutAnswers) {
  return instrumentScoresHTML(readInstrumentScores(scoresMessage(instruments, aboutAnswers)));
}

test("a message gives scores only when it is of the kind instrumenten and holds instruments", () => {
  const scores = readInstrumentScores(scoresMessage([instrument("Subsidies", 89)]));
  assert.deepEqual(scores.instruments.map((i) => i.instrument), ["Subsidies"]);

  assert.equal(readInstrumentScores({ kind: null, text: "Een antwoord.", data: null }), null);
  assert.equal(readInstrumentScores({ kind: "instrumenten", text: "Uitkomst.", data: null }), null);
  assert.equal(readInstrumentScores(scoresMessage([])), null);
});

test("the card shows the first five instruments, and a button that shows the next ones", () => {
  const cardWith = (count) => cardOf(Array.from({ length: count }, (_, i) => instrument(`Instrument ${i + 1}`, 90 - i)));

  const card = cardWith(12);
  assert.equal(card.match(/<li>/g).length, 5);
  assert.equal(card.match(/<li hidden>/g).length, 7);
  assert.ok(card.includes("Toon nog 5 instrumenten"));

  assert.ok(cardWith(6).includes("Toon nog 1 instrument<"));
  assert.ok(!cardWith(5).includes("Toon nog"));

  // A card that shows more instruments than at first can go back to the first ones.
  const twelve = readInstrumentScores(scoresMessage(Array.from({ length: 12 }, (_, i) => instrument(`Instrument ${i + 1}`, 90 - i))));
  const tenShown = instrumentScoresHTML(twelve, 10);
  assert.equal(tenShown.match(/<li>/g).length, 10);
  assert.ok(tenShown.includes("Toon nog 2 instrumenten"));
  assert.ok(tenShown.includes('data-show-instruments="fewer">Inklappen'));
  assert.ok(card.includes('data-show-instruments="fewer" hidden>Inklappen'));
});

test("instruments with the same name get their category behind the name", () => {
  const card = cardOf([
    { ...instrument("Projectbesluit", 70), category: "Omgevingswet" },
    { ...instrument("Projectbesluit", 64), category: "Grond & Vastgoed" },
    { ...instrument("Subsidies", 60), category: "Financieel" },
  ]);

  assert.ok(card.includes(">Projectbesluit (Omgevingswet)<"));
  assert.ok(card.includes(">Projectbesluit (Grond &amp; Vastgoed)<"));
  assert.ok(card.includes(">Subsidies<"));
});

test("the card shows what the tool says about itself above the answers, when the message holds an explanation", () => {
  const message = scoresMessage([instrument("Subsidies", 89)]);
  message.data.explanation = { title: "Instrumentenkiezer", paragraphs: ["Eerste alinea.", "Tweede <b>alinea</b>."] };
  const card = instrumentScoresHTML(readInstrumentScores(message));

  assert.ok(card.indexOf("Instrumentenkiezer") < card.indexOf("Gerekend met"));
  assert.ok(card.includes('<p class="gc-bk-scores-note">Eerste alinea.</p>'));
  assert.ok(card.includes("Tweede &lt;b&gt;alinea&lt;/b&gt;."));

  // Scores that were stored without an explanation start with the answers.
  assert.ok(!cardOf([instrument("Subsidies", 89)]).includes("Instrumentenkiezer"));
});

test("the name of an instrument is shown as text, not as HTML", () => {
  const card = cardOf([instrument("<b>Subsidies</b>", 89)]);

  assert.ok(card.includes("&lt;b&gt;Subsidies&lt;/b&gt;"));
  assert.ok(!card.includes("<b>Subsidies</b>"));
});

test("an opened instrument shows its name as a button to its description, only when it has one and carries its id", () => {
  const card = cardOf([
    { ...instrument("Subsidies", 89), id: 12, has_description: true },
    { ...instrument("Heffingen", 80), id: 13, has_description: false },
    { ...instrument("Convenant", 70), has_description: true },
  ]);

  assert.match(card, /<button type="button" class="gc-bk-score-describe" data-open-instrument="12">Subsidies<\/button>\s*<dl class="gc-bk-score-points">/);
  assert.equal(card.match(/data-open-instrument/g).length, 1);
});

test("an instrument stored before it had an id and a description shows no button", () => {
  const card = cardOf([instrument("Subsidies", 89)]);

  assert.ok(!card.includes("data-open-instrument"));
  assert.match(card, /<\/summary>\s*<dl class="gc-bk-score-points">/);
});

test("below an instrument, each answer has its points and says in a tooltip how heavily it counts", () => {
  const card = cardOf([instrument("Subsidies", 89)]);

  // The answer that counts most comes first.
  assert.ok(card.indexOf("Sturing telt voor 30% mee in de score.") < card.indexOf("Rol telt voor 24% mee in de score."));
  assert.match(card, /data-tip="Rol telt voor 24% mee in de score\.">\s*<dt>Rol<\/dt>\s*<dd><progress[^>]* value="100"/);
});

test("an answer the model left empty has no points on the card", () => {
  const card = cardOf([instrument("Subsidies", 89)]);

  assert.ok(card.includes("Dit antwoord is niet ingevuld."));
  assert.match(card, /<dt>Wettelijke basis<span class="gc-bk-score-empty">niet ingevuld<\/span><\/dt>\s*<dd><span class="gc-bk-score-bar is-empty"/);
  // The 60 points the tool gave for the empty answers are not on the card.
  assert.ok(!card.includes('value="60"'));
});

test("the card lists the answers the scores are calculated with, written for reading", () => {
  const card = cardOf([instrument("Subsidies", 89)]);

  assert.ok(card.includes("<div><dt>Sturing</dt><dd>zeer actief</dd></div>"));
  assert.ok(card.includes("<div><dt>Reden voor overheidsinterventie</dt><dd>marktfalen, externe effecten</dd></div>"));
  assert.ok(card.includes('<div class="is-empty"><dt>Belanghebbenden</dt><dd>niet ingevuld</dd></div>'));
  // The answers come before the instruments they give the scores of.
  assert.ok(card.indexOf("Gerekend met") < card.indexOf("Uitkomst van de berekening"));
});

test("an answer the tool assumed is shown as not given, with the assumed answer and with its points", () => {
  const card = cardOf([instrument("Subsidies", 89)], { answers: { role: "stimuleren" }, assumedAnswers: { steering: "neutraal" } });

  assert.ok(card.includes('<div class="is-empty"><dt>Sturing</dt><dd>niet ingevuld, gerekend met neutraal</dd></div>'));
  assert.ok(card.includes("Er is gerekend met neutraal."));
  assert.match(card, /<dt>Sturing<span class="gc-bk-score-empty">niet ingevuld<\/span><\/dt>\s*<dd><progress[^>]* value="81"/);
});
