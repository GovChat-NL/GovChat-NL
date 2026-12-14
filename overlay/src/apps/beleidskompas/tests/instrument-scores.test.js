// Unit tests for format/instrument-scores.js. Run with `node --test` in this
// folder (or `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { instrumentScoresHTML, readInstrumentScores } from "../format/instrument-scores.js";

const instrument = (name, score) => ({ instrument: name, score, points: { intervention_reasons: 60, role: 100, steering: 81, legal_basis: 60, stakeholders: 60 } });
const weights = { steering: 30, role: 24, intervention_reasons: 22, legal_basis: 14, stakeholders: 10 };
const message = (instruments) => ({ kind: "instrumenten", text: "Uitkomst.", data: { input: { rol: "stimuleren", sturing: "zeer_actief" }, output: { instrument_count: 55, weights, instruments } } });

test("only a message of the kind instrumenten that holds instruments gives scores", () => {
  assert.deepEqual(readInstrumentScores(message([instrument("Subsidies", 89)])).instruments.map((i) => i.instrument), ["Subsidies"]);
  assert.equal(readInstrumentScores({ kind: null, text: "Een antwoord.", data: null }), null);
  assert.equal(readInstrumentScores({ kind: "instrumenten", text: "Uitkomst.", data: null }), null);
  assert.equal(readInstrumentScores(message([])), null);
});

test("the card shows five instruments, the rest behind Toon meer, and the answers that were used", () => {
  const names = ["Een", "Twee", "Drie", "Vier", "Vijf", "Zes", "<b>Zeven</b>"];
  const html = instrumentScoresHTML(readInstrumentScores(message(names.map((name, i) => instrument(name, 90 - i)))));

  const [shown, behindMore] = html.split('<details class="gc-bk-scores-more">');
  assert.equal(shown.match(/class="gc-bk-score"/g).length, 5);
  assert.equal(behindMore.match(/class="gc-bk-score"/g).length, 2);
  assert.ok(html.includes("Toon nog 2 instrumenten"));
  // A name is text, not HTML.
  assert.ok(html.includes("&lt;b&gt;Zeven&lt;/b&gt;") && !html.includes("<b>Zeven</b>"));
  // How well an instrument fits an answer, with how heavily the answer counts, the heaviest first.
  assert.ok(html.indexOf("telt voor 30% mee") < html.indexOf("telt voor 24% mee"));
  assert.ok(html.includes('<dt>Rol<span class="gc-bk-score-weight">telt voor 24% mee</span></dt><dd>100</dd>'));
  // An answer the model left empty has points, but the card does not show them.
  assert.ok(html.includes('<dt>Belanghebbenden<span class="gc-bk-score-weight">telt voor 10% mee</span></dt><dd>niet ingevuld</dd>'));
  // The answers the model passed.
  assert.ok(html.includes("<dt>Sturing</dt><dd>zeer actief</dd>") && html.includes("<dt>Belanghebbenden</dt><dd>niet ingevuld</dd>"));
});
