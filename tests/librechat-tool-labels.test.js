const assert = require('node:assert/strict');
const test = require('node:test');

const { describeToolCall, createToolLabeler, withIntent } = require('../scripts/librechat-tool-labels');

test('TOPdesk-zoekactie krijgt een lopende en een afgeronde zin met de zoekvraag', () => {
  const args = { question: 'printer werkt niet' };
  assert.equal(describeToolCall('topdesk_knowledge_search_tool', args, 'running'), 'Zoeken in TOPdesk naar “printer werkt niet”');
  assert.equal(describeToolCall('topdesk_knowledge_search_tool', args, 'done'), 'Gezocht in TOPdesk naar “printer werkt niet”');
});

test('tools met een JSON-string als request krijgen een zin op basis van de actie', () => {
  const manual = { request: JSON.stringify({ action: 'search', query: 'document verwijderen' }) };
  assert.equal(describeToolCall('govchat_manual_tool', manual, 'running'), 'Zoeken in de handleiding naar “document verwijderen”');
  assert.equal(describeToolCall('govchat_manual_tool', { request: '{"action":"toc"}' }, 'done'), 'Inhoudsopgave van de handleiding bekeken');
  const library = { request: JSON.stringify({ action: 'read', document_id: 'x', version_id: 'y' }) };
  assert.equal(describeToolCall('govchat_document_library_tool', library, 'done'), 'Document uit de documentbibliotheek gelezen');
  const word = { request: JSON.stringify({ action: 'create', title: 'Notitie verkeersveiligheid' }) };
  assert.equal(describeToolCall('govchat_word_document_tool', word, 'running'), 'Word-document maken: “Notitie verkeersveiligheid”');
  assert.equal(describeToolCall('govchat_word_document_tool', { request: '{"action":"templates"}' }, 'done'), 'Sjablonen voor Word-documenten opgezocht');
  assert.equal(describeToolCall('govchat_nos_news_tool', { request: '{"action":"news","query":"stikstof"}' }, 'done'), 'Nieuws opgehaald bij de NOS over “stikstof”');
  assert.equal(describeToolCall('govchat_calculator_tool', { input: '12 * 7' }, 'done'), 'Berekend: 12 * 7');
  assert.equal(describeToolCall('govchat_wetten_tool', { request: '{"action":"article","law":"Woo","article":"5.1"}' }, 'running'), 'Wettekst opzoeken');
  assert.equal(describeToolCall('govchat_wetten_tool', {}, 'done'), 'Wettekst opgezocht');
  assert.equal(describeToolCall('govchat_lokale_regelgeving_tool', { request: '{"action":"zoeken","titel":"subsidieverordening"}' }, 'running'), 'Lokale regelgeving zoeken');
  assert.equal(describeToolCall('govchat_lokale_regelgeving_tool', { request: '{"action":"artikel","regeling":"CVDR687720","artikel":"18"}' }, 'done'), 'Lokale regeling gelezen');
  assert.equal(describeToolCall('govchat_cbs_statline_tool', { request: '{"action":"zoeken","vraag":"inwoners per gemeente"}' }, 'running'), 'Zoeken in CBS StatLine naar “inwoners per gemeente”');
  assert.equal(describeToolCall('govchat_cbs_statline_tool', { request: '{"action":"cijfers","tabel_id":"03759ned"}' }, 'done'), 'Cijfers opgehaald bij CBS StatLine');
  assert.equal(describeToolCall('govchat_cbs_statline_tool', { request: '{"action":"codes"}' }, 'running'), 'Tabel bekijken in CBS StatLine');
  assert.equal(describeToolCall('govchat_bekendmakingen_tool', { request: '{"action":"zoeken","organisatie":"Voorbeeldstad"}' }, 'running'), 'Officiële bekendmakingen doorzoeken');
  assert.equal(describeToolCall('govchat_bekendmakingen_tool', { request: '{"action":"tellen"}' }, 'done'), 'Officiële bekendmakingen geteld');
  assert.equal(describeToolCall('govchat_bekendmakingen_tool', { request: '{"action":"lezen","id":"gmb-2026-1"}' }, 'done'), 'Officiële bekendmaking gelezen');
  assert.equal(describeToolCall('govchat_rechtspraak_tool', { request: '{"action":"zoeken","zoekterm":"Woo"}' }, 'running'), 'Uitspraken zoeken bij de Rechtspraak');
  assert.equal(describeToolCall('govchat_rechtspraak_tool', { request: '{"action":"uitspraak","ecli":"ECLI:NL:RVS:2026:1"}' }, 'done'), 'Uitspraak gelezen bij de Rechtspraak');
  assert.equal(describeToolCall('govchat_kvk_tool', { request: '{"action":"bedrijf","kvk_nummer":"12345678"}' }, 'done'), 'Bedrijf opgezocht in het Handelsregister');
  assert.equal(describeToolCall('govchat_ruimtelijke_plannen_tool', { request: '{"action":"locatie"}' }, 'running'), 'Bestemmingsplan opzoeken');
  assert.equal(describeToolCall('govchat_knmi_tool', { request: '{"action":"metingen"}' }, 'done'), 'Weergegevens opgehaald bij het KNMI');
  assert.equal(describeToolCall('govchat_erfgoed_tool', {}, 'done'), 'Monumenten opgezocht');
  assert.equal(describeToolCall('govchat_ted_tool', { request: '{"action":"zoeken","zoekterm":"laadpalen"}' }, 'running'), 'Zoeken in Europese aanbestedingen naar “laadpalen”');
  assert.equal(describeToolCall('govchat_bekendmakingen_tool', {}, 'done'), 'Officiële bekendmakingen doorzocht');
  assert.equal(describeToolCall('govchat_overheidsorganisaties_tool', { request: '{"action":"search","query":"RDW"}' }, 'running'), 'Zoeken in het Register van Overheidsorganisaties naar “RDW”');
  assert.equal(describeToolCall('govchat_overheidsorganisaties_tool', { request: '{"type":"waterschap","provincie":"Limburg"}' }, 'done'), 'Gezocht in het Register van Overheidsorganisaties');
  assert.equal(describeToolCall('govchat_algoritmeregister_tool', { request: '{"action":"search","query":"subsidie"}' }, 'done'), 'Gezocht in het Algoritmeregister naar “subsidie”');
  assert.equal(describeToolCall('govchat_algoritmeregister_tool', { request: '{"action":"details","id":"88145932"}' }, 'running'), 'Registratie lezen in het Algoritmeregister');
  // Het kenteken komt niet in de statusregel.
  assert.equal(describeToolCall('govchat_rdw_tool', { request: '{"action":"kenteken","kenteken":"QQ-555-Q"}' }, 'done'), 'Voertuiggegevens opgezocht bij de RDW');
});

test('ontbrekende, ongeldige of onbekende invoer geeft nooit een technische naam', () => {
  assert.equal(describeToolCall('topdesk_knowledge_search_tool', {}, 'running'), 'Zoeken in TOPdesk');
  assert.equal(describeToolCall('govchat_manual_tool', { request: '{niet geldig' }, 'running'), 'Inhoudsopgave van de handleiding bekijken');
  assert.equal(describeToolCall('govchat_voorbeeld_tool', { request: '{}' }, 'running'), 'Hulpmiddel gebruiken');
  assert.equal(describeToolCall('govchat_voorbeeld_tool', {}, 'done'), 'Hulpmiddel gebruikt');
  assert.equal(describeToolCall('constructor', {}, 'done'), 'Hulpmiddel gebruikt');
});

test('modeltekst wordt één regel, zonder controletekens, en ingekort', () => {
  const label = describeToolCall('topdesk_knowledge_search_tool', { question: `regel een\n\u0007regel twee ${'x'.repeat(200)}` });
  assert.doesNotMatch(label, /[\n\u0007]/);
  assert.ok(label.length < 110, label);
  assert.match(label, /…”$/);
});

test('intent komt vooraan en behoudt het type van de argumenten', () => {
  assert.deepEqual(Object.keys(withIntent({ question: 'a', intent: 'oud' }, 'Nieuw')), ['intent', 'question']);
  assert.equal(withIntent('{"question":"a"}', 'Nieuw'), '{"intent":"Nieuw","question":"a"}');
  assert.equal(withIntent('{"question":"a', 'Nieuw'), '{"question":"a', 'een onvolledig fragment blijft ongemoeid');
  assert.deepEqual(withIntent(undefined, 'Nieuw'), { intent: 'Nieuw' });
});

test('labeler zet de lopende zin bij de start en de voltooide zin bij de afronding', () => {
  const label = createToolLabeler();
  const call = { id: 'call-1', name: 'topdesk_knowledge_search_tool', args: { question: 'wachtwoord' } };
  const started = label('on_run_step', { id: 'step-1', stepDetails: { type: 'tool_calls', tool_calls: [call] } });
  assert.deepEqual(started.stepDetails.tool_calls[0].args, { intent: 'Zoeken in TOPdesk naar “wachtwoord”', govchat_tool: 'topdesk_knowledge_search_tool', question: 'wachtwoord' });
  assert.equal(started.stepDetails.tool_calls[0].name, 'Zoeken in TOPdesk naar “wachtwoord”', 'de groepskop toont geen technische naam');
  assert.equal(started.stepDetails.tool_calls[0].id, 'call-1');
  assert.deepEqual(call.args, { question: 'wachtwoord' }, 'het origineel wordt niet aangepast');

  // Afronding zonder naam en argumenten: de labeler onthoudt ze van de start.
  const done = label('on_run_step_completed', { result: { id: 'step-1', tool_call: { id: 'call-1', output: 'resultaat' } } });
  assert.equal(done.result.tool_call.args.intent, 'Gezocht in TOPdesk naar “wachtwoord”');
  assert.equal(done.result.tool_call.name, 'Gezocht in TOPdesk naar “wachtwoord”');
  assert.equal(done.result.tool_call.args.govchat_tool, 'topdesk_knowledge_search_tool', 'de technische naam blijft bewaard');
  assert.equal(done.result.tool_call.output, 'resultaat');
});

test('een mislukte aanroep houdt de lopende vorm, zodat LibreChat "Mislukt: …" toont', () => {
  const label = createToolLabeler();
  const call = { id: 'call-2', name: 'openbesluitvorming_search_tool', args: { query: 'Chemelot' } };
  label('on_run_step', { stepDetails: { type: 'tool_calls', tool_calls: [call] } });
  const failed = label('on_run_step_completed', { result: { tool_call: { ...call, output: 'Error: tool call failed: upstream_timeout' } } });
  assert.equal(failed.result.tool_call.args.intent, 'Zoeken in OpenBesluitvorming naar “Chemelot”');
  assert.equal(failed.result.tool_call.name, 'Zoeken in OpenBesluitvorming naar “Chemelot”');
  label('on_run_step', { stepDetails: { type: 'tool_calls', tool_calls: [{ ...call, id: 'call-3' }] } });
  const processing = label('on_run_step_completed', { result: { tool_call: { ...call, id: 'call-3', output: 'Error processing tool openbesluitvorming_search_tool' } } });
  assert.match(processing.result.tool_call.name, /^Zoeken/);
});

test('andere gebeurtenissen en berichtstappen blijven ongewijzigd', () => {
  const label = createToolLabeler();
  const message = { id: 'm', stepDetails: { type: 'message_creation' } };
  assert.equal(label('on_run_step', message), message);
  const delta = { id: 'd', delta: { tool_calls: [{ args: '{"q' }] } };
  assert.equal(label('on_run_step_delta', delta), delta);
  assert.equal(label('on_run_step_completed', null), null);
});
