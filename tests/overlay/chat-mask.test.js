'use strict';
// Persoonsgegevens verbergen in de chat: de regels zonder browser. Alle namen,
// adressen en nummers zijn verzonnen; het rekeningnummer is het bekende
// voorbeeldnummer en het BSN een testnummer dat alleen de elfproef haalt.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const load = () => import(pathToFileURL(path.join(root, 'overlay/src/shared/chat-mask-core.js')).href);

test('the safety net finds fixed forms and a name after a form of address', async () => {
  const core = await load();
  const text = 'Mail mevrouw P. de Vries op p.devries@example.com of bel 06-12345678. IBAN NL91 ABNA 0417 1643 00, BSN 111222333, postcode 1234 AB.';
  const found = core.chooseHits(text, core.localHits(text)).map(hit => [hit.kind, text.slice(hit.start, hit.end)]);
  assert.deepEqual(found, [
    ['naam', 'P. de Vries'], ['email', 'p.devries@example.com'], ['telefoon', '06-12345678'],
    ['iban', 'NL91 ABNA 0417 1643 00'], ['bsn', '111222333'], ['adres', '1234 AB'],
  ]);
  assert.equal(core.localHits('Het BSN is 123456789.').length, 0, 'a number that fails the eleven test is no BSN');
  assert.equal(core.localHits('Rekening NL91ABNA0417164301').length, 0, 'a wrong check digit is no account number');
  assert.equal(core.localHits('De begroting 2027 telt 1234 regels.').length, 0);
});

test('mask and unmask: same value, same placeholder; the model may write it a little differently', async () => {
  const core = await load();
  const masker = core.createMasker();
  const first = masker.mask('Schrijf een brief aan Jan Jansen (jan@example.com).', [{ start: 22, end: 32, kind: 'naam' }, { start: 34, end: 49, kind: 'email' }]);
  assert.equal(first.text, 'Schrijf een brief aan [PERSOON_1] ([EMAIL_1]).');
  assert.deepEqual(first.replaced.map(item => item.placeholder), ['[PERSOON_1]', '[EMAIL_1]']);
  const second = masker.mask('En nog een aan jan  jansen en Piet Bakker.', [{ start: 15, end: 26, kind: 'naam' }, { start: 30, end: 41, kind: 'naam' }]);
  assert.equal(second.text, 'En nog een aan [PERSOON_1] en [PERSOON_2].');
  assert.equal(masker.unmask('Beste [PERSOON_1], ik mail u op [EMAIL_1].'), 'Beste Jan Jansen, ik mail u op jan@example.com.');
  assert.equal(masker.unmask('Beste [persoon 1] en PERSOON_2,'), 'Beste Jan Jansen en Piet Bakker,');
  assert.equal(masker.unmask('Onbekend: [PERSOON_9] en [STAP_1].'), 'Onbekend: [PERSOON_9] en [STAP_1].');
  assert.equal(masker.unmask('persoon_1 blijft gewoon tekst'), 'persoon_1 blijft gewoon tekst');
});

test('a placeholder already in the text is never masked again', async () => {
  const core = await load();
  const masker = core.createMasker();
  const text = 'Bewerkt: [PERSOON_1] woont in 1234 AB.';
  assert.equal(masker.mask(text, [{ start: 9, end: 20, kind: 'naam' }, ...core.localHits(text)]).text, 'Bewerkt: [PERSOON_1] woont in [ADRES_1].');
});

test('overlapping hits: the longest wins, edges are trimmed, unknown kinds are ignored', async () => {
  const core = await load();
  const text = 'Gesprek met Anna de Wit, adviseur.';
  const hits = core.chooseHits(text, [{ start: 12, end: 16, kind: 'naam' }, { start: 11, end: 24, kind: 'naam' }, { start: 0, end: 7, kind: 'bijzonder' }, { start: 30, end: 99, kind: 'naam' }]);
  assert.deepEqual(hits, [{ start: 12, end: 23, kind: 'naam' }]);
});

test('only requests that send a new message are masked, and only their text', async () => {
  const core = await load();
  assert.equal(core.isChatSend('POST', '/api/agents/chat/govchat-orchestrator'), true);
  assert.equal(core.isChatSend('POST', '/api/agents/chat'), true);
  assert.equal(core.isChatSend('POST', '/api/agents/chat/abort'), false);
  assert.equal(core.isChatSend('GET', '/api/agents/chat/stream/abc'), false);
  assert.equal(core.isChatSend('POST', '/api/convos/update'), false);
  const body = JSON.stringify({ text: 'Bel 06-12345678', conversationId: 'c1', files: [{ file_id: 'f' }] });
  const masker = core.createMasker();
  const { body: next, report } = await core.maskBody(body, async text => ({ ...masker.mask(text, core.localHits(text)), complete: true }));
  assert.deepEqual(JSON.parse(next), { text: 'Bel [TELEFOON_1]', conversationId: 'c1', files: [{ file_id: 'f' }] });
  assert.equal(report.files, 1);
  assert.equal(core.describeCounts(report.replaced), '1 telefoonnummer');
  assert.equal(core.describeCounts([{ kind: 'naam' }, { kind: 'naam' }, { kind: 'email' }, { kind: 'bsn' }]), '2 namen, 1 e-mailadres en 1 BSN');
  for (const other of ['{"abortKey":"x"}', 'geen json', '{"text":"  "}']) assert.equal((await core.maskBody(other, () => { throw new Error('niet aanroepen'); })).body, other);
});

test('the chat loads the module outside the app pages and the setting is published', () => {
  const overlay = read('overlay/src/overlay.js');
  assert.match(overlay, /import \{ initializeChatMask \} from "\.\/shared\/chat-mask\.js\?v=/);
  assert.match(overlay, /if \(!launcherMount\) initializeChatMask\(\);/);
  const routes = read('services/admin-overlay/admin/lib/anonimiseren-routes.js');
  assert.match(routes, /app\.use\('\/api\/chat-mask', router\)/);
  assert.match(read('services/admin-overlay/admin/server.js'), /publishChatMask\(\);/);
  const module = read('overlay/src/shared/chat-mask.js');
  assert.doesNotMatch(module, /localStorage\.setItem\([^)]*(masker|value|placeholder)/i, 'the mapping is never stored');
  assert.doesNotMatch(module, /sessionStorage/, 'the mapping is never stored');
});
