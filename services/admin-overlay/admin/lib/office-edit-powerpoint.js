"use strict";
// Changes a PowerPoint presentation a user uploaded (or one the assistant made
// earlier). The assistant is shown the slides with their text shapes and names
// the slide and shape it wants to change. Text is rewritten inside the existing
// shape, so position, font and colours stay. New slides use a layout of the
// presentation itself; slides can also be moved or removed.

const path = require("node:path").posix;
const { zipSync, strFromU8, strToU8 } = require("fflate");
const { OfficeError } = require("./office-store");
const { parseMarkdown } = require("./office-markdown");
const { TemplateError, decodeXml } = require("./office-package");
const powerpoint = require("./office-powerpoint");
const { escapeXml, elements, attribute, relationId, replaceInSegments } = require("./office-xml");
const { EDIT_LIMITS, openUpload, operationList, reader, outlineLine } = require("./office-upload");

const PRESENTATION = "ppt/presentation.xml";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const ROLES = Object.freeze({ title: "titel", ctrTitle: "titel", subTitle: "ondertitel", body: "tekst", obj: "tekst", ftr: "voettekst", dt: "datum", sldNum: "dianummer" });
const MAX_LINES = 200;

// ── Reading the presentation ─────────────────────────────────────────
function openPresentation(buffer) {
  const files = openUpload(buffer, "powerpoint");
  const presentation = strFromU8(files[PRESENTATION]);
  const relations = powerpoint.relationships(files, PRESENTATION);
  const slides = elements(presentation, "p:sldId").map((entry) => {
    const id = relationId(entry.attributes);
    const relation = relations.find((candidate) => candidate.id === id);
    return { id: Number(attribute(entry.attributes, "id")), relationId: id, part: relation && !relation.external && files[relation.part] ? relation.part : null };
  }).filter((slide) => slide.part);
  if (!slides.length) throw new OfficeError("UPLOAD_UNREADABLE", "De presentatie heeft geen dia's die kunnen worden aangepast.");
  return { files, slides };
}

/** The paragraphs between `from` and `to`, each with its text elements. */
function readParagraphs(xml, from, to) {
  return elements(xml, "a:p", { from, to }).map((paragraph) => {
    const segments = paragraph.empty ? [] : elements(xml, "a:t", { from: paragraph.innerStart, to: paragraph.innerEnd }).filter((entry) => !entry.empty)
      .map((entry) => ({ start: entry.start, end: entry.end, text: decodeXml(xml.slice(entry.innerStart, entry.innerEnd)) }));
    const properties = paragraph.empty ? null : elements(xml, "a:pPr", { from: paragraph.innerStart, to: paragraph.innerEnd })[0];
    return { start: paragraph.start, end: paragraph.end, segments, text: segments.map((segment) => segment.text).join(""),
      level: properties ? Number(attribute(properties.attributes, "lvl") || 0) : 0 };
  });
}

/** The shapes of a slide that hold text: text shapes and tables, in the order of the slide. */
function scanShapes(xml) {
  const shapes = [];
  // A fallback repeats a shape for older programs; only the first form is read.
  const options = { skip: ["mc:Fallback"] };
  for (const shape of elements(xml, "p:sp", options)) {
    const body = elements(xml, "p:txBody", { from: shape.innerStart, to: shape.innerEnd })[0];
    if (!body || body.empty) continue;
    const head = xml.slice(shape.innerStart, body.start);
    const placeholder = head.match(/<p:ph\b([^>]*)\/?>/);
    const type = placeholder ? attribute(placeholder[1], "type") || "body" : null;
    shapes.push({ kind: "text", start: shape.start, end: shape.end, bodyStart: body.innerStart, bodyEnd: body.innerEnd,
      role: placeholder ? ROLES[type] || "tekst" : "tekstvak", name: decodeXml(attribute(head.match(/<p:cNvPr\b([^>]*)\/?>/)?.[1] || "", "name") || "") });
  }
  for (const frame of elements(xml, "p:graphicFrame", options)) {
    const table = elements(xml, "a:tbl", { from: frame.innerStart, to: frame.innerEnd })[0];
    if (!table || table.empty) continue;
    const rows = elements(xml, "a:tr", { from: table.innerStart, to: table.innerEnd }).filter((row) => !row.empty)
      .map((row) => elements(xml, "a:tc", { from: row.innerStart, to: row.innerEnd }).map((cell) => {
        const body = cell.empty ? null : elements(xml, "a:txBody", { from: cell.innerStart, to: cell.innerEnd })[0];
        return body && !body.empty ? { bodyStart: body.innerStart, bodyEnd: body.innerEnd } : null;
      }));
    shapes.push({ kind: "table", start: frame.start, end: frame.end, rows, role: "tabel", name: "" });
  }
  return shapes.sort((a, b) => a.start - b.start);
}

const shapeText = (xml, body) => readParagraphs(xml, body.bodyStart, body.bodyEnd);

function layoutName(files, part) {
  const layout = powerpoint.relationships(files, part).find((relation) => relation.type.endsWith("/slideLayout") && files[relation.part]);
  const name = layout && strFromU8(files[layout.part]).match(/<p:cSld\b[^>]*\bname="([^"]*)"/)?.[1];
  return name ? decodeXml(name) : "";
}

/** The presentation as slides with numbered shapes, for the assistant to choose from. */
function outline(buffer) {
  const { files, slides } = openPresentation(buffer);
  const lines = [];
  let size = 0;
  let shown = 0;
  for (const [index, slide] of slides.entries()) {
    const xml = strFromU8(files[slide.part]);
    const layout = layoutName(files, slide.part);
    const block = [`Dia ${index + 1}${layout ? ` (indeling: ${layout})` : ""}`];
    for (const [number, shape] of scanShapes(xml).entries()) {
      if (shape.kind === "table") {
        block.push(`  vorm ${number + 1} (tabel, ${shape.rows.length} rijen):`);
        shape.rows.forEach((row, r) => block.push(`    rij ${r + 1}: ${row.map((cell) => (cell ? outlineLine(shapeText(xml, cell).map((paragraph) => paragraph.text).join(" "), 120) : "")).join(" | ")}`));
        continue;
      }
      const paragraphs = shapeText(xml, shape);
      if (paragraphs.length <= 1) block.push(`  vorm ${number + 1} (${shape.role}): ${outlineLine(paragraphs[0]?.text || "")}`);
      else {
        block.push(`  vorm ${number + 1} (${shape.role}):`);
        for (const paragraph of paragraphs) block.push(`    ${"  ".repeat(Math.min(8, paragraph.level))}${outlineLine(paragraph.text)}`);
      }
    }
    const text = block.join("\n");
    if (size + text.length > EDIT_LIMITS.outline) break;
    lines.push(text);
    size += text.length + 1;
    shown++;
  }
  return { slides: slides.length, content: lines.join("\n"), ...(shown < slides.length ? { truncated: `Alleen dia 1 tot en met ${shown} van ${slides.length} zijn getoond.` } : {}) };
}

/** The slides as a title and lines of text for the read-only view in the chat. */
function previewSlides(buffer) {
  const { files, slides } = openPresentation(buffer);
  return slides.map((slide) => {
    const xml = strFromU8(files[slide.part]);
    const result = { title: "", blocks: [] };
    for (const shape of scanShapes(xml)) {
      if (shape.kind === "table") {
        const columns = Math.max(1, ...shape.rows.map((row) => row.length));
        result.blocks.push({ type: "table", rows: shape.rows.map((row) => Array.from({ length: columns }, (_, c) => [{ text: row[c] ? shapeText(xml, row[c]).map((paragraph) => paragraph.text).join(" ") : "" }])) });
        continue;
      }
      if (["voettekst", "datum", "dianummer"].includes(shape.role)) continue;
      const paragraphs = shapeText(xml, shape).filter((paragraph) => paragraph.text.trim());
      if (shape.role === "titel" && !result.title) { result.title = paragraphs.map((paragraph) => paragraph.text).join(" "); continue; }
      for (const paragraph of paragraphs) {
        result.blocks.push(shape.role === "tekst" ? { type: "item", ordered: false, level: Math.min(2, paragraph.level), inlines: [{ text: paragraph.text }] } : { type: "paragraph", inlines: [{ text: paragraph.text }] });
      }
    }
    return result;
  });
}

// ── Changing text ────────────────────────────────────────────────────
/** Lines as the assistant writes them: one paragraph per line, two spaces of indent per level, a list mark is dropped. */
function textLines(read, operation) {
  const source = Array.isArray(operation.paragraphs) ? operation.paragraphs : read.text("text", { empty: true }).split(/\r?\n/);
  if (source.length > MAX_LINES) throw read.wrong(`maximaal ${MAX_LINES} regels per vorm`);
  return source.map((line) => {
    if (typeof line !== "string" && typeof line !== "number") throw read.wrong("paragraphs mag alleen tekst bevatten");
    const text = String(line);
    if (text.length > EDIT_LIMITS.text) throw read.wrong("een regel is te lang");
    const indent = text.match(/^[ \t]*/)[0].replace(/\t/g, "  ").length;
    return { level: Math.min(8, Math.floor(indent / 2)), text: text.trim().replace(/^(?:[-*•–]\s+)/, "") };
  });
}

/** Writes the lines into a text body. Each line takes the paragraph and text formatting of the paragraph it replaces. */
function writeBody(xml, body, lines) {
  const existing = elements(xml, "a:p", { from: body.bodyStart, to: body.bodyEnd });
  const models = existing.map((paragraph) => {
    if (paragraph.empty) return { properties: "", run: "" };
    const inner = xml.slice(paragraph.innerStart, paragraph.innerEnd);
    const properties = elements(inner, "a:pPr")[0];
    const run = inner.match(/<a:rPr\b[^>]*\/>|<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/)?.[0]
      || inner.match(/<a:endParaRPr\b[^>]*\/>|<a:endParaRPr\b[^>]*>[\s\S]*?<\/a:endParaRPr>/)?.[0].replace(/^<a:endParaRPr/, "<a:rPr").replace(/<\/a:endParaRPr>$/, "</a:rPr>") || "";
    // A link or a click action belongs to the old text, not to the new.
    return { properties: properties ? inner.slice(properties.start, properties.end) : "", run: run.replace(/<a:hlink(?:Click|MouseOver)\b[^>]*\/>|<a:hlink(?:Click|MouseOver)\b[^>]*>[\s\S]*?<\/a:hlink(?:Click|MouseOver)>/g, "") };
  });
  const paragraphs = (lines.length ? lines : [{ level: 0, text: "" }]).map((line, index) => {
    const model = models[Math.min(index, models.length - 1)] || { properties: "", run: "" };
    let properties = model.properties;
    if (properties) {
      const open = properties.match(/^<a:pPr\b[^>]*?(\/?)>/);
      const tag = open[0].replace(/\slvl="\d+"/, "").replace(/^<a:pPr/, line.level ? `<a:pPr lvl="${line.level}"` : "<a:pPr");
      properties = tag + properties.slice(open[0].length);
    } else if (line.level) properties = `<a:pPr lvl="${line.level}"/>`;
    const end = model.run ? model.run.replace(/^<a:rPr/, "<a:endParaRPr").replace(/<\/a:rPr>$/, "</a:endParaRPr>") : '<a:endParaRPr lang="nl-NL"/>';
    return line.text ? `<a:p>${properties}<a:r>${model.run}<a:t>${escapeXml(line.text)}</a:t></a:r></a:p>` : `<a:p>${properties}${end}</a:p>`;
  }).join("");
  if (!existing.length) return xml.slice(0, body.bodyEnd) + paragraphs + xml.slice(body.bodyEnd);
  return xml.slice(0, existing[0].start) + paragraphs + xml.slice(existing[existing.length - 1].end);
}

function bodies(xml) {
  return scanShapes(xml).flatMap((shape) => (shape.kind === "table" ? shape.rows.flat().filter(Boolean) : [shape]));
}

function countText(xml, find) {
  let count = 0;
  for (const body of bodies(xml)) for (const paragraph of shapeText(xml, body)) for (let at = paragraph.text.indexOf(find); at !== -1; at = paragraph.text.indexOf(find, at + find.length)) count++;
  return count;
}

function replaceText(xml, find, replacement) {
  // Collect every change first and write from the end of the slide to the start, so positions stay right.
  const changes = [];
  for (const body of bodies(xml)) for (const paragraph of shapeText(xml, body)) changes.push(...replaceInSegments(paragraph.segments, find, replacement, { all: true }).changes);
  changes.sort((a, b) => b.segment.start - a.segment.start);
  for (const change of changes) xml = `${xml.slice(0, change.segment.start)}<a:t>${escapeXml(change.value)}</a:t>${xml.slice(change.segment.end)}`;
  return xml;
}

// ── Changing slides ──────────────────────────────────────────────────
function removePart(files, part) {
  delete files[part];
  delete files[powerpoint.relsPath(part)];
  files["[Content_Types].xml"] = strToU8(strFromU8(files["[Content_Types].xml"]).replace(/<Override\b[^>]*>/g, (tag) => (attribute(tag, "PartName") === `/${part}` ? "" : tag)));
}

/** Applies the operations to the presentation. Slide numbers are those of the outline. Nothing is written when one operation fails. */
async function applyEdits(buffer, operations) {
  const { files, slides } = openPresentation(buffer);
  const order = [...slides];
  const source = new Map();
  const xmlOf = (slide) => { if (!source.has(slide)) source.set(slide, strFromU8(files[slide.part])); return source.get(slide); };
  const changes = [];
  const created = [];
  let layouts = null;

  const slideAt = (read, key = "slide", options = {}) => {
    const number = read.number(key, { max: slides.length, ...options });
    if (number === undefined) return undefined;
    const slide = slides[number - 1];
    if (!slide || slide.gone) throw read.wrong(`dia ${number} bestaat niet (meer)`);
    return { number, slide };
  };
  const shapeAt = (read, target, kind) => {
    const shapes = scanShapes(xmlOf(target.slide));
    const number = read.number("shape", { max: Math.max(1, shapes.length) });
    const shape = shapes[number - 1];
    if (!shape) throw read.wrong(`dia ${target.number} heeft geen vorm ${number}`);
    if (shape.kind !== kind) throw read.wrong(kind === "table" ? `vorm ${number} is geen tabel; gebruik set_text` : `vorm ${number} is een tabel; gebruik set_table_cell`);
    return { number, shape };
  };

  for (const [index, operation] of operationList(operations).entries()) {
    const read = reader(operation, index);
    if (operation.op === "replace_text") {
      read.only("find", "replace", "slide", "all");
      const find = read.text("find");
      const replacement = read.text("replace", { empty: true }).replace(/\s*\n\s*/g, " ");
      const all = read.flag("all");
      const target = slideAt(read, "slide", { required: false });
      const where = target ? [target.slide] : order.filter((slide) => !slide.created);
      const total = where.reduce((sum, slide) => sum + countText(xmlOf(slide), find), 0);
      if (!total) throw read.wrong(`de tekst ${JSON.stringify(find.slice(0, 80))} komt niet voor${target ? ` op dia ${target.number}` : ""}. Neem de tekst letterlijk over uit de inhoud van inspect.`);
      if (total > 1 && !all) throw read.wrong(`de tekst komt ${total} keer voor. Geef slide om één dia te kiezen, of all:true om ze allemaal te vervangen.`);
      for (const slide of where) source.set(slide, replaceText(xmlOf(slide), find, replacement));
      changes.push(`Tekst vervangen op ${total} ${total === 1 ? "plek" : "plekken"}.`);
    } else if (operation.op === "set_text") {
      read.only("slide", "shape", "text", "paragraphs");
      const target = slideAt(read);
      const { number, shape } = shapeAt(read, target, "text");
      source.set(target.slide, writeBody(xmlOf(target.slide), shape, textLines(read, operation)));
      changes.push(`Tekst van vorm ${number} op dia ${target.number} herschreven.`);
    } else if (operation.op === "set_table_cell") {
      read.only("slide", "shape", "row", "column", "text");
      const target = slideAt(read);
      const { number, shape } = shapeAt(read, target, "table");
      const row = read.number("row", { max: shape.rows.length });
      const column = read.number("column", { max: shape.rows[row - 1].length });
      const cell = shape.rows[row - 1][column - 1];
      if (!cell) throw read.wrong("deze cel heeft geen tekstvak");
      source.set(target.slide, writeBody(xmlOf(target.slide), cell, textLines(read, operation)));
      changes.push(`Cel in rij ${row}, kolom ${column} van de tabel (vorm ${number}) op dia ${target.number} gewijzigd.`);
    } else if (operation.op === "add_slide") {
      read.only("after", "title", "markdown");
      // 0 means in front of the first slide; no number means behind the last.
      const after = operation.after === 0 || operation.after === "0" ? null : slideAt(read, "after", { required: false });
      const first = operation.after === 0 || operation.after === "0";
      const title = read.text("title", { max: 200 }).replace(/\s+/g, " ").trim();
      const markdown = read.text("markdown", { required: false, max: EDIT_LIMITS.markdown, empty: true }) || "";
      if (!layouts) {
        try { layouts = powerpoint.describeLayouts(files); }
        catch (error) {
          if (error instanceof TemplateError) throw read.wrong("deze presentatie heeft geen dia-indeling met een titel en een tekstvak, dus er kan geen dia worden toegevoegd");
          throw error;
        }
      }
      let planned;
      try { planned = parseMarkdown(markdown).length ? powerpoint.planSlides(markdown, title) : []; }
      catch { throw read.wrong("de inhoud is te groot voor één bewerking"); }
      if (!planned.length) planned = [{ kind: "text", title, blocks: [] }];
      if (order.length + planned.length > powerpoint.LIMITS.slides * 4) throw read.wrong("de presentatie krijgt te veel dia's");
      // Behind the named slide, and behind slides an earlier operation already put there.
      const anchor = after ? after.slide : first ? "first" : "last";
      let at = after ? order.indexOf(after.slide) + 1 : first ? 0 : order.length;
      while (!anchor.length || anchor === "first" ? order[at]?.created && order[at].anchor === anchor : false) at++;
      for (const plan of planned) {
        const links = [];
        const shapes = [powerpoint.placeholderXml(2, "Titel", layouts.content.title, powerpoint.titleParagraph(plan.title))];
        if (plan.kind === "table") shapes.push(powerpoint.tableXml(4, plan.rows, layouts.content.frame, links));
        else shapes.push(powerpoint.placeholderXml(3, "Inhoud", layouts.content.body, powerpoint.bodyXml(plan.blocks, links)));
        const slide = { created: true, anchor, xml: powerpoint.slideXml(shapes), links };
        order.splice(at++, 0, slide);
        created.push(slide);
      }
      changes.push(`${planned.length} ${planned.length === 1 ? "dia" : "dia's"} toegevoegd ${after ? `na dia ${after.number}` : first ? "aan het begin" : "aan het einde"}.`);
    } else if (operation.op === "delete_slide") {
      read.only("slide");
      const target = slideAt(read);
      if (order.length === 1) throw read.wrong("een presentatie houdt minstens één dia");
      const linked = order.some((slide) => slide !== target.slide && !slide.created && powerpoint.relationships(files, slide.part).some((relation) => relation.part === target.slide.part));
      if (linked) throw read.wrong(`een andere dia verwijst naar dia ${target.number}; verwijder die koppeling eerst in PowerPoint`);
      target.slide.gone = true;
      order.splice(order.indexOf(target.slide), 1);
      changes.push(`Dia ${target.number} verwijderd.`);
    } else if (operation.op === "move_slide") {
      read.only("slide", "to");
      const target = slideAt(read);
      const to = read.number("to", { max: order.length });
      order.splice(order.indexOf(target.slide), 1);
      order.splice(to - 1, 0, target.slide);
      changes.push(`Dia ${target.number} verplaatst naar plaats ${to}.`);
    } else {
      throw read.wrong("onbekende bewerking. Gebruik replace_text, set_text, set_table_cell, add_slide, delete_slide of move_slide.");
    }
  }

  for (const [slide, xml] of source) if (!slide.gone) files[slide.part] = strToU8(xml);

  // New slides get a file, a relationship and a place in the list of slides.
  let relations = strFromU8(files[powerpoint.relsPath(PRESENTATION)]);
  let contentTypes = strFromU8(files["[Content_Types].xml"]);
  const usedIds = new Set([...relations.matchAll(/\bId="([^"]*)"/g)].map((match) => match[1]));
  let nextId = Math.max(255, ...slides.map((slide) => slide.id).filter(Number.isFinite)) + 1;
  let fileNumber = 1;
  let relationNumber = 1;
  for (const slide of created) {
    while (files[`ppt/slides/slide${fileNumber}.xml`]) fileNumber++;
    while (usedIds.has(`rIdGcSlide${relationNumber}`)) relationNumber++;
    slide.part = `ppt/slides/slide${fileNumber}.xml`;
    slide.relationId = `rIdGcSlide${relationNumber}`;
    slide.id = nextId++;
    usedIds.add(slide.relationId);
    files[slide.part] = strToU8(slide.xml);
    files[powerpoint.relsPath(slide.part)] = strToU8(`${HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="${REL}/slideLayout" Target="${escapeXml(path.relative("ppt/slides", layouts.content.part))}"/>`
      + slide.links.map((link, at) => `<Relationship Id="rIdLink${at + 1}" Type="${REL}/hyperlink" Target="${escapeXml(link)}" TargetMode="External"/>`).join("")
      + "</Relationships>");
    relations = relations.replace("</Relationships>", `<Relationship Id="${slide.relationId}" Type="${REL}/slide" Target="slides/slide${fileNumber}.xml"/></Relationships>`);
    contentTypes = contentTypes.replace("</Types>", `<Override PartName="/${slide.part}" ContentType="${powerpoint.SLIDE_TYPE}"/></Types>`);
  }
  files["[Content_Types].xml"] = strToU8(contentTypes);

  let presentation = strFromU8(files[PRESENTATION]);
  for (const slide of slides.filter((entry) => entry.gone)) {
    // The notes of a removed slide go with it; pictures and other shared parts stay.
    for (const relation of powerpoint.relationships(files, slide.part)) if (relation.type.endsWith("/notesSlide") && relation.part && files[relation.part]) removePart(files, relation.part);
    removePart(files, slide.part);
    relations = relations.replace(/<Relationship\b[^>]*>/g, (tag) => (attribute(tag, "Id") === slide.relationId ? "" : tag));
    // Sections and custom shows name their slides; a name that points nowhere makes PowerPoint repair the file.
    presentation = presentation.replace(new RegExp(`<p14:sldId\\b[^>]*\\bid="${slide.id}"[^>]*/>`, "g"), "")
      .replace(/<p:sld\b[^>]*\/>/g, (tag) => (relationId(tag) === slide.relationId ? "" : tag));
  }
  files[powerpoint.relsPath(PRESENTATION)] = strToU8(relations);
  const list = elements(presentation, "p:sldIdLst")[0];
  if (!list) throw new OfficeError("UPLOAD_UNREADABLE", "De lijst met dia's kon niet worden gelezen.");
  const kept = new Map(elements(presentation, "p:sldId").map((entry) => [relationId(entry.attributes), presentation.slice(entry.start, entry.end)]));
  const entries = order.map((slide) => (slide.created ? `<p:sldId xmlns:r="${REL}" id="${slide.id}" r:id="${slide.relationId}"/>` : kept.get(slide.relationId))).join("");
  presentation = `${presentation.slice(0, list.start)}<p:sldIdLst>${entries}</p:sldIdLst>${presentation.slice(list.end)}`;
  files[PRESENTATION] = strToU8(presentation);
  return { buffer: Buffer.from(zipSync(files, { level: 6 })), changes };
}

const HELP = Object.freeze([
  "Dia- en vormnummers zijn die uit content en blijven gelden voor alle bewerkingen in één aanroep.",
  '{"op":"replace_text","find":"letterlijke tekst","replace":"nieuwe tekst"} vervangt tekst met behoud van opmaak; voeg "slide":n toe voor één dia of "all":true voor alle plekken.',
  '{"op":"set_text","slide":n,"shape":v,"paragraphs":["Eerste punt","  Subpunt"]} herschrijft de tekst van één vorm; elke regel is een alinea en twee spaties inspringen is een niveau dieper.',
  '{"op":"set_table_cell","slide":n,"shape":v,"row":r,"column":k,"text":"..."} wijzigt één cel van een tabel.',
  '{"op":"add_slide","after":n,"title":"Titel","markdown":"- punt\\n- punt"} voegt een dia toe in de indeling van de presentatie; laat after weg voor het einde, 0 is het begin. Een tabel in markdown krijgt een eigen dia.',
  '{"op":"delete_slide","slide":n} en {"op":"move_slide","slide":n,"to":plaats} verwijderen en verplaatsen een dia.',
  "Afbeeldingen, grafieken, notities, animaties en het ontwerp blijven zoals ze zijn.",
]);

module.exports = { outline, previewSlides, applyEdits, scanShapes, HELP };
