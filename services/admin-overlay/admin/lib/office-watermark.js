"use strict";
// A watermark such as "Concept" diagonally across every page or slide, so that
// anyone who later sees the file knows it was drafted with AI and still has to be
// checked. Word gets the watermark Word itself makes (a shape in the header, which
// a user removes under Ontwerpen → Watermerk); PowerPoint gets a text box on every
// slide. The text is always escaped; nothing else in the file changes.

const { unzipSync, zipSync, strFromU8, strToU8 } = require("fflate");

const MAX_LENGTH = 40;
const DEFAULT_TEXT = "Concept";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HEADER_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";
const NAMESPACES = Object.freeze({
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  r: REL,
  v: "urn:schemas-microsoft-com:vml",
  o: "urn:schemas-microsoft-com:office:office",
});

const xml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]);

/** One line of plain text, or "" when nothing is left. Throws when the text is too long. */
function cleanWatermark(value) {
  // Control characters and line breaks would break the shape; the text stays on one line.
  // eslint-disable-next-line no-control-regex
  const text = String(value ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  if ([...text].length > MAX_LENGTH) throw new RangeError(`De tekst van het watermerk is langer dan ${MAX_LENGTH} tekens`);
  return text;
}

// ── Word ─────────────────────────────────────────────────────────────
// The shape type Word writes for WordArt text along a path (o:spt 136).
const SHAPE_TYPE = '<v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e">'
  + "<v:formulas>" + ["sum #0 0 10800", "prod #0 2 1", "sum 21600 0 @1", "sum 0 0 @2", "sum 21600 0 @3", "if @0 @3 0", "if @0 21600 @1",
    "if @0 0 @2", "if @0 @4 21600", "mid @5 @6", "mid @8 @5", "mid @7 @8", "mid @6 @7", "sum @6 0 @5"].map((eqn) => `<v:f eqn="${eqn}"/>`).join("") + "</v:formulas>"
  + '<v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" o:connectangles="270,180,90,0"/>'
  + '<v:textpath on="t" fitshape="t"/><v:handles><v:h position="#0,bottomRight" xrange="6629,14971"/></v:handles>'
  + '<o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype>';

function wordShape(text, number, withType) {
  // The text is stretched to the shape, so the shape follows the length of the text.
  const length = Math.max(4, [...text].length);
  const width = Math.min(470, 48 + length * 52);
  const height = Math.min(150, Math.round(width / (length * 0.62)));
  return `<w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r><w:rPr><w:noProof/></w:rPr><w:pict>${withType ? SHAPE_TYPE : ""}`
    + `<v:shape id="GovChatWatermerk${number}" o:spid="_x0000_s${2049 + number}" type="#_x0000_t136" alt="${xml(text)}"`
    + ` style="position:absolute;margin-left:0;margin-top:0;width:${width}pt;height:${height}pt;rotation:315;z-index:-251654144;`
    + "mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin\""
    + ' o:allowincell="f" fillcolor="silver" stroked="f"><v:fill opacity=".5"/>'
    + `<v:textpath style="font-family:&quot;Calibri&quot;;font-size:1pt" string="${xml(text)}"/></v:shape></w:pict></w:r></w:p>`;
}

function withNamespaces(source, root) {
  return source.replace(new RegExp(`<${root}\\b[^>]*>`), (tag) => {
    let out = tag.slice(0, tag.endsWith("/>") ? -2 : -1);
    for (const [prefix, uri] of Object.entries(NAMESPACES)) if (!new RegExp(`\\sxmlns:${prefix}=`).test(out)) out += ` xmlns:${prefix}="${uri}"`;
    return out + (tag.endsWith("/>") ? "/>" : ">");
  });
}

function addToHeader(source, text, number) {
  const prepared = withNamespaces(source, "w:hdr");
  const shape = wordShape(text, number, !prepared.includes('id="_x0000_t136"'));
  if (/<w:hdr\b[^>]*\/>/.test(prepared)) return prepared.replace(/<w:hdr\b([^>]*)\/>/, `<w:hdr$1>${shape}</w:hdr>`);
  return prepared.replace(/<w:hdr\b[^>]*>/, (tag) => tag + shape);
}

const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`))?.[1];

/** Adds the watermark to every page of a .docx. Returns a new buffer. */
function watermarkWord(buffer, value) {
  const text = cleanWatermark(value);
  if (!text) return buffer;
  const files = unzipSync(buffer);
  const relsName = "word/_rels/document.xml.rels";
  let rels = files[relsName] ? strFromU8(files[relsName]) : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
  let document = strFromU8(files["word/document.xml"]);
  let types = strFromU8(files["[Content_Types].xml"]);

  // Every header that a section uses gets the watermark.
  const headers = new Map();
  for (const tag of rels.match(/<Relationship\b[^>]*>/g) || []) {
    if (!/\/relationships\/header$/.test(attribute(tag, "Type") || "") || /TargetMode="External"/i.test(tag)) continue;
    const target = attribute(tag, "Target");
    if (target) headers.set(attribute(tag, "Id"), target.startsWith("/") ? target.slice(1) : `word/${target}`);
  }
  let number = 0;
  for (const part of new Set(headers.values())) {
    if (!files[part]) continue;
    files[part] = strToU8(addToHeader(strFromU8(files[part]), text, ++number));
  }

  // A section without its own header shows the one of the section before it. So
  // only the first section needs a header added where it has none.
  const first = document.match(/<w:sectPr\b[^>]*?(?:\/>|>[\s\S]*?<\/w:sectPr>)/);
  if (first) {
    const section = first[0];
    const has = (kind) => new RegExp(`<w:headerReference\\b[^>]*w:type="${kind}"`).test(section);
    const needed = ["default", ...(/<w:titlePg(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(section) ? ["first"] : [])].filter((kind) => !has(kind));
    if (needed.length) {
      let index = 1;
      while (files[`word/header${index}.xml`]) index++;
      const part = `word/header${index}.xml`;
      const id = `rIdGovChatWatermerk${index}`;
      files[part] = strToU8(addToHeader(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="${NAMESPACES.w}"/>`, text, ++number));
      rels = rels.replace("</Relationships>", `<Relationship Id="${id}" Type="${REL}/header" Target="header${index}.xml"/></Relationships>`);
      if (!types.includes(`PartName="/${part}"`)) types = types.replace("</Types>", `<Override PartName="/${part}" ContentType="${HEADER_TYPE}"/></Types>`);
      const references = needed.map((kind) => `<w:headerReference w:type="${kind}" r:id="${id}"/>`).join("");
      // Header references come first in a section's properties.
      const updated = section.endsWith("/>") ? section.replace(/\/>$/, `>${references}</w:sectPr>`) : section.replace(/^<w:sectPr\b[^>]*>/, (tag) => tag + references);
      document = withNamespaces(document.replace(section, updated), "w:document");
    }
  }
  files[relsName] = strToU8(rels);
  files["word/document.xml"] = strToU8(document);
  files["[Content_Types].xml"] = strToU8(types);
  return Buffer.from(zipSync(files, { level: 6 }));
}

// ── PowerPoint ───────────────────────────────────────────────────────
/** A text box diagonally across a slide of the given size (in EMU), on top of the content but see-through. */
function slideWatermarkXml(value, id, size = { cx: 12192000, cy: 6858000 }) {
  const text = cleanWatermark(value);
  if (!text) return "";
  const cx = Math.round(size.cx * 0.9);
  const cy = Math.round(size.cy * 0.36);
  const points = Math.max(28, Math.min(130, Math.floor((cx / 12700) / (Math.max(4, [...text].length) * 0.62))));
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Watermerk" descr="${xml(text)}"/><p:cNvSpPr txBox="1"/><p:nvPr userDrawn="1"/></p:nvSpPr>`
    + `<p:spPr><a:xfrm rot="19260000"><a:off x="${Math.round((size.cx - cx) / 2)}" y="${Math.round((size.cy - cy) / 2)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>'
    + '<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>'
    + `<a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="nl-NL" sz="${points * 100}" b="1" dirty="0"><a:solidFill><a:srgbClr val="808080"><a:alpha val="28000"/></a:srgbClr></a:solidFill>`
    + `<a:latin typeface="+mn-lt"/></a:rPr><a:t>${xml(text)}</a:t></a:r></a:p></p:txBody></p:sp>`;
}

module.exports = { MAX_LENGTH, DEFAULT_TEXT, cleanWatermark, watermarkWord, slideWatermarkXml };
