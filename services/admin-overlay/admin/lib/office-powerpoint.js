"use strict";
// Builds PowerPoint presentations from the block model of office-markdown.js.
// A presentation is always made inside a package that holds a slide master and
// slide layouts but no slides: the built-in neutral one, or an organisation
// template (.pptx/.potx) that was inspected and emptied on upload. The slides
// are written here as plain text placeholders of those layouts, so the result
// holds no macros, no embedded objects and no references outside the file.

const path = require("node:path").posix;
const { unzipSync, zipSync, strFromU8, strToU8 } = require("fflate");
const { parseMarkdown, cleanText, plainText } = require("./office-markdown");
const { slideWatermarkXml } = require("./office-watermark");
const { RESERVED, FIELD_NAME, AI_NOTE, TemplateError, unpack, assertPassivePackage, decodeXml, relationTags, stripAuthors, dutchDate, safeFilename } = require("./office-package");

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MAIN_PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
const MAIN_POTX = "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml";
const SLIDE_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NOT_POWERPOINT = Object.freeze({ code: "TEMPLATE_NOT_POWERPOINT", message: "Het bestand is geen PowerPoint-presentatie (.pptx of .potx).",
  unreadable: "Het bestand kon niet als PowerPoint-presentatie worden gelezen." });
const LIMITS = Object.freeze({ slides: 150, linesPerSlide: 9, charsPerLine: 85, tableColumns: 8, tableRows: 10 });
const CONTINUED = " (vervolg)";
const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const xml = (value) => cleanText(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);

// ── From Markdown to slides ──────────────────────────────────────────
// A heading of level 1 or 2 starts a slide. Long content continues on a next
// slide and a table gets slides of its own, so nothing runs off a slide.
function planSlides(markdown, deckTitle) {
  const slides = [];
  const add = (slide) => {
    if (slides.length >= LIMITS.slides) throw new RangeError("Too many slides");
    slides.push(slide);
  };
  let title = cleanText(deckTitle);
  let parts = 0;
  let blocks = [];
  let lines = 0;
  let pending = false;
  const nextTitle = () => (parts++ ? title + CONTINUED : title);
  const flush = () => {
    if (blocks.length || pending) add({ kind: "text", title: nextTitle(), blocks });
    blocks = [];
    lines = 0;
    pending = false;
  };
  const cost = (block) => {
    if (block.type === "code") return block.lines.length + 0.5;
    const text = Math.max(1, Math.ceil(plainText(block.inlines).length / LIMITS.charsPerLine));
    return block.type === "paragraph" || block.type === "quote" ? text + 0.4 : text;
  };
  for (const block of parseMarkdown(markdown)) {
    if (block.type === "heading" && block.level <= 2) {
      flush();
      title = plainText(block.inlines);
      parts = 0;
      pending = true;
      continue;
    }
    if (block.type === "table") {
      if (!block.rows.length) continue;
      // A table right under its heading takes that heading's slide.
      if (blocks.length) flush(); else pending = false;
      const columns = Math.min(LIMITS.tableColumns, block.rows[0].length);
      const rows = block.rows.map((row) => row.slice(0, columns));
      const body = rows.slice(1);
      const perSlide = LIMITS.tableRows - 1;
      for (let at = 0; at === 0 || at < body.length; at += perSlide) add({ kind: "table", title: nextTitle(), rows: [rows[0], ...body.slice(at, at + perSlide)] });
      continue;
    }
    let entry = block;
    if (block.type === "heading") entry = { type: "subheading", inlines: block.inlines };
    if (block.type === "code") {
      // A long listing is cut into slide-sized pieces.
      for (let at = 0; at < Math.max(1, block.lines.length); at += LIMITS.linesPerSlide - 1) {
        const piece = { type: "code", lines: block.lines.slice(at, at + LIMITS.linesPerSlide - 1) };
        if (lines && lines + cost(piece) > LIMITS.linesPerSlide) flush();
        blocks.push(piece);
        lines += cost(piece);
      }
      continue;
    }
    const weight = cost(entry);
    // A list item that continues a numbered list on the next slide keeps counting there.
    if (lines && lines + weight > LIMITS.linesPerSlide) flush();
    blocks.push(entry);
    lines += weight;
  }
  flush();
  return slides;
}

// ── Slide XML ────────────────────────────────────────────────────────
function runsXml(parts, base, links) {
  return (parts || []).map((part) => {
    const attributes = ['lang="nl-NL"', part.bold || base.bold ? 'b="1"' : "", part.italic || base.italic ? 'i="1"' : "", base.size ? `sz="${base.size}"` : "", 'dirty="0"'].filter(Boolean).join(" ");
    let inner = base.color ? `<a:solidFill><a:schemeClr val="${base.color}"/></a:solidFill>` : "";
    if (part.code || base.code) inner += '<a:latin typeface="Consolas"/><a:cs typeface="Consolas"/>';
    if (part.link) {
      links.push(part.link);
      inner += `<a:hlinkClick r:id="rIdLink${links.length}"/>`;
    }
    return `<a:r><a:rPr ${attributes}>${inner}</a:rPr><a:t>${xml(part.text)}</a:t></a:r>`;
  }).join("");
}

const PLAIN = '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>';

function bodyXml(blocks, links) {
  const out = [];
  for (const block of blocks) {
    if (block.type === "paragraph") out.push(`<a:p>${PLAIN}${runsXml(block.inlines, {}, links)}</a:p>`);
    else if (block.type === "subheading") out.push(`<a:p>${PLAIN}${runsXml(block.inlines, { bold: true }, links)}</a:p>`);
    else if (block.type === "quote") out.push(`<a:p>${PLAIN}${runsXml(block.inlines, { italic: true }, links)}</a:p>`);
    else if (block.type === "code") {
      for (const line of block.lines) out.push(`<a:p>${PLAIN}${runsXml([{ text: line }], { code: true, size: 1400 }, links)}</a:p>`);
    } else if (block.type === "item") {
      // Bullets follow the template; numbers are set here because a layout only knows bullets.
      const numbered = block.ordered
        ? ` marL="${457200 * (block.level + 1)}" indent="-457200"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="${["arabicPeriod", "alphaLcPeriod", "romanLcPeriod"][block.level]}"/></a:pPr>`
        : "/>";
      out.push(`<a:p><a:pPr lvl="${block.level}"${numbered}${runsXml(block.inlines, {}, links)}</a:p>`);
    }
  }
  return out.length ? out.join("") : '<a:p><a:endParaRPr lang="nl-NL" dirty="0"/></a:p>';
}

function placeholderXml(id, name, placeholder, paragraphs) {
  const attributes = [placeholder.type ? `type="${placeholder.type}"` : "", placeholder.idx ? `idx="${placeholder.idx}"` : ""].filter(Boolean).join(" ");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph${attributes ? " " + attributes : ""}/></p:nvPr></p:nvSpPr><p:spPr/>`
    + `<p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
}

function textBoxXml(id, name, frame, paragraphs) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
    + `<p:spPr><a:xfrm><a:off x="${frame.x}" y="${frame.y}"/><a:ext cx="${frame.cx}" cy="${frame.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`
    + `<p:txBody><a:bodyPr wrap="square" rtlCol="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
}

const BORDER = ["lnL", "lnR", "lnT", "lnB"].map((side) => `<a:${side} w="6350"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="50000"/><a:lumOff val="50000"/></a:schemeClr></a:solidFill></a:${side}>`).join("");

function tableXml(id, rows, frame, links) {
  const columns = rows[0].length;
  const width = Math.floor(frame.cx / columns);
  const size = columns > 5 ? 1200 : columns > 3 || rows.length > 7 ? 1400 : 1600;
  const cell = (parts, header) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${runsXml(parts, header ? { bold: true, size, color: "bg1" } : { size }, links)}`
    + `${parts && parts.length ? "" : `<a:endParaRPr lang="nl-NL" sz="${size}" dirty="0"/>`}</a:p></a:txBody>`
    + `<a:tcPr marL="72000" marR="72000" marT="36000" marB="36000">${BORDER}${header ? '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>' : "<a:noFill/>"}</a:tcPr></a:tc>`;
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Tabel"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>`
    + `<p:xfrm><a:off x="${frame.x}" y="${frame.y}"/><a:ext cx="${width * columns}" cy="${420000 * rows.length}"/></p:xfrm>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/>`
    + `<a:tblGrid>${`<a:gridCol w="${width}"/>`.repeat(columns)}</a:tblGrid>`
    + rows.map((row, index) => `<a:tr h="420000">${Array.from({ length: columns }, (_, c) => cell(row[c], index === 0)).join("")}</a:tr>`).join("")
    + "</a:tbl></a:graphicData></a:graphic></p:graphicFrame>";
}

function slideXml(shapes) {
  return `${HEADER}<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">`
    + `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join("")}</p:spTree></p:cSld>`
    + "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>";
}

const titleParagraph = (text) => `<a:p><a:r><a:rPr lang="nl-NL" dirty="0"/><a:t>${xml(text)}</a:t></a:r></a:p>`;

// ── Reading a package ────────────────────────────────────────────────
const relsPath = (part) => (part ? path.join(path.dirname(part), "_rels", `${path.basename(part)}.rels`) : "_rels/.rels");
const attribute = (tag, name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

function relationships(files, part) {
  const file = files[relsPath(part)];
  if (!file) return [];
  return relationTags(strFromU8(file)).map(({ tag, id, type, target, external }) => {
    const resolved = external ? null : target.startsWith("/") ? target.slice(1) : path.normalize(path.join(part ? path.dirname(part) : "", target));
    return { tag, id, type, external, part: resolved };
  });
}

function shapeFrame(shape) {
  const match = shape.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/);
  return match ? { x: Number(match[1]), y: Number(match[2]), cx: Number(match[3]), cy: Number(match[4]) } : null;
}

// The placeholders of a layout or master the generator can write text into.
function placeholders(source) {
  const found = {};
  for (const shape of source.match(/<p:sp>[\s\S]*?<\/p:sp>/g) || []) {
    const tag = shape.match(/<p:ph\b[^>]*>/)?.[0];
    if (!tag) continue;
    const type = attribute(tag, "type");
    const idx = attribute(tag, "idx");
    const entry = { ...(type && /^[A-Za-z]{1,20}$/.test(type) ? { type } : {}), ...(idx && /^\d{1,10}$/.test(idx) ? { idx } : {}), frame: shapeFrame(shape) };
    if ((type === "title" || type === "ctrTitle") && !found.title) found.title = entry;
    else if (type === "subTitle" && !found.subtitle) found.subtitle = entry;
    else if ((!type || type === "body" || type === "obj") && !found.body) found.body = entry;
  }
  return found;
}

function describeLayouts(files) {
  const presentation = strFromU8(files["ppt/presentation.xml"]);
  const masterId = presentation.match(/<p:sldMasterId\b[^>]*>/)?.[0];
  const presentationRels = relationships(files, "ppt/presentation.xml");
  const master = presentationRels.find((relation) => relation.id === (masterId && attribute(masterId, "r:id")))
    || presentationRels.find((relation) => relation.type.endsWith("/slideMaster"));
  if (!master || !files[master.part]) throw new TemplateError("TEMPLATE_INVALID", "Het sjabloon heeft geen diamodel.");
  const masterShapes = placeholders(strFromU8(files[master.part]));
  const layouts = relationships(files, master.part).filter((relation) => relation.type.endsWith("/slideLayout") && files[relation.part]).map((relation) => {
    const source = strFromU8(files[relation.part]);
    return { part: relation.part, type: attribute(source.match(/<p:sldLayout\b[^>]*>/)?.[0] || "", "type") || "", ...placeholders(source) };
  });
  const content = layouts.find((layout) => layout.type === "obj" && layout.title && layout.body)
    || layouts.find((layout) => layout.type === "tx" && layout.title && layout.body)
    || layouts.find((layout) => layout.title && layout.body);
  if (!content) throw new TemplateError("TEMPLATE_INVALID", "Het sjabloon heeft geen dia-indeling met een titel en een tekstvak. Voeg in het diamodel de indeling 'Titel en object' toe.");
  const title = layouts.find((layout) => layout.type === "title" && layout.title) || layouts.find((layout) => layout.title?.type === "ctrTitle") || content;
  const size = presentation.match(/<p:sldSz\b[^>]*>/)?.[0] || "";
  const cx = Number(attribute(size, "cx")) || 12192000;
  const cy = Number(attribute(size, "cy")) || 6858000;
  const frame = content.body.frame || masterShapes.body?.frame
    || { x: Math.round(cx * 0.07), y: Math.round(cy * 0.27), cx: Math.round(cx * 0.86), cy: Math.round(cy * 0.62) };
  const strip = ({ frame: ignored, ...rest }) => rest;
  return {
    title: { part: title.part, title: strip(title.title), ...(title.subtitle || title.body ? { subtitle: strip(title.subtitle || title.body) } : {}) },
    content: { part: content.part, title: strip(content.title), body: strip(content.body), frame },
  };
}

// PowerPoint often splits a typed {{name}} over several runs. Put such a paragraph's text in its first run.
function joinPlaceholders(source) {
  return source.replace(/<a:p>[\s\S]*?<\/a:p>/g, (paragraph) => {
    const texts = [...paragraph.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((match) => match[1]);
    const joined = texts.join("");
    const names = joined.match(/\{\{[^{}<]{1,60}\}\}/g);
    if (!names || names.every((name) => texts.some((text) => text.includes(name)))) return paragraph;
    let index = 0;
    return paragraph.replace(/<a:t>[^<]*<\/a:t>/g, () => (index++ === 0 ? `<a:t>${joined}</a:t>` : "<a:t></a:t>"));
  });
}

const TEXT_RUN = /(<a:t>)([^<]*)(<\/a:t>)/g;
const PLACEHOLDER = /\{\{\s*([^{}<\s]{1,40})\s*\}\}/g;
const designParts = (files) => Object.keys(files).filter((name) => /^ppt\/(slideMasters|slideLayouts)\/[^/]+\.xml$/.test(name));

/** Returns an emptied .pptx (design only, no slides) plus what the generator needs to know about it. */
async function inspectTemplate(buffer) {
  const files = unpack(buffer, NOT_POWERPOINT);
  let contentTypes = files["[Content_Types].xml"] && strFromU8(files["[Content_Types].xml"]);
  if (!contentTypes || !files["ppt/presentation.xml"]) throw new TemplateError(NOT_POWERPOINT.code, NOT_POWERPOINT.message);
  if (/macroEnabled/i.test(contentTypes) || Object.keys(files).some((name) => /vbaProject|vbaData/i.test(name))) {
    throw new TemplateError("TEMPLATE_MACROS", "Het sjabloon bevat macro's. Sla het op als .pptx of .potx zonder macro's.");
  }
  if (!contentTypes.includes(MAIN_PPTX) && !contentTypes.includes(MAIN_POTX)) throw new TemplateError(NOT_POWERPOINT.code, NOT_POWERPOINT.message);

  // Only the design is kept. The slides, their notes and comments, the thumbnail and the names of commenters go.
  files["ppt/presentation.xml"] = strToU8(strFromU8(files["ppt/presentation.xml"])
    .replace(/<p:sldIdLst\b[^>]*\/>|<p:sldIdLst\b[\s\S]*?<\/p:sldIdLst>/, "")
    .replace(/<p:custShowLst\b[\s\S]*?<\/p:custShowLst>/, "")
    .replace(/<p:ext uri="\{521415D9-36F7-43E2-AB2F-B90AF26B5E84\}">[\s\S]*?<\/p:ext>/, "")
    .replace(/<p:extLst>\s*<\/p:extLst>/, ""));
  const dropRelations = (part, pattern) => {
    const name = relsPath(part);
    if (files[name]) files[name] = strToU8(strFromU8(files[name]).replace(/<Relationship\b[^>]*>/g, (tag) => (pattern.test(attribute(tag, "Type") || "") ? "" : tag)));
  };
  dropRelations("ppt/presentation.xml", /\/(slide|commentAuthors|authors|customXml|printerSettings)$/);
  dropRelations("", /\/(thumbnail|custom-properties)$/);

  // Everything the remaining design does not use is removed with them.
  const keep = new Set(["[Content_Types].xml", "_rels/.rels"]);
  const queue = [""];
  while (queue.length) {
    const part = queue.pop();
    for (const relation of relationships(files, part)) {
      if (relation.external || !files[relation.part] || keep.has(relation.part)) continue;
      keep.add(relation.part);
      if (files[relsPath(relation.part)]) keep.add(relsPath(relation.part));
      queue.push(relation.part);
    }
  }
  for (const name of Object.keys(files)) if (!keep.has(name)) delete files[name];
  contentTypes = contentTypes.replace(/<Override\b[^>]*>/g, (tag) => (files[(attribute(tag, "PartName") || "").replace(/^\//, "")] ? tag : ""));

  if (Object.keys(files).some((name) => /^ppt\/(embeddings|activeX)\//i.test(name))) {
    throw new TemplateError("TEMPLATE_EMBEDDED_OBJECT", "Het diamodel van het sjabloon bevat een ingesloten object of ActiveX-besturingselement. Verwijder dat eerst.");
  }
  for (const name of Object.keys(files).filter((entry) => entry.endsWith(".rels"))) {
    for (const relation of strFromU8(files[name]).match(/<Relationship\b[^>]*>/g) || []) {
      if (/TargetMode="External"/i.test(relation) && !/\/hyperlink"/.test(relation)) {
        throw new TemplateError("TEMPLATE_EXTERNAL_REFERENCE", "Het sjabloon verwijst naar een bestand of server buiten de presentatie (bijvoorbeeld een gekoppelde afbeelding of video). Sluit die in of verwijder de koppeling.");
      }
    }
  }
  assertPassivePackage(files, "de presentatie");
  // An action on a shape of the design would sit on every slide: starting a program, a macro or an object.
  for (const name of Object.keys(files).filter((entry) => /^ppt\/.*\.xml$/i.test(entry))) {
    if (/ppaction:\/\/(program|macro|ole|media)/i.test(decodeXml(strFromU8(files[name])))) {
      throw new TemplateError("TEMPLATE_EMBEDDED_OBJECT", "Het diamodel van het sjabloon bevat een actie die een programma, macro of object start. Verwijder die actie eerst.");
    }
  }
  stripAuthors(files);
  if (files["docProps/app.xml"]) {
    files["docProps/app.xml"] = strToU8(`${HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>GovChat-NL</Application></Properties>`);
  }
  // A .potx becomes a normal presentation, so the result opens as a presentation and not as a new template.
  files["[Content_Types].xml"] = strToU8(contentTypes.replace(MAIN_POTX, MAIN_PPTX));

  const found = new Set();
  for (const name of designParts(files)) {
    const source = joinPlaceholders(strFromU8(files[name]));
    files[name] = strToU8(source);
    for (const text of source.matchAll(TEXT_RUN)) for (const match of text[2].matchAll(PLACEHOLDER)) if (FIELD_NAME.test(match[1])) found.add(match[1]);
  }
  const names = [...found].slice(0, 40);
  return {
    buffer: Buffer.from(zipSync(files, { level: 6 })),
    placeholders: names,
    fields: names.filter((key) => !RESERVED.includes(key)),
    styles: describeLayouts(files),
  };
}

// ── Writing the presentation ─────────────────────────────────────────
function build(files, layouts, { title, subtitle, markdown, fields = {}, known = [], watermark = "", now = new Date(), timeZone = "Europe/Amsterdam" }) {
  const date = dutchDate(now, timeZone);
  const values = { titel: title, ondertitel: subtitle || "", datum: date, ai_vermelding: AI_NOTE, inhoud: "" };
  for (const key of known) if (!RESERVED.includes(key)) values[key] = Object.hasOwn(fields, key) ? fields[key] : "";
  // Text the organisation put on the master or a layout, such as a department in the footer.
  for (const name of designParts(files)) {
    const source = strFromU8(files[name]);
    if (!source.includes("{{")) continue;
    // Only the text of a run is filled, never an attribute or other markup.
    files[name] = strToU8(source.replace(TEXT_RUN, (run, open, text, close) => open
      + text.replace(PLACEHOLDER, (match, key) => (Object.hasOwn(values, key) ? xml(values[key]) : match)) + close));
  }

  const slides = [];
  const cover = [placeholderXml(2, "Titel", layouts.title.title, titleParagraph(title))];
  if (layouts.title.subtitle && layouts.title.part !== layouts.content.part) {
    const lines = [subtitle, known.includes("datum") ? "" : date].filter(Boolean);
    cover.push(placeholderXml(3, "Ondertitel", layouts.title.subtitle, lines.map((line) => `<a:p>${PLAIN}<a:r><a:rPr lang="nl-NL" dirty="0"/><a:t>${xml(line)}</a:t></a:r></a:p>`).join("") || bodyXml([], [])));
  } else if (layouts.title.subtitle) {
    cover.push(placeholderXml(3, "Ondertitel", layouts.title.subtitle, bodyXml([{ type: "paragraph", inlines: [{ text: [subtitle, date].filter(Boolean).join(" · ") }] }], [])));
  }
  slides.push({ layout: layouts.title.part, shapes: cover, links: [] });
  for (const slide of planSlides(markdown, title)) {
    const links = [];
    const shapes = [placeholderXml(2, "Titel", layouts.content.title, titleParagraph(slide.title))];
    if (slide.kind === "table") shapes.push(tableXml(4, slide.rows, layouts.content.frame, links));
    else shapes.push(placeholderXml(3, "Inhoud", layouts.content.body, bodyXml(slide.blocks, links)));
    slides.push({ layout: layouts.content.part, shapes, links });
  }
  if (slides.length > LIMITS.slides) throw new RangeError("Too many slides");
  if (watermark) {
    const size = strFromU8(files["ppt/presentation.xml"]).match(/<p:sldSz\b[^>]*>/)?.[0] || "";
    const cx = Number(attribute(size, "cx")) || 12192000;
    const cy = Number(attribute(size, "cy")) || 6858000;
    // Last in the shape tree, so it lies over a table or picture too; it is see-through.
    for (const slide of slides) slide.shapes.push(slideWatermarkXml(watermark, 90, { cx, cy }));
  }

  const ids = [];
  const relations = [];
  const overrides = [];
  slides.forEach((slide, index) => {
    const name = `ppt/slides/slide${index + 1}.xml`;
    files[name] = strToU8(slideXml(slide.shapes));
    files[relsPath(name)] = strToU8(`${HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="${REL}/slideLayout" Target="${xml(path.relative("ppt/slides", slide.layout))}"/>`
      + slide.links.map((link, at) => `<Relationship Id="rIdLink${at + 1}" Type="${REL}/hyperlink" Target="${xml(link)}" TargetMode="External"/>`).join("")
      + "</Relationships>");
    ids.push(`<p:sldId id="${256 + index}" r:id="rIdSlide${index + 1}"/>`);
    relations.push(`<Relationship Id="rIdSlide${index + 1}" Type="${REL}/slide" Target="slides/slide${index + 1}.xml"/>`);
    overrides.push(`<Override PartName="/${name}" ContentType="${SLIDE_TYPE}"/>`);
  });
  const insert = (name, before, text) => {
    const source = strFromU8(files[name]);
    const at = source.lastIndexOf(before);
    if (at === -1) throw new TemplateError("TEMPLATE_INVALID", "Het sjabloon kon niet worden gelezen.");
    files[name] = strToU8(source.slice(0, at) + text + source.slice(at));
  };
  // The slide list comes after the master lists and before the slide size.
  const presentation = strFromU8(files["ppt/presentation.xml"]);
  const anchor = ["<p:sldSz", "<p:notesSz"].find((tag) => presentation.includes(tag));
  if (!anchor) throw new TemplateError("TEMPLATE_INVALID", "Het sjabloon kon niet worden gelezen.");
  files["ppt/presentation.xml"] = strToU8(presentation.replace(anchor, `<p:sldIdLst>${ids.join("")}</p:sldIdLst>${anchor}`));
  insert("ppt/_rels/presentation.xml.rels", "</Relationships>", relations.join(""));
  insert("[Content_Types].xml", "</Types>", overrides.join(""));
  if (files["docProps/core.xml"]) {
    const stamp = now.toISOString().replace(/\.\d{3}Z$/, "Z");
    files["docProps/core.xml"] = strToU8(`${HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
      + `<dc:title>${xml(title)}</dc:title><dc:creator>GovChat-NL</dc:creator><cp:lastModifiedBy>GovChat-NL</cp:lastModifiedBy>`
      + `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`);
  }
  return Buffer.from(zipSync(files, { level: 6 }));
}

async function renderTemplate({ template, ...context }) {
  return build(unzipSync(template.buffer), template.styles, { ...context, known: template.placeholders });
}

async function renderPlain(context) {
  const { neutralPackage } = require("./office-powerpoint-neutral");
  const files = neutralPackage();
  return build(files, describeLayouts(files), { ...context, known: ["ai_vermelding"] });
}

module.exports = { PPTX_MIME, LIMITS, SLIDE_TYPE, inspectTemplate, renderPlain, renderTemplate, planSlides, describeLayouts, relationships, relsPath,
  placeholderXml, bodyXml, tableXml, slideXml, titleParagraph, safeFilename };
