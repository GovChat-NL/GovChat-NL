"use strict";

/**
 * The conversation, Rapport or Factsheet of a case as a Word or PDF file: what is
 * stored, nothing made anew. The Rapport has the report of every substep, the
 * Factsheet the factsheet of every step; a part that is not there yet says so.
 * A marker like [^3] becomes [3], and the sources it points to are listed at
 * the end.
 *
 * The file looks like the SiS 4.0 factsheet the province uses: a cover page
 * with coloured bands, a contents page, numbered black headings in a plain
 * sans-serif, an underlined lead-in at the start of a bullet and tables with
 * green rows.
 *
 * The stored texts are markdown. marked reads them into blocks of runs, which
 * both files are written from.
 */

const path = require("node:path");
const { marked } = require("marked");
const { zipSync } = require("fflate");
const docx = require("docx");
const PDFDocument = require("pdfkit");

const MARKER = /\[\^(\d+)\]/g;

// The colours of the SiS 4.0 factsheet.
const COLOURS = { band: "F9DFA0", gold: "EAB21B", black: "000000", header: "C5E0B3", stripe: "E2EFDA" };

/** The numbers of the markers in `text`, each number once. */
function markerNumbers(text) {
  return [...new Set([...text.matchAll(MARKER)].map((match) => Number(match[1])))];
}

/** The whole export as markdown, without the sources. `kind` is "rapport" or "factsheet". */
function caseMarkdown({ state, flow, kind }) {
  const parts = [];
  for (const step of flow.steps) {
    parts.push(`# ${step.nr}. ${step.title}`);
    if (kind === "factsheet") {
      parts.push(state.factsheets[step.id]?.text || "_Van deze stap is nog geen factsheet gemaakt._");
      continue;
    }
    step.substeps.forEach((substep, i) => {
      parts.push(`## ${step.nr}.${i + 1} ${substep.title}`, state.reports[substep.id]?.text || "_Deze deelstap is nog niet uitgewerkt._");
    });
  }
  return parts.join("\n\n");
}

/** Keep each saved turn separate. In particular, literal text or an unclosed
 *  Markdown fence in one message must not swallow the next speaker. */
function conversationBlocks(turns) {
  const list = [{ type: "heading", level: 1, runs: [{ text: "Gesprek" }] }];
  const dates = new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Amsterdam" });
  for (const turn of turns) {
    const speaker = turn.role === "user" ? "Gebruiker" : "Beleidskompas";
    const label = turn.created_at ? `${speaker} · ${dates.format(new Date(turn.created_at))}` : speaker;
    list.push({ type: "paragraph", runs: [{ text: label, bold: true }] });
    const lines = turn.text.split(/\r?\n/);
    // Older tool messages kept the results only in the chat card's data.
    if (turn.kind === "instrumenten" && Array.isArray(turn.data?.instruments)) {
      lines.push("Instrumentenscores");
      for (const item of turn.data.instruments) {
        if (item?.instrument && Number.isFinite(item.score)) lines.push(`${item.instrument} — ${item.score}/100`);
      }
    }
    for (const text of lines) list.push({ type: "paragraph", runs: [{ text }] });
  }
  return list;
}

/** One source line: "[3] nota.pdf, p. 4, Aanleiding". */
function sourceLine(citation) {
  const where = [citation.filename, citation.page ? `p. ${citation.page}` : "", citation.heading].filter(Boolean).join(", ");
  return `[${citation.number}] ${where}`;
}

/** The inline tokens of marked as runs: `{ text, bold, italics }`. */
function runs(tokens = [], style = {}) {
  return tokens.flatMap((token) => {
    if (token.type === "strong") return runs(token.tokens, { ...style, bold: true });
    if (token.type === "em") return runs(token.tokens, { ...style, italics: true });
    if (token.type === "br") return [{ text: "\n", ...style }];
    if (token.tokens) return runs(token.tokens, style);
    return [{ text: token.text ?? token.raw ?? "", ...style }];
  });
}

/** The markdown as blocks: `{ type: "heading", level, runs }`, `{ type:
 *  "paragraph", runs }`, `{ type: "item", level, label, runs }` and `{ type:
 *  "table", rows }` (rows of cells of runs, the header first). A bold
 *  lead-in at the start of a bullet is underlined instead, as in the SiS
 *  4.0 factsheet. */
function blocks(markdown) {
  const out = [];
  const walk = (tokens, level = 0) => {
    for (const token of tokens) {
      if (token.type === "heading") out.push({ type: "heading", level: token.depth, runs: runs(token.tokens) });
      else if (token.type === "paragraph" || token.type === "text") out.push({ type: "paragraph", runs: runs(token.tokens || [token]) });
      else if (token.type === "code") out.push({ type: "paragraph", runs: [{ text: token.text }] });
      else if (token.type === "blockquote") walk(token.tokens, level);
      else if (token.type === "list") {
        token.items.forEach((item, i) => {
          const [first, ...rest] = item.tokens;
          const inline = first && (first.type === "text" || first.type === "paragraph") ? runs(first.tokens || [first]) : [];
          if (inline[0]?.bold) inline[0] = { ...inline[0], bold: false, underline: true };
          out.push({ type: "item", level, label: token.ordered ? `${(token.start || 1) + i}.` : "•", runs: inline });
          walk(first && inline.length ? rest : item.tokens, level + 1);
        });
      } else if (token.type === "table") {
        out.push({ type: "table", rows: [token.header, ...token.rows].map((row) => row.map((cell) => runs(cell.tokens))) });
      }
    }
  };
  walk(marked.lexer(markdown));
  return out;
}

async function toDocx(list, cover) {
  const run = (r, extra = {}) => new docx.TextRun({ text: r.text, bold: r.bold, italics: r.italics, underline: r.underline ? {} : undefined, ...extra });
  const shaded = (fill) => ({ type: docx.ShadingType.CLEAR, color: "auto", fill });
  const heading = (size, before) => ({ run: { font: "Arial", size, bold: true, color: COLOURS.black }, paragraph: { spacing: { before, after: 120 } } });
  const HEADINGS = [docx.HeadingLevel.HEADING_1, docx.HeadingLevel.HEADING_1, docx.HeadingLevel.HEADING_2, docx.HeadingLevel.HEADING_3, docx.HeadingLevel.HEADING_4];

  const white = (text, size, bold = true) => new docx.TextRun({ text, color: "FFFFFF", size, bold });
  const coverPage = [
    new docx.Paragraph({ spacing: { before: 600, after: 400 }, children: [new docx.TextRun({ text: cover.top, bold: true })] }),
    new docx.Paragraph({ shading: shaded(COLOURS.band), spacing: { after: 6800 }, children: [white(cover.band, 22, false)] }),
    new docx.Paragraph({ shading: shaded(COLOURS.gold), indent: { left: 240 }, children: [new docx.TextRun({ text: "", break: 1 }), white(cover.name, 40), new docx.TextRun({ text: "", break: 2 })] }),
    new docx.Paragraph({ shading: shaded(COLOURS.black), indent: { right: 4600 }, children: [new docx.TextRun({ text: "", break: 1 }), white(cover.date, 28, false), new docx.TextRun({ text: "", break: 1 })] }),
  ];

  const body = list.map((block) => {
    if (block.type === "heading") return new docx.Paragraph({ heading: HEADINGS[Math.min(block.level, 4)], children: block.runs.map((r) => run(r)) });
    if (block.type === "item") {
      return new docx.Paragraph({ indent: { left: 360 * (block.level + 1), hanging: 360 }, spacing: { after: 60 }, children: [new docx.TextRun(`${block.label}\t`), ...block.runs.map((r) => run(r))] });
    }
    if (block.type === "table") {
      return new docx.Table({
        width: { size: 100, type: docx.WidthType.PERCENTAGE },
        rows: block.rows.map((cells, r) => new docx.TableRow({
          children: cells.map((cell) => new docx.TableCell({
            shading: r === 0 ? shaded(COLOURS.header) : r % 2 ? undefined : shaded(COLOURS.stripe),
            children: [new docx.Paragraph({ children: cell.map((c) => run(c, r === 0 ? { bold: true } : {})) })],
          })),
        })),
      });
    }
    return new docx.Paragraph({ spacing: { after: 120 }, children: block.runs.map((r) => run(r)) });
  });

  const document = new docx.Document({
    // Word fills the contents when the file is opened.
    features: { updateFields: true },
    styles: { default: { document: { run: { font: "Arial", size: 22 } }, heading1: heading(28, 360), heading2: heading(24, 240), heading3: heading(22, 200), heading4: heading(22, 160) } },
    sections: [
      { children: coverPage },
      { children: [new docx.Paragraph({ spacing: { after: 240 }, children: [new docx.TextRun({ text: "Inhoud", size: 32 })] }), new docx.TableOfContents("Inhoud", { hyperlink: true, headingStyleRange: "1-2" }), new docx.Paragraph({ children: [new docx.PageBreak()] }), ...body] },
    ],
  });
  return docx.Packer.toBuffer(document);
}

// DejaVu has the characters the standard PDF fonts lack, like ₂ and →.
const FONT_DIR = path.join(path.dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf");
const FONTS = { regular: "DejaVuSans.ttf", bold: "DejaVuSans-Bold.ttf", italics: "DejaVuSans-Oblique.ttf", both: "DejaVuSans-BoldOblique.ttf" };
const HEADING_SIZES = [14, 14, 12, 11, 10.5];
const BODY_SIZE = 10.5;

function toPdf(list, cover) {
  const pdf = new PDFDocument({ size: "A4", margin: 72, bufferPages: true });
  for (const [name, file] of Object.entries(FONTS)) pdf.registerFont(name, path.join(FONT_DIR, file));
  const fontOf = (r) => (r.bold && r.italics ? "both" : r.bold ? "bold" : r.italics ? "italics" : "regular");
  const write = (parts, options = {}) => {
    const shown = parts.filter((r) => r.text);
    shown.forEach((r, i) => pdf.font(fontOf(r)).text(r.text, { ...options, underline: Boolean(r.underline), continued: i < shown.length - 1 }));
  };
  const { width, height } = pdf.page;
  const left = pdf.page.margins.left;
  const contentWidth = width - left - pdf.page.margins.right;

  // The cover page.
  pdf.font("bold").fontSize(11).fillColor("black").text(cover.top, left, 90);
  pdf.rect(36, 125, width - 72, 34).fill(`#${COLOURS.band}`);
  pdf.font("regular").fontSize(11).fillColor("white").text(cover.band, left, 136, { lineBreak: false });
  pdf.rect(36, 600, width - 72, 130).fill(`#${COLOURS.gold}`);
  pdf.font("bold").fontSize(22).fillColor("white").text(cover.name, left, 630, { width: contentWidth });
  pdf.rect(36, 735, 300, 52).fill(`#${COLOURS.black}`);
  pdf.font("regular").fontSize(18).fillColor("white").text(cover.date, 50, 752, { lineBreak: false });

  // The contents page is filled in at the end, when the page of every heading is known.
  pdf.fillColor("black").addPage();
  const contentsPage = pdf.bufferedPageRange().count - 1;
  pdf.addPage();
  const contents = [];

  for (const block of list) {
    if (block.type === "heading") {
      const level = Math.min(block.level, 4);
      pdf.moveDown(level <= 1 ? 0.9 : 0.6).fontSize(HEADING_SIZES[level]);
      if (pdf.y > height - 140) pdf.addPage();
      if (level <= 2) contents.push({ level, text: block.runs.map((r) => r.text).join(""), page: pdf.bufferedPageRange().count });
      write(block.runs.map((r) => ({ ...r, bold: true })), { width: contentWidth });
      pdf.moveDown(0.2);
    } else if (block.type === "item") {
      pdf.fontSize(BODY_SIZE).moveDown(0.15);
      // The bullet goes to the next page with its text.
      if (pdf.y + 2 * pdf.currentLineHeight(true) > height - pdf.page.margins.bottom) pdf.addPage();
      const indent = left + 16 * (block.level + 1);
      const y = pdf.y;
      pdf.font("regular").text(block.label, indent - 14, y, { lineBreak: false });
      pdf.text("", indent, y);
      write(block.runs, { width: contentWidth - (indent - left) });
      pdf.x = left;
    } else if (block.type === "table") {
      pdf.fontSize(BODY_SIZE - 1).moveDown(0.4);
      const columns = block.rows[0].length;
      const cellWidth = contentWidth / columns;
      block.rows.forEach((cells, r) => {
        const texts = cells.map((cell) => cell.map((c) => c.text).join(""));
        pdf.font(r === 0 ? "bold" : "regular");
        const rowHeight = Math.max(...texts.map((t) => pdf.heightOfString(t, { width: cellWidth - 8 }))) + 8;
        if (pdf.y + rowHeight > height - pdf.page.margins.bottom) pdf.addPage();
        const y = pdf.y;
        const fill = r === 0 ? COLOURS.header : r % 2 ? null : COLOURS.stripe;
        if (fill) pdf.rect(left, y, contentWidth, rowHeight).fill(`#${fill}`);
        pdf.fillColor("black");
        texts.forEach((t, c) => pdf.text(t, left + c * cellWidth + 4, y + 4, { width: cellWidth - 8 }));
        pdf.x = left;
        pdf.y = y + rowHeight;
      });
      pdf.moveDown(0.4);
    } else {
      pdf.fontSize(BODY_SIZE).moveDown(0.4);
      write(block.runs, { width: contentWidth });
    }
  }

  pdf.switchToPage(contentsPage);
  pdf.font("regular").fontSize(16).text("Inhoud", left, 72).moveDown(0.8);
  for (const entry of contents) {
    pdf.font(entry.level <= 1 ? "bold" : "regular").fontSize(BODY_SIZE);
    const indent = entry.level <= 1 ? 0 : 24;
    const page = String(entry.page);
    const y = pdf.y + (entry.level <= 1 ? 6 : 0);
    const label = pdf.widthOfString(entry.text) > contentWidth - indent - 60 ? `${entry.text.slice(0, 70)}…` : entry.text;
    pdf.text(label, left + indent, y, { lineBreak: false });
    const from = left + indent + pdf.widthOfString(label) + 4;
    const to = left + contentWidth - pdf.widthOfString(page) - 4;
    pdf.font("regular").text(".".repeat(Math.max(0, Math.floor((to - from) / pdf.widthOfString(".")))), from, y, { lineBreak: false });
    pdf.text(page, left, y, { width: contentWidth, align: "right" });
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    pdf.on("data", (chunk) => chunks.push(chunk)).on("end", () => resolve(Buffer.concat(chunks))).on("error", reject);
    pdf.end();
  });
}

const FORMATS = {
  docx: { write: toDocx, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  pdf: { write: toPdf, mime: "application/pdf" },
};

/** The file of the export: `{ content, mime, filename }`. `getCitations(numbers)`
 *  gives the citations of the case with those numbers. */
async function exportCase({ state, flow, kind, format, getCitations }) {
  const name = state.title || "Beleidskompas";
  if (kind === "both") {
    const files = {};
    for (const [part, label] of [["rapport", "Rapport"], ["factsheet", "Factsheet"]]) {
      const file = await exportDocument({ state, flow, kind: part, format, getCitations, name });
      files[`${label}.${format}`] = file.content;
    }
    return { content: Buffer.from(zipSync(files, { level: 0 })), mime: "application/zip", filename: `${name} - Rapport en Factsheet.zip` };
  }
  return exportDocument({ state, flow, kind, format, getCitations, name });
}

async function exportDocument({ state, flow, kind, format, getCitations, name }) {
  const title = { gesprek: "Gesprek", factsheet: "Factsheet", rapport: "Rapport" }[kind];
  let list;
  if (kind === "gesprek") {
    list = conversationBlocks(state.turns);
  } else {
    const body = caseMarkdown({ state, flow, kind });
    const citations = await getCitations(markerNumbers(body));
    const sources = citations.length ? `\n\n# Bronnen\n\n${citations.map((c) => `- ${sourceLine(c)}`).join("\n")}` : "";
    list = blocks(`${body}${sources}`.replace(MARKER, "[$1]"));
  }
  const cover = {
    top: title.toUpperCase(),
    band: flow.title || "Beleidskompas",
    name,
    date: new Date().toLocaleDateString("nl-NL", { day: "2-digit", month: "2-digit", year: "numeric" }),
  };
  const { write, mime } = FORMATS[format];
  return { content: await write(list, cover), mime, filename: `${name} - ${title}.${format}` };
}

module.exports = { exportCase, blocks, FORMATS };
