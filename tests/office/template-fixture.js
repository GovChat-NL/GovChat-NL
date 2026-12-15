"use strict";
// Builds Word templates in memory for the tests and the demo screenshots, so no
// binary fixtures (or anyone's real house style) are committed.
const path = require("node:path");
const admin = path.resolve(__dirname, "../../services/admin-overlay/admin");
// Locally the admin's own node_modules are used; in the regression image they come from NODE_PATH.
const adminRequire = (name) => { try { return require(require.resolve(name, { paths: [admin] })); } catch { return require(name); } };
const docx = adminRequire("docx");
const { unzipSync, zipSync, strFromU8, strToU8 } = adminRequire("fflate");

const DOTX = "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";

/** A fictional municipality's memo template with Dutch style ids, as Dutch Word writes them. */
async function houseStyleTemplate({ placeholders = ["titel", "ondertitel", "datum", "inhoud"], fields = ["afdeling"], organisation = "Gemeente Voorbeeldstad" } = {}) {
  const has = (key) => placeholders.includes(key);
  const colour = "0B5C4D";
  const heading = (id, level, size) => ({ id, name: `heading ${level}`, basedOn: "Standaard", next: "Standaard", quickFormat: true,
    run: { size, bold: true, color: colour, font: "Georgia" }, paragraph: { spacing: { before: 280, after: 120 } } });
  const children = [];
  if (has("titel")) children.push(new docx.Paragraph({ style: "Titel", children: [new docx.TextRun("{{titel}}")] }));
  if (has("ondertitel")) children.push(new docx.Paragraph({ style: "Ondertitel", children: [new docx.TextRun("{{ondertitel}}")] }));
  const meta = [];
  if (has("datum")) meta.push(["Datum", "{{datum}}"]);
  for (const field of fields) meta.push([field.charAt(0).toUpperCase() + field.slice(1), `{{${field}}}`]);
  if (meta.length) {
    children.push(new docx.Table({ width: { size: 100, type: docx.WidthType.PERCENTAGE },
      borders: Object.fromEntries(["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"].map((side) => [side, { style: docx.BorderStyle.NONE, size: 0, color: "FFFFFF" }])),
      rows: meta.map(([label, value]) => new docx.TableRow({ children: [
        new docx.TableCell({ width: { size: 20, type: docx.WidthType.PERCENTAGE }, children: [new docx.Paragraph({ children: [new docx.TextRun({ text: label, bold: true, color: colour })] })] }),
        new docx.TableCell({ width: { size: 80, type: docx.WidthType.PERCENTAGE }, children: [new docx.Paragraph(value)] }),
      ] })) }));
    children.push(new docx.Paragraph(""));
  }
  if (has("inhoud")) children.push(new docx.Paragraph("{{inhoud}}"));
  if (!children.length) children.push(new docx.Paragraph(""));
  const document = new docx.Document({
    creator: "Voornaam Achternaam",
    lastModifiedBy: "Voornaam Achternaam",
    styles: {
      default: { document: { run: { font: "Georgia", size: 21 } } },
      paragraphStyles: [
        { id: "Standaard", name: "Normal", quickFormat: true },
        { id: "Titel", name: "Title", basedOn: "Standaard", next: "Standaard", quickFormat: true, run: { size: 48, bold: true, color: colour, font: "Georgia" }, paragraph: { spacing: { after: 80 } } },
        { id: "Ondertitel", name: "Subtitle", basedOn: "Standaard", next: "Standaard", quickFormat: true, run: { size: 26, italics: true, color: "5B6770" }, paragraph: { spacing: { after: 240 } } },
        heading("Kop1", 1, 32), heading("Kop2", 2, 26), heading("Kop3", 3, 23),
      ],
    },
    sections: [{
      properties: { page: { margin: { top: 1700, bottom: 1400, left: 1300, right: 1300 } } },
      headers: { default: new docx.Header({ children: [new docx.Paragraph({
        border: { bottom: { style: docx.BorderStyle.SINGLE, size: 12, color: colour, space: 6 } },
        children: [new docx.TextRun({ text: organisation.toUpperCase(), bold: true, color: colour, size: 24, font: "Georgia" }), new docx.TextRun({ text: "   Memo", color: "5B6770", size: 20 })] })] }) },
      footers: { default: new docx.Footer({ children: [new docx.Paragraph({ alignment: docx.AlignmentType.CENTER,
        children: [new docx.TextRun({ text: has("ai_vermelding") ? "{{ai_vermelding}}" : `${organisation} · Postbus 1 · 1234 AB Voorbeeldstad`, color: "5B6770", size: 16 })] })] }) },
      children,
    }],
  });
  return docx.Packer.toBuffer(document);
}

function rewrite(buffer, change) {
  const files = unzipSync(buffer);
  const text = (name) => files[name] && strFromU8(files[name]);
  change(files, text, (name, value) => { files[name] = typeof value === "string" ? strToU8(value) : value; });
  return Buffer.from(zipSync(files));
}

const asDotx = (buffer) => rewrite(buffer, (files, text, set) => set("[Content_Types].xml", text("[Content_Types].xml").replace(DOCX, DOTX)));
const withMacros = (buffer) => rewrite(buffer, (files, text, set) => set("word/vbaProject.bin", new Uint8Array([1, 2, 3])));
const withEmbeddedObject = (buffer) => rewrite(buffer, (files, text, set) => set("word/embeddings/oleObject1.bin", new Uint8Array([1, 2, 3])));
const withExternal = (buffer, type, target) => rewrite(buffer, (files, text, set) => set("word/_rels/document.xml.rels",
  text("word/_rels/document.xml.rels").replace("</Relationships>", `<Relationship Id="rIdExt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}" TargetMode="External"/></Relationships>`)));
const withAttachedTemplate = (buffer) => rewrite(buffer, (files, text, set) => {
  set("word/settings.xml", text("word/settings.xml").replace(/(<w:settings\b[^>]*>)/, '$1<w:attachedTemplate r:id="rId1"/>'));
  set("word/_rels/settings.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="file:///C:/Users/voorbeeld/Sjablonen/memo.dotx" TargetMode="External"/></Relationships>');
});

// Text of each paragraph, read from the w:t elements; entities are decoded with &amp; last.
function paragraphText(xml) {
  const decode = (value) => value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");
  return xml.split("</w:p>").map((paragraph) => [...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((match) => decode(match[1])).join("")).join("\n");
}

function documentText(buffer) {
  const files = unzipSync(buffer);
  const read = (name) => paragraphText(strFromU8(files[name]));
  return { files, body: read("word/document.xml"), xml: strFromU8(files["word/document.xml"]),
    all: Object.keys(files).filter((name) => name.endsWith(".xml")).map(read).join("\n") };
}

module.exports = { admin, houseStyleTemplate, asDotx, withMacros, withEmbeddedObject, withExternal, withAttachedTemplate, documentText, rewrite, DOTX, DOCX };
