"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fixture = require("./workbook-fixture");
const excel = require(fixture.admin + "/lib/office-excel");
const { TemplateError, AI_NOTE } = require(fixture.admin + "/lib/office-package");
const { sheetsPreviewHtml } = require(fixture.admin + "/lib/office-preview");
const { createOfficeStore, OfficeError } = require(fixture.admin + "/lib/office-store");
const { createOfficeTool } = require(fixture.admin + "/lib/office-tools");

const NOW = new Date("2026-12-15T10:00:00Z");
const USER = "user-aaaaaaaa";
const refuses = (promise, code) => assert.rejects(promise, (error) => error instanceof TemplateError && error.code === code, code);
const TABLE = ["## Laadpalen per wijk", "| Wijk | Geplaatst | Kosten | Aandeel | Start | Code |", "|---|---|---|---|---|---|",
  "| Centrum | 42 | € 120.000 | 25% | 2027-03-01 | 0123 |", "| Noord | 1.031 | € 220.000,50 | 45,5% | 1-4-2027 | A-7 |",
  "| **Totaal** | =SUM(B2:B3) | =som(C2;C3) | =B2/B4 | | |"].join("\n");

// Every XML part must be well-formed: one unescaped character makes Excel refuse the whole file.
function assertWellFormed(buffer) {
  const { files, read } = fixture.workbookSheets(buffer);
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

test("cells become numbers, amounts, percentages and dates; codes and unknown notations stay text", () => {
  const value = (text) => { const { kind, value: v, format } = excel.cell(text, [{ text }]); return [kind, v, ...(format ? [format] : [])]; };
  assert.deepEqual(value("42"), ["number", 42, "general"]);
  assert.deepEqual(value("-3,5"), ["number", -3.5, "general"]);
  assert.deepEqual(value("1.031"), ["number", 1031, "integer"]);
  assert.deepEqual(value("1.234.567,89"), ["number", 1234567.89, "decimal"]);
  assert.deepEqual(value("1,234.5"), ["number", 1234.5, "decimal"]);
  // Three decimals after a zero are a decimal number, not a group of thousands and not text.
  assert.deepEqual(value("0,125"), ["number", 0.125, "general"]);
  assert.deepEqual(value("-0.125"), ["number", -0.125, "general"]);
  assert.deepEqual(value("0,125 %"), ["number", 0.00125, "percent2"]);
  assert.deepEqual(value("€ 0,125"), ["number", 0.125, "euro"]);
  assert.deepEqual(value("0,5"), ["number", 0.5, "general"]);
  assert.deepEqual(value("2027"), ["number", 2027, "general"]);
  assert.deepEqual(value("€ 120.000"), ["number", 120000, "euro0"]);
  assert.deepEqual(value("€220.000,50"), ["number", 220000.5, "euro"]);
  assert.deepEqual(value("45,5 %"), ["number", 0.455, "percent2"]);
  assert.deepEqual(value("2027-03-01"), ["number", 46447, "date"]);
  assert.deepEqual(value("1-3-2027"), ["number", 46447, "date"]);
  // A leading zero means a code or phone number; an impossible date and a very long number are not guessed at.
  for (const text of ["0123", "0612345678", "31-02-2027", "12345678901234567890", "12 stuks", "A-7", "1.23.4", ""]) assert.deepEqual(value(text), ["text", text]);
  assert.deepEqual(excel.cell("**€ 5**", [{ text: "€ 5", bold: true }]), { kind: "number", value: 5, format: "euro0", bold: true });
});

test("a formula is only written when it calculates with cells of the sheet itself", () => {
  const formula = (text) => { const made = excel.cell(text, [{ text }]); return made.kind === "formula" ? made.value : null; };
  assert.equal(formula("=SUM(B2:B5)"), "SUM(B2:B5)");
  assert.equal(formula("= som( b2 ; b5 ) * 1,5".replace(",", ".")), "SUM(B2,B5)*1.5");
  assert.equal(formula("=IF(B2>10,C2,0)"), "IF(B2>10,C2,0)");
  assert.equal(formula("=B2*C2+D2*E2"), "B2*C2+D2*E2");
  assert.equal(formula("=ROUND($B$2/B4,2)"), "ROUND($B$2/B4,2)");
  for (const text of ["=HYPERLINK(\"https://evil.example\",\"klik\")", "=WEBSERVICE(A1)", "=cmd|'/c calc'!A1", "=[boek.xlsx]Blad1!A1", "=Blad2!A1", "=INDIRECT(A1)",
    "=DDE(\"cmd\",\"/c calc\",\"x\")", "=EXEC(A1)", "=A1&\"x\"", "=", `=${"A1+".repeat(80)}A1`, "=SUM(A1:A2)+IMPORTXML(A1)", "=@SUM(A1)", "=1+cmd"]) {
    const made = excel.cell(text, [{ text }]);
    assert.equal(made.kind, "text", text);
    assert.equal(made.value, text);
  }
  // Emphasis around a product must not swallow the asterisks of the formula.
  const [, row] = excel.planWorkbook("| A | B | C |\n|---|---|---|\n| 2 | 3 | =A2*B2*1 |").sheets[0].rows;
  assert.deepEqual(row[2], { kind: "formula", value: "A2*B2*1", format: "general", bold: false });
});

test("tables become sheets named after their heading; other text becomes notes", () => {
  const plan = excel.planWorkbook(["Inleiding.", TABLE, "", "- Punt", "1. Stap", "", "## Planning: 2027/2028 [concept]", "| Stap |", "|---|", "| Aanbesteden |", "", "| Stap |", "|---|", "| Gunnen |"].join("\n"), ["Voorblad", "planning 2027 2028 concept"]);
  assert.deepEqual(plan.sheets.map((sheet) => sheet.name), ["Laadpalen per wijk", "Planning 2027 2028 concept (2)", "Planning 2027 2028 concept (3)"]);
  assert.deepEqual(plan.notes.map((note) => note.text), ["Inleiding.", "Laadpalen per wijk", "• Punt", "1. Stap"]);
  const rows = plan.sheets[0].rows;
  assert.equal(rows[0].every((entry) => entry.header && entry.kind === "text"), true);
  // A formula shows its result like the numbers above it.
  assert.deepEqual(rows[3].map((entry) => [entry.kind, entry.format]), [["text", undefined], ["formula", "integer"], ["formula", "euro"], ["formula", "percent2"], ["text", undefined], ["text", undefined]]);
  assert.equal(rows[3][0].bold, true);
  assert.throws(() => excel.planWorkbook("Alleen tekst, geen tabel."), excel.NoTableError);
  assert.throws(() => excel.planWorkbook(Array.from({ length: 60 }, (_, i) => `## T${i}\n| A |\n|---|\n| 1 |\n`).join("\n")), RangeError);
  assert.equal(excel.planWorkbook(`| ${"x".repeat(40)} |\n|---|\n| 1 |`, []).sheets[0].name, "Blad1");
});

test("the neutral workbook holds typed cells, a filter, a notes sheet with the AI notice and no active content", async () => {
  const buffer = await excel.renderPlain({ title: "Laadpalen <2027> & verder", subtitle: "Stand \"A\"", markdown: `Toelichting met <b> & teken.\n\n${TABLE}`, now: NOW });
  assertWellFormed(buffer);
  const book = fixture.workbookSheets(buffer);
  assert.deepEqual(book.sheets.map((sheet) => sheet.name), ["Laadpalen per wijk", excel.NOTES_SHEET]);
  const { cells, xml } = book.sheets[0];
  assert.equal(cells.A1.text, "Wijk");
  assert.equal(cells.B2.number, 42);
  assert.equal(cells.B3.number, 1031);
  assert.equal(cells.C3.number, 220000.5);
  assert.equal(cells.D3.number, 0.455);
  assert.equal(cells.E2.number, 46447);
  assert.equal(cells.F2.text, "0123");
  assert.deepEqual([cells.B4.formula, cells.C4.formula, cells.D4.formula], ["SUM(B2:B3)", "SUM(C2,C3)", "B2/B4"]);
  assert.equal(cells.A4.text, "Totaal");
  assert.notEqual(cells.A4.style, cells.A2.style);
  assert.notEqual(cells.C2.style, cells.B2.style);
  assert.match(xml, /<pane ySplit="1"[^>]*state="frozen"\/>/);
  assert.match(xml, /<autoFilter ref="A1:F4"\/>/);
  assert.match(book.read("xl/workbook.xml"), /<definedName name="_xlnm\._FilterDatabase" localSheetId="0" hidden="1">'Laadpalen per wijk'!\$A\$1:\$F\$4<\/definedName><\/definedNames><calcPr fullCalcOnLoad="1"\/>/);
  const notes = Object.values(book.sheet(excel.NOTES_SHEET).cells).map((entry) => entry.text).filter(Boolean);
  assert.deepEqual(notes, ["Laadpalen <2027> & verder", "Stand \"A\"", "15 december 2026", AI_NOTE, "Toelichting met <b> & teken."]);
  // Every style a cell uses exists.
  const styles = Number(book.read("xl/styles.xml").match(/<cellXfs count="(\d+)"/)[1]);
  for (const sheet of book.sheets) for (const entry of Object.values(sheet.cells)) assert.ok(entry.style < styles);
  assert.equal(book.names.some((name) => /vba|externalLinks|connections|embeddings|activeX|drawing|media/i.test(name)), false);
  assert.equal(book.names.filter((name) => name.endsWith(".rels")).map((name) => book.read(name)).join("").includes("External"), false);
  assert.match(book.read("docProps/core.xml"), /<dc:title>Laadpalen &lt;2027&gt; &amp; verder<\/dc:title><dc:creator>GovChat-NL<\/dc:creator>/);
});

test("a rejected formula and hidden control characters are stored as inert text", async () => {
  const buffer = await excel.renderPlain({ title: "T", now: NOW, markdown: "| A\u0007 | B |\n|---|---|\n| =HYPERLINK(\"https://evil.example\") | tekst​‮ hier |" });
  assertWellFormed(buffer);
  const { cells, xml } = fixture.workbookSheets(buffer).sheets[0];
  assert.equal(cells.A1.text, "A");
  assert.equal(cells.A2.text, "=HYPERLINK(\"https://evil.example\")");
  assert.equal(cells.A2.formula, undefined);
  assert.equal(cells.B2.text, "tekst hier");
  assert.equal(xml.includes("<f>"), false);
});

test("a template is cleaned on upload and refused when it reaches outside the workbook", async () => {
  const template = fixture.houseStyleWorkbook();
  const inspected = await excel.inspectTemplate(fixture.asXltx(template));
  const book = fixture.workbookSheets(inspected.buffer);
  const everything = book.names.map((name) => book.read(name)).join("\n");
  assert.equal(everything.includes("Sanne Voorbeeld"), false);
  assert.equal(everything.includes("<Company>"), false);
  assert.doesNotMatch(book.read("[Content_Types].xml"), /template\.main/);
  assert.deepEqual(inspected.placeholders.sort(), ["afdeling", "ai_vermelding", "datum", "ondertitel", "titel"]);
  assert.deepEqual(inspected.fields, ["afdeling"]);
  assert.equal(book.sheet("Voorblad").cells.A5.text, "Afdeling: {{afdeling}}");
  await refuses(excel.inspectTemplate(fixture.withMacros(template)), "TEMPLATE_MACROS");
  await refuses(excel.inspectTemplate(fixture.withExternalLink(template)), "TEMPLATE_EXTERNAL_REFERENCE");
  await refuses(excel.inspectTemplate(fixture.withConnection(template)), "TEMPLATE_EXTERNAL_REFERENCE");
  await refuses(excel.inspectTemplate(fixture.withExternalPicture(template)), "TEMPLATE_EXTERNAL_REFERENCE");
  await refuses(excel.inspectTemplate(fixture.withEmbeddedObject(template)), "TEMPLATE_EMBEDDED_OBJECT");
  await refuses(excel.inspectTemplate(Buffer.from("geen zip")), "TEMPLATE_NOT_EXCEL");
  await refuses(excel.inspectTemplate(fixture.rewrite(template, (text) => { delete text["xl/styles.xml"]; })), "TEMPLATE_NOT_EXCEL");
  await refuses(excel.inspectTemplate(fixture.rewrite(template, (text) => { text["xl/styles.xml"] = "<styleSheet/>"; })), "TEMPLATE_INVALID");
  await refuses(excel.inspectTemplate(Buffer.concat([template, Buffer.alloc(10 * 1024 * 1024)])), "TEMPLATE_TOO_LARGE");
});

test("a template keeps its sheets and theme; the generated sheets come after them", async () => {
  const template = await excel.inspectTemplate(fixture.houseStyleWorkbook());
  const buffer = await excel.renderTemplate({ template, title: "Laadpalen", subtitle: "", markdown: `Toelichting.\n\n${TABLE}`, fields: { afdeling: "Ruimte & <Wonen>" }, now: NOW });
  assertWellFormed(buffer);
  const book = fixture.workbookSheets(buffer);
  assert.deepEqual(book.sheets.map((sheet) => sheet.name), ["Voorblad", "Laadpalen per wijk", excel.NOTES_SHEET]);
  assert.deepEqual(Object.values(book.sheet("Voorblad").cells).map((entry) => entry.text),
    ["Gemeente Voorbeeldstad", "Laadpalen", "", "Datum: 15 december 2026", "Afdeling: Ruimte & <Wonen>", AI_NOTE]);
  assert.match(book.read("xl/theme/theme1.xml"), /0B5C4D/);
  // The new sheet did not take the place of the cover sheet's file, and its filter points at the right tab.
  assert.notEqual(book.sheet("Laadpalen per wijk").file, book.sheet("Voorblad").file);
  assert.match(book.read("xl/workbook.xml"), /localSheetId="1" hidden="1">'Laadpalen per wijk'!/);
  // With a template the notes sheet only holds the text; the template decides about the AI notice.
  assert.deepEqual(Object.values(book.sheet(excel.NOTES_SHEET).cells).map((entry) => entry.text), ["Toelichting."]);
  // The stored template itself is not changed by a render.
  assert.equal(fixture.workbookSheets(template.buffer).sheet("Voorblad").cells.A2.text, "{{titel}}");
  const second = fixture.workbookSheets(await excel.renderTemplate({ template, title: "T", markdown: "## Voorblad\n| A |\n|---|\n| 1 |", now: NOW }));
  assert.deepEqual(second.sheets.map((sheet) => sheet.name), ["Voorblad", "Voorblad (2)"]);
  assert.equal(Object.values(second.sheet("Voorblad").cells)[4].text, "Afdeling: ");
  // A sheet name in the template is read as written: "&amp;lt;" is the text "&lt;", not "<".
  const odd = await excel.inspectTemplate(fixture.rewrite(fixture.houseStyleWorkbook(), (text) => { text["xl/workbook.xml"] = text["xl/workbook.xml"].replace('name="Voorblad"', 'name="A &amp;lt; B"'); }));
  const third = fixture.workbookSheets(await excel.renderTemplate({ template: odd, title: "T", markdown: "## A &lt; B\n| A |\n|---|\n| 1 |", now: NOW }));
  assert.equal(third.sheets.length, 2);
  assert.match(third.read("xl/workbook.xml"), /name="A &amp;lt; B \(2\)"/);
});

test("the HTML view shows the sheets and escapes everything the assistant wrote", () => {
  const html = sheetsPreviewHtml({ title: "<script>alert(1)</script>", template: "<b>Huisstijl</b>",
    markdown: "<img src=x onerror=alert(1)>\n\n## <i>Blad</i>\n| <b>A</b> | B |\n|---|---|\n| <a onclick=x>cel</a> | =SUM(B3:B4) |\n| x | € 1.250,50 |" });
  for (const tag of ["<script", "<img", "<b>", "<i>", "<a ", "href=", "onclick=x>"]) assert.equal(html.toLowerCase().includes(tag), false, tag);
  assert.match(html, /<td class="formula">=SUM\(B3:B4\)<\/td>/);
  assert.match(html, /<td class="num">€ 1\.250,50<\/td>/);
  assert.match(html, /Excel rekent ze uit/);
});

test("the tool makes a workbook with its own setting, templates and an owner-only file", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-office-xlsx-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "data"));
  const store = createOfficeStore({ dataDir: path.join(root, "data"), publishDir: path.join(root, "publish"),
    env: { GOVCHAT_OFFICE_EXCEL_TEMPLATE_MODE: "required", GOVCHAT_OFFICE_POWERPOINT_ENABLED: "false" }, now: () => NOW.getTime() });
  const tool = createOfficeTool({ store, now: () => NOW.getTime() });
  const failsWith = (promise, code) => assert.rejects(promise, (error) => error instanceof OfficeError && error.code === code, code);
  assert.deepEqual(store.settings().excel, { enabled: true, template_mode: "required", edit_enabled: true });
  const request = { action: "create", title: "Laadpalen", markdown: TABLE };
  await failsWith(tool("excel", USER, request), "TEMPLATE_REQUIRED_UNAVAILABLE");
  const added = store.addTemplate("excel", "Huisstijl.xltx", await excel.inspectTemplate(fixture.houseStyleWorkbook()));
  assert.equal(fs.existsSync(path.join(root, "data/office-templates", `${added.id}.xlsx`)), true);
  assert.deepEqual(store.listTemplates("word"), []);
  assert.deepEqual((await tool("excel", USER, { action: "templates" })).templates.map((template) => [template.name, template.fields]), [["Huisstijl", ["afdeling"]]]);
  // Without a table there is nothing to put in a workbook, and nothing is stored.
  await assert.rejects(tool("excel", USER, { ...request, markdown: "Alleen tekst." }), (error) => error.code === "INVALID_INPUT" && /tabel/.test(error.message));
  const made = await tool("excel", USER, { ...request, fields: { afdeling: "Ruimte" } });
  assert.equal(made.file.template, "Huisstijl");
  assert.match(made.file.download_url, /^\/govchat-api\/office\/files\/[a-f0-9]{32}\/Laadpalen\.xlsx$/);
  const id = made.file.download_url.split("/")[4];
  assert.deepEqual(fixture.workbookSheets(store.readFile(USER, id).buffer).sheets.map((sheet) => sheet.name), ["Voorblad", "Laadpalen per wijk"]);
  assert.match(store.readFile(USER, id, { preview: true }).buffer.toString(), /sjabloon “Huisstijl”/);
  assert.equal(store.readFile("user-bbbbbbbb", id), null);
  store.saveSettings({ excel: { enabled: false } });
  await failsWith(tool("excel", USER, request), "TOOL_DISABLED");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "publish/office-config.json"))), { schemaVersion: 1, word: { enabled: true, edit_enabled: true }, powerpoint: { enabled: false, edit_enabled: false }, excel: { enabled: false, edit_enabled: false } });
});
