"use strict";
// Builds PowerPoint templates in memory for the tests and the demo screenshots,
// so no binary fixtures (or anyone's real house style) are committed.
const path = require("node:path");
const admin = path.resolve(__dirname, "../../services/admin-overlay/admin");
const adminRequire = (name) => { try { return require(require.resolve(name, { paths: [admin] })); } catch { return require(name); } };
const { unzipSync, zipSync, strFromU8, strToU8 } = adminRequire("fflate");
const { neutralPackage } = require(admin + "/lib/office-powerpoint-neutral");

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const POTX = "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;

const textBox = (id, y, runs) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Voettekst ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="${y}"/><a:ext cx="10820400" cy="320000"/></a:xfrm>`
  + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" rIns="0" rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p>'
  + runs.map((text) => `<a:r><a:rPr lang="nl-NL" sz="1200"><a:solidFill><a:schemeClr val="accent6"/></a:solidFill></a:rPr><a:t>${text}</a:t></a:r>`).join("") + "</a:p></p:txBody></p:sp>";

/**
 * A fictional municipality's presentation: green house style, the organisation and a
 * department field on every slide, and the things a real file brings along that must
 * not end up in generated presentations (sample slides, a comment author, a thumbnail).
 */
function houseStylePresentation({ fields = ["afdeling"], organisation = "Gemeente Voorbeeldstad", sampleSlides = 2 } = {}) {
  const files = Object.fromEntries(Object.entries(neutralPackage()).map(([name, data]) => [name, strFromU8(data)]));
  files["ppt/theme/theme1.xml"] = files["ppt/theme/theme1.xml"].replaceAll("1A365D", "0B5C4D").replaceAll("Calibri", "Georgia");
  // As PowerPoint stores typed text: one placeholder is split over three runs.
  const footer = textBox(20, 6380000, [`${organisation} · `, ...fields.flatMap((field) => ["{{", field, "}}", " · "]), "{{datum}}"]);
  files["ppt/slideMasters/slideMaster1.xml"] = files["ppt/slideMasters/slideMaster1.xml"].replace("</p:spTree>", `${footer}</p:spTree>`);
  let types = files["[Content_Types].xml"];
  let presentationRels = files["ppt/_rels/presentation.xml.rels"];
  const ids = [];
  for (let n = 1; n <= sampleSlides; n++) {
    files[`ppt/slides/slide${n}.xml`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`
      + `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Titel"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Vertrouwelijke voorbeelddia ${n}</a:t></a:r></a:p></p:txBody></p:sp>`
      + "</p:spTree></p:cSld></p:sld>";
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/slideLayout" Target="../slideLayouts/slideLayout2.xml"/></Relationships>`;
    types = types.replace("</Types>", `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`);
    presentationRels = presentationRels.replace("</Relationships>", `<Relationship Id="rId${10 + n}" Type="${R}/slide" Target="slides/slide${n}.xml"/></Relationships>`);
    ids.push(`<p:sldId id="${255 + n}" r:id="rId${10 + n}"/>`);
  }
  files["ppt/commentAuthors.xml"] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:cmAuthorLst ${NS}><p:cmAuthor id="0" name="Sanne Voorbeeld" initials="SV" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`;
  presentationRels = presentationRels.replace("</Relationships>", `<Relationship Id="rId30" Type="${R}/commentAuthors" Target="commentAuthors.xml"/></Relationships>`);
  types = types.replace("</Types>", '<Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/ppt/commentAuthors.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml"/></Types>');
  files["docProps/thumbnail.jpeg"] = "not really a picture";
  files["_rels/.rels"] = files["_rels/.rels"].replace("</Relationships>", '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>');
  files["docProps/core.xml"] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Sanne Voorbeeld</dc:creator><cp:lastModifiedBy>Sanne Voorbeeld</cp:lastModifiedBy></cp:coreProperties>';
  files["docProps/app.xml"] = files["docProps/app.xml"].replace("<Application>GovChat-NL</Application>", "<Application>Microsoft Office PowerPoint</Application><Company>Gemeente Voorbeeldstad</Company><Manager>Sanne Voorbeeld</Manager>");
  if (ids.length) files["ppt/presentation.xml"] = files["ppt/presentation.xml"].replace("<p:sldSz", `<p:sldIdLst>${ids.join("")}</p:sldIdLst><p:sldSz`);
  files["[Content_Types].xml"] = types;
  files["ppt/_rels/presentation.xml.rels"] = presentationRels;
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))));
}

function rewrite(buffer, change) {
  const files = unzipSync(buffer);
  const text = new Proxy({}, {
    get: (_, name) => (files[name] ? strFromU8(files[name]) : undefined),
    set: (_, name, value) => { files[name] = typeof value === "string" ? strToU8(value) : value; return true; },
    deleteProperty: (_, name) => delete files[name],
  });
  change(text, files);
  return Buffer.from(zipSync(files));
}

const addRelation = (text, part, relation) => { text[part] = text[part].replace("</Relationships>", `${relation}</Relationships>`); };
const asPotx = (buffer) => rewrite(buffer, (text) => { text["[Content_Types].xml"] = text["[Content_Types].xml"].replace(PPTX, POTX); });
const withMacros = (buffer) => rewrite(buffer, (text) => {
  text["[Content_Types].xml"] = text["[Content_Types].xml"].replace(PPTX, "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml");
  text["ppt/vbaProject.bin"] = "macro";
});
/** A linked (not embedded) picture on the slide master: the file would fetch it from a server when opened. */
const withExternalOnMaster = (buffer) => rewrite(buffer, (text) => addRelation(text, "ppt/slideMasters/_rels/slideMaster1.xml.rels",
  `<Relationship Id="rId40" Type="${R}/image" Target="https://tracker.example/logo.png" TargetMode="External"/>`));
/** An embedded workbook on a sample slide (a chart's data): goes away with the slide. */
const withEmbeddedOnSlide = (buffer) => rewrite(buffer, (text) => {
  text["ppt/embeddings/werkmap1.xlsx"] = "workbook";
  addRelation(text, "ppt/slides/_rels/slide1.xml.rels", `<Relationship Id="rId40" Type="${R}/package" Target="../embeddings/werkmap1.xlsx"/><Relationship Id="rId41" Type="${R}/image" Target="https://tracker.example/foto.png" TargetMode="External"/>`);
});
/** An embedded object on a layout stays in every presentation, so it is refused. */
const withEmbeddedOnLayout = (buffer) => rewrite(buffer, (text) => {
  text["ppt/embeddings/oleObject1.bin"] = "object";
  addRelation(text, "ppt/slideLayouts/_rels/slideLayout2.xml.rels", `<Relationship Id="rId40" Type="${R}/oleObject" Target="../embeddings/oleObject1.bin"/>`);
});
const withoutContentLayout = (buffer) => rewrite(buffer, (text) => {
  text["ppt/slideLayouts/slideLayout2.xml"] = text["ppt/slideLayouts/slideLayout2.xml"].replace('<p:ph idx="1"/>', '<p:ph type="pic" idx="1"/>');
});

// Text of every paragraph of a part, read from the a:t elements; entities are decoded with &amp; last.
function partText(source) {
  const decode = (value) => value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
  return source.split("</a:p>").map((paragraph) => [...paragraph.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((match) => decode(match[1])).join("")).filter(Boolean).join("\n");
}

/** The slides of a presentation in order, with their layout, texts and raw XML. */
function presentationSlides(buffer) {
  const files = unzipSync(buffer);
  const read = (name) => strFromU8(files[name]);
  const rels = read("ppt/_rels/presentation.xml.rels");
  const order = [...read("ppt/presentation.xml").matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)].map((match) => match[1]);
  const slides = order.map((id) => {
    const target = rels.match(new RegExp(`Id="${id}"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="${id}"`));
    const name = `ppt/${target[1] || target[2]}`;
    const relations = read(name.replace("slides/", "slides/_rels/") + ".rels");
    return { name, xml: read(name), text: partText(read(name)), relations, layout: relations.match(/slideLayouts\/([^"]+)"/)?.[1] };
  });
  return { files, names: Object.keys(files), slides, read, text: (name) => partText(read(name)) };
}

module.exports = { admin, houseStylePresentation, rewrite, asPotx, withMacros, withExternalOnMaster, withEmbeddedOnSlide, withEmbeddedOnLayout, withoutContentLayout, presentationSlides, partText };
