'use strict';
// Reading pictures from, and writing alt texts into, made-up Word documents and
// PDFs (tests/alt-teksten/fixtures.js): a Word document, a tagged PDF and a PDF
// without tags.
const test = require('node:test');
const assert = require('node:assert/strict');
const { unzipSync, strFromU8, zipSync, strToU8 } = require('fflate');
const docx = require('../../services/admin-overlay/admin/lib/alt-teksten-docx');
const pdf = require('../../services/admin-overlay/admin/lib/alt-teksten-pdf');
const { sampleDocx, samplePdf } = require('./fixtures');

const docPr = (bytes, part = 'word/document.xml') => [...strFromU8(unzipSync(new Uint8Array(bytes))[part]).matchAll(/<wp:docPr\b[^>]*?(?:\/>|>[\s\S]*?<\/wp:docPr>)/g)].map(m => m[0]);

test('Word: every picture, chart and header logo is found with its current text, decorative mark and surrounding text', async () => {
  const { items, files } = docx.read(await sampleDocx());
  assert.deepEqual(items.map(item => [item.part, item.kind, item.alt, item.decorative]), [
    ['word/document.xml', 'afbeelding', '', false],
    ['word/document.xml', 'afbeelding', 'kaart.png', false],
    ['word/document.xml', 'afbeelding', '', true],
    ['word/document.xml', 'grafiek', '', false],
    ['word/header1.xml', 'afbeelding', 'Logo van de gemeente Voorbeelddorp', false],
  ]);
  assert.match(items[0].context.before, /lint door bij de nieuwe brug/);
  assert.match(items[0].context.after, /Figuur 1\. De opening van de brug\./);
  assert.match(items[3].chart, /Fietsers per dag op de Kanaalbrug/);
  assert.match(items[3].chart, /maandag[\s\S]*1200[\s\S]*dinsdag[\s\S]*1350/);
  assert.ok(docx.media(files, items[0].media).length > 100, 'the picture itself can be shown');
});

test('Word: approved texts and decorative marks are written back, and nothing else in the file changes', async () => {
  const source = await sampleDocx();
  const { items } = docx.read(source);
  const out = docx.write(source, [
    { part: items[0].part, index: items[0].index, alt: 'Een wethouder knipt het lint door; "Kanaalbrug" & fietsers.', decorative: false },
    { part: items[1].part, index: items[1].index, alt: '', decorative: true },
    { part: items[2].part, index: items[2].index, alt: 'Lijn wordt toch informatief', decorative: false },
    { part: items[3].part, index: items[3].index, alt: 'Kosten $& en $1 per fietser', decorative: false },
  ]);
  const again = docx.read(out).items;
  assert.equal(again[0].alt, 'Een wethouder knipt het lint door; "Kanaalbrug" & fietsers.');
  assert.deepEqual([again[1].alt, again[1].decorative], ['', true]);
  assert.deepEqual([again[2].alt, again[2].decorative], ['Lijn wordt toch informatief', false]);
  assert.equal(again[3].alt, 'Kosten $& en $1 per fietser', 'a dollar sign in the text is taken literally');
  assert.deepEqual(again.slice(4).map(item => item.alt), items.slice(4).map(item => item.alt), 'pictures that were not in the update stay as they were');
  const [first, second] = docPr(out);
  assert.match(first, /descr="Een wethouder knipt het lint door; &quot;Kanaalbrug&quot; &amp; fietsers\."/, 'escaped as XML');
  assert.match(second, new RegExp(`uri="\\{${docx.DECORATIVE_URI.slice(1, -1)}\\}"[\\s\\S]*<adec:decorative\\b[^>]*val="1"`), 'the Word mark that screen readers and the accessibility checker know');
  const before = unzipSync(new Uint8Array(source)), after = unzipSync(new Uint8Array(out));
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const name of Object.keys(before)) if (name !== 'word/document.xml') assert.deepEqual(after[name], before[name], `${name} is unchanged`);
  const strip = xml => xml.replace(/<wp:docPr\b[^>]*?(?:\/>|>[\s\S]*?<\/wp:docPr>)/g, '');
  assert.equal(strip(strFromU8(after['word/document.xml'])), strip(strFromU8(before['word/document.xml'])), 'only the docPr elements differ');
});

test('Word: a picture that is no longer where it was read, or a broken file, is refused', async () => {
  const source = await sampleDocx();
  assert.throws(() => docx.write(source, [{ part: 'word/document.xml', index: 99, alt: 'x', decorative: false }]), error => error.code === 'CHANGED_DOCUMENT');
  assert.throws(() => docx.write(source, [{ part: '../evil.xml', index: 0, alt: 'x', decorative: false }]), error => error.code === 'CHANGED_DOCUMENT');
  assert.throws(() => docx.read(Buffer.from('geen zip-bestand')), error => error.code === 'UNREADABLE_DOCUMENT');
  assert.throws(() => docx.read(Buffer.from(zipSync({ 'iets.txt': strToU8('verzonnen') }))), error => error.code === 'UNREADABLE_DOCUMENT');
  assert.throws(() => docx.read(Buffer.from(zipSync({ '../word/document.xml': strToU8('<w:document/>') }))), error => error.code === 'UNREADABLE_DOCUMENT');
});

test('tagged PDF: each Figure (also through the role map) with its page, its text and the picture', async () => {
  const result = await pdf.read(await samplePdf({ tagged: true }));
  assert.equal(result.tagged, true);
  assert.equal(result.pageCount, 2);
  assert.equal(result.lang, 'nl-NL');
  assert.deepEqual(result.items.map(item => [item.page, item.alt, item.hasAlt]), [[0, 'foto.jpg', true], [1, '', false]]);
  assert.equal(result.items[0].image.format, 'jpeg');
  assert.deepEqual([result.items[1].image.format, result.items[1].image.width, result.items[1].image.height, result.items[1].image.channels], ['raw', 40, 30, 3]);
  assert.deepEqual([...result.items[1].image.data.subarray(0, 3)], [30, 110, 180], 'Flate pixels decoded');
});

test('tagged PDF: approved texts are written into the Figure elements; the pages stay the same', async () => {
  const source = await samplePdf({ tagged: true });
  const out = await pdf.write(source, [{ index: 0, alt: 'Wethouder knipt lint door' }, { index: 1, alt: 'Kaart met de route, € 1 miljoen' }]);
  const again = await pdf.read(out);
  assert.deepEqual(again.items.map(item => item.alt), ['Wethouder knipt lint door', 'Kaart met de route, € 1 miljoen']);
  assert.equal(again.pageCount, 2);
  assert.equal(again.tagged, true);
  await assert.rejects(pdf.write(source, [{ index: 7, alt: 'x' }]), error => error.code === 'CHANGED_DOCUMENT');
});

test('PDF without tags: the pictures are found once each, small ones are skipped, and writing is refused', async () => {
  const source = await samplePdf({ tagged: false });
  const result = await pdf.read(source);
  assert.equal(result.tagged, false);
  assert.deepEqual(result.items.map(item => [item.page, item.alt]), [[0, ''], [1, '']], 'the map drawn twice counts once');
  assert.ok(result.items.every(item => item.image));
  await assert.rejects(pdf.write(source, [{ index: 0, alt: 'x' }]), error => error.code === 'NOT_TAGGED');
});

test('PDF: limits and broken files give a clear code', async () => {
  await assert.rejects(pdf.read(Buffer.from('geen pdf')), error => error.code === 'UNREADABLE_DOCUMENT');
  await assert.rejects(pdf.read(Buffer.from('%PDF-1.7\nkapot')), error => error.code === 'UNREADABLE_DOCUMENT');
  await assert.rejects(pdf.read(await samplePdf({ tagged: true }), { maxPages: 1 }), error => error.code === 'TOO_MANY_PAGES');
  await assert.rejects(pdf.read(await samplePdf({ tagged: false }), { maxImages: 1 }), error => error.code === 'TOO_MANY_IMAGES');
});
