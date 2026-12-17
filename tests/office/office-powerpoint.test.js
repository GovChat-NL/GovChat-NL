"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fixture = require("./presentation-fixture");
const powerpoint = require(fixture.admin + "/lib/office-powerpoint");
const { neutralPackage } = require(fixture.admin + "/lib/office-powerpoint-neutral");
const { TemplateError, AI_NOTE } = require(fixture.admin + "/lib/office-package");
const { slidesPreviewHtml } = require(fixture.admin + "/lib/office-preview");
const { createOfficeStore, OfficeError } = require(fixture.admin + "/lib/office-store");
const { createOfficeTool } = require(fixture.admin + "/lib/office-tools");

const NOW = new Date("2026-12-15T10:00:00Z");
const USER = "user-aaaaaaaa";
const refuses = (promise, code) => assert.rejects(promise, (error) => error instanceof TemplateError && error.code === code, code);

// Every XML part must be well-formed: one unescaped character makes PowerPoint refuse the whole file.
function assertWellFormed(buffer) {
  const { files, read } = fixture.presentationSlides(buffer);
  for (const name of Object.keys(files).filter((entry) => /\.(xml|rels)$/.test(entry))) {
    const source = read(name).replace(/<\?xml[^>]*\?>/, "");
    const stack = [];
    for (const match of source.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g)) {
      if (match[1]) assert.equal(stack.pop(), match[2], `${name}: closing ${match[2]}`);
      else if (!match[4]) stack.push(match[2]);
    }
    assert.deepEqual(stack, [], name);
    // What stands between the tags: everything after each tag's closing bracket.
    const text = source.split("<").map((piece, index) => (index === 0 ? piece : piece.slice(piece.indexOf(">") + 1))).join("");
    assert.equal(text.includes(">"), false, `${name}: stray angle bracket`);
    assert.doesNotMatch(text, /&(?!(?:amp|lt|gt|quot|apos);)/, `${name}: unescaped ampersand`);
  }
}

test("each heading becomes a slide; long lists and tables continue on following slides", () => {
  const markdown = ["Inleiding zonder kop.", "", "## Aanleiding", "- Eerste punt", "  - Onderliggend", "", "### Tussenkop", "Tekst.", "",
    "## Cijfers", "| Jaar | Aantal |", "|---|---|", ...Array.from({ length: 12 }, (_, i) => `| ${2020 + i} | ${i} |`), "",
    "## Lange lijst", ...Array.from({ length: 14 }, (_, i) => `- Punt ${i + 1}`), "", "## Alleen een titel"].join("\n");
  const slides = powerpoint.planSlides(markdown, "Laadpalen");
  assert.deepEqual(slides.map((slide) => `${slide.kind}:${slide.title}`), ["text:Laadpalen", "text:Aanleiding", "table:Cijfers", "table:Cijfers (vervolg)",
    "text:Lange lijst", "text:Lange lijst (vervolg)", "text:Alleen een titel"]);
  assert.deepEqual(slides[1].blocks.map((block) => block.type), ["item", "item", "subheading", "paragraph"]);
  // The header row is repeated on every table slide.
  assert.equal(slides[2].rows.length, powerpoint.LIMITS.tableRows);
  assert.equal(slides[3].rows.length, 4);
  assert.equal(slides[3].rows[0][0][0].text, "Jaar");
  assert.equal(slides[4].blocks.length + slides[5].blocks.length, 14);
  assert.throws(() => powerpoint.planSlides(Array.from({ length: 200 }, (_, i) => `## Dia ${i}\nTekst`).join("\n"), "Te veel"), RangeError);
});

test("the neutral presentation holds the content as plain text, an AI notice and no active content", async () => {
  const buffer = await powerpoint.renderPlain({ title: "Laadpalen <2027> & verder", subtitle: "Voorstel \"A\"", now: NOW,
    markdown: "## Plan\n- **Vet** en *cursief* met `code`\n1. Eerste\n2. Tweede\n\nZie [de site](https://example.org/a?b=1&c=2) en [script](javascript:alert).\n\n## Tabel\n| A | B |\n|---|---|\n| 1 < 2 | x & y |\n\n```\nif (a < b && c) {}\n```" });
  assertWellFormed(buffer);
  const deck = fixture.presentationSlides(buffer);
  assert.deepEqual(deck.slides.map((slide) => slide.layout), ["slideLayout1.xml", "slideLayout2.xml", "slideLayout2.xml", "slideLayout2.xml"]);
  assert.equal(deck.slides[0].text, "Laadpalen <2027> & verder\nVoorstel \"A\"\n15 december 2026");
  assert.match(deck.slides[1].text, /^Plan\nVet en cursief met code\nEerste\nTweede\nZie de site en script\.$/);
  assert.match(deck.slides[1].xml, /<a:rPr lang="nl-NL" b="1" dirty="0"><\/a:rPr><a:t>Vet<\/a:t>/);
  assert.match(deck.slides[1].xml, /<a:buAutoNum type="arabicPeriod"\/>/);
  // Only the safe link becomes a hyperlink, and it is the only thing that points outside the file.
  assert.equal(deck.slides[1].relations.match(/TargetMode="External"/g).length, 1);
  assert.match(deck.slides[1].relations, /hyperlink" Target="https:\/\/example\.org\/a\?b=1&amp;c=2" TargetMode="External"/);
  assert.equal(deck.names.filter((name) => name.endsWith(".rels")).map((name) => deck.read(name)).join("").includes("javascript"), false);
  assert.match(deck.slides[2].xml, /<a:tbl>/);
  assert.match(deck.slides[2].text, /1 < 2\nx & y/);
  assert.match(deck.slides[3].text, /if \(a < b && c\) \{\}/);
  assert.match(deck.text("ppt/slideLayouts/slideLayout1.xml"), new RegExp(AI_NOTE.slice(0, 30)));
  assert.equal(deck.names.some((name) => /vba|embeddings|activeX|media/i.test(name)), false);
  assert.match(deck.read("docProps/core.xml"), /<dc:title>Laadpalen &lt;2027&gt; &amp; verder<\/dc:title><dc:creator>GovChat-NL<\/dc:creator>/);
  assert.match(deck.read("[Content_Types].xml"), /presentationml\.presentation\.main\+xml/);
});

test("hidden control characters never reach a slide", async () => {
  const buffer = await powerpoint.renderPlain({ title: "Titel\u0000‮", markdown: "## Kop\u0007\nTekst​ hier", now: NOW });
  assertWellFormed(buffer);
  const deck = fixture.presentationSlides(buffer);
  assert.equal(deck.slides[0].text.split("\n")[0], "Titel");
  assert.equal(deck.slides[1].text, "Kop\nTekst hier");
});

test("a template is emptied on upload: only the design stays", async () => {
  const inspected = await powerpoint.inspectTemplate(fixture.asPotx(fixture.withEmbeddedOnSlide(fixture.houseStylePresentation())));
  const deck = fixture.presentationSlides(inspected.buffer);
  assert.equal(deck.slides.length, 0);
  // Sample slides, what only they used, the commenter's name and the thumbnail are gone.
  assert.equal(deck.names.some((name) => /slides\/|embeddings|commentAuthors|thumbnail/.test(name)), false);
  const everything = deck.names.map((name) => deck.read(name)).join("\n");
  assert.equal(everything.includes("Sanne Voorbeeld"), false);
  assert.equal(everything.includes("Vertrouwelijke voorbeelddia"), false);
  assert.equal(everything.includes("tracker.example"), false);
  assert.equal(everything.includes("<Company>"), false);
  assert.doesNotMatch(deck.read("[Content_Types].xml"), /template\.main|slide\+xml|commentAuthors/);
  // A placeholder PowerPoint split over several runs is found and joined.
  assert.deepEqual(inspected.placeholders.sort(), ["afdeling", "ai_vermelding", "datum"]);
  assert.deepEqual(inspected.fields, ["afdeling"]);
  assert.match(deck.read("ppt/slideMasters/slideMaster1.xml"), /<a:t>Gemeente Voorbeeldstad · \{\{afdeling\}\} · \{\{datum\}\}<\/a:t>/);
  assert.equal(inspected.styles.title.part, "ppt/slideLayouts/slideLayout1.xml");
  assert.deepEqual(inspected.styles.content.body, { idx: "1" });
});

test("templates with macros, lasting embedded objects or external references are refused", async () => {
  const template = fixture.houseStylePresentation();
  await refuses(powerpoint.inspectTemplate(fixture.withMacros(template)), "TEMPLATE_MACROS");
  await refuses(powerpoint.inspectTemplate(fixture.withExternalOnMaster(template)), "TEMPLATE_EXTERNAL_REFERENCE");
  await refuses(powerpoint.inspectTemplate(fixture.withEmbeddedOnLayout(template)), "TEMPLATE_EMBEDDED_OBJECT");
  await refuses(powerpoint.inspectTemplate(fixture.withoutContentLayout(template)), "TEMPLATE_INVALID");
  await refuses(powerpoint.inspectTemplate(Buffer.from("geen zip")), "TEMPLATE_NOT_POWERPOINT");
  await refuses(powerpoint.inspectTemplate(fixture.rewrite(template, (text) => { delete text["ppt/presentation.xml"]; })), "TEMPLATE_NOT_POWERPOINT");
  await refuses(powerpoint.inspectTemplate(fixture.rewrite(template, (text) => { text["../evil.xml"] = "x"; })), "TEMPLATE_INVALID");
  await refuses(powerpoint.inspectTemplate(Buffer.concat([template, Buffer.alloc(10 * 1024 * 1024)])), "TEMPLATE_TOO_LARGE");
});

test("a template keeps its house style and gets the text on its own layouts", async () => {
  const template = await powerpoint.inspectTemplate(fixture.houseStylePresentation());
  const buffer = await powerpoint.renderTemplate({ template, title: "Laadpalen", subtitle: "Voorstel", markdown: "## Plan\n- Punt", fields: { afdeling: "Ruimte & <Wonen>" }, now: NOW });
  assertWellFormed(buffer);
  const deck = fixture.presentationSlides(buffer);
  assert.equal(deck.slides.length, 2);
  assert.match(deck.read("ppt/theme/theme1.xml"), /0B5C4D[\s\S]*Georgia/);
  assert.equal(deck.text("ppt/slideMasters/slideMaster1.xml").includes("Gemeente Voorbeeldstad · Ruimte & <Wonen> · 15 december 2026"), true);
  // The master already shows the date, so the title slide does not repeat it.
  assert.equal(deck.slides[0].text, "Laadpalen\nVoorstel");
  assert.equal(deck.slides[1].text, "Plan\nPunt");
  // The stored template itself is not changed by a render.
  assert.match(fixture.presentationSlides(template.buffer).read("ppt/slideMasters/slideMaster1.xml"), /\{\{afdeling\}\}/);
  const empty = fixture.presentationSlides(await powerpoint.renderTemplate({ template, title: "T", markdown: "## K\nx", now: NOW }));
  assert.equal(empty.text("ppt/slideMasters/slideMaster1.xml").includes("Gemeente Voorbeeldstad ·  · 15 december 2026"), true);
});

test("the neutral design has the same shape as an inspected template", () => {
  const layouts = powerpoint.describeLayouts(neutralPackage());
  assert.deepEqual(layouts.title, { part: "ppt/slideLayouts/slideLayout1.xml", title: { type: "ctrTitle" }, subtitle: { type: "subTitle", idx: "1" } });
  assert.deepEqual(layouts.content.title, { type: "title" });
  assert.ok(layouts.content.frame.cx > 0 && layouts.content.frame.cy > 0);
});

test("the HTML view shows one card per slide and escapes everything the assistant wrote", () => {
  const html = slidesPreviewHtml({ title: "<script>alert(1)</script>", subtitle: "<img src=x onerror=alert(1)>", dateText: "15 december 2026", template: "<b>Huisstijl</b>",
    markdown: "## <i>Kop</i>\n- <a onclick=x>punt</a> [veilig](https://example.org)\n\n## Tabel\n| <b>A</b> |\n|---|\n| 1 |" });
  for (const tag of ["<script", "<img", "<b>", "<i>", "<a ", "href="]) assert.equal(html.toLowerCase().includes(tag), false, tag);
  assert.equal(html.match(/<section class="slide/g).length, 3);
  assert.match(html, /Dia 3 van 3/);
  assert.match(html, /&lt;i&gt;Kop&lt;\/i&gt;/);
});

test("the tool makes a presentation with the same rules as for Word: own setting, templates, owner-only file", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-office-ppt-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "data"));
  const store = createOfficeStore({ dataDir: path.join(root, "data"), publishDir: path.join(root, "publish"),
    env: { GOVCHAT_OFFICE_POWERPOINT_TEMPLATE_MODE: "required", GOVCHAT_OFFICE_WORD_ENABLED: "false" }, now: () => NOW.getTime() });
  const tool = createOfficeTool({ store, now: () => NOW.getTime() });
  const failsWith = (promise, code) => assert.rejects(promise, (error) => error instanceof OfficeError && error.code === code, code);
  // Each type has its own switch and template rule.
  assert.deepEqual(store.settings().powerpoint, { enabled: true, template_mode: "required", edit_enabled: true });
  assert.deepEqual(store.settings().word, { enabled: false, template_mode: "optional", edit_enabled: true });
  const request = { action: "create", title: "Laadpalen", markdown: "## Plan\n- Punt" };
  await failsWith(tool("powerpoint", USER, request), "TEMPLATE_REQUIRED_UNAVAILABLE");
  const added = store.addTemplate("powerpoint", "Huisstijl.potx", await powerpoint.inspectTemplate(fixture.houseStylePresentation()));
  assert.equal(fs.existsSync(path.join(root, "data/office-templates", `${added.id}.pptx`)), true);
  // A Word request never sees PowerPoint templates.
  assert.deepEqual(store.listTemplates("word"), []);
  const listed = await tool("powerpoint", USER, { action: "templates" });
  assert.deepEqual(listed.templates.map((template) => [template.name, template.fields]), [["Huisstijl", ["afdeling"]]]);
  await failsWith(tool("powerpoint", USER, { ...request, template: "geen" }), "TEMPLATE_REQUIRED");
  const made = await tool("powerpoint", USER, { ...request, fields: { afdeling: "Ruimte", kenmerk: "X" } });
  assert.equal(made.file.template, "Huisstijl");
  assert.deepEqual(made.ignored_fields, ["kenmerk"]);
  assert.match(made.file.download_url, /^\/govchat-api\/office\/files\/[a-f0-9]{32}\/Laadpalen\.pptx$/);
  const id = made.file.download_url.split("/")[4];
  assert.equal(fixture.presentationSlides(store.readFile(USER, id).buffer).slides.length, 2);
  const view = store.readFile(USER, id, { preview: true }).buffer.toString();
  assert.match(view, /Dia 2 van 2/);
  assert.match(view, /sjabloon “Huisstijl”/);
  assert.equal(store.readFile("user-bbbbbbbb", id), null);
  await failsWith(tool("powerpoint", USER, { ...request, markdown: Array.from({ length: 200 }, (_, i) => `## Dia ${i}\nTekst`).join("\n") }), "INVALID_INPUT");
  store.saveSettings({ powerpoint: { enabled: false } });
  await failsWith(tool("powerpoint", USER, request), "TOOL_DISABLED");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "publish/office-config.json"))), { schemaVersion: 1, word: { enabled: false, edit_enabled: false }, powerpoint: { enabled: false, edit_enabled: false }, excel: { enabled: true, edit_enabled: true } });
});
