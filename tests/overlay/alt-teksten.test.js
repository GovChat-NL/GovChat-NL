'use strict';
// Static contracts of the Alt-teksten page and the pure helpers of its review
// screen. No browser, no dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const api = () => import(pathToFileURL(path.join(root, 'overlay/src/apps/alt-teksten/api.js')));

test('the page loads only its own modules, has no inline script and every element the script needs', () => {
  const html = read('overlay/src/apps/alt-teksten/index.html');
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
  const page = read('overlay/src/apps/alt-teksten/page.js');
  for (const [, id] of page.matchAll(/\$\("([a-z0-9-]+)"\)/g)) assert.ok(ids.includes(id), `#${id}`);
  for (const [, id] of page.matchAll(/\b(?:text|show)\("([a-z0-9-]+)"/g)) assert.ok(ids.includes(id), `#${id}`);
  // The warning about an external model and the note that a proposal is a proposal.
  assert.match(html, /id="external-warning"/);
  assert.match(html, /Een voorstel kan fouten bevatten/);
});

test('the browser only talks to the proxied API and keeps no content in storage', () => {
  for (const file of ['api.js', 'page.js']) {
    const source = read(`overlay/src/apps/alt-teksten/${file}`);
    assert.doesNotMatch(source, /https?:\/\//);
    for (const [, key] of source.matchAll(/localStorage\.(?:setItem|getItem|removeItem)\("([^"]+)"/g)) assert.ok(['color-theme', 'alt-teksten-sidebar'].includes(key), key);
    assert.doesNotMatch(source, /sessionStorage|indexedDB/);
  }
  assert.match(read('overlay/src/apps/alt-teksten/api.js'), /"\/govchat-api\/alt-teksten"/);
});

test('launcher, proxy and policy know the page; uploads may be large, pictures come from blob: only', () => {
  const nginx = read('nginx/librechat-overlay.conf');
  const block = nginx.slice(nginx.indexOf('location = /alt-teksten/ {'));
  assert.ok(block.length < nginx.length);
  const policy = block.slice(0, block.indexOf('\n  }')).match(/Content-Security-Policy "([^"]+)"/)[1];
  assert.match(policy, /script-src 'self';/);
  assert.match(policy, /img-src 'self' data: blob:;/);
  assert.doesNotMatch(policy, /https:|\*/);
  const upload = nginx.slice(nginx.indexOf('location ~ ^/govchat-api/alt-teksten/documents'));
  assert.match(upload.slice(0, upload.indexOf('\n  }')), /client_max_body_size 52m;/);
  assert.match(read('overlay/src/launcher.js'), /\|alt-teksten\)/);
  assert.match(read('overlay/src/overlay.js'), /"alt-teksten"\]\.includes\(launcherMount\)/);
  assert.match(read('tests/alt-teksten/ux-demo-server.cjs'), new RegExp(policy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the demo serves the page under the same policy');
});

test('files are checked before upload, with a hint for an old .doc', async () => {
  const { validateFile, extensions, isPicture } = await api();
  const config = { formats: ['png', 'jpg', 'gif', 'webp', 'docx', 'pdf'], maxUploadBytes: 1024 * 1024 };
  assert.deepEqual(extensions(config), ['png', 'jpg', 'jpeg', 'gif', 'webp', 'docx', 'pdf']);
  assert.equal(validateFile({ name: 'Brug.JPEG', size: 10 }, config), '');
  assert.equal(validateFile({ name: 'stuk.pdf', size: 0 }, config), 'Dit bestand is leeg.');
  assert.match(validateFile({ name: 'stuk.pdf', size: 2 * 1024 * 1024 }, config), /te groot\. Maximaal 1 MB/);
  assert.match(validateFile({ name: 'oud.doc', size: 10 }, config), /Word-document \(\.docx\) of een PDF\. Sla een \.doc-bestand eerst op als \.docx\./);
  assert.equal(validateFile({ name: 'stuk.pdf', size: 10 }, { ...config, formats: ['png', 'jpg'] }), 'Kies een afbeelding (PNG, JPG, GIF of WebP).');
  assert.equal(isPicture('a.webp'), true);
  assert.equal(isPicture('a.docx'), false);
});

test('review helpers: counts, filters and the next open proposal', async () => {
  const { counts, filterImages, nextOpen, errorMessage, ApiError, WARNING_TEXT } = await api();
  const images = [{ id: '1', status: 'goedgekeurd' }, { id: '2', status: 'voorstel' }, { id: '3', status: 'wacht' }, { id: '4', status: 'voorstel' }];
  assert.deepEqual(counts(images), { alle: 4, open: 3, goedgekeurd: 1, wacht: 1 });
  assert.deepEqual(filterImages(images, 'open').map(image => image.id), ['2', '3', '4']);
  assert.deepEqual(filterImages(images, 'goedgekeurd').map(image => image.id), ['1']);
  assert.equal(nextOpen(images, '2').id, '4');
  assert.equal(nextOpen(images, '4').id, '2', 'wraps around');
  assert.equal(nextOpen([{ id: '1', status: 'goedgekeurd' }], '1'), null);
  for (const code of ['LEEG', 'TE_LANG', 'BEGINT_MET_AFBEELDING', 'BESTANDSNAAM']) assert.ok(WARNING_TEXT[code]);
  for (const code of ['NOT_TAGGED', 'OPEN_PROPOSALS', 'UNSUPPORTED_FORMAT', 'EMPTY_ALT', 'DISABLED']) {
    const message = errorMessage(new ApiError(409, code));
    assert.ok(message && !/undefined/.test(message), code);
  }
  assert.match(errorMessage(new ApiError(409, 'NOT_TAGGED')), /tags/i);
});

test('every error code of the service has a Dutch message in the page', async () => {
  const { errorMessage, ApiError } = await api();
  const { ERROR_CODES } = require('../../services/admin-overlay/admin/lib/alt-teksten-core');
  const generic = errorMessage(new ApiError(500, 'IETS_ONBEKENDS'));
  for (const code of Object.keys(ERROR_CODES)) {
    if (['NOT_FOUND', 'INVALID_INPUT'].includes(code)) continue;
    assert.notEqual(errorMessage(new ApiError(ERROR_CODES[code], code)), generic, code);
  }
});

test('Alt-teksten: elk verzoek stuurt het bewaarde token mee, een nieuw token alleen na een 401', () => {
  const api = fs.readFileSync(path.join(__dirname, '..', '..', 'overlay/src/apps/alt-teksten/api.js'), 'utf8');
  // Zonder token werd de eerste poging van elk verzoek geweigerd en vroeg elke herhaling LibreChat om een nieuw token.
  assert.doesNotMatch(api, /fetcher\(BASE \+ path, init\)/);
  assert.match(api, /fetcher\(BASE \+ path, await withToken\(false\)\)/);
  assert.match(api, /response\.status === 401[^\n]*\n\s*response = await fetcher\(BASE \+ path, await withToken\(true\)\)/);
});
