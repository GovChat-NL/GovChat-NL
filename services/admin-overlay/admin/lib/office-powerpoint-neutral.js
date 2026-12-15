"use strict";
// The neutral design used when no organisation template applies: one slide
// master with a title layout and a "title and content" layout, and no slides.
// It has the same shape as an uploaded template after inspection.

const { strToU8 } = require("fflate");

const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`;
const PACKAGE_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const WIDTH = 12192000;
const HEIGHT = 6858000;
const INK = "1F2933";
const BRAND = "1A365D";

const rels = (entries) => `${HEADER}<Relationships xmlns="${PACKAGE_RELS}">${entries.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join("")}</Relationships>`;
const frame = (x, y, cx, cy) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const tree = (shapes) => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree>`;
const placeholder = (id, name, ph, geometry, body, prompt, list = "<a:lstStyle/>") => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr>`
  + `<p:spPr>${geometry}</p:spPr><p:txBody>${body}${list}<a:p><a:r><a:rPr lang="nl-NL"/><a:t>${prompt}</a:t></a:r></a:p></p:txBody></p:sp>`;
const bar = (id, x, y, cx, cy) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Accent"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${frame(x, y, cx, cy)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`
  + '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>';

function theme() {
  const color = (name, value) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
  const font = (name) => `<a:${name}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (width) => `<a:ln w="${width}" cap="flat" cmpd="sng" algn="ctr">${fill}<a:prstDash val="solid"/></a:ln>`;
  const effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  return `${HEADER}<a:theme xmlns:a="${A}" name="GovChat-NL neutraal"><a:themeElements>`
    + `<a:clrScheme name="GovChat-NL">${color("dk1", INK)}${color("lt1", "FFFFFF")}${color("dk2", BRAND)}${color("lt2", "E8EEF2")}`
    + `${color("accent1", BRAND)}${color("accent2", "2B6CB0")}${color("accent3", "2F855A")}${color("accent4", "B7791F")}${color("accent5", "9B2C2C")}${color("accent6", "596878")}`
    + `${color("hlink", "1D4ED8")}${color("folHlink", "6B46C1")}</a:clrScheme>`
    + `<a:fontScheme name="GovChat-NL">${font("majorFont")}${font("minorFont")}</a:fontScheme>`
    + `<a:fmtScheme name="GovChat-NL"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>`
    + `<a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>`
    + "</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>";
}

function master() {
  const level = (n, size, char) => `<a:lvl${n}pPr marL="${342900 * n}" indent="-342900" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">`
    + `<a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="${n === 1 ? 900 : 450}"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="${char}"/>`
    + `<a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`;
  const other = Array.from({ length: 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="${457200 * i}" algn="l" defTabSz="914400"><a:defRPr sz="1800" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${i + 1}pPr>`).join("");
  return `${HEADER}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${tree(
    bar(4, 0, 0, WIDTH, 108000)
    + placeholder(2, "Titel", 'type="title"', frame(685800, 420000, 10820400, 1080000), '<a:bodyPr vert="horz" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="b"><a:normAutofit/></a:bodyPr>', "Titel")
    + placeholder(3, "Tekst", 'type="body" idx="1"', frame(685800, 1720000, 10820400, 4420000), '<a:bodyPr vert="horz" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0"><a:normAutofit/></a:bodyPr>', "Tekst"),
  )}</p:cSld>`
    + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
    + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst>'
    + `<p:txStyles><p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/>`
    + '<a:defRPr sz="3200" b="1" kern="1200"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle>'
    + `<p:bodyStyle>${level(1, 2200, "•")}${level(2, 2000, "–")}${level(3, 1800, "▪")}</p:bodyStyle><p:otherStyle>${other}</p:otherStyle></p:txStyles></p:sldMaster>`;
}

function layout(type, name, shapes) {
  return `${HEADER}<p:sldLayout ${NS} type="${type}" preserve="1"><p:cSld name="${name}">${tree(shapes)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
}

function neutralPackage() {
  const type = (name) => `application/vnd.openxmlformats-officedocument.${name}+xml`;
  const files = {
    "[Content_Types].xml": `${HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/ppt/presentation.xml" ContentType="${type("presentationml.presentation.main")}"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${type("presentationml.slideMaster")}"/>`
      + `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${type("presentationml.slideLayout")}"/><Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="${type("presentationml.slideLayout")}"/>`
      + `<Override PartName="/ppt/theme/theme1.xml" ContentType="${type("theme")}"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`
      + `<Override PartName="/docProps/app.xml" ContentType="${type("extended-properties")}"/></Types>`,
    "_rels/.rels": rels([["rId1", `${R}/officeDocument`, "ppt/presentation.xml"],
      ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"], ["rId3", `${R}/extended-properties`, "docProps/app.xml"]]),
    "docProps/core.xml": `${HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>`,
    "docProps/app.xml": `${HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>GovChat-NL</Application></Properties>`,
    "ppt/presentation.xml": `${HEADER}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>`
      + `<p:sldSz cx="${WIDTH}" cy="${HEIGHT}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels([["rId1", `${R}/slideMaster`, "slideMasters/slideMaster1.xml"], ["rId2", `${R}/theme`, "theme/theme1.xml"]]),
    "ppt/theme/theme1.xml": theme(),
    "ppt/slideMasters/slideMaster1.xml": master(),
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([["rId1", `${R}/slideLayout`, "../slideLayouts/slideLayout1.xml"], ["rId2", `${R}/slideLayout`, "../slideLayouts/slideLayout2.xml"], ["rId3", `${R}/theme`, "../theme/theme1.xml"]]),
    "ppt/slideLayouts/slideLayout1.xml": layout("title", "Titeldia",
      bar(5, 685800, 3560000, 1440000, 54000)
      + placeholder(2, "Titel", 'type="ctrTitle"', frame(685800, 1500000, 10820400, 1900000), '<a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr>', "Titel", '<a:lstStyle><a:lvl1pPr algn="l"><a:defRPr sz="4400"/></a:lvl1pPr></a:lstStyle>')
      + placeholder(3, "Ondertitel", 'type="subTitle" idx="1"', frame(685800, 3780000, 10820400, 1300000), "<a:bodyPr><a:normAutofit/></a:bodyPr>", "Ondertitel", '<a:lstStyle><a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="2000"><a:solidFill><a:schemeClr val="accent6"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle>')
      + `<p:sp><p:nvSpPr><p:cNvPr id="6" name="AI-vermelding"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${frame(685800, 6130000, 10820400, 360000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`
      + '<p:txBody><a:bodyPr wrap="square" lIns="0" rIns="0" rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:r><a:rPr lang="nl-NL" sz="1100"><a:solidFill><a:schemeClr val="accent6"/></a:solidFill><a:latin typeface="+mn-lt"/></a:rPr><a:t>{{ai_vermelding}}</a:t></a:r></a:p></p:txBody></p:sp>'),
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([["rId1", `${R}/slideMaster`, "../slideMasters/slideMaster1.xml"]]),
    "ppt/slideLayouts/slideLayout2.xml": layout("obj", "Titel en object",
      placeholder(2, "Titel", 'type="title"', "", "<a:bodyPr/>", "Titel") + placeholder(3, "Inhoud", 'idx="1"', "", "<a:bodyPr/>", "Tekst")),
    "ppt/slideLayouts/_rels/slideLayout2.xml.rels": rels([["rId1", `${R}/slideMaster`, "../slideMasters/slideMaster1.xml"]]),
  };
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]));
}

module.exports = { neutralPackage };
