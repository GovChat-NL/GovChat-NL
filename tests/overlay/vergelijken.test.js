'use strict';
// Static contracts of the Vergelijken page and the pure helpers that turn a
// comparison into a table for the clipboard. No browser, no dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const api = () => import(pathToFileURL(path.join(root, 'overlay/src/apps/vergelijken/api.js')));
const core = require('../../services/admin-overlay/admin/lib/vergelijken-core');
const { sampleWas, sampleWordt } = require('../vergelijken/fixtures');

test('the page loads only its own modules, has no inline script and every element the script needs', () => {
  const html = read('overlay/src/apps/vergelijken/index.html');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
  assert.ok(scripts.length > 0);
  for (const [, attributes, body] of scripts) {
    assert.match(attributes, /\bsrc="[^":]+"/);
    assert.equal(body.trim(), '');
  }
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event handlers');
  assert.doesNotMatch(html, /https?:\/\//, 'no external resources');
  assert.match(html, /lang="nl"/);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  const page = read('overlay/src/apps/vergelijken/page.js');
  for (const [, id] of page.matchAll(/\$\("([a-z0-9-]+)"\)/g)) assert.ok(ids.includes(id), `#${id}`);
  for (const [, id] of page.matchAll(/\b(?:text|show)\("([a-z0-9-]+)"/g)) assert.ok(ids.includes(id), `#${id}`);
  // The page says that comparing is done without AI and that AI can be wrong.
  assert.match(html, /zonder AI/);
  assert.match(html, /id="ai-badge"/);
});

test('text from documents and from the model is never put into the page as markup', () => {
  const page = read('overlay/src/apps/vergelijken/page.js');
  assert.doesNotMatch(page, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
});

test('the browser only talks to the proxied API and keeps no content in storage', () => {
  for (const file of ['api.js', 'page.js']) {
    const source = read(`overlay/src/apps/vergelijken/${file}`);
    assert.doesNotMatch(source, /https?:\/\//);
    for (const [, key] of source.matchAll(/localStorage\.(?:setItem|getItem|removeItem)\("([^"]+)"/g)) assert.ok(['color-theme', 'vergelijken-sidebar'].includes(key), key);
    assert.doesNotMatch(source, /sessionStorage|indexedDB/);
  }
  assert.match(read('overlay/src/apps/vergelijken/api.js'), /"\/govchat-api\/vergelijken"/);
});

test('launcher, proxy and policy know the page', () => {
  const nginx = read('nginx/librechat-overlay.conf');
  const block = nginx.slice(nginx.indexOf('location = /vergelijken/ {'));
  assert.ok(block.length < nginx.length);
  const policy = block.slice(0, block.indexOf('\n  }')).match(/Content-Security-Policy "([^"]+)"/)[1];
  assert.match(policy, /script-src 'self';/);
  assert.match(policy, /object-src 'none'/);
  assert.match(nginx, /location = \/vergelijken \{\s+return 301 \/vergelijken\/;/);
  const upload = nginx.slice(nginx.indexOf('location = /govchat-api/vergelijken/uploads'));
  assert.match(upload.slice(0, upload.indexOf('\n  }')), /client_max_body_size 12m;/);
  assert.match(read('overlay/src/launcher.js'), /\|vergelijken\|/);
  assert.match(read('overlay/src/overlay.js'), /"vergelijken"/);
  assert.match(read('tests/vergelijken/ux-demo-server.cjs'), new RegExp(policy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the demo serves the page under the same policy');
  for (const file of ['overlay/defaults/apps.json', 'services/admin-overlay/admin/defaults/apps.json']) {
    const tile = JSON.parse(read(file)).apps.find(app => app.id === 'vergelijken');
    assert.deepEqual({ url: tile.url, target: tile.target }, { url: '/vergelijken/', target: 'navigate' }, file);
  }
});

test('files are checked before upload', async () => {
  const { validateFile } = await api();
  const config = { formats: ['pdf', 'docx', 'txt'], maxUploadBytes: 1024 * 1024 };
  assert.equal(validateFile({ name: 'Verordening.DOCX', size: 10 }, config), '');
  assert.match(validateFile({ name: 'stuk.pdf', size: 0 }, config), /leeg/);
  assert.match(validateFile({ name: 'stuk.pdf', size: 2 * 1024 * 1024 }, config), /te groot\. Maximaal 1 MB/);
  assert.match(validateFile({ name: 'tabel.xlsx', size: 10 }, config), /pdf, docx, txt/);
});

test('the table for the clipboard matches the comparison and escapes document text', async () => {
  const { tableText, tableMarkup, visibleRows, isMinor, versions, TYPE_LABELS, FLAG_LABELS } = await api();
  const result = core.compare({ was: sampleWas, wordt: sampleWordt }, { maxChars: 200000 });
  const labels = { old: 'Was', new: 'Wordt' };
  const lines = tableText(result.rows, labels, false).split('\n');
  assert.equal(lines[0], 'Plek\tWas\tWordt'); assert.equal(lines.length, result.rows.length + 1);
  assert.ok(lines.some(line => /Artikel 2, lid 2\t.*85,00.*\t.*92,50/.test(line)));
  assert.ok(lines.some(line => /\t\(nieuw\)\t/.test(line)) && lines.some(line => /\t\(vervallen\)$/.test(line)));
  assert.equal(tableText([{ ...result.rows[0], note: { text: 'Regel 1\nRegel 2', source: 'user' } }], labels, true).split('\n')[1].split('\t')[3], 'Regel 1 Regel 2');
  const markup = tableMarkup(result.rows, labels, false);
  assert.match(markup, /<s>85,00<\/s>/); assert.match(markup, /<u>92,50<\/u>/);
  const hostile = core.compare({ was: 'Tekst met <script>alert(1)</script> erin.', wordt: 'Tekst met <img src=x onerror=alert(1)> erin.' }, { maxChars: 1000 });
  const unsafe = tableMarkup(hostile.rows.map(row => ({ ...row, note: { text: '<b>"x"</b>', source: 'ai' } })), { old: '<Was>', new: 'Wordt' }, true);
  for (const tag of ['<script', '<img', '<b>', '<Was>']) assert.ok(!unsafe.includes(tag), `${tag} is escaped`); assert.match(unsafe, /&lt;<s>script&gt;<\/s>/);
  const minor = core.compare({ was: '1. De aanvraag wordt ingediend.\n\nHet bedrag is 10 euro.', wordt: '1. de aanvraag wordt ingediend;\n\nHet bedrag is 12 euro.' }, { maxChars: 1000 });
  assert.equal(minor.rows.filter(isMinor).length, 1); assert.equal(visibleRows(minor.rows, true).length, 1); assert.equal(visibleRows(minor.rows, false).length, 2);
  assert.deepEqual(versions(result), core.versions(result), 'the page rebuilds the versions like the server');
  assert.deepEqual(Object.keys(TYPE_LABELS), core.TYPES); assert.deepEqual(Object.keys(FLAG_LABELS), core.FLAGS);
});

test('every error code of the service has a Dutch message in the page', async () => {
  const { errorMessage, ApiError } = await api();
  const generic = errorMessage(new ApiError(500, 'IETS_ONBEKENDS'));
  const sources = ['vergelijken-service.js', 'vergelijken-core.js'].map(file => read(`services/admin-overlay/admin/lib/${file}`)).join('\n');
  const codes = new Set([...sources.matchAll(/(?:error\(\d+, |fail\(|code: )'([A-Z_]{4,})'/g)].map(match => match[1]));
  assert.ok(codes.size >= 15);
  for (const code of codes) {
    // These reach the user through their status (400, 404), or never (a stored result that no longer validates).
    if (['NOT_FOUND', 'INVALID_INPUT', 'INVALID_FILENAME', 'INVALID_RESULT'].includes(code)) continue;
    assert.notEqual(errorMessage(new ApiError(500, code)), generic, code);
  }
  assert.match(errorMessage(new ApiError(503, 'MODEL_UNAVAILABLE')), /De tabel is wel gemaakt/);
});

test('the app is registered everywhere a user or administrator meets it', () => {
  assert.match(read('services/admin-overlay/admin/lib/admin-navigation.js'), /vergelijken-editor/);
  assert.match(read('services/admin-overlay/admin/views/dashboard.html'), /href="vergelijken-editor"/);
  const editor = read('services/admin-overlay/admin/views/vergelijken-editor.html');
  assert.match(editor, /api\/admin\/vergelijken\/settings/); assert.doesNotMatch(editor, /[Vv]ertal/);
  assert.match(read('overlay/src/shared/app-handoff.js'), /vergelijken: Object\.freeze\(\{[^}]*url: "\/vergelijken\/"[^}]*receives: true/);
  assert.match(read('overlay/src/shared/tour-content.js'), /vergelijken: \{ name: 'Vergelijken'/);
  const manual = JSON.parse(read('docs/manual-content.json')).flatMap(section => section.items).find(item => item.id === 'apps-vergelijken');
  assert.deepEqual(manual.requires, ['compare']); assert.match(manual.content, /was-wordt-tabel/);
  assert.ok(read('docs/README.md').includes('(vergelijken.md)') && read('README.md').includes('docs/vergelijken.md'));
  const feature = JSON.parse(read('functionaliteiten/vergelijken/functionaliteit.json'));
  assert.equal(feature.standaard, 'uit'); assert.deepEqual(feature.apps, ['vergelijken']);
  for (const file of [...feature.tests, ...feature.testgegevens]) assert.ok(fs.existsSync(path.join(root, file)), file);
  for (const file of feature.testgegevens) assert.match(read(file), /^VERZONNEN TESTGEGEVEN/);
});
