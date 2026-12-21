'use strict';
// Static contracts of the Anonimiseren page and its wiring, and the pure
// helpers of the review screen. No browser, no dependencies: this file runs
// in every image of the regression suite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const review = () => import(pathToFileURL(path.join(root, 'overlay/src/apps/anonimiseren/review.js')));

test('the page loads only its own modules and has no inline script', () => {
  const html = read('overlay/src/apps/anonimiseren/index.html');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
  assert.ok(scripts.length > 0);
  for (const [, attributes, body] of scripts) {
    assert.match(attributes, /\bsrc="[^":]+"/, 'script must come from the own origin');
    assert.equal(body.trim(), '');
  }
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event handlers');
  assert.doesNotMatch(html, /https?:\/\//, 'no external resources');
  assert.match(html, /lang="nl"/);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  // Every element the script looks up exists in the page.
  const page = read('overlay/src/apps/anonimiseren/page.js');
  for (const [, id] of page.matchAll(/\$\("([a-z0-9-]+)"\)/g)) assert.ok(ids.includes(id), `#${id}`);
  for (const [, id] of page.matchAll(/\b(?:text|show)\("([a-z0-9-]+)"/g)) assert.ok(ids.includes(id), `#${id}`);
});

test('the browser only talks to the proxied API and keeps no document content', () => {
  const api = read('overlay/src/apps/anonimiseren/api.js');
  const page = read('overlay/src/apps/anonimiseren/page.js');
  const helpers = read('overlay/src/apps/anonimiseren/review.js');
  assert.match(api, /['"]\/govchat-api\/anonimiseren['"]/);
  for (const source of [api, page, helpers]) {
    assert.doesNotMatch(source, /https?:\/\//);
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|document\.write|\beval\(/);
    assert.doesNotMatch(source, /sessionStorage|indexedDB/);
  }
  const keys = [...page.matchAll(/localStorage\.(?:get|set|remove)Item\(\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
  for (const key of keys) assert.ok(['anonimiseren-sidebar', 'color-theme'].includes(key), key);
  // Page images are released again.
  assert.match(page, /URL\.revokeObjectURL/);
});

test('launcher and proxy know the page, and the policy allows no remote content', () => {
  const nginx = read('nginx/librechat-overlay.conf');
  assert.match(nginx, /location = \/anonimiseren\/ \{/);
  assert.match(nginx, /location = \/govchat-api\/anonimiseren\/documents \{/);
  const block = nginx.slice(nginx.indexOf('location = /anonimiseren/ {'));
  const policy = block.slice(0, block.indexOf('\n  }')).match(/Content-Security-Policy "([^"]+)"/)[1];
  assert.match(policy, /script-src 'self';/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /img-src 'self' data: blob:;/);
  assert.doesNotMatch(policy, /https:|\*/, 'no remote origins');
  const upload = nginx.slice(nginx.indexOf('location = /govchat-api/anonimiseren/documents {'));
  assert.match(upload.slice(0, upload.indexOf('\n  }')), /client_max_body_size 52m;/);
  assert.match(read('overlay/src/launcher.js'), /versimpelaar\|transcriptie\|vertaler\|anonimiseren/);
  assert.match(read('overlay/src/overlay.js'), /"vertaler", "anonimiseren"[\],]/);
  assert.match(read('tests/anonimiseren/ux-demo-server.cjs'), new RegExp(policy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the demo serves the page under the same policy');
});

test('the detection service has no way out and keeps nothing', () => {
  const compose = read('docker-compose.anonimiseren.yml');
  assert.match(compose, /networks:\n  anonimiseren:\n    internal: true/);
  assert.match(compose, /read_only: true/);
  assert.match(compose, /cap_drop: \[ALL\]/);
  assert.doesNotMatch(compose, /^\s+ports:/m, 'no published port');
  assert.doesNotMatch(compose, /librechat-net/, 'the service is only on its own internal network');
  assert.doesNotMatch(compose.replace(/^\s*#.*$/gm, ''), /volumes:/, 'no volume: nothing is kept');
  const dockerfile = read('services/anonimiseren/Dockerfile');
  assert.match(dockerfile, /^FROM python:[\d.]+-slim-bookworm@sha256:[a-f0-9]{64}$/m);
  assert.match(dockerfile, /^USER 10001:10001$/m);
  for (const file of ['app.py', 'detect.py', 'pdfwork.py']) {
    assert.ok(dockerfile.includes(file), `${file} is copied into the image`);
    assert.doesNotMatch(read(`services/anonimiseren/${file}`), /\b(?:requests|httpx|urllib|socket|subprocess)\b/, `${file} makes no outbound calls and starts no programs`);
  }
  for (const line of read('services/anonimiseren/requirements.txt').trim().split('\n')) assert.match(line, /^[A-Za-z0-9_.-]+==[\w.]+$/, 'pinned');
});

test('every setting is documented with its environment variable', () => {
  const settings = read('services/admin-overlay/admin/lib/anonimiseren-settings.js');
  const names = [...new Set([...settings.matchAll(/env: '(ANONIMISEREN_[A-Z_]+)'/g)].map(match => match[1]))];
  assert.equal(names.length, 24);
  names.push('ANONIMISEREN_SERVICE_URL', 'ANONIMISEREN_SERVICE_TOKEN', 'ANONIMISEREN_LITELLM_URL', 'ANONIMISEREN_LITELLM_API_KEY');
  const example = read('.env.example'), compose = read('docker-compose.yml'), docs = read('docs/anonimiseren.md');
  const guide = read('services/admin-overlay/README.md');
  for (const name of names) {
    assert.match(example, new RegExp(`^${name}=''`, 'm'), `${name} in .env.example with an empty value`);
    assert.ok(compose.includes(name), `${name} in docker-compose.yml`);
    assert.ok(docs.includes(name), `${name} in docs/anonimiseren.md`);
    assert.ok(guide.includes(name), `${name} in the admin guide`);
  }
  assert.match(read('README.md'), /docs\/anonimiseren\.md/);
  // The grounds in the documentation are the grounds in the code.
  const { GROUNDS } = require('../../services/admin-overlay/admin/lib/anonimiseren-core');
  for (const ground of GROUNDS) assert.ok(docs.includes(ground.code), `${ground.code} in docs/anonimiseren.md`);
});

test('review helpers: counts, same text, filters and the next open proposal', async () => {
  const { counts, sameTextFindings, filterFindings, groupByPage, nextOpen, statusChip } = await review();
  const findings = [
    { id: '1', page: 0, text: 'Sanne Verbeek', status: 'lakken' }, { id: '2', page: 0, text: 'Hakan', status: 'voorstel' },
    { id: '3', page: 1, text: 'sanne  verbeek', status: 'voorstel' }, { id: '4', page: 1, text: '', status: 'lakken' }, { id: '5', page: 2, text: '', status: 'niet' },
  ];
  assert.deepEqual(counts(findings), { voorstel: 2, lakken: 2, niet: 1 });
  assert.deepEqual(sameTextFindings(findings, findings[0]).map(f => f.id), ['3']);
  assert.deepEqual(sameTextFindings(findings, findings[3]), [], 'hand-drawn areas without text are never grouped');
  assert.deepEqual(filterFindings(findings, 'voorstel').map(f => f.id), ['2', '3']);
  assert.equal(filterFindings(findings, 'alle').length, 5);
  assert.deepEqual(groupByPage(findings).map(([page, list]) => [page, list.length]), [[0, 2], [1, 2], [2, 1]]);
  assert.equal(nextOpen(findings, '').id, '2');
  assert.equal(nextOpen(findings, '2').id, '3');
  assert.equal(nextOpen(findings, '3').id, '2', 'wraps around');
  assert.equal(nextOpen(findings.filter(f => f.status !== 'voorstel'), ''), null);
  assert.deepEqual(statusChip({ status: 'running' }), ['Bezig', 'busy']);
  assert.deepEqual(statusChip({ status: 'failed' }), ['Mislukt', 'error']);
  assert.deepEqual(statusChip({ status: 'ready', counts: { voorstel: 3 } }), ['3 open', 'attention']);
  assert.deepEqual(statusChip({ status: 'ready', counts: { voorstel: 0, lakken: 2, niet: 1 } }), ['Beoordeeld', 'done']);
  assert.deepEqual(statusChip({ status: 'ready', counts: { voorstel: 0, lakken: 0, niet: 0 } }), ['Geen voorstellen', 'neutral']);
  assert.deepEqual(statusChip({ status: 'ready', scannedPages: 2, counts: { voorstel: 0 } }), ['Scan: zelf lakken', 'attention']);
  const { megabytes } = await review();
  assert.equal(megabytes(1500), '1 kB'); assert.equal(megabytes(26214400), '25 MB');
});

test('review helpers: a dragged area becomes page fractions, a click does not', async () => {
  const { dragRect } = await review();
  const box = { left: 100, top: 200, width: 500, height: 1000 };
  assert.deepEqual(dragRect({ x: 350, y: 700 }, { x: 150, y: 300 }, box), [0.1, 0.1, 0.4, 0.4], 'any drag direction');
  assert.deepEqual(dragRect({ x: 0, y: 0 }, { x: 5000, y: 5000 }, box), [0, 0, 1, 1], 'clamped to the page');
  assert.equal(dragRect({ x: 150, y: 300 }, { x: 151, y: 301 }, box), null);
  assert.equal(dragRect({ x: 150, y: 300 }, { x: 400, y: 300 }, box), null);
  assert.equal(dragRect({ x: 1, y: 1 }, { x: 9, y: 9 }, { left: 0, top: 0, width: 0, height: 0 }), null);
});

test('the page offers and accepts exactly the file types the server reads', async () => {
  const { validateFile, extensions } = await import(pathToFileURL(path.join(root, 'overlay/src/apps/anonimiseren/api.js')));
  const core = require(path.join(root, 'services/admin-overlay/admin/lib/anonimiseren-core.js'));
  const plain = { maxUploadBytes: 1000, formats: ['pdf', 'png', 'jpg', 'tif', 'bmp', 'webp', 'eml', 'msg'] };
  const word = { maxUploadBytes: 1000, formats: [...plain.formats, 'docx', 'doc', 'odt', 'rtf'] };
  assert.deepEqual(extensions(plain), ['pdf', 'png', 'jpg', 'jpeg', 'tif', 'tiff', 'bmp', 'webp', 'eml', 'msg']);
  // Before the configuration is known the page only offers what always works.
  const accept = read('overlay/src/apps/anonimiseren/index.html').match(/<input id="file"[^>]*accept="([^"]+)"/)[1].split(',');
  assert.deepEqual(accept, extensions(plain).map(extension => `.${extension}`));
  for (const extension of extensions(word)) {
    assert.equal(validateFile({ name: `Brief.${extension.toUpperCase()}`, size: 10 }, word), '');
    assert.equal(extension === 'pdf' || core.PICTURE_NAME.test(`brief.${extension}`) || core.OFFICE_NAME.test(`brief.${extension}`) || core.MAIL_NAME.test(`brief.${extension}`), true);
  }
  for (const name of ['brief.docx', 'brief.doc', 'brief.odt', 'brief.rtf']) assert.match(validateFile({ name, size: 10 }, plain), /Sla een Word-document eerst op als PDF/);
  for (const name of ['mail.pst', 'mail.mbox', 'tabel.xlsx', 'foto.heic', 'plaatje.gif', 'tekening.svg', 'brief.pdf.exe', 'png', 'docx']) {
    assert.match(validateFile({ name, size: 10 }, word), /Kies een PDF, een afbeelding .*, een Word-document of een e-mail/);
    assert.equal(core.PICTURE_NAME.test(name) || core.OFFICE_NAME.test(name) || core.MAIL_NAME.test(name), false);
  }
  assert.match(validateFile({ name: 'foto.jpg', size: 0 }, word), /leeg/);
  assert.match(validateFile({ name: 'foto.jpg', size: 1001 }, word), /te groot/);
});

test('Anonimiseren: elk verzoek stuurt het bewaarde token mee, een nieuw token alleen na een 401', () => {
  const api = fs.readFileSync(path.join(__dirname, '..', '..', 'overlay/src/apps/anonimiseren/api.js'), 'utf8');
  // Zonder token werd de eerste poging van elk verzoek geweigerd en vroeg elke herhaling LibreChat om een nieuw token.
  assert.doesNotMatch(api, /fetcher\(BASE \+ path, init\)/);
  assert.match(api, /fetcher\(BASE \+ path, await withToken\(false\)\)/);
  assert.match(api, /response\.status === 401[^\n]*\n\s*response = await fetcher\(BASE \+ path, await withToken\(true\)\)/);
});
