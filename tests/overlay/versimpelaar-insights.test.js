'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let diffWords, diffStats, readability, locate, warningKind, partNumber, suggestTerms;
test.before(async () => ({ diffWords, diffStats, readability, locate, warningKind, partNumber, suggestTerms } = await import(pathToFileURL(path.resolve(__dirname, '../../overlay/src/apps/versimpelaar/insights.js')))));

test('diff reconstructs both texts and shows phrase-level edits per paragraph', () => {
  const a = 'Naar aanleiding van uw melding van 3 februari.\n\nDe omvang bedraagt 3 uur.';
  const b = 'U heeft op 3 februari een melding gedaan.\n\nU krijgt 3 uur hulp.';
  const segments = diffWords(a, b);
  assert.equal(segments.filter(s => s.type !== 'add').map(s => s.text).join(''), a);
  assert.equal(segments.filter(s => s.type !== 'del').map(s => s.text).join(''), b);
  // Kept paragraph break, no change crossing it.
  assert.ok(segments.some(s => s.type === 'same' && s.text.includes('\n\n')));
  const stats = diffStats(segments); assert.ok(stats.added > 0 && stats.removed > 0);
  assert.deepEqual(diffWords('Gelijk.', 'Gelijk.'), [{ type: 'same', text: 'Gelijk.' }]);
});
test('long documents stay fast', () => {
  const a = 'Dit is een lange zin met veel woorden erin. '.repeat(3000), b = 'Dit is een korte zin. '.repeat(3000);
  const start = Date.now(); diffWords(a, b); assert.ok(Date.now() - start < 3000);
});
test('readability is indicative and moves in the right direction', () => {
  const hard = readability('Teneinde uw aanvraag te kunnen beoordelen, verzoeken wij u om binnen veertien dagen na dagtekening van deze brief de ontbrekende offerte alsmede een kopie van het uittreksel toe te zenden.');
  const easy = readability('Wij hebben nog stukken nodig. Stuur ze binnen veertien dagen. Dan kunnen wij uw aanvraag bekijken.');
  assert.ok(easy.douma > hard.douma); assert.ok(easy.avgSentence < hard.avgSentence);
  assert.equal(easy.level, 'B1'); assert.equal(readability('   '), null);
});
test('quoted passages from warnings are found in the result; kinds and parts are recognised', () => {
  const text = 'U krijgt hulp.\nDan regelt u de hulp zelf met dat geld. Laat het weten.';
  const range = locate(text, "Toegevoegd: 'Dan regelt u de hulp zelf met dat geld.' Dat staat niet in de bron.");
  assert.equal(text.slice(range.start, range.end), 'Dan regelt u de hulp zelf met dat geld.');
  assert.equal(locate(text, 'Geen citaat hier.'), null);
  assert.equal(warningKind('Deel 2: Dit deel is niet vereenvoudigd en staat er nog in de oorspronkelijke vorm, omdat x.'), 'original');
  assert.equal(warningKind('Controleer dit zelf. De automatische controle twijfelt: x'), 'review');
  assert.equal(partNumber('Deel 3: x'), 3);
});
test('term suggestions find names and abbreviations, skip sentence starters and known terms', () => {
  const text = 'Geachte heer, mevrouw,\n\nDe Kamer van Koophandel stuurt een uittreksel. Het CAK stelt de eigen bijdrage vast op grond van de Wmo 2015. Gedeputeerde Staten van Limburg besluiten.';
  const terms = suggestTerms(text, ['Gedeputeerde Staten']);
  assert.ok(terms.includes('Kamer van Koophandel'));
  assert.ok(terms.includes('CAK'));
  assert.ok(terms.includes('Wmo 2015'));
  assert.ok(!terms.some(term => /Geachte|^De |^Het |Gedeputeerde/.test(term)));
  assert.ok(suggestTerms('x '.repeat(10), []).length === 0);
  assert.ok(suggestTerms(text, [], 2).length <= 2);
});
