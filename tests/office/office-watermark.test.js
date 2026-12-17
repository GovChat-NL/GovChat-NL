"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fixture = require("./template-fixture");
const slidesFixture = require("./presentation-fixture");
const adminRequire = (name) => { try { return require(require.resolve(name, { paths: [fixture.admin] })); } catch { return require(name); } };
const { unzipSync, zipSync, strFromU8, strToU8 } = adminRequire("fflate");
const { cleanWatermark, watermarkWord, slideWatermarkXml, MAX_LENGTH } = require(fixture.admin + "/lib/office-watermark");
const word = require(fixture.admin + "/lib/office-word");
const powerpoint = require(fixture.admin + "/lib/office-powerpoint");
const { previewHtml, slidesPreviewHtml } = require(fixture.admin + "/lib/office-preview");
const { createOfficeStore, environmentDefaults, OfficeError } = require(fixture.admin + "/lib/office-store");
const { createOfficeTool, chooseWatermark } = require(fixture.admin + "/lib/office-tools");

const USER = "user-aaaaaaaa";
const MARKDOWN = "## Aanleiding\nTekst.\n\n## Cijfers\n| Wijk | Aantal |\n|---|---|\n| Noord | 4 |";

// Word refuses the whole file for one unclosed tag or unescaped character.
function assertWellFormed(files) {
  for (const name of Object.keys(files).filter((entry) => /\.(xml|rels)$/.test(entry))) {
    const source = strFromU8(files[name]).replace(/<\?xml[^>]*\?>/, "");
    const stack = [];
    for (const match of source.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g)) {
      if (match[1]) assert.equal(stack.pop(), match[2], `${name}: closing ${match[2]}`);
      else if (!match[4]) stack.push(match[2]);
    }
    assert.deepEqual(stack, [], name);
    const text = source.split("<").map((piece, index) => (index === 0 ? piece : piece.slice(piece.indexOf(">") + 1))).join("");
    assert.equal(text.includes(">"), false, `${name}: stray angle bracket`);
    assert.doesNotMatch(text, /&(?!(?:amp|lt|gt|quot|apos);)/, `${name}: unescaped ampersand`);
  }
}

const read = (files, name) => strFromU8(files[name]);
const headerParts = (files) => Object.keys(files).filter((name) => /^word\/header\d+\.xml$/.test(name));

test("the text is one plain line of at most 40 characters", () => {
  assert.equal(cleanWatermark("  Concept \n versie\u0000 2 "), "Concept versie 2");
  assert.equal(cleanWatermark("‮Concept​"), "Concept");
  assert.equal(cleanWatermark(""), "");
  assert.equal(cleanWatermark("x".repeat(MAX_LENGTH)).length, MAX_LENGTH);
  assert.throws(() => cleanWatermark("x".repeat(MAX_LENGTH + 1)), RangeError);
});

test("a document without a template gets a header with the watermark on every page", async () => {
  const plain = await word.renderPlain({ title: "Memo", markdown: MARKDOWN });
  assert.equal(headerParts(unzipSync(plain)).length, 0);
  const files = unzipSync(watermarkWord(plain, 'Concept & <"test">'));
  assertWellFormed(files);
  const [header] = headerParts(files);
  assert.ok(header, "a header part is added");
  const source = read(files, header);
  assert.match(source, /<v:textpath [^>]*string="Concept &amp; &lt;&quot;test&quot;&gt;"/);
  assert.match(source, /xmlns:v="urn:schemas-microsoft-com:vml"/);
  assert.match(source, /xmlns:o="urn:schemas-microsoft-com:office:office"/);
  assert.match(source, /rotation:315/);
  const rels = read(files, "word/_rels/document.xml.rels");
  const id = rels.match(new RegExp(`Id="([^"]+)"[^>]*Target="${path.basename(header)}"`))?.[1];
  assert.ok(id, "the document refers to the new header");
  assert.match(read(files, "word/document.xml"), new RegExp(`<w:sectPr\\b[^>]*><w:headerReference w:type="default" r:id="${id}"/>`));
  assert.match(read(files, "[Content_Types].xml"), new RegExp(`PartName="/${header}" ContentType="[^"]*header\\+xml"`));
  // The rest of the document is unchanged: same text, same footer with the AI note.
  assert.equal(fixture.documentText(watermarkWord(plain, "Concept")).body, fixture.documentText(plain).body);
  const footers = (buffer) => { const parts = unzipSync(buffer); return Object.keys(parts).filter((name) => /^word\/footer/.test(name)).map((name) => read(parts, name)); };
  assert.deepEqual(footers(watermarkWord(plain, "Concept")), footers(plain));
});

test("a template keeps its own header and footer; the watermark is added to that header", async () => {
  const template = await word.inspectTemplate(await fixture.houseStyleTemplate());
  const rendered = await word.renderTemplate({ template, title: "Memo", markdown: MARKDOWN, fields: { afdeling: "Ruimte" } });
  const before = unzipSync(rendered);
  const files = unzipSync(watermarkWord(rendered, "Vertrouwelijk"));
  assertWellFormed(files);
  assert.deepEqual(headerParts(files), headerParts(before), "no header is added when the section has one");
  const [header] = headerParts(files);
  assert.match(read(files, header), /string="Vertrouwelijk"/);
  assert.match(read(files, header), /Gemeente Voorbeeldstad|GEMEENTE VOORBEELDSTAD/i, "the template's own header text stays");
  for (const name of Object.keys(files).filter((entry) => /^word\/footer\d*\.xml$/.test(entry))) {
    assert.equal(read(files, name), read(before, name), `${name} is unchanged`);
  }
});

test("a first page with its own header gets the watermark too", async () => {
  const plain = unzipSync(await word.renderPlain({ title: "Memo", markdown: MARKDOWN }));
  plain["word/document.xml"] = strToU8(read(plain, "word/document.xml").replace(/(<w:sectPr\b[^>]*>)/, "$1<w:titlePg/>"));
  const files = unzipSync(watermarkWord(Buffer.from(zipSync(plain)), "Concept"));
  const section = read(files, "word/document.xml").match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/)[0];
  assert.match(section, /<w:headerReference w:type="default"/);
  assert.match(section, /<w:headerReference w:type="first"/);
});

test("no text means the document is returned unchanged", async () => {
  const plain = await word.renderPlain({ title: "Memo", markdown: MARKDOWN });
  assert.equal(watermarkWord(plain, "  "), plain);
});

test("every slide gets a see-through text box with the watermark, also in a template", async () => {
  for (const render of [
    () => powerpoint.renderPlain({ title: "Fietspaden", markdown: MARKDOWN, watermark: "Concept <1>" }),
    async () => powerpoint.renderTemplate({ template: await powerpoint.inspectTemplate(await slidesFixture.houseStylePresentation()), title: "Fietspaden", markdown: MARKDOWN, watermark: "Concept <1>" }),
  ]) {
    const deck = slidesFixture.presentationSlides(await render());
    assertWellFormed(deck.files);
    assert.ok(deck.slides.length >= 3);
    for (const slide of deck.slides) {
      const shape = slide.xml.match(/<p:sp><p:nvSpPr><p:cNvPr id="90" name="Watermerk"[\s\S]*?<\/p:sp>/)?.[0];
      assert.ok(shape, `${slide.name} has the watermark`);
      assert.match(shape, /<a:t>Concept &lt;1&gt;<\/a:t>/);
      assert.match(shape, /<a:alpha val="\d+"\/>/);
      assert.match(shape, /<a:xfrm rot="\d+">/);
      // Its id is unique on the slide.
      assert.equal([...slide.xml.matchAll(/<p:cNvPr id="90"/g)].length, 1);
    }
  }
  const without = slidesFixture.presentationSlides(await powerpoint.renderPlain({ title: "Fietspaden", markdown: MARKDOWN }));
  assert.equal(without.slides.some((slide) => slide.xml.includes('name="Watermerk"')), false);
});

test("the text box stays inside the slide and its letters shrink for a longer text", () => {
  const size = { cx: 9144000, cy: 6858000 };
  const frame = (source) => ({ x: Number(source.match(/<a:off x="(\d+)"/)[1]), cx: Number(source.match(/<a:ext cx="(\d+)"/)[1]), sz: Number(source.match(/ sz="(\d+)"/)[1]) });
  const short = frame(slideWatermarkXml("Concept", 90, size));
  const long = frame(slideWatermarkXml("Concept, niet verspreiden", 90, size));
  assert.ok(short.x >= 0 && short.x + short.cx <= size.cx);
  assert.ok(long.sz < short.sz);
  assert.equal(slideWatermarkXml("", 90, size), "");
});

test("the chat preview shows the watermark over the page and says it is there", () => {
  const html = previewHtml({ title: "Memo", markdown: MARKDOWN, dateText: "16 december 2026", watermark: "Concept <b>" });
  assert.match(html, /<div class="wm" aria-hidden="true"><span>Concept &lt;b&gt;<\/span><\/div>/);
  assert.match(html, /watermerk “Concept &lt;b&gt;”/);
  const slides = slidesPreviewHtml({ title: "Fietspaden", markdown: MARKDOWN, dateText: "16 december 2026", watermark: "Concept" });
  assert.equal([...slides.matchAll(/class="wm"/g)].length, [...slides.matchAll(/<section class="slide/g)].length);
  assert.doesNotMatch(previewHtml({ title: "Memo", markdown: MARKDOWN, dateText: "16 december 2026" }), /class="wm"/);
});

// ── Settings and the tool ────────────────────────────────────────────
function setup(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-watermark-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "data"));
  const store = createOfficeStore({ dataDir: path.join(root, "data"), publishDir: path.join(root, "publish"), env, now: () => Date.parse("2026-12-16T10:00:00Z") });
  return { store, tool: createOfficeTool({ store, now: () => Date.parse("2026-12-16T10:00:00Z") }) };
}
const create = (extra = {}) => ({ action: "create", title: "Memo", markdown: MARKDOWN, ...extra });
const rejects = (promise, code) => assert.rejects(promise, (error) => error instanceof OfficeError && error.code === code, code);
const watermarkIn = (store, result) => {
  const id = result.file.download_url.split("/").at(-2);
  const files = unzipSync(store.readFile(USER, id).buffer);
  return Object.keys(files).filter((name) => /^(word\/header\d+|ppt\/slides\/slide\d+)\.xml$/.test(name))
    .map((name) => read(files, name).match(/string="([^"]*)"|name="Watermerk"[\s\S]*?<a:t>([^<]*)</)).filter(Boolean).map((match) => match[1] || match[2]);
};

test("off by default; the environment turns it on and sets the text; the admin panel wins", (t) => {
  assert.deepEqual(environmentDefaults({}).values.watermark_default, false);
  assert.equal(environmentDefaults({}).values.watermark_text, "Concept");
  const env = environmentDefaults({ GOVCHAT_OFFICE_WATERMARK_DEFAULT: "true", GOVCHAT_OFFICE_WATERMARK_TEXT: "Ontwerp" });
  assert.equal(env.values.watermark_default, true);
  assert.equal(env.values.watermark_text, "Ontwerp");
  assert.equal(env.sources.watermark_text, "env");
  assert.throws(() => environmentDefaults({ GOVCHAT_OFFICE_WATERMARK_DEFAULT: "ja" }), /GOVCHAT_OFFICE_WATERMARK_DEFAULT/);
  assert.throws(() => environmentDefaults({ GOVCHAT_OFFICE_WATERMARK_TEXT: "x".repeat(41) }), /GOVCHAT_OFFICE_WATERMARK_TEXT/);

  const { store } = setup(t, { GOVCHAT_OFFICE_WATERMARK_TEXT: "Ontwerp" });
  store.saveSettings({ watermark_default: true });
  assert.equal(store.settings().watermark_default, true);
  assert.equal(store.settings().sources.watermark_default, "admin");
  assert.equal(store.settings().watermark_text, "Ontwerp");
  store.saveSettings({ watermark_text: "  Vertrouwelijk " });
  assert.equal(store.settings().watermark_text, "Vertrouwelijk");
  for (const bad of [{ watermark_default: "true" }, { watermark_text: "" }, { watermark_text: "x".repeat(41) }, { watermark_text: 3 }]) {
    assert.throws(() => store.saveSettings(bad), (error) => error instanceof OfficeError && error.code === "INVALID_INPUT", JSON.stringify(bad));
  }
  store.resetSettings();
  assert.equal(store.settings().watermark_default, false);
  assert.equal(store.settings().watermark_text, "Ontwerp");
});

test("the request decides per document; without it the administrator's choice applies", async (t) => {
  const settings = { watermark_default: false, watermark_text: "Concept" };
  assert.equal(chooseWatermark(undefined, settings), "");
  assert.equal(chooseWatermark(true, settings), "Concept");
  assert.equal(chooseWatermark("Vertrouwelijk", settings), "Vertrouwelijk");
  assert.equal(chooseWatermark(undefined, { ...settings, watermark_default: true }), "Concept");
  assert.equal(chooseWatermark(false, { ...settings, watermark_default: true }), "");

  const { store, tool } = setup(t);
  const none = await tool("word", USER, create());
  assert.equal(none.file.watermark, null);
  assert.deepEqual(watermarkIn(store, none), []);
  const asked = await tool("word", USER, create({ watermark: true }));
  assert.equal(asked.file.watermark, "Concept");
  assert.deepEqual(watermarkIn(store, asked), ["Concept"]);
  assert.match(asked.note, /watermerk "Concept"/);
  const own = await tool("powerpoint", USER, create({ watermark: "Ter bespreking" }));
  assert.equal(own.file.watermark, "Ter bespreking");
  assert.ok(watermarkIn(store, own).length >= 2 && watermarkIn(store, own).every((text) => text === "Ter bespreking"));
  const preview = store.readFile(USER, own.file.download_url.split("/").at(-2), { preview: true }).buffer.toString("utf8");
  assert.match(preview, /<span>Ter bespreking<\/span>/);

  store.saveSettings({ watermark_default: true });
  assert.equal((await tool("word", USER, create())).file.watermark, "Concept");
  assert.equal((await tool("word", USER, create({ watermark: false }))).file.watermark, null);

  await rejects(tool("word", USER, create({ watermark: 1 })), "INVALID_INPUT");
  await rejects(tool("word", USER, create({ watermark: "x".repeat(41) })), "INVALID_INPUT");
});

test("a workbook gets no watermark and the assistant is told so", async (t) => {
  const { tool } = setup(t, { GOVCHAT_OFFICE_WATERMARK_DEFAULT: "true" });
  const quiet = await tool("excel", USER, create());
  assert.equal(quiet.file.watermark, null);
  assert.doesNotMatch(quiet.note, /watermerk/i);
  const asked = await tool("excel", USER, create({ watermark: "Concept" }));
  assert.equal(asked.file.watermark, null);
  assert.match(asked.note, /Excel-werkmap krijgt geen watermerk/);
});
