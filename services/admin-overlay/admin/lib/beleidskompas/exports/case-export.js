"use strict";

/**
 * The Rapport or the Factsheet of a case as a Word or PDF file: what is
 * stored, nothing made anew. The Rapport has the report of every substep, the
 * Factsheet the factsheet of every step; a part that is not there yet says so.
 * A marker like [^3] becomes [3], and the sources it points to are listed at
 * the end.
 *
 * The stored texts are markdown. marked reads them into blocks of runs, which
 * both files are written from.
 */

const path = require("node:path");
const { marked } = require("marked");
const docx = require("docx");
const PDFDocument = require("pdfkit");

const MARKER = /\[\^(\d+)\]/g;

/** The numbers of the markers in `text`, each number once. */
function markerNumbers(text) {
  return [...new Set([...text.matchAll(MARKER)].map((match) => Number(match[1])))];
}

/** The whole export as markdown, without the sources. `kind` is "rapport" or "factsheet". */
function caseMarkdown({ state, flow, kind }) {
  const parts = [];
  for (const step of flow.steps) {
    parts.push(`# Stap ${step.nr} ${step.title}`);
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
 *  "paragraph", runs }` and `{ type: "item", level, label, runs }`. */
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
          out.push({ type: "item", level, label: token.ordered ? `${(token.start || 1) + i}.` : "•", runs: inline });
          walk(first && inline.length ? rest : item.tokens, level + 1);
        });
      } else if (token.type === "table") {
        for (const row of [token.header, ...token.rows]) {
          out.push({ type: "paragraph", runs: row.flatMap((cell, i) => [...(i ? [{ text: " | " }] : []), ...runs(cell.tokens, row === token.header ? { bold: true } : {})]) });
        }
      }
    }
  };
  walk(marked.lexer(markdown));
  return out;
}

async function toDocx(list) {
  const HEADINGS = [docx.HeadingLevel.TITLE, docx.HeadingLevel.HEADING_1, docx.HeadingLevel.HEADING_2, docx.HeadingLevel.HEADING_3, docx.HeadingLevel.HEADING_4];
  const text = (r) => new docx.TextRun({ text: r.text, bold: r.bold, italics: r.italics });
  const children = list.map((block) => {
    if (block.type === "heading") return new docx.Paragraph({ heading: HEADINGS[Math.min(block.level, 4)], children: block.runs.map(text) });
    if (block.type === "item") {
      return new docx.Paragraph({ indent: { left: 360 * (block.level + 1), hanging: 360 }, children: [new docx.TextRun(`${block.label}\t`), ...block.runs.map(text)] });
    }
    return new docx.Paragraph({ spacing: { after: 120 }, children: block.runs.map(text) });
  });
  return docx.Packer.toBuffer(new docx.Document({ sections: [{ children }] }));
}

// DejaVu has the characters the standard PDF fonts lack, like ₂ and →.
const FONT_DIR = path.join(path.dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf");
const FONTS = { regular: "DejaVuSans.ttf", bold: "DejaVuSans-Bold.ttf", italics: "DejaVuSans-Oblique.ttf", both: "DejaVuSans-BoldOblique.ttf" };
const HEADING_SIZES = [20, 16, 13, 11.5, 10.5];

function toPdf(list) {
  const pdf = new PDFDocument({ size: "A4", margin: 56 });
  for (const [name, file] of Object.entries(FONTS)) pdf.registerFont(name, path.join(FONT_DIR, file));
  const write = (parts, options) => {
    const shown = parts.filter((r) => r.text);
    if (!shown.length) return;
    shown.forEach((r, i) => {
      pdf.font(r.bold && r.italics ? "both" : r.bold ? "bold" : r.italics ? "italics" : "regular");
      pdf.text(r.text, { ...options, continued: i < shown.length - 1 });
    });
  };
  for (const block of list) {
    if (block.type === "heading") {
      pdf.moveDown(block.level <= 1 ? 0.8 : 0.5).fontSize(HEADING_SIZES[Math.min(block.level, 4)]);
      write(block.runs.map((r) => ({ ...r, bold: true })));
    } else if (block.type === "item") {
      pdf.fontSize(10);
      write([{ text: `${block.label} ` }, ...block.runs], { indent: 14 * block.level });
    } else {
      pdf.fontSize(10).moveDown(0.3);
      write(block.runs);
    }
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
  const title = kind === "factsheet" ? "Factsheet" : "Rapport";
  const name = state.title || "Beleidskompas";
  const body = caseMarkdown({ state, flow, kind });
  const citations = await getCitations(markerNumbers(body));
  const sources = citations.length ? `\n\n# Bronnen\n\n${citations.map((c) => `- ${sourceLine(c)}`).join("\n")}` : "";
  const date = new Date().toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  const markdown = `# ${title}: ${name}\n\n_${date}_\n\n${body}${sources}`.replace(MARKER, "[$1]");
  const list = blocks(markdown).map((block, i) => (i === 0 ? { ...block, level: 0 } : block));
  const { write, mime } = FORMATS[format];
  return { content: await write(list), mime, filename: `${name} - ${title}.${format}` };
}

module.exports = { exportCase, blocks, FORMATS };
