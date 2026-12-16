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
  return { kind: "instrumenten", text: "Uitkomst.", data: { instrument_count: 55, answers, assumed_answers: assumedAnswers, weights: WEIGHTS, instruments } };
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

test("the card shows the first five instruments, and the rest behind Toon meer", () => {
  const names = ["Een", "Twee", "Drie", "Vier", "Vijf", "Zes", "Zeven"];
  const card = cardOf(names.map((name, i) => instrument(name, 90 - i)));

  const [shown, behindMore] = card.split('<details class="gc-bk-scores-more">');
  assert.equal(shown.match(/class="gc-bk-score"/g).length, 5);
  assert.equal(behindMore.match(/class="gc-bk-score"/g).length, 2);
  assert.ok(card.includes("Toon nog 2 instrumenten"));
});

test("the name of an instrument is shown as text, not as HTML", () => {
  const card = cardOf([instrument("<b>Subsidies</b>", 89)]);

  assert.ok(card.includes("&lt;b&gt;Subsidies&lt;/b&gt;"));
  assert.ok(!card.includes("<b>Subsidies</b>"));
});

test("below an instrument, each answer has its points and says in a tooltip how heavily it counts", () => {
  const card = cardOf([instrument("Subsidies", 89)]);

  // The answer that counts most comes first.
  assert.ok(card.indexOf("Sturing telt voor 30% mee in de score.") < card.indexOf("Rol telt voor 24% mee in de score."));
  assert.match(card, /data-tip="Rol telt voor 24% mee in de score\.">\s*<dt><span data-tip-at>Rol<\/span><\/dt>\s*<dd><progress[^>]* value="100"/);
});

test("an answer the model left empty has no points on the card", () => {
  const card = cardOf([instrument("Subsidies", 89)]);

  assert.ok(card.includes("Dit antwoord is niet ingevuld."));
  assert.match(card, /<dt><span data-tip-at>Wettelijke basis<\/span><span class="gc-bk-score-empty">niet ingevuld<\/span><\/dt>\s*<dd><span class="gc-bk-score-bar is-empty"/);
  // The 60 points the tool gave for the empty answers are not on the card.
  assert.ok(!card.includes('value="60"'));
});

test("the card lists the answers the scores are calculated with, written for reading", () => {
  const card = cardOf([instrument("Subsidies", 89)]);

  assert.ok(card.includes("<div><dt>Sturing</dt><dd>zeer actief</dd></div>"));
  assert.ok(card.includes("<div><dt>Reden voor overheidsinterventie</dt><dd>marktfalen, externe effecten</dd></div>"));
  assert.ok(card.includes('<div class="is-empty"><dt>Belanghebbenden</dt><dd>niet ingevuld</dd></div>'));
});

test("an answer the tool assumed is shown as not given, with the assumed answer and with its points", () => {
  const card = cardOf([instrument("Subsidies", 89)], { answers: { role: "stimuleren" }, assumedAnswers: { steering: "neutraal" } });

  assert.ok(card.includes('<div class="is-empty"><dt>Sturing</dt><dd>niet ingevuld, gerekend met neutraal</dd></div>'));
  assert.ok(card.includes("Er is gerekend met neutraal."));
  assert.match(card, /<dt><span data-tip-at>Sturing<\/span><span class="gc-bk-score-empty">niet ingevuld<\/span><\/dt>\s*<dd><progress[^>]* value="81"/);
});
