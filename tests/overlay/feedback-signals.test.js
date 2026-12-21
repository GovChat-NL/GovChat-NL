'use strict';
// Herkenning van een antwoord dat niet goed ging (#442): wel en geen signaal, en wat
// er na een klik naar LibreChat gaat. Draait de echte module zonder browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../overlay/src/shared/feedback-signals.js'), 'utf8').replace(/^export /gm, '');
const context = vm.createContext({ Object, Set, Number, String, Array, JSON });
vm.runInContext(`${source}\nthis.api = { detectSignal, classifyFollowUp, admitsNotKnowing, similarity, messageText, validSettings, mayShow, feedbackBody, SUGGESTIONS };`, context);
const api = context.api;
const plain = value => JSON.parse(JSON.stringify(value));

let next = 0;
const user = text => ({ messageId: `u${++next}`, isCreatedByUser: true, text });
const bot = (text, extra = {}) => ({ messageId: `a${++next}`, isCreatedByUser: false, text, ...extra });

test('a correction, a repeated question or frustration points at the answer before it', () => {
  const answer = bot('De parkeervergunning kost 120 euro per jaar.');
  const found = api.detectSignal([user('Hoe vraag ik een omgevingsvergunning aan voor een dakkapel?'), answer, user('Nee, ik bedoelde de vergunning voor een dakkapel, niet parkeren.')]);
  assert.equal(found.messageId, answer.messageId);
  assert.equal(found.kind, 'correction');
  assert.equal(found.tag, 'not_matched');

  for (const [followUp, kind] of [
    ['Dat bedoel ik niet.', 'correction'],
    ['Je begrijpt mijn vraag niet', 'correction'],
    ['dat klopt niet, het is 2026', 'correction'],
    ['Lees mijn vraag nog eens', 'correction'],
    ["That's not what I meant", 'correction'],
    ['Nogmaals: hoe vraag ik een omgevingsvergunning aan?', 'repeat'],
    ['Hoe vraag ik dan een omgevingsvergunning voor een dakkapel aan?', 'repeat'],
    ['Waardeloos antwoord', 'frustration'],
    ['Nog steeds niet wat ik zoek', 'frustration'],
    ['???', 'frustration'],
  ]) assert.equal(api.classifyFollowUp(followUp, 'Hoe vraag ik een omgevingsvergunning aan voor een dakkapel?', 'Een antwoord.'), kind, followUp);
});

test('ordinary follow-ups give no signal', () => {
  for (const followUp of [
    'Bedankt, dat is duidelijk!',
    'En wat kost dat ongeveer?',
    'Kun je het korter maken?',
    'Ik bedoel graag nog iets toe te voegen over de termijn.'.replace('Ik bedoel', 'Ik wil'),
    'Wat is het verschil met een melding?',
    'Maak er een tabel van',
  ]) assert.equal(api.classifyFollowUp(followUp, 'Hoe vraag ik een omgevingsvergunning aan voor een dakkapel?', 'Een antwoord.'), null, followUp);
});

test('a plain "nee" answers a question of the assistant and is no correction', () => {
  assert.equal(api.classifyFollowUp('Nee, dank je.', 'Wat is de termijn?', 'De termijn is acht weken. Wil je ook weten hoe je bezwaar maakt?'), null);
  assert.equal(api.classifyFollowUp('Nee, de termijn voor beroep.', 'Wat is de termijn?', 'De termijn is acht weken.'), 'correction');
});

test('an answer that admits it does not know gets a suggestion of its own', () => {
  const answer = bot('Helaas, ik kan daar geen informatie over vinden in de documentenbibliotheek.');
  const found = api.detectSignal([user('Wat staat er in het beleid over e-bikes?'), answer]);
  assert.equal(found.messageId, answer.messageId);
  assert.equal(found.kind, 'uncertain');
  assert.equal(api.detectSignal([user('Wat staat er in het beleid over e-bikes?'), bot('Je kunt een e-bike via de fietsregeling aanschaffen.')]), null);
});

test('rated, failed and unfinished answers are skipped', () => {
  const question = user('Hoe vraag ik een omgevingsvergunning aan?');
  assert.equal(api.detectSignal([question, bot('Iets anders.', { feedback: { rating: 'thumbsDown' } }), user('Dat bedoel ik niet')]), null);
  assert.equal(api.detectSignal([question, bot('Er ging iets mis.', { error: true }), user('Dat bedoel ik niet')]), null);
  assert.equal(api.detectSignal([]), null);
  assert.equal(api.detectSignal(null), null);
});

test('agent answers keep their text in content parts', () => {
  assert.equal(api.messageText({ text: '', content: [{ type: 'tool_call' }, { type: 'text', text: 'Ik weet het niet.' }] }), 'Ik weet het niet.');
  assert.equal(api.messageText({ content: [{ type: 'text', text: { value: 'deel' } }] }), 'deel');
});

test('the suggested text never contains text from the conversation', () => {
  const secret = 'Jansen woont op de Dorpsstraat 12';
  const found = api.detectSignal([user(`Wat weet je over ${secret}?`), bot('Iets anders.'), user(`Nee, ik bedoelde ${secret}`)]);
  assert.ok(found);
  assert.ok(!found.text.includes('Jansen'));
  assert.ok(Object.values(api.SUGGESTIONS).every(item => item.text.length < 200));
});

test('settings from the published file and how often a card may show', () => {
  assert.deepEqual(plain(api.validSettings({ version: 1, enabled: true, maxPerConversation: 2 })), { enabled: true, maxPerConversation: 2 });
  assert.deepEqual(plain(api.validSettings({ version: 1, enabled: true, maxPerConversation: 99 })), { enabled: true, maxPerConversation: 1 });
  assert.equal(api.validSettings({ version: 2, enabled: true }).enabled, false);
  assert.equal(api.validSettings(null).enabled, false);
  assert.equal(api.mayShow({}, 'c1', 'a1', 1), true);
  assert.equal(api.mayShow({ c1: { shown: 1, messages: ['a1'] } }, 'c1', 'a2', 1), false, 'at most one per conversation');
  assert.equal(api.mayShow({ c1: { shown: 1, messages: ['a1'] } }, 'c1', 'a2', 2), true);
  assert.equal(api.mayShow({ c1: { shown: 1, messages: ['a1'] } }, 'c1', 'a1', 2), false, 'never twice for the same answer');
  assert.equal(api.mayShow({ c1: { shown: 0, dismissed: true } }, 'c1', 'a2', 5), false, 'not again after dismissing');
});

test('what is sent after a click matches the feedback schema of LibreChat', () => {
  assert.deepEqual(plain(api.feedbackBody('not_matched', '  Begreep me niet.  ')), { feedback: { rating: 'thumbsDown', tag: 'not_matched', text: 'Begreep me niet.' } });
  assert.deepEqual(plain(api.feedbackBody('iets', '')), { feedback: { rating: 'thumbsDown', tag: 'other' } });
  assert.equal(api.feedbackBody('other', 'x'.repeat(5000)).feedback.text.length, 1024);
});

test('a polite "nee, dank je" closes the conversation and is no correction', () => {
  for (const reply of ["Nee, dank je.", "Nee hoor, dat is alles", "Nee bedankt!", "Nee, dat hoeft niet"]) {
    assert.equal(api.classifyFollowUp(reply, "Wat is de termijn voor bezwaar?", "De termijn is zes weken."), null, reply);
  }
  assert.equal(api.classifyFollowUp("Nee, ik zocht de termijn voor beroep", "Wat is de termijn?", "De termijn is zes weken."), "correction");
});

test('a question followed by a short closing sentence still counts as a question of the assistant', () => {
  assert.equal(api.classifyFollowUp("Nee", "Maak een samenvatting", "Hier is de samenvatting. Wil je dat ik hem korter maak? Laat het maar weten."), null);
});
