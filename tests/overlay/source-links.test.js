'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('overlay/src/shared/source-links.js').replace(/^import .*;\s*$/gm, '').replace(/^export /gm, '');
const context = vm.createContext({ URLSearchParams });
vm.runInContext(source, context);
const DOC = '11111111-1111-4111-8111-111111111111', VERSION = '22222222-2222-4222-8222-222222222222';

test('only exact kennisbank fragments are recognised as sources', () => {
  assert.deepEqual({ ...context.parseSourceLink(`#kennisbank/${DOC}/${VERSION}/12`) }, { documentId: DOC, versionId: VERSION, ordinal: 12 });
  assert.deepEqual({ ...context.parseSourceLink(`https://chat.example/c/abc#kennisbank/${DOC}/${VERSION}`) }, { documentId: DOC, versionId: VERSION, ordinal: null });
  for (const href of ['', '#kennisbank/', `#kennisbank/${DOC}`, `#kennisbank/${DOC}/${VERSION}/2001`, `#kennisbank/${DOC}/${VERSION}/01`, `#kennisbank/${DOC}/${VERSION}/1/extra`, `#kennisbank/${DOC}/../${VERSION}`, `#kennisbank/ABCDEF11-1111-4111-8111-111111111111/${VERSION}`, `/kennisbank/${DOC}/${VERSION}`, null]) {
    assert.equal(context.parseSourceLink(href), null, String(href));
  }
});

test('file type, labels, first page and messages', () => {
  assert.deepEqual(['Beleid.PDF', 'nota.docx', 'nota.odt', 'cijfers.xlsx', 'dia.pptx', 'lees.txt', 'onbekend', ''].map(context.fileKind), ['pdf', 'word', 'word', 'sheet', 'slides', 'text', 'document', 'document']);
  assert.equal(context.kindLabel('pdf'), 'PDF');
  assert.equal(context.kindLabel('document'), 'Document');
  assert.deepEqual([null, 0, 1, 2, 9].map(context.firstOffset), [0, 0, 0, 0, 7]);
  assert.match(context.errorMessage('stale_version'), /nieuwere versie/);
  assert.match(context.errorMessage('iets-onbekends'), /kon niet worden geopend/);
});

test('document text is never written as markup and the overlay loads the module in every mode', () => {
  const module = read('overlay/src/shared/source-links.js');
  assert.doesNotMatch(module, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  assert.match(module, /\/govchat-api\/document-library\/documents\//);
  const overlay = read('overlay/src/overlay.js');
  assert.match(overlay, /import \{ initializeSourceLinks \} from "\.\/shared\/source-links\.js/);
  assert.ok(overlay.indexOf('initializeSourceLinks();') < overlay.indexOf('const launcherOnly'));
  assert.match(read('overlay/src/shared/source-links.css'), /a\[href\^="#kennisbank\/"\]/);
});
