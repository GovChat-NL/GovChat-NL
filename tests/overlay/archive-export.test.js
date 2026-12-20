'use strict';
// "Bewaren voor het archief" boven een gesprek (docs/archief.md): alleen bij
// een bestaand gesprek, en de bestandsnaam uit het antwoord van de server.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../../overlay/src/shared/archive-export.js')).href);

test('de knop hoort alleen bij een geopend gesprek', async () => {
  const { conversationIdFromPath } = await load();
  assert.equal(conversationIdFromPath('/c/0f6c1f2e-1b2a-4c3d-9e8f-001122334455'), '0f6c1f2e-1b2a-4c3d-9e8f-001122334455');
  assert.equal(conversationIdFromPath('/c/new'), null);
  assert.equal(conversationIdFromPath('/c/'), null);
  assert.equal(conversationIdFromPath('/vertaler/'), null);
  assert.equal(conversationIdFromPath('/c/../../api'), null);
});

test('de bestandsnaam komt uit Content-Disposition, met voorkeur voor UTF-8', async () => {
  const { filenameFrom } = await load();
  assert.equal(filenameFrom(`attachment; filename="Overleg (archief).zip"; filename*=UTF-8''Overleg%20%C3%A9%C3%A9n%20(archief).zip`), 'Overleg één (archief).zip');
  assert.equal(filenameFrom('attachment; filename="Kort.zip"'), 'Kort.zip');
  assert.equal(filenameFrom(''), 'gesprek (archief).zip');
});

test('de chat en het Beleidskompas laden de knop', () => {
  const fs = require('node:fs');
  const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
  assert.match(read('overlay/src/overlay.js'), /initializeArchiveExport\(\);/);
  assert.match(read('overlay/src/apps/beleidskompas/page.js'), /downloadConversationArchive\(store\.state\.conversationId/);
  assert.match(read('overlay/src/apps/beleidskompas/index.html'), /id="gc-bk-archive"/);
  assert.match(read('overlay/src/apps/transcriptie/index.html'), /data-format="archief"/);
});
