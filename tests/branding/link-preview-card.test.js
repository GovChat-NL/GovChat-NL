'use strict';

// Link previews with the generated image and admin settings. Runs on the host
// and in the pinned LibreChat image; the image tests use LibreChat's own sharp
// there and are skipped where no sharp can be found.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '../..');
const linkPreview = require('../../services/admin-overlay/admin/lib/link-preview');
const { applyMetadata, generatePreviewImage } = require('../../scripts/apply-branding-metadata');
const { createBlockSource, transformHTML, patchResponse, installLinkPreviewOverlay } = require('../../scripts/librechat-link-preview');

function optional(name) {
  for (const from of ['/app/api/package.json', path.join(root, 'services/admin-overlay/admin/package.json'), __filename]) {
    try { return { module: createRequire(from)(name), from }; } catch { /* next */ }
  }
  return null;
}
const sharp = optional('sharp');
const express = optional('express');

const tmp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-link-card-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

function metaValues(html, key) {
  return [...html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)" \/>/g)]
    .filter(match => match[1] === key).map(match => match[2]);
}

function publishedFile(dir, overrides = {}) {
  const file = path.join(dir, linkPreview.PUBLIC_FILENAME);
  fs.writeFileSync(file, JSON.stringify({
    version: 1, source: 'admin', description: 'Assistent van de provincie', image: 'generated', imageURL: '',
    color: '#00695c', imageHash: 'a'.repeat(64), ...overrides,
  }));
  return file;
}

test('environment settings: generated image by default, own image wins, none switches it off', () => {
  assert.deepEqual(linkPreview.settingsFromEnv({}), { description: '', image: 'generated', imageURL: '', color: '' });
  assert.equal(linkPreview.settingsFromEnv({ APP_IMAGE_URL: 'https://cdn.example.org/a.png', APP_PREVIEW_IMAGE: 'none' }).image, 'url');
  assert.equal(linkPreview.settingsFromEnv({ APP_PREVIEW_IMAGE: ' None ' }).image, 'none');
  assert.equal(linkPreview.settingsFromEnv({ APP_PREVIEW_COLOR: 'F2C500' }).color, '#f2c500');
  assert.throws(() => linkPreview.settingsFromEnv({ APP_PREVIEW_IMAGE: 'banner' }), /APP_PREVIEW_IMAGE/);
  assert.throws(() => linkPreview.settingsFromEnv({ APP_PREVIEW_COLOR: 'rood' }), /APP_PREVIEW_COLOR/);
  assert.throws(() => linkPreview.settingsFromEnv({ APP_IMAGE_URL: 'javascript:alert(1)' }), /APP_IMAGE_URL/);
});

test('admin settings accept only plain public values', () => {
  const valid = { description: ' Assistent ', image: 'generated', imageURL: 'ignored', color: '#ABCDEF' };
  assert.deepEqual(linkPreview.validateSettings(valid), { description: 'Assistent', image: 'generated', imageURL: '', color: '#abcdef' });
  for (const [change, message] of [
    [{ extra: 1 }, /Uitsluitend/],
    [{ description: 'regel\nregel' }, /regeleinden/],
    [{ description: '<b>vet</b>' }, /punthaken/],
    [{ description: 'x'.repeat(301) }, /hooguit 300/],
    [{ image: 'banner' }, /generated, url of none/],
    [{ image: 'url', imageURL: '' }, /adres/],
    [{ image: 'url', imageURL: 'http://user:pw@example.org/a.png' }, /Afbeeldingsadres/],
    [{ color: 'red' }, /Kleur/],
  ]) assert.throws(() => linkPreview.validateSettings({ ...valid, ...change }), message);
});

test('text colour follows contrast with the background', () => {
  assert.equal(linkPreview.textColorFor('#154273'), '#ffffff');
  assert.equal(linkPreview.textColorFor('#f2c500'), '#0b1b2e');
  assert.equal(linkPreview.textColorFor('#ffffff'), '#0b1b2e');
});

test('published admin metadata renders a versioned image of the chat itself', () => {
  const metadata = linkPreview.validateMetadata({ version: 1, source: 'admin', description: '', image: 'generated', imageURL: '', color: '', imageHash: 'b'.repeat(64) });
  const block = linkPreview.renderBlockFromMetadata(metadata, { appName: 'Mijn GovChat', publicURL: 'https://chat.example.org/govchat' });
  assert.ok(block.startsWith(linkPreview.START_MARKER) && block.endsWith(linkPreview.END_MARKER));
  assert.deepEqual(metaValues(block, 'og:image'), ['https://chat.example.org/govchat/govchat-overlay/link-preview.png?v=bbbbbbbbbbbb']);
  assert.deepEqual(metaValues(block, 'og:image:width'), ['1200']);
  assert.deepEqual(metaValues(block, 'description'), ['Mijn GovChat — AI-chatassistent']);
  assert.deepEqual(metaValues(block, 'twitter:card'), ['summary_large_image']);
  // Without a public address there is no absolute image URL, so no image tags.
  const noBase = linkPreview.renderBlockFromMetadata(metadata, { appName: 'A', publicURL: '' });
  assert.deepEqual(metaValues(noBase, 'og:image'), []);
  assert.deepEqual(metaValues(noBase, 'twitter:card'), ['summary']);
  const own = linkPreview.renderBlockFromMetadata({ ...metadata, image: 'url', imageURL: 'https://cdn.example.org/p.png?x=1&y=2', imageHash: '' }, { appName: 'A', publicURL: '' });
  assert.deepEqual(metaValues(own, 'og:image'), ['https://cdn.example.org/p.png?x=1&amp;y=2']);
  assert.throws(() => linkPreview.validateMetadata({ ...metadata, imageHash: '' }), /Ongeldige/);
  assert.throws(() => linkPreview.validateMetadata({ ...metadata, source: 'environment' }), /Ongeldige/);
});

test('startup metadata: marked block, generated image only with a public address, idempotent', t => {
  const dist = tmp(t);
  const assets = path.join(dist, 'assets');
  fs.mkdirSync(assets);
  fs.writeFileSync(path.join(dist, 'index.html'), '<html><head><meta charset="utf-8"><title>LibreChat</title></head><body></body></html>');
  fs.writeFileSync(path.join(dist, 'manifest.webmanifest'), '{"name":"LibreChat"}');
  const env = { BRANDING_ASSETS_DIR: assets, APP_TITLE: 'Mijn GovChat', PUBLIC_BASE_URL: 'https://chat.example.org' };
  applyMetadata(env, { generatedImage: { hash: 'c'.repeat(64) } });
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.equal(html.split(linkPreview.START_MARKER).length, 2);
  assert.deepEqual(metaValues(html, 'og:image'), ['https://chat.example.org/assets/govchat-link-preview.png?v=cccccccccccc']);
  assert.deepEqual(metaValues(html, 'og:image:type'), ['image/png']);
  assert.deepEqual(metaValues(html, 'og:locale'), ['nl_NL']);
  applyMetadata(env, { generatedImage: { hash: 'c'.repeat(64) } });
  assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), html);
  // An own image wins over the generated one.
  applyMetadata({ ...env, APP_IMAGE_URL: 'https://cdn.example.org/own.png' }, { generatedImage: { hash: 'c'.repeat(64) } });
  assert.deepEqual(metaValues(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), 'og:image'), ['https://cdn.example.org/own.png']);
  applyMetadata({ ...env, PUBLIC_BASE_URL: '' }, { generatedImage: { hash: 'c'.repeat(64) } });
  assert.deepEqual(metaValues(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), 'og:image'), []);
});

test('request time: admin settings replace the startup block, broken files keep it', t => {
  const dir = tmp(t);
  const filename = path.join(dir, linkPreview.PUBLIC_FILENAME);
  const env = { APP_TITLE: 'Mijn GovChat', PUBLIC_BASE_URL: 'https://chat.example.org' };
  const currentBlock = createBlockSource({ filename, env });
  const shell = `<html><head><title>T</title>${linkPreview.START_MARKER}<meta name="description" content="env" />${linkPreview.END_MARKER}</head><body></body></html>`;
  assert.equal(transformHTML(shell, currentBlock), shell);
  assert.equal(transformHTML({ json: true }, currentBlock).json, true);
  assert.equal(transformHTML('<html>zonder markering</html>', currentBlock), '<html>zonder markering</html>');
  publishedFile(dir);
  const changed = transformHTML(shell, currentBlock);
  assert.deepEqual(metaValues(changed, 'description'), ['Assistent van de provincie']);
  assert.deepEqual(metaValues(changed, 'og:image'), ['https://chat.example.org/govchat-overlay/link-preview.png?v=aaaaaaaaaaaa']);
  assert.ok(changed.startsWith('<html><head><title>T</title>') && changed.endsWith('</head><body></body></html>'));
  // A new save is picked up without a restart.
  publishedFile(dir, { description: 'Nieuwe omschrijving', image: 'none', imageHash: '' });
  fs.utimesSync(filename, new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(metaValues(transformHTML(shell, currentBlock), 'description'), ['Nieuwe omschrijving']);
  const errors = [];
  t.mock.method(console, 'error', message => errors.push(message));
  fs.writeFileSync(filename, '{"version":1,"source":"admin"');
  fs.utimesSync(filename, new Date(), new Date(Date.now() + 10000));
  assert.equal(transformHTML(shell, currentBlock), shell);
  assert.equal(transformHTML(shell, currentBlock), shell);
  assert.equal(errors.length, 1);
  fs.rmSync(filename);
  assert.equal(transformHTML(shell, currentBlock), shell);
});

test('the response patch only changes HTML shells', t => {
  const dir = tmp(t);
  publishedFile(dir);
  const sent = [];
  const response = { send(body) { sent.push(body); return this; } };
  patchResponse(response, createBlockSource({ filename: path.join(dir, linkPreview.PUBLIC_FILENAME), env: { APP_TITLE: 'A' } }));
  response.send(`<head>${linkPreview.START_MARKER}${linkPreview.END_MARKER}</head>`);
  response.send(Buffer.from('binary'));
  assert.match(sent[0], /Assistent van de provincie/);
  assert.ok(Buffer.isBuffer(sent[1]));
});

test('installed overlay changes the HTML that an Express app sends', { skip: !express }, async t => {
  const dir = tmp(t);
  publishedFile(dir, { description: 'Via de preload' });
  installLinkPreviewOverlay({ filename: path.join(dir, linkPreview.PUBLIC_FILENAME), env: { APP_TITLE: 'A', PUBLIC_BASE_URL: 'https://chat.example.org' } });
  // Load Express through the patched loader, as LibreChat does after the preload.
  const app = createRequire(express.from)('express')();
  app.get('/', (req, res) => { res.type('html'); res.send(`<html><head>${linkPreview.START_MARKER}<meta name="description" content="env" />${linkPreview.END_MARKER}</head></html>`); });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const body = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: server.address().port, path: '/' }, res => {
    let data = ''; res.setEncoding('utf8'); res.on('data', chunk => { data += chunk; }); res.on('end', () => resolve(data));
  }).on('error', reject));
  assert.deepEqual(metaValues(body, 'description'), ['Via de preload']);
});

test('generated image: 1200 × 630 PNG with logo, name and colour', { skip: !sharp }, async t => {
  const png = await linkPreview.renderPreviewImage({
    sharp: sharp.module, appName: 'Provincie Voorbeeldland', description: 'Één assistent voor schrijven, samenvatten en vertalen. '.repeat(6),
    color: '#f2c500', logo: fs.readFileSync(path.join(root, 'branding/logo.svg')), host: 'chat.example.org',
  });
  const image = sharp.module(png);
  const { width, height, format } = await image.metadata();
  assert.deepEqual({ width, height, format }, { width: 1200, height: 630, format: 'png' });
  // Dark text on the yellow background, so the text area is not one flat colour.
  const stats = await sharp.module(png).extract({ left: 88, top: 260, width: 700, height: 200 }).stats();
  assert.ok(stats.channels[0].min < 60, 'tekst is getekend');
  // Without a logo the image still renders.
  const plain = await linkPreview.renderPreviewImage({ sharp: sharp.module, appName: 'A', description: '', color: '', logo: Buffer.from('geen afbeelding') });
  assert.equal((await sharp.module(plain).metadata()).width, 1200);
});

test('startup image: written to the assets, switched off cleanly, never fatal', { skip: !sharp }, async t => {
  const assets = tmp(t);
  fs.copyFileSync(path.join(root, 'branding/logo.svg'), path.join(assets, 'logo.svg'));
  const env = { BRANDING_ASSETS_DIR: assets, APP_TITLE: 'Mijn GovChat', PUBLIC_BASE_URL: 'https://chat.example.org', GOVCHAT_SHARP_FROM: sharp.from };
  t.mock.method(console, 'log', () => {});
  const errors = [];
  t.mock.method(console, 'error', message => errors.push(message));
  const generated = await generatePreviewImage(env);
  const file = path.join(assets, 'govchat-link-preview.png');
  assert.match(generated.hash, /^[0-9a-f]{64}$/);
  assert.equal(linkPreview.hashOf(fs.readFileSync(file)), generated.hash);
  assert.equal(await generatePreviewImage({ ...env, APP_PREVIEW_IMAGE: 'none' }), null);
  assert.equal(fs.existsSync(file), false);
  assert.equal(await generatePreviewImage({ ...env, PUBLIC_BASE_URL: '' }), null);
  // A broken image library only costs the image, not the start of the chat.
  const broken = path.join(assets, 'broken');
  fs.mkdirSync(path.join(broken, 'node_modules', 'sharp'), { recursive: true });
  fs.writeFileSync(path.join(broken, 'package.json'), '{}');
  fs.writeFileSync(path.join(broken, 'node_modules', 'sharp', 'index.js'), 'throw new Error("kapot");');
  assert.equal(await generatePreviewImage({ ...env, GOVCHAT_SHARP_FROM: path.join(broken, 'package.json') }), null);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /niet gemaakt/);
});
