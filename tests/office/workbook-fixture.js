"use strict";
// Builds Excel templates in memory for the tests and the demo screenshots, so
// no binary fixtures (or anyone's real house style) are committed.
const path = require("node:path");
const admin = path.resolve(__dirname, "../../services/admin-overlay/admin");
const adminRequire = (name) => { try { return require(require.resolve(name, { paths: [admin] })); } catch { return require(name); } };
const { unzipSync, zipSync, strFromU8, strToU8 } = adminRequire("fflate");
const { neutralPackage } = require(admin + "/lib/office-excel");

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const XLTX = "application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml";
const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/**
 * A fictional municipality's workbook: green theme, a cover sheet with the organisation,
 * placeholders and a department field, and things a real file brings along that must not
 * end up in generated workbooks (the author and the name of someone who left a comment).
 */
function houseStyleWorkbook({ fields = ["afdeling"], organisation = "Gemeente Voorbeeldstad" } = {}) {
  const files = Object.fromEntries(Object.entries(neutralPackage()).map(([name, data]) => [name, strFromU8(data)]));
  files["xl/theme/theme1.xml"] = files["xl/theme/theme1.xml"].replaceAll("1A365D", "0B5C4D");
  // As Excel stores typed text: the field placeholder is split over three runs of one cell.
  const strings = [`<si><t>${organisation}</t></si>`, "<si><t>{{titel}}</t></si>", "<si><t>{{ondertitel}}</t></si>", "<si><t>Datum: {{datum}}</t></si>",
    ...fields.map((field) => `<si><r><t xml:space="preserve">Afdeling: {{</t></r><r><rPr><b/></rPr><t>${field}</t></r><r><t>}}</t></r></si>`), "<si><t>{{ai_vermelding}}</t></si>"];
  files["xl/sharedStrings.xml"] = `${HEADER}<sst xmlns="${MAIN}" count="${strings.length}" uniqueCount="${strings.length}">${strings.join("")}</sst>`;
  files["xl/worksheets/sheet1.xml"] = `${HEADER}<worksheet xmlns="${MAIN}" xmlns:r="${R}"><sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
    + `<cols><col min="1" max="1" width="70" customWidth="1"/></cols><sheetData>${strings.map((_, index) => `<row r="${index + 1}"><c r="A${index + 1}" t="s"><v>${index}</v></c></row>`).join("")}</sheetData><legacyDrawing r:id="rId2"/></worksheet>`;
  files["xl/worksheets/_rels/sheet1.xml.rels"] = `${HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/comments" Target="../comments1.xml"/></Relationships>`;
  files["xl/worksheets/sheet1.xml"] = files["xl/worksheets/sheet1.xml"].replace('<legacyDrawing r:id="rId2"/>', "");
  files["xl/comments1.xml"] = `${HEADER}<comments xmlns="${MAIN}"><authors><author>Sanne Voorbeeld</author></authors><commentList><comment ref="A1" authorId="0"><text><t>Logo komt hier</t></text></comment></commentList></comments>`;
  files["xl/workbook.xml"] = files["xl/workbook.xml"].replace("<sheets/>", '<sheets><sheet name="Voorblad" sheetId="1" r:id="rId10"/></sheets>');
  files["xl/_rels/workbook.xml.rels"] = files["xl/_rels/workbook.xml.rels"].replace("</Relationships>",
    `<Relationship Id="rId10" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId11" Type="${R}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
  files["[Content_Types].xml"] = files["[Content_Types].xml"].replace("</Types>",
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    + '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
    + '<Override PartName="/xl/comments1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/></Types>');
  files["docProps/core.xml"] = `${HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Sanne Voorbeeld</dc:creator><cp:lastModifiedBy>Sanne Voorbeeld</cp:lastModifiedBy></cp:coreProperties>`;
  files["docProps/app.xml"] = files["docProps/app.xml"].replace("<Application>GovChat-NL</Application>", "<Application>Microsoft Excel</Application><Company>Gemeente Voorbeeldstad</Company>");
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))));
}

function rewrite(buffer, change) {
  const files = unzipSync(buffer);
  const text = new Proxy({}, {
    get: (_, name) => (files[name] ? strFromU8(files[name]) : undefined),
    set: (_, name, value) => { files[name] = strToU8(value); return true; },
    deleteProperty: (_, name) => delete files[name],
  });
  change(text);
  return Buffer.from(zipSync(files));
}

const asXltx = (buffer) => rewrite(buffer, (text) => { text["[Content_Types].xml"] = text["[Content_Types].xml"].replace(XLSX, XLTX); });
const withMacros = (buffer) => rewrite(buffer, (text) => {
  text["[Content_Types].xml"] = text["[Content_Types].xml"].replace(XLSX, "application/vnd.ms-excel.sheet.macroEnabled.main+xml");
  text["xl/vbaProject.bin"] = "macro";
});
/** A link to another workbook: Excel would offer to fetch values from that file. */
const withExternalLink = (buffer) => rewrite(buffer, (text) => { text["xl/externalLinks/externalLink1.xml"] = "<externalLink/>"; });
/** A data connection to a database or web address that refreshes when the file opens. */
const withConnection = (buffer) => rewrite(buffer, (text) => { text["xl/connections.xml"] = "<connections/>"; });
const withEmbeddedObject = (buffer) => rewrite(buffer, (text) => { text["xl/embeddings/oleObject1.bin"] = "object"; });
/** A linked (not embedded) picture: the file would fetch it from a server when opened. */
const withExternalPicture = (buffer) => rewrite(buffer, (text) => {
  text["xl/worksheets/_rels/sheet1.xml.rels"] = text["xl/worksheets/_rels/sheet1.xml.rels"].replace("</Relationships>",
    `<Relationship Id="rId40" Type="${R}/image" Target="https://tracker.example/logo.png" TargetMode="External"/></Relationships>`);
});

const decode = (value) => value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

/** The sheets of a workbook in order: name, the cells by reference (value, formula, style) and raw XML. */
function workbookSheets(buffer) {
  const files = unzipSync(buffer);
  const read = (name) => strFromU8(files[name]);
  const rels = read("xl/_rels/workbook.xml.rels");
  const shared = files["xl/sharedStrings.xml"] ? read("xl/sharedStrings.xml").split("</si>").slice(0, -1).map((item) => decode([...item.matchAll(/<t(?: [^>]*)?>([^<]*)<\/t>/g)].map((match) => match[1]).join(""))) : [];
  const sheets = [...read("xl/workbook.xml").matchAll(/<sheet\b[^>]*\bname="([^"]*)"[^>]*r:id="([^"]+)"/g)].map((match) => {
    const target = rels.match(new RegExp(`Id="${match[2]}"[^>]*Target="([^"]+)"`))[1];
    const xml = read(`xl/${target}`);
    const cells = {};
    for (const cell of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const inner = cell[3] || "";
      const style = Number(cell[2].match(/\bs="(\d+)"/)?.[1] || 0);
      const formula = inner.match(/<f>([^<]*)<\/f>/)?.[1];
      const value = inner.match(/<v>([^<]*)<\/v>/)?.[1];
      const text = inner.match(/<t(?: [^>]*)?>([^<]*)<\/t>/)?.[1];
      cells[cell[1]] = { style, ...(formula !== undefined ? { formula: decode(formula) } : {}),
        ...(text !== undefined ? { text: decode(text) } : /t="s"/.test(cell[2]) ? { text: shared[Number(value)] } : value !== undefined ? { number: Number(value) } : {}) };
    }
    return { name: decode(match[1]), file: `xl/${target}`, xml, cells };
  });
  return { files, names: Object.keys(files), read, sheets, sheet: (name) => sheets.find((sheet) => sheet.name === name) };
}

module.exports = { admin, houseStyleWorkbook, rewrite, asXltx, withMacros, withExternalLink, withConnection, withEmbeddedObject, withExternalPicture, workbookSheets };
