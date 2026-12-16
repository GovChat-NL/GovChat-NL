"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fixture = require("./template-fixture");
const word = require(fixture.admin + "/lib/office-word");
const { parseMarkdown, inlines } = require(fixture.admin + "/lib/office-markdown");

const MARKDOWN = ["## Aanleiding", "Tekst met **vet**, *cursief* en een [link](https://example.org/nota).", "",
  "- Eerste punt", "  - Onderliggend punt", "", "1. Stap een", "2. Stap twee", "", "Tussentekst", "", "1. Opnieuw een",
  "", "| Wijk | Aantal |", "|---|---|", "| Centrum | 48 |", "", "> Citaat", "", "```", "regel <code>", "```"].join("\n");

test("markdown becomes a block model with headings, lists, tables, quotes and code", () => {
  const blocks = parseMarkdown(MARKDOWN);
  assert.deepEqual(blocks.map((block) => block.type), ["heading", "paragraph", "item", "item", "item", "item", "paragraph", "item", "table", "quote", "code"]);
  assert.equal(blocks[0].level, 2);
  assert.deepEqual(blocks[1].inlines.filter((part) => part.bold || part.italic || part.link).map((part) => part.text), ["vet", "cursief", "link"]);
  assert.equal(blocks[3].level, 1);
  // Each numbered list starts again at 1.
  assert.deepEqual(blocks.filter((block) => block.ordered).map((block) => block.start), [true, false, true]);
  assert.equal(blocks[8].rows.length, 2);
  assert.deepEqual(blocks[10].lines, ["regel <code>"]);
});

test("unsafe link targets and hidden control characters never reach the document", () => {
  for (const target of ["javascript:alert", "file:///etc/passwd", "/govchat-api/admin", "data:text/html,x", "\\\\server\\share"]) {
    const parts = inlines(`[klik](${target})`);
    assert.equal(parts.some((part) => part.link), false, target);
    assert.equal(parts.map((part) => part.text).join(""), "klik");
  }
  assert.equal(inlines("a\u0000b\u202Ec\u200Bd").map((part) => part.text).join(""), "abcd");
  assert.equal(inlines("snake_case_naam blijft heel")[0].text, "snake_case_naam blijft heel");
});

test("the neutral layout holds the content, an AI notice and no active content", async () => {
  const buffer = await word.renderPlain({ title: "Memo <b>laadpalen</b>", subtitle: "Stand van zaken", markdown: MARKDOWN, now: new Date("2026-12-15T10:00:00Z") });
  const text = fixture.documentText(buffer);
  assert.match(text.body, /Memo <b>laadpalen<\/b>/);
  assert.match(text.body, /15 december 2026/);
  assert.match(text.body, /Aanleiding[\s\S]*Eerste punt[\s\S]*Centrum[\s\S]*Citaat[\s\S]*regel <code>/);
  assert.match(text.all, /Opgesteld met hulp van AI/);
  assert.doesNotMatch(text.xml, /<b>|w:fldSimple|w:instrText|w:object/);
  const names = Object.keys(text.files);
  assert.equal(names.some((name) => /vba|embeddings|activeX/i.test(name)), false);
  const external = names.filter((name) => name.endsWith(".rels")).flatMap((name) => Buffer.from(text.files[name]).toString().match(/<Relationship\b[^>]*TargetMode="External"[^>]*>/g) || []);
  assert.deepEqual(external.map((relation) => relation.match(/Target="([^"]+)"/)[1]), ["https://example.org/nota"]);
});

test("a template is cleaned on upload: path of the author's template, author name and .dotx type", async () => {
  const original = fixture.asDotx(fixture.withAttachedTemplate(await fixture.houseStyleTemplate()));
  const template = await word.inspectTemplate(original);
  const files = fixture.documentText(template.buffer).files;
  const read = (name) => Buffer.from(files[name]).toString();
  assert.doesNotMatch(read("word/settings.xml"), /attachedTemplate/);
  assert.doesNotMatch(read("word/_rels/settings.xml.rels"), /C:\/Users/);
  assert.doesNotMatch(read("docProps/core.xml"), /Voornaam Achternaam/);
  assert.match(read("[Content_Types].xml"), /wordprocessingml\.document\.main\+xml/);
  assert.doesNotMatch(read("[Content_Types].xml"), /template\.main\+xml/);
  assert.deepEqual([...template.placeholders].sort(), ["afdeling", "datum", "inhoud", "ondertitel", "titel"]);
  assert.deepEqual(template.fields, ["afdeling"]);
  assert.deepEqual(template.styles.headings.slice(0, 3), ["Kop1", "Kop2", "Kop3"]);
  assert.equal(template.styles.title, "Titel");
});

test("templates with macros, embedded objects or external references are refused", async () => {
  const base = await fixture.houseStyleTemplate();
  const cases = [
    [fixture.withMacros(base), "TEMPLATE_MACROS"],
    [fixture.rewrite(base, (files, text, set) => set("[Content_Types].xml", text("[Content_Types].xml").replace(fixture.DOCX, "application/vnd.ms-word.document.macroEnabled.main+xml"))), "TEMPLATE_MACROS"],
    [fixture.withEmbeddedObject(base), "TEMPLATE_EMBEDDED_OBJECT"],
    [fixture.withExternal(base, "image", "https://tracker.example/pixel.png"), "TEMPLATE_EXTERNAL_REFERENCE"],
    [fixture.withExternal(base, "oleObject", "file://server/share/data.xlsx"), "TEMPLATE_EXTERNAL_REFERENCE"],
    [Buffer.from("geen zipbestand"), "TEMPLATE_NOT_WORD"],
    [fixture.rewrite(base, (files) => { delete files["word/document.xml"]; }), "TEMPLATE_NOT_WORD"],
    [fixture.rewrite(base, (files, text, set) => set("../buiten.txt", "x")), "TEMPLATE_INVALID"],
  ];
  for (const [buffer, code] of cases) {
    await assert.rejects(word.inspectTemplate(buffer), (error) => error instanceof word.TemplateError && error.code === code, code);
  }
  // A hyperlink in the template itself is allowed.
  await word.inspectTemplate(fixture.withExternal(base, "hyperlink", "https://example.org/"));
});

test("a template keeps its house style and gets the content at its placeholders", async () => {
  const template = await word.inspectTemplate(await fixture.houseStyleTemplate());
  const buffer = await word.renderTemplate({ template, title: "Memo laadpalen", subtitle: "Stand van zaken", markdown: MARKDOWN,
    fields: { afdeling: "Ruimte & Mobiliteit" }, now: new Date("2026-12-15T10:00:00Z") });
  const text = fixture.documentText(buffer);
  assert.match(text.body, /Memo laadpalen\nStand van zaken\n[\s\S]*15 december 2026[\s\S]*Ruimte & Mobiliteit[\s\S]*Aanleiding/);
  assert.doesNotMatch(text.all, /\{\{/);
  assert.match(text.all, /GEMEENTE VOORBEELDSTAD/);
  // Headings use the template's own (Dutch) heading style.
  assert.match(text.xml, /<w:pStyle w:val="Kop2"\/>/);
  assert.doesNotMatch(text.xml, /w:val="Heading2"/);
});

test("without placeholders the title and content go at the end, before the page settings", async () => {
  const template = await word.inspectTemplate(await fixture.houseStyleTemplate({ placeholders: [], fields: [] }));
  assert.deepEqual(template.placeholders, []);
  const text = fixture.documentText(await word.renderTemplate({ template, title: "Brief", markdown: "Geachte heer, mevrouw," }));
  assert.match(text.body, /Brief\nGeachte heer, mevrouw,/);
  assert.match(text.xml, /<w:pStyle w:val="Titel"\/>/);
  assert.ok(text.xml.lastIndexOf("Geachte") < text.xml.lastIndexOf("<w:sectPr"));
});

test("unfilled template fields are emptied and the AI notice placeholder is filled", async () => {
  const template = await word.inspectTemplate(await fixture.houseStyleTemplate({ placeholders: ["titel", "inhoud", "ai_vermelding"], fields: ["kenmerk"] }));
  const text = fixture.documentText(await word.renderTemplate({ template, title: "Notitie", markdown: "Tekst", fields: {} }));
  assert.doesNotMatch(text.all, /\{\{|kenmerk\}\}/);
  assert.match(text.all, /Opgesteld met hulp van AI/);
});

test("file names are reduced to safe characters", () => {
  assert.equal(word.safeFilename("../../etc/passwd"), "etc-passwd");
  assert.equal(word.safeFilename('Memo: "laadpalen" 2027?'), "Memo-laadpalen-2027");
  assert.equal(word.safeFilename("<>"), "document");
});

test("the HTML view escapes everything the assistant wrote", () => {
  const { previewHtml } = require(fixture.admin + "/lib/office-preview");
  const html = previewHtml({ title: "<script>alert(1)</script>", subtitle: "a & b", dateText: "15 december 2026", template: 'Memo "x"<i>',
    fields: { afdeling: "<img src=x onerror=alert(1)>" }, markdown: "## <b>Kop</b>\n[klik](https://example.org/?a=1&b=\"2)\n\n| <td> |\n|---|\n| <script>x</script> |\n\n```\n</pre><script>\n```" });
  for (const tag of ["<script", "<img", "<b>", "<i>", "<a ", "href="]) assert.equal(html.toLowerCase().includes(tag), false, tag);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<h3>&lt;b&gt;Kop&lt;\/b&gt;<\/h3>/);
});

test("a memo header keeps its line breaks and struck-through text is struck through", async () => {
  const markdown = "Aan: wethouder Wonen  \nVan: team Beleid\\\nDatum: 15 december\nzelfde regel\n\nPad C:\\\n\n~~oud~~ nieuw";
  const blocks = parseMarkdown(markdown);
  assert.deepEqual(blocks[0].inlines.map((part) => (part.break ? "<br>" : part.text)), ["Aan: wethouder Wonen", "<br>", "Van: team Beleid", "<br>", "Datum: 15 december zelfde regel"]);
  // A renderer that ignores breaks still gets a space between the lines.
  assert.equal(blocks[0].inlines.map((part) => part.text).join(""), "Aan: wethouder Wonen Van: team Beleid Datum: 15 december zelfde regel");
  assert.equal(blocks[1].inlines.map((part) => part.text).join(""), "Pad C:\\");
  assert.deepEqual(blocks[2].inlines, [{ text: "oud", strike: true }, { text: " nieuw" }]);
  const { xml } = fixture.documentText(await word.renderPlain({ title: "Notitie", markdown }));
  assert.match(xml, /Aan: wethouder Wonen<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t[^>]*>Van: team Beleid</);
  assert.match(xml, /<w:strike\/><\/w:rPr><w:t[^>]*>oud</);
  // A <br> in a table cell is a line break as well; other tags stay text.
  const cell = parseMarkdown("| Actie |\n|---|\n| Bellen<br>Mailen<BR/>**Klaar** <b>x</b> |")[0].rows[1][0];
  assert.deepEqual(cell.map((part) => (part.break ? "<br>" : part.text)), ["Bellen", "<br>", "Mailen", "<br>", "Klaar", " <b>x</b>"]);
  const { previewHtml } = require(fixture.admin + "/lib/office-preview");
  const html = previewHtml({ title: "Notitie", markdown });
  assert.match(html, /Aan: wethouder Wonen<br>Van: team Beleid<br>Datum/);
  assert.match(html, /<s>oud<\/s> nieuw/);
});
