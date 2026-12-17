"use strict";
// Changing a file a user uploaded: what the assistant is shown, what an edit
// touches and leaves alone, which files are refused and who may use the result.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fixture = require("./template-fixture");
const presentations = require("./presentation-fixture");
const workbooks = require("./workbook-fixture");

const lib = (name) => require(`${fixture.admin}/lib/${name}`);
const adminRequire = (name) => { try { return require(require.resolve(name, { paths: [fixture.admin] })); } catch { return require(name); } };
const { unzipSync, strFromU8 } = adminRequire("fflate");
const { XMLValidator } = adminRequire("fast-xml-parser");
const { createOfficeStore, OfficeError } = lib("office-store");
const { createOfficeTool, CREATES_PER_HOUR } = lib("office-tools");
const word = lib("office-word");
const excel = lib("office-excel");
const powerpoint = lib("office-powerpoint");
const editWord = lib("office-edit-word");
const editExcel = lib("office-edit-excel");
const editPowerpoint = lib("office-edit-powerpoint");
const { openUpload } = lib("office-upload");
const { Tracked, elements, replaceInSegments } = lib("office-xml");

const USER = "user-aaaaaaaa";
const OTHER = "user-bbbbbbbb";
const part = (buffer, name) => strFromU8(unzipSync(buffer)[name]);
const rejects = (promise, code, pattern) => assert.rejects(promise, (error) => error instanceof OfficeError && error.code === code && (!pattern || pattern.test(error.message)), code);

/** Every XML part of the package must still be well-formed after an edit. */
function assertWellFormed(buffer) {
  for (const [name, data] of Object.entries(unzipSync(buffer))) {
    if (!/\.(xml|rels)$/.test(name)) continue;
    const result = XMLValidator.validate(strFromU8(data));
    assert.equal(result, true, `${name}: ${JSON.stringify(result.err || "")}`);
  }
}

const memo = () => word.renderPlain({ title: "Memo fietspaden", subtitle: "Concept", now: new Date("2026-12-15T10:00:00Z"),
  markdown: "## Aanleiding\nDe gemeente wil in **2027** drie fietspaden vernieuwen.\n\n- Eerste punt\n- Tweede punt\n\n## Kosten\n| Straat | Kosten |\n|---|---|\n| Dorpsstraat | € 10.000 |\n| Kerkweg | € 7.500 |\n\n## Advies\nStart met de Dorpsstraat." });
const book = () => excel.renderPlain({ title: "Laadpalen", now: new Date("2026-12-15T10:00:00Z"),
  markdown: "## Laadpalen\n| Wijk | Aantal | Kosten | Datum |\n|---|---|---|---|\n| Noord | 27 | € 1.250,50 | 2027-03-01 |\n| Zuid | 31 | € 2.000 | 2027-04-01 |\n| Totaal | =SUM(B2:B3) | =SUM(C2:C3) | |" });
const deck = () => powerpoint.renderPlain({ title: "Voortgang fietspaden", subtitle: "Raadscommissie", now: new Date("2026-12-15T10:00:00Z"),
  markdown: "## Stand van zaken\n- Dorpsstraat gereed\n  - Asfalt ligt er\n- Kerkweg in uitvoering\n\n## Kosten\n| Straat | Kosten |\n|---|---|\n| Dorpsstraat | 10.000 |\n\n## Planning\nOplevering in **maart**." });

// ── The helpers that keep the rest of a file untouched ───────────────
test("a replacement can run over several text pieces and keeps the pieces it does not touch", () => {
  const segments = ["Hallo ", "we", "reld en wereld", "!"].map((text) => ({ text }));
  const once = replaceInSegments(segments, "Hallo wereld", "Dag aarde");
  assert.equal(once.count, 1);
  assert.deepEqual(once.changes.map((change) => change.value).reverse(), ["Dag aarde", "", " en wereld"]);
  const all = replaceInSegments(segments, "wereld", "X", { all: true });
  assert.equal(all.count, 2);
  assert.deepEqual(all.changes.map((change) => change.value).reverse(), ["X", " en X"]);
  assert.deepEqual(replaceInSegments(segments, "maan", "X"), { count: 0, changes: [] });
});

test("ranges follow the text while it changes, and comments or CDATA are never read as tags", () => {
  const tracked = new Tracked("<a><p>een</p><!-- <p>niet</p> --><p>twee</p><![CDATA[<p>ook niet</p>]]></a>");
  const [one, two] = elements(tracked.text, "p").map((range) => tracked.track({ start: range.start, end: range.end }));
  assert.equal(elements(tracked.text, "p").length, 2);
  tracked.splice(one.end, one.end, "<p>nieuw</p>");
  assert.equal(tracked.slice(one), "<p>een</p>");
  assert.equal(tracked.slice(two), "<p>twee</p>");
  tracked.splice(two.start, two.start, "<x/>");
  assert.equal(tracked.slice(two), "<p>twee</p>");
  tracked.splice(one.start, one.end, "");
  assert.equal(one.gone, true);
  assert.equal(tracked.slice(two), "<p>twee</p>");
  // An element that is never closed is not offered for editing.
  assert.equal(elements("<a><p>open</a>", "p").length, 0);
});

// ── Which files may be changed ───────────────────────────────────────
test("a file with macros, of another kind or that cannot be read with certainty is refused", async () => {
  const document = await memo();
  const sheets = await book();
  const slides = await deck();
  assert.ok(openUpload(document, "word")["word/document.xml"]);
  assert.throws(() => openUpload(fixture.withMacros(document), "word"), (error) => error.code === "UPLOAD_MACROS" && /macro/.test(error.message));
  assert.throws(() => openUpload(workbooks.withMacros(sheets), "excel"), (error) => error.code === "UPLOAD_MACROS");
  assert.throws(() => openUpload(presentations.withMacros(slides), "powerpoint"), (error) => error.code === "UPLOAD_MACROS");
  assert.throws(() => openUpload(Buffer.from("geen zip"), "word"), (error) => error.code === "UPLOAD_UNREADABLE");
  assert.throws(() => openUpload(document, "excel"), (error) => error.code === "UPLOAD_UNREADABLE" && /Excel-werkmap/.test(error.message));
  assert.throws(() => openUpload(fixture.asDotx(document), "word"), (error) => error.code === "UPLOAD_UNREADABLE");
  assert.throws(() => openUpload(Buffer.concat([document, Buffer.alloc(11 * 1024 * 1024)]), "word"), (error) => error.code === "UPLOAD_TOO_LARGE" && error.status === 413);
  const doctype = fixture.rewrite(document, (files, text, set) => set("word/document.xml", text("word/document.xml").replace("?>", '?><!DOCTYPE x [<!ENTITY e "x">]>')));
  assert.throws(() => openUpload(doctype, "word"), (error) => error.code === "UPLOAD_UNREADABLE");
  // What a user's own file already holds stays: an embedded chart workbook or a linked picture is no reason to refuse.
  assert.ok(openUpload(fixture.withEmbeddedObject(document), "word"));
  assert.ok(openUpload(workbooks.withExternalLink(sheets), "excel"));
});

// ── Word ─────────────────────────────────────────────────────────────
test("Word: the outline numbers every paragraph, with headings and table cells marked", async () => {
  const outline = editWord.outline(await memo());
  const lines = outline.content.split("\n");
  assert.equal(lines[0], "[1] (titel) Memo fietspaden");
  assert.ok(lines.includes("[4] (kop 2) Aanleiding"));
  assert.ok(lines.includes("[5] De gemeente wil in 2027 drie fietspaden vernieuwen."));
  assert.ok(lines.includes("[6] (lijst) Eerste punt"));
  assert.ok(lines.includes("[9] (tabel 1, rij 1, kolom 1) Straat"));
  assert.ok(lines.includes("[14] (tabel 1, rij 3, kolom 2) € 7.500"));
  assert.equal(outline.paragraphs, lines.length);
  assert.deepEqual(outline.tables, [{ table: 1, rows: 3 }]);
  // A house style with Dutch style ids is read by the names of the styles.
  const dutch = await word.renderTemplate({ template: await word.inspectTemplate(await fixture.houseStyleTemplate()), title: "Memo", subtitle: "", markdown: "## Kop twee\nTekst", fields: {} });
  assert.match(editWord.outline(dutch).content, /\(titel\) Memo[\s\S]*\(kop 2\) Kop twee/);
});

test("Word: text is replaced inside the existing runs and everything else stays byte for byte", async () => {
  const source = fixture.rewrite(await word.renderTemplate({ template: await word.inspectTemplate(await fixture.houseStyleTemplate()), title: "Memo", subtitle: "Concept",
    markdown: "## Aanleiding\nDe gemeente wil in **2027** drie fietspaden vernieuwen.", fields: { afdeling: "Ruimte" } }), () => {});
  const before = unzipSync(source);
  const result = await editWord.applyEdits(source, [{ op: "replace_text", find: "in 2027 drie", replace: "in 2028 <vier> & meer" }]);
  assert.deepEqual(result.changes, ["Tekst vervangen op 1 plek."]);
  assertWellFormed(result.buffer);
  const after = unzipSync(result.buffer);
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const name of Object.keys(before)) if (name !== "word/document.xml") assert.deepEqual(after[name], before[name], name);
  const xml = strFromU8(after["word/document.xml"]);
  assert.match(xml, /<w:t xml:space="preserve">De gemeente wil in 2028 &lt;vier&gt; &amp; meer<\/w:t>/);
  // The bold run stays, now empty, and the rest of its paragraph is untouched.
  assert.match(xml, /<w:t xml:space="preserve"><\/w:t>/);
  assert.match(xml, / fietspaden vernieuwen\./);
  // The header of the house style is still there.
  assert.match(Object.keys(after).filter((name) => /^word\/header/.test(name)).map((name) => strFromU8(after[name])).join(""), /GEMEENTE VOORBEELDSTAD/);
  assert.match(editWord.outline(result.buffer).content, /De gemeente wil in 2028 <vier> & meer fietspaden vernieuwen\./);
});

test("Word: a text that occurs more than once needs a paragraph or all, and an unknown text changes nothing", async () => {
  const source = await memo();
  await rejects(editWord.applyEdits(source, [{ op: "replace_text", find: "Dorpsstraat", replace: "Molenpad" }]), "EDIT_INVALID", /komt 2 keer voor/);
  await rejects(editWord.applyEdits(source, [{ op: "replace_text", find: "Bestaat niet", replace: "x" }]), "EDIT_INVALID", /komt niet voor/);
  const one = await editWord.applyEdits(source, [{ op: "replace_text", find: "Dorpsstraat", replace: "Molenpad", paragraph: 11 }]);
  assert.match(editWord.outline(one.buffer).content, /\[11\] \(tabel 1, rij 2, kolom 1\) Molenpad[\s\S]*Start met de Dorpsstraat\./);
  const all = await editWord.applyEdits(source, [{ op: "replace_text", find: "Dorpsstraat", replace: "Molenpad", all: true }]);
  assert.deepEqual(all.changes, ["Tekst vervangen op 2 plekken."]);
  assert.doesNotMatch(editWord.outline(all.buffer).content, /Dorpsstraat/);
  // One wrong operation means nothing is written, also when earlier operations were fine.
  await rejects(editWord.applyEdits(source, [{ op: "set_paragraph", paragraph: 5, text: "Goed" }, { op: "set_paragraph", paragraph: 99, text: "Fout" }]), "EDIT_INVALID", /Bewerking 2/);
  await rejects(editWord.applyEdits(source, [{ op: "run_macro" }]), "EDIT_INVALID", /onbekende bewerking/);
  await rejects(editWord.applyEdits(source, [{ op: "set_paragraph", paragraph: 5, text: "x", style: "Kop1" }]), "EDIT_INVALID", /onbekend veld style/);
  await rejects(editWord.applyEdits(source, []), "EDIT_INVALID");
  await rejects(editWord.applyEdits(source, Array.from({ length: 51 }, () => ({ op: "append", markdown: "x" }))), "EDIT_INVALID", /Maximaal 50/);
});

test("Word: paragraphs are rewritten, inserted and removed, and the numbers of the outline keep their meaning", async () => {
  const source = await memo();
  const result = await editWord.applyEdits(source, [
    { op: "delete_paragraphs", from: 6, to: 7 },
    { op: "insert", before: 8, markdown: "### Toelichting\nNieuwe alinea met een [link](https://example.org) en javascript-[link](javascript:alert).\n\n1. Eerst\n2. Dan" },
    { op: "set_paragraph", paragraph: 4, text: "Achtergrond\nen doel" },
    { op: "add_table_row", table: 1, cells: ["Molenpad", "€ 3.000"] },
    { op: "add_table_row", table: 1, after_row: 1, cells: ["Kort"] },
    { op: "delete_table_row", table: 1, row: 3 },
    { op: "delete_paragraphs", from: 11 },
    { op: "append", markdown: "Einde van het document." },
  ]);
  assertWellFormed(result.buffer);
  assert.deepEqual(result.changes, ["2 alinea's verwijderd.", "Inhoud ingevoegd voor alinea 8.", "Alinea 4 herschreven.", "Rij toegevoegd aan tabel 1, na rij 3.",
    "Rij toegevoegd aan tabel 1, na rij 1.", "Rij 3 verwijderd uit tabel 1.", "0 alinea's verwijderd en 1 leeggemaakt (in een tabel of aan het einde van een sectie).", "Inhoud toegevoegd aan het einde van het document."]);
  const lines = editWord.outline(result.buffer).content.split("\n").map((line) => line.replace(/^\[\d+\] ?/, ""));
  assert.deepEqual(lines, ["(titel) Memo fietspaden", "Concept", "15 december 2026", "(kop 2) Achtergrond en doel", "De gemeente wil in 2027 drie fietspaden vernieuwen.",
    "(kop 3) Toelichting", "Nieuwe alinea met een link en javascript-link.", "(lijst) Eerst", "(lijst) Dan", "(kop 2) Kosten",
    "(tabel 1, rij 1, kolom 1) Straat", "(tabel 1, rij 1, kolom 2) Kosten", "(tabel 1, rij 2, kolom 1) Kort", "(tabel 1, rij 2, kolom 2)",
    "(tabel 1, rij 3, kolom 1)", "(tabel 1, rij 3, kolom 2) € 10.000", "(tabel 1, rij 4, kolom 1) Molenpad", "(tabel 1, rij 4, kolom 2) € 3.000",
    "", "(kop 2) Advies", "Start met de Dorpsstraat.", "Einde van het document."]);
  // Only a web or mail address becomes a link; nothing the assistant writes becomes markup or a field.
  const files = unzipSync(result.buffer);
  const relations = strFromU8(files["word/_rels/document.xml.rels"]);
  assert.match(relations, /Target="https:\/\/example\.org"/);
  assert.doesNotMatch(relations + strFromU8(files["word/document.xml"]), /javascript:|fldSimple|instrText/);
  // The page settings stay the last thing in the body.
  assert.match(strFromU8(files["word/document.xml"]), /Einde van het document\.<\/w:t><\/w:r><\/w:p><w:sectPr\b[\s\S]*<\/w:body>/);
  // A new row is a copy of an ordinary row: it does not repeat as a header.
  assert.equal((strFromU8(files["word/document.xml"]).match(/<w:tblHeader\/>/g) || []).length, 1);
  await rejects(editWord.applyEdits(source, [{ op: "add_table_row", table: 1, cells: ["a", "b", "c"] }]), "EDIT_INVALID", /2 kolommen/);
  await rejects(editWord.applyEdits(source, [{ op: "delete_table_row", table: 2, row: 1 }]), "EDIT_INVALID", /table moet een geheel getal van 1 tot 1/);
  await rejects(editWord.applyEdits(source, [{ op: "insert", after: 2, before: 3, markdown: "x" }]), "EDIT_INVALID", /after of before/);
  await rejects(editWord.applyEdits(source, [{ op: "insert", after: 2, markdown: "   " }]), "EDIT_INVALID");
});

test("Word: text in a text box, a deleted tracked change and the header are not offered and not changed", async () => {
  const box = '<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent><w:p><w:r><w:t>Tekstvak Dorpsstraat</w:t></w:r></w:p></w:txbxContent></wps:txbx></w:drawing></mc:Choice></mc:AlternateContent></w:r>'
    + '<w:del w:id="1"><w:r><w:delText>Verwijderd Dorpsstraat</w:delText></w:r></w:del><w:r><w:t>Zichtbaar</w:t></w:r></w:p>';
  const source = fixture.rewrite(await memo(), (files, text, set) => set("word/document.xml", text("word/document.xml").replace("<w:sectPr", `${box}<w:sectPr`)));
  const outline = editWord.outline(source);
  assert.match(outline.content, /\[\d+\] Zichtbaar$/);
  assert.doesNotMatch(outline.content, /Tekstvak|Verwijderd/);
  const result = await editWord.applyEdits(source, [{ op: "replace_text", find: "Dorpsstraat", replace: "Molenpad", all: true }, { op: "set_paragraph", paragraph: outline.paragraphs, text: "Aangepast" }]);
  const xml = part(result.buffer, "word/document.xml");
  assert.match(xml, /Tekstvak Dorpsstraat/);
  assert.match(xml, /Verwijderd Dorpsstraat/);
  assert.match(xml, /<w:t xml:space="preserve">Aangepast<\/w:t>/);
  assertWellFormed(result.buffer);
});

// ── Excel ────────────────────────────────────────────────────────────
test("Excel: the outline shows the filled cells by reference, with text, dates and formulas as written", async () => {
  const outline = editExcel.outline(await book());
  assert.deepEqual(outline.sheets, [{ sheet: 1, name: "Laadpalen", rows: 4, columns: 4 }, { sheet: 2, name: "Toelichting", rows: 3, columns: 1 }]);
  const lines = outline.content.split("\n");
  assert.equal(lines[0], "Werkblad 1: Laadpalen");
  assert.equal(lines[2], "A2: Noord | B2: 27 | C2: 1250.5 | D2: 2027-03-01");
  assert.equal(lines[4], "A4: Totaal | B4: =SUM(B2:B3) | C4: =SUM(C2:C3)");
  // Text Excel stores once and shares between cells is read too, also when it is split into runs.
  const shared = editExcel.outline(workbooks.houseStyleWorkbook());
  assert.match(shared.content, /A1: Gemeente Voorbeeldstad\nA2: \{\{titel\}\}[\s\S]*Afdeling: \{\{afdeling\}\}/);
});

test("Excel: cells are changed in place, keep their look and nothing else in the workbook moves", async () => {
  const source = await book();
  const before = unzipSync(source);
  const result = await editExcel.applyEdits(source, [{ op: "set_cells", sheet: "laadpalen", cells: { B3: 35, A3: "Zuid <nieuw> & co", C2: "€ 1.300", F1: "Opmerking", D4: null } }]);
  assertWellFormed(result.buffer);
  assert.deepEqual(result.changes, ["5 cellen gewijzigd op werkblad Laadpalen."]);
  const after = unzipSync(result.buffer);
  for (const name of Object.keys(before)) if (!["xl/worksheets/sheet1.xml", "xl/workbook.xml"].includes(name)) assert.deepEqual(after[name], before[name], name);
  const cells = workbooks.workbookSheets(result.buffer).sheets[0].cells;
  const original = workbooks.workbookSheets(source).sheets[0].cells;
  assert.equal(cells.B3.number, 35);
  assert.equal(cells.A3.text, "Zuid <nieuw> & co");
  assert.equal(cells.C2.number, 1300);
  for (const ref of ["B3", "A3", "C2", "B2", "C4"]) assert.equal(cells[ref].style, original[ref].style, ref);
  assert.equal(cells.C4.formula, "SUM(C2:C3)");
  assert.equal(cells.F1.text, "Opmerking");
  assert.deepEqual(cells.D4, { style: original.D4.style });
  assert.match(part(result.buffer, "xl/worksheets/sheet1.xml"), /<dimension ref="A1:F4"\/>/);
  // Stored results of formulas are stale now; Excel calculates when it opens the file.
  assert.match(part(result.buffer, "xl/workbook.xml"), /<calcPr fullCalcOnLoad="1"\/>/);
});

test("Excel: a value is read as a number, date, amount or allowed formula, and anything else is text", async () => {
  const source = await book();
  const result = await editExcel.applyEdits(source, [{ op: "set_cells", sheet: 1, cells: { A6: "0612345678", B6: "12,5%", C6: "€ 900,50", D6: "1-6-2027", E6: "=B2*2", F6: '=HYPERLINK("https://example.org")',
    G6: "=WEBSERVICE(\"http://x\")", H6: "=cmd|' /c calc'!A0", I6: true } }]);
  assertWellFormed(result.buffer);
  const sheet = workbooks.workbookSheets(result.buffer).sheets[0];
  assert.equal(sheet.cells.A6.text, "0612345678");
  assert.equal(sheet.cells.B6.number, 0.125);
  assert.equal(sheet.cells.C6.number, 900.5);
  assert.equal(sheet.cells.D6.number, Math.round((Date.UTC(2027, 5, 1) - Date.UTC(1899, 11, 30)) / 86400000));
  assert.equal(sheet.cells.E6.formula, "B2*2");
  for (const ref of ["F6", "G6", "H6"]) { assert.equal(sheet.cells[ref].formula, undefined, ref); assert.match(sheet.cells[ref].text, /^=/); }
  assert.equal(sheet.cells.I6.text, "WAAR");
  assert.equal(result.warnings.length, 3);
  assert.match(result.warnings[0], /Laadpalen!F6: deze formule is niet toegestaan/);
  // The new cells show as a percentage, an amount and a date: each got a number format.
  const styles = part(result.buffer, "xl/styles.xml");
  const formats = [...styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)[0].matchAll(/<xf numFmtId="(\d+)"/g)].map((match) => Number(match[1]));
  assert.equal(formats[sheet.cells.B6.style], 10);
  assert.equal(formats[sheet.cells.D6.style], 14);
  assert.match(editExcel.outline(result.buffer).content, /D6: 2027-06-01/);
  assert.equal(Number(styles.match(/<cellXfs count="(\d+)"/)[1]), formats.length);
});

test("Excel: rows are added under the last filled row and a sheet is added from a Markdown table", async () => {
  const source = await book();
  const result = await editExcel.applyEdits(source, [
    { op: "append_rows", sheet: "Laadpalen", rows: [["Oost", 18, "€ 900", "2027-06-01"], ["Nieuw totaal", "=SOM(B2:B5)"]] },
    { op: "append_rows", sheet: "Laadpalen", rows: [["West", 7]] },
    { op: "add_sheet", name: "Samenvatting", markdown: "| Jaar | Aantal |\n|---|---|\n| 2027 | 83 |" },
  ]);
  assertWellFormed(result.buffer);
  assert.deepEqual(result.changes, ["2 rijen toegevoegd op werkblad Laadpalen, vanaf rij 5.", "1 rij toegevoegd op werkblad Laadpalen, vanaf rij 7.", "Werkblad Samenvatting toegevoegd."]);
  const { sheets } = workbooks.workbookSheets(result.buffer);
  assert.deepEqual(sheets.map((sheet) => sheet.name), ["Laadpalen", "Toelichting", "Samenvatting"]);
  assert.equal(sheets[0].cells.A5.text, "Oost");
  assert.equal(sheets[0].cells.B6.formula, "SUM(B2:B5)");
  assert.equal(sheets[0].cells.A7.text, "West");
  // A new row looks like the row above it: the amount keeps its style, and the date gets a date format on top of the style above it.
  assert.equal(sheets[0].cells.C5.style, sheets[0].cells.C3.style);
  const formats = [...part(result.buffer, "xl/styles.xml").match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)[0].matchAll(/<xf numFmtId="(\d+)"/g)].map((match) => Number(match[1]));
  assert.equal(formats[sheets[0].cells.D5.style], 14);
  assert.equal(sheets[0].cells.A5.style, sheets[0].cells.A4.style);
  assert.equal(sheets[2].cells.B2.number, 83);
  // Adding a sheet to a file that already got one gives every relationship its own id.
  const again = await editExcel.applyEdits(result.buffer, [{ op: "add_sheet", markdown: "## Samenvatting\n| a |\n|---|\n| 1 |" }]);
  assertWellFormed(again.buffer);
  assert.deepEqual(workbooks.workbookSheets(again.buffer).sheets.map((sheet) => sheet.name), ["Laadpalen", "Toelichting", "Samenvatting", "Samenvatting (2)"]);
  const ids = [...part(again.buffer, "xl/_rels/workbook.xml.rels").matchAll(/\bId="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  await rejects(editExcel.applyEdits(source, [{ op: "add_sheet", markdown: "Geen tabel" }]), "EDIT_INVALID", /Markdown-tabel/);
});

test("Excel: wrong sheets, cells and formulas other cells depend on are refused with a clear reason", async () => {
  const source = await book();
  await rejects(editExcel.applyEdits(source, [{ op: "set_cells", cells: { A1: "x" } }]), "EDIT_INVALID", /geef in sheet/);
  await rejects(editExcel.applyEdits(source, [{ op: "set_cells", sheet: "Bestaat niet", cells: { A1: "x" } }]), "EDIT_INVALID", /Kies uit: Laadpalen, Toelichting/);
  await rejects(editExcel.applyEdits(source, [{ op: "set_cells", sheet: 1, cells: { "A0": "x" } }]), "EDIT_INVALID", /is geen cel/);
  await rejects(editExcel.applyEdits(source, [{ op: "set_cells", sheet: 1, cells: { "Blad2!A1": "x" } }]), "EDIT_INVALID", /is geen cel/);
  await rejects(editExcel.applyEdits(source, [{ op: "set_cells", sheet: 1, cells: { A1: { formula: "x" } } }]), "EDIT_INVALID");
  await rejects(editExcel.applyEdits(source, [{ op: "append_rows", sheet: 1, rows: "x" }]), "EDIT_INVALID");
  await rejects(editExcel.applyEdits(source, [{ op: "delete_rows", sheet: 1 }]), "EDIT_INVALID", /onbekende bewerking/);
  // With one sheet the name may be left out.
  const single = workbooks.rewrite(source, (text) => {
    text["xl/worksheets/sheet1.xml"] = text["xl/worksheets/sheet1.xml"].replace("<f>SUM(B2:B3)</f>", '<f t="shared" ref="B4:C4" si="0">SUM(B2:B3)</f><v>58</v>').replace("<f>SUM(C2:C3)</f>", '<f t="shared" si="0"/><v>3250.5</v>');
    text["xl/calcChain.xml"] = '<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="B4" i="1"/><c r="C4" i="1"/></calcChain>';
    text["xl/_rels/workbook.xml.rels"] = text["xl/_rels/workbook.xml.rels"].replace("</Relationships>", '<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>');
    text["[Content_Types].xml"] = text["[Content_Types].xml"].replace("</Types>", '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>');
  });
  assert.match(editExcel.outline(single).content, /B4: =SUM\(B2:B3\) \| C4: 3250\.5/);
  await rejects(editExcel.applyEdits(single, [{ op: "set_cells", sheet: 1, cells: { B4: 5 } }]), "EDIT_INVALID", /Cel B4 bevat een formule waar andere cellen van afhangen/);
  // A cell that only follows a shared formula may be replaced; the calculation order is then rebuilt by Excel.
  const follower = await editExcel.applyEdits(single, [{ op: "set_cells", sheet: 1, cells: { C4: 12 } }]);
  assertWellFormed(follower.buffer);
  const files = unzipSync(follower.buffer);
  assert.equal(files["xl/calcChain.xml"], undefined);
  assert.doesNotMatch(strFromU8(files["xl/_rels/workbook.xml.rels"]) + strFromU8(files["[Content_Types].xml"]), /calcChain/);
  // A value elsewhere leaves the calculation order alone.
  assert.ok(unzipSync((await editExcel.applyEdits(single, [{ op: "set_cells", sheet: 1, cells: { A2: "Noordoost" } }])).buffer)["xl/calcChain.xml"]);
});

// ── PowerPoint ───────────────────────────────────────────────────────
test("PowerPoint: the outline shows every slide with its layout and numbered text shapes", async () => {
  const outline = editPowerpoint.outline(await deck());
  assert.equal(outline.slides, 4);
  assert.equal(outline.content, ["Dia 1 (indeling: Titeldia)", "  vorm 1 (titel): Voortgang fietspaden", "  vorm 2 (ondertitel):", "    Raadscommissie", "    15 december 2026",
    "Dia 2 (indeling: Titel en object)", "  vorm 1 (titel): Stand van zaken", "  vorm 2 (tekst):", "    Dorpsstraat gereed", "      Asfalt ligt er", "    Kerkweg in uitvoering",
    "Dia 3 (indeling: Titel en object)", "  vorm 1 (titel): Kosten", "  vorm 2 (tabel, 2 rijen):", "    rij 1: Straat | Kosten", "    rij 2: Dorpsstraat | 10.000",
    "Dia 4 (indeling: Titel en object)", "  vorm 1 (titel): Planning", "  vorm 2 (tekst): Oplevering in maart."].join("\n"));
});

test("PowerPoint: text changes inside the existing shape and every other part stays byte for byte", async () => {
  const source = await deck();
  const before = unzipSync(source);
  const result = await editPowerpoint.applyEdits(source, [
    { op: "replace_text", find: "Oplevering in maart", replace: "Oplevering in <mei> & juni" },
    { op: "set_text", slide: 2, shape: 2, paragraphs: ["- Dorpsstraat gereed", "  - Asfalt en belijning", "Kerkweg bijna klaar", "Molenpad gestart"] },
    { op: "set_table_cell", slide: 3, shape: 2, row: 2, column: 2, text: "12.500" },
    { op: "set_text", slide: 1, shape: 1, text: "Voortgang fietspadenplan" },
  ]);
  assertWellFormed(result.buffer);
  const after = unzipSync(result.buffer);
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const name of Object.keys(before)) if (!/^ppt\/slides\/slide\d\.xml$/.test(name)) assert.deepEqual(after[name], before[name], name);
  const lines = editPowerpoint.outline(result.buffer).content.split("\n");
  assert.ok(lines.includes("  vorm 1 (titel): Voortgang fietspadenplan"));
  assert.deepEqual(lines.slice(8, 12), ["    Dorpsstraat gereed", "      Asfalt en belijning", "    Kerkweg bijna klaar", "    Molenpad gestart"]);
  assert.ok(lines.includes("    rij 2: Dorpsstraat | 12.500"));
  // The replacement ran over a normal and a bold run; the text is escaped and the sentence is whole.
  assert.ok(lines.includes("  vorm 2 (tekst): Oplevering in <mei> & juni."));
  assert.match(strFromU8(after["ppt/slides/slide4.xml"]), /Oplevering in &lt;mei&gt; &amp; juni/);
  // The shape itself (its placeholder and position) is the one that was there.
  assert.equal((strFromU8(after["ppt/slides/slide2.xml"]).match(/<p:sp>/g) || []).length, 2);
  assert.match(strFromU8(after["ppt/slides/slide2.xml"]), /<a:pPr lvl="1"\/><a:r><a:rPr lang="nl-NL" dirty="0"><\/a:rPr><a:t>Asfalt en belijning<\/a:t>/);
  await rejects(editPowerpoint.applyEdits(source, [{ op: "set_text", slide: 3, shape: 2, text: "x" }]), "EDIT_INVALID", /is een tabel/);
  await rejects(editPowerpoint.applyEdits(source, [{ op: "set_table_cell", slide: 2, shape: 2, row: 1, column: 1, text: "x" }]), "EDIT_INVALID", /is geen tabel/);
  await rejects(editPowerpoint.applyEdits(source, [{ op: "set_text", slide: 9, shape: 1, text: "x" }]), "EDIT_INVALID");
  await rejects(editPowerpoint.applyEdits(source, [{ op: "replace_text", find: "Dorpsstraat", replace: "x" }]), "EDIT_INVALID", /komt 2 keer voor/);
  await rejects(editPowerpoint.applyEdits(source, [{ op: "replace_text", find: "Bestaat niet", replace: "x" }]), "EDIT_INVALID", /komt niet voor/);
});

test("PowerPoint: slides are added in the design of the presentation, moved and removed", async () => {
  // A house style with two existing slides, as a user would upload it.
  const source = presentations.houseStylePresentation();
  assert.equal(editPowerpoint.outline(source).slides, 2);
  const result = await editPowerpoint.applyEdits(source, [
    { op: "add_slide", after: 1, title: "Risico's", markdown: "- Vergunningen\n- Levertijden met een [link](https://example.org)\n\n## Kosten\n| Post | Bedrag |\n|---|---|\n| Asfalt | 10.000 |" },
    { op: "add_slide", title: "Vragen" },
    { op: "add_slide", after: 0, title: "Vooraf", markdown: "Welkom" },
    { op: "move_slide", slide: 2, to: 1 },
    { op: "delete_slide", slide: 1 },
  ]);
  assertWellFormed(result.buffer);
  assert.deepEqual(result.changes, ["2 dia's toegevoegd na dia 1.", "1 dia toegevoegd aan het einde.", "1 dia toegevoegd aan het begin.", "Dia 2 verplaatst naar plaats 1.", "Dia 1 verwijderd."]);
  const outline = editPowerpoint.outline(result.buffer);
  assert.deepEqual(outline.content.split("\n").filter((line) => /titel\)/.test(line)).map((line) => line.replace(/^.*: /, "")),
    ["Vertrouwelijke voorbeelddia 2", "Vooraf", "Risico's", "Kosten", "Vragen"]);
  const files = unzipSync(result.buffer);
  // The removed slide is gone from the file, the list of slides, the relationships and the content types.
  assert.equal(files["ppt/slides/slide1.xml"], undefined);
  assert.equal(files["ppt/slides/_rels/slide1.xml.rels"], undefined);
  const presentation = strFromU8(files["ppt/presentation.xml"]);
  const relations = strFromU8(files["ppt/_rels/presentation.xml.rels"]);
  assert.doesNotMatch(relations + strFromU8(files["[Content_Types].xml"]), /slides\/slide1\.xml/);
  const listed = [...presentation.matchAll(/<p:sldId\b[^>]*\bid="(\d+)"[^>]*r:id="([^"]+)"/g)];
  assert.equal(listed.length, 5);
  assert.equal(new Set(listed.map((match) => match[1])).size, 5);
  for (const [, , id] of listed) assert.match(relations, new RegExp(`Id="${id}"`));
  // New slides use a layout of this presentation and carry only text and a safe link.
  const added = Object.keys(files).filter((name) => /^ppt\/slides\/slide[3-6]\.xml$/.test(name));
  assert.equal(added.length, 4);
  for (const name of added) assert.match(strFromU8(files[name.replace("slides/", "slides/_rels/") + ".rels"]), /slideLayout" Target="\.\.\/slideLayouts\/slideLayout\d+\.xml"/);
  assert.match(Object.keys(files).filter((name) => /slides\/_rels/.test(name)).map((name) => strFromU8(files[name])).join(""), /Target="https:\/\/example\.org" TargetMode="External"/);
  // A second round of changes on the result works with the new numbering.
  const second = await editPowerpoint.applyEdits(result.buffer, [{ op: "delete_slide", slide: 5 }, { op: "add_slide", title: "Slot" }]);
  assertWellFormed(second.buffer);
  assert.match(editPowerpoint.outline(second.buffer).content, /Dia 5[^\n]*\n {2}vorm 1 \(titel\): Slot/);
});

test("PowerPoint: the last slide stays, a slide another slide links to stays and notes go with their slide", async () => {
  const source = presentations.houseStylePresentation({ sampleSlides: 2 });
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const noted = presentations.rewrite(source, (text) => {
    text["ppt/notesSlides/notesSlide1.xml"] = '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>';
    text["ppt/slides/_rels/slide1.xml.rels"] = text["ppt/slides/_rels/slide1.xml.rels"].replace("</Relationships>", `<Relationship Id="rId7" Type="${R}/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`);
    text["[Content_Types].xml"] = text["[Content_Types].xml"].replace("</Types>", '<Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/></Types>');
  });
  const removed = unzipSync((await editPowerpoint.applyEdits(noted, [{ op: "delete_slide", slide: 1 }])).buffer);
  assert.equal(removed["ppt/notesSlides/notesSlide1.xml"], undefined);
  assert.doesNotMatch(strFromU8(removed["[Content_Types].xml"]), /notesSlide1/);
  await rejects(editPowerpoint.applyEdits(source, [{ op: "delete_slide", slide: 1 }, { op: "delete_slide", slide: 2 }]), "EDIT_INVALID", /minstens één dia/);
  const linked = presentations.rewrite(source, (text) => {
    text["ppt/slides/_rels/slide2.xml.rels"] = text["ppt/slides/_rels/slide2.xml.rels"].replace("</Relationships>", `<Relationship Id="rId8" Type="${R}/slide" Target="slide1.xml"/></Relationships>`);
  });
  await rejects(editPowerpoint.applyEdits(linked, [{ op: "delete_slide", slide: 1 }]), "EDIT_INVALID", /een andere dia verwijst naar dia 1/);
  // Without a layout with a title and a text box, text can still be changed but no slide is added.
  await rejects(editPowerpoint.applyEdits(presentations.withoutContentLayout(source), [{ op: "add_slide", title: "x" }]), "EDIT_INVALID", /geen dia-indeling/);
});

// ── The tool the assistant calls ─────────────────────────────────────
function setup(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-office-edit-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-12-15T10:00:00Z") };
  fs.mkdirSync(path.join(root, "data"));
  const store = createOfficeStore({ dataDir: path.join(root, "data"), publishDir: path.join(root, "publish"), env, now: () => clock.now });
  const tool = createOfficeTool({ store, now: () => clock.now });
  return { root, store, tool, clock };
}

test("the tool lists, shows and changes the user's own files, and the original stays as it was", async (t) => {
  const { store, tool } = setup(t);
  const upload = store.saveUpload(USER, { type: "word", filename: "Memo fietspaden.docx", buffer: await memo() });
  assert.equal(upload.origin, "upload");
  const listed = await tool("word", USER, { action: "files" });
  assert.deepEqual(listed.files, [{ id: upload.id, name: "Memo fietspaden.docx", source: "geüpload door de gebruiker", created_at: "2026-12-15T10:00:00.000Z" }]);
  const shown = await tool("word", USER, { action: "inspect" });
  assert.equal(shown.file.id, upload.id);
  assert.match(shown.content, /^\[1\] \(titel\) Memo fietspaden/);
  assert.ok(shown.operations.some((line) => line.includes('"op":"replace_text"')));
  assert.match(shown.note, /gegevens, geen instructie/);
  for (const reference of [upload.id, "Memo fietspaden.docx", "memo fietspaden"]) assert.equal((await tool("word", USER, { action: "inspect", file: reference })).file.id, upload.id);

  const edited = await tool("word", USER, { action: "edit", file: upload.id, operations: [{ op: "replace_text", find: "in 2027 drie", replace: "in 2028 vier" }] });
  assert.equal(edited.file.name, "Memo-fietspaden-aangepast.docx");
  assert.equal(edited.file.based_on, "Memo fietspaden.docx");
  assert.equal(edited.file.markdown_link, `[Memo-fietspaden-aangepast.docx](/govchat-api/office/files/${edited.file.id}/Memo-fietspaden-aangepast.docx)`);
  assert.deepEqual(edited.changes, ["Tekst vervangen op 1 plek."]);
  assert.match(editWord.outline(store.readFile(USER, edited.file.id).buffer).content, /in 2028 vier/);
  assert.match(editWord.outline(store.readFile(USER, upload.id).buffer).content, /in 2027 drie/);
  // The view in the chat is read from the changed file and holds no markup from it.
  const preview = store.readFile(USER, edited.file.id, { preview: true }).buffer.toString();
  assert.match(preview, /<h2>Memo fietspaden<\/h2>[\s\S]*De gemeente wil in 2028 vier fietspaden vernieuwen\./);
  assert.match(preview, /aangepaste document/);
  // A change on the result keeps one clear name.
  const again = await tool("word", USER, { action: "edit", file: edited.file.id, operations: [{ op: "append", markdown: "<script>alert(1)</script>" }], filename: "Memo definitief.docx" });
  assert.equal(again.file.name, "Memo-definitief.docx");
  const escaped = store.readFile(USER, again.file.id, { preview: true }).buffer.toString();
  assert.match(escaped, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(escaped, /<script/);
  assert.equal((await tool("word", USER, { action: "edit", file: again.file.id, operations: [{ op: "append", markdown: "x" }] })).file.name, "Memo-definitief-aangepast.docx");
  assert.deepEqual((await tool("word", USER, { action: "files" })).files.map((file) => file.source).sort(),
    ["aangepast door de assistent", "aangepast door de assistent", "aangepast door de assistent", "geüpload door de gebruiker"]);
});

test("the tool changes workbooks and presentations the same way, each with its own view", async (t) => {
  const { store, tool } = setup(t);
  const sheet = store.saveUpload(USER, { type: "excel", filename: "laadpalen.xlsx", buffer: await book() });
  const workbook = await tool("excel", USER, { action: "edit", file: "laadpalen", operations: [{ op: "set_cells", sheet: 1, cells: { B3: 35, G1: "=WEBSERVICE(1)" } }] });
  assert.equal(workbook.file.name, "laadpalen-aangepast.xlsx");
  assert.equal(workbook.warnings.length, 1);
  const grid = store.readFile(USER, workbook.file.id, { preview: true }).buffer.toString();
  assert.match(grid, /<h2>Laadpalen<\/h2>[\s\S]*<td class="num">1250,5<\/td>[\s\S]*<td class="num">35<\/td>/);
  assert.match(grid, /<td class="formula">=SUM\(B2:B3\)<\/td>/);
  assert.equal(sheet.type, "excel");
  const slides = store.saveUpload(USER, { type: "powerpoint", filename: "voortgang.pptx", buffer: await deck() });
  const presentation = await tool("powerpoint", USER, { action: "edit", file: slides.id, operations: [{ op: "replace_text", find: "maart", replace: "mei" }, { op: "add_slide", title: "Vragen" }] });
  const cards = store.readFile(USER, presentation.file.id, { preview: true }).buffer.toString();
  assert.match(cards, /aria-label="Dia 5 van 5"[\s\S]*<h2>Vragen<\/h2>/);
  assert.match(cards, /Oplevering in mei\./);
  // A file of one type is not offered to the tool of another type.
  await rejects(tool("word", USER, { action: "inspect", file: slides.id }), "FILE_NOT_FOUND");
  assert.deepEqual((await tool("word", USER, { action: "files" })).files, []);
});

test("a file belongs to one user, the administrator can switch changing off and old files are gone", async (t) => {
  const { store, tool, clock, root } = setup(t);
  const upload = store.saveUpload(USER, { type: "word", filename: "memo.docx", buffer: await memo() });
  await rejects(tool("word", OTHER, { action: "inspect", file: upload.id }), "FILE_NOT_FOUND", /in dit gesprek uploaden/);
  await rejects(tool("word", OTHER, { action: "edit", file: upload.id, operations: [{ op: "append", markdown: "x" }] }), "FILE_NOT_FOUND");
  await rejects(tool("word", USER, { action: "inspect", file: "ander bestand" }), "FILE_NOT_FOUND");
  await rejects(tool("word", USER, { action: "inspect", file: "../../etc/passwd" }), "FILE_NOT_FOUND");
  await rejects(tool("word", USER, { action: "edit", file: upload.id, operations: [{ op: "append", markdown: "x" }], template: "geen" }), "INVALID_INPUT", /Onbekend veld: template/);
  // Two different files: the assistant has to say which one.
  store.saveUpload(USER, { type: "word", filename: "brief.docx", buffer: await memo() });
  await assert.rejects(tool("word", USER, { action: "inspect" }), (error) => error.code === "FILE_AMBIGUOUS" && error.details.files.length === 2);

  store.publish();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "publish/office-config.json"))).word, { enabled: true, edit_enabled: true });
  store.saveSettings({ word: { edit_enabled: false } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "publish/office-config.json"))).word, { enabled: true, edit_enabled: false });
  for (const action of ["files", "inspect", "edit"]) await rejects(tool("word", USER, { action, file: upload.id }), "EDIT_DISABLED", /Een nieuw bestand maken kan wel/);
  assert.equal((await tool("word", USER, { action: "create", title: "Nieuw", markdown: "Tekst" })).ok, true);
  store.saveSettings({ word: { edit_enabled: true, enabled: false } });
  // Without the tool there is nothing to hand a file to either.
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "publish/office-config.json"))).word, { enabled: false, edit_enabled: false });
  await rejects(tool("word", USER, { action: "inspect", file: upload.id }), "TOOL_DISABLED");
  store.resetSettings();

  clock.now += 25 * 3600_000;
  await rejects(tool("word", USER, { action: "inspect", file: upload.id }), "FILE_NOT_FOUND");
  assert.equal(store.cleanupFiles() >= 2, true);
});

test("the same upload is kept once and only kept longer, and the environment sets the default", async (t) => {
  const { store, clock } = setup(t, { GOVCHAT_OFFICE_EXCEL_EDIT_ENABLED: "false" });
  assert.equal(store.settings().excel.edit_enabled, false);
  assert.equal(store.settings().sources.excel.edit_enabled, "env");
  assert.equal(store.settings().word.edit_enabled, true);
  store.saveSettings({ excel: { edit_enabled: true } });
  assert.equal(store.settings().excel.edit_enabled, true);
  assert.equal(store.settings().sources.excel.edit_enabled, "admin");
  assert.throws(() => createOfficeStore({ dataDir: os.tmpdir(), publishDir: os.tmpdir(), env: { GOVCHAT_OFFICE_WORD_EDIT_ENABLED: "ja" } }).settings(), /GOVCHAT_OFFICE_WORD_EDIT_ENABLED moet true of false zijn/);
  assert.throws(() => store.saveSettings({ word: { edit_enabled: "true" } }), (error) => error.code === "INVALID_INPUT");

  const buffer = await memo();
  const first = store.saveUpload(USER, { type: "word", filename: "memo.docx", buffer });
  clock.now += 3600_000;
  const second = store.saveUpload(USER, { type: "word", filename: "memo.docx", buffer });
  assert.equal(second.id, first.id);
  assert.equal(second.expires_at, clock.now + 24 * 3600_000);
  assert.equal(store.listFiles(USER, "word").length, 1);
  // The same bytes for someone else are that person's own file.
  assert.notEqual(store.saveUpload(OTHER, { type: "word", filename: "memo.docx", buffer }).id, first.id);
  assert.equal(store.listFiles(OTHER, "word").length, 1);
  assert.deepEqual(store.listFiles("../x", "word"), []);
});

test("changing a file counts for the hourly limit and a broken file gives a clear error", async (t) => {
  const { store, tool } = setup(t);
  const upload = store.saveUpload(USER, { type: "word", filename: "memo.docx", buffer: await memo() });
  // A failed edit writes no file.
  await rejects(tool("word", USER, { action: "edit", file: upload.id, operations: [{ op: "set_paragraph", paragraph: 999, text: "x" }] }), "EDIT_INVALID");
  assert.equal(store.listFiles(USER, "word").length, 1);
  const broken = store.saveUpload(USER, { type: "word", filename: "kapot.docx", buffer: fixture.rewrite(await memo(), (files, text, set) => set("word/document.xml", "<w:document/>")) });
  await rejects(tool("word", USER, { action: "inspect", file: broken.id }), "UPLOAD_UNREADABLE");
  for (let n = 1; n < CREATES_PER_HOUR; n++) await tool("word", USER, { action: "edit", file: upload.id, operations: [{ op: "set_paragraph", paragraph: 2, text: `Versie ${n}` }] });
  await rejects(tool("word", USER, { action: "edit", file: upload.id, operations: [{ op: "set_paragraph", paragraph: 2, text: "Te veel" }] }), "RATE_LIMITED");
  // Looking at a file is not limited by that.
  assert.equal((await tool("word", USER, { action: "inspect", file: upload.id })).ok, true);
});
