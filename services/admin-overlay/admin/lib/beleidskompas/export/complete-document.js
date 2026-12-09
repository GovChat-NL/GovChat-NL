"use strict";

/**
 * The complete Rapport or Factsheet of a case, as a Word or a PDF file.
 *
 * The texts of the substeps are put in the order of the template, under a
 * chapter per step and a section per substep. That is one markdown
 * document, which pandoc turns into the file. A marker like [^3] in a text
 * becomes a footnote with the citation it points to.
 */

const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { HttpError } = require("../shared/errors");

const TITLES = { rapport: "Rapport", factsheet: "Factsheet" };
const CONTENT_TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

// The sections of a report that are for working on a substep, not for the
// complete Rapport. Their headings are fixed in the report prompt.
const WORKING_SECTION = /^(samenvatting casus|voortgang|redenering|aannames)/i;

/** The text of a substep as it goes in the complete document: without its
 *  step heading and disclaimer, and for a report without its working
 *  sections. */
function sectionBody(text, kind) {
  let body = String(text || "").trim().replace(/^\*\*Stap [^\n]*\*\*\s*/, "");
  const footer = body.lastIndexOf("\n---\n");
  if (footer > -1) body = body.slice(0, footer);
  if (kind !== "rapport") return body.trim();

  // Each part starts at a heading; the text before the first heading stays.
  return body
    .split(/^(?=#{2,6}\s)/m)
    .filter((part) => !WORKING_SECTION.test(part.replace(/^#{2,6}\s*/, "")))
    .join("")
    .trim();
}

/** The complete document of `kind` ("rapport" or "factsheet") as markdown.
 *  `flow` is the live template, `state` the state of the case and
 *  `citations` the citations of the case. A substep without a text is left
 *  out; without any text the document is empty. */
function completeDocument({ flow, state, citations, kind }) {
  const texts = (kind === "rapport" ? state.reports : state.factsheets) || {};
  const parts = [];

  flow.steps.forEach((step, stepIndex) => {
    const sections = (step.substeps || [])
      .map((substep, position) => ({ label: `${stepIndex + 1}.${position + 1}`, title: substep.title, body: sectionBody((texts[substep.id] || {}).text, kind) }))
      .filter((section) => section.body);
    if (!sections.length) return;
    parts.push(`# Stap ${stepIndex + 1} · ${step.title}`);
    for (const section of sections) parts.push(`## ${section.label} ${section.title}`, section.body);
  });

  const body = parts.join("\n\n");
  if (!body) return "";
  const footnotes = citations
    .filter((citation) => body.includes(`[^${citation.number}]`))
    .map((citation) => {
      const range = citation.quote_range;
      const quote = range ? citation.text.slice(range.start, range.end).replace(/\s+/g, " ").trim() : "";
      const place = [citation.filename, citation.location || (citation.page ? `pagina ${citation.page}` : "")].filter(Boolean).join(", ");
      return `[^${citation.number}]: ${place}${quote ? `: “${quote}”` : ""}`;
    });

  return [body, String(flow.report_disclaimer || "").trim(), ...footnotes].filter(Boolean).join("\n\n");
}

/** `markdown` as a file of `format` ("docx" or "pdf"), made by pandoc. */
async function convert(markdown, { format, title }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "beleidskompas-export-"));
  try {
    const input = path.join(dir, "document.md");
    const output = path.join(dir, `document.${format}`);
    await fs.writeFile(input, markdown);
    // The texts are written for the page: a heading or a list can follow a
    // line directly, and a line break is a line break.
    const from = "markdown-blank_before_header+lists_without_preceding_blankline+hard_line_breaks-raw_html-raw_tex";
    const args = [input, "-f", from, "-o", output, "--metadata", `title=${title}`, "--metadata", "lang=nl"];
    // typst needs a font by name; this one comes with typst itself.
    if (format === "pdf") args.push("--pdf-engine=typst", "-V", "mainfont=Libertinus Serif");
    await promisify(execFile)("pandoc", args, { timeout: 120000 });
    return await fs.readFile(output);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** The file `name` ("rapport.docx", "factsheet.pdf", ...) of a case:
 *  `{ filename, contentType, content }`. `deps.convert` replaces pandoc in
 *  the tests. */
async function exportDocument({ flow, state, citations, name }, deps = {}) {
  const match = /^(rapport|factsheet)\.(docx|pdf)$/.exec(String(name || ""));
  if (!match) throw new HttpError(404, "Onbekend document");
  const [, kind, format] = match;

  const markdown = completeDocument({ flow, state, citations, kind });
  if (!markdown) throw new HttpError(404, "Deze casus heeft nog geen uitwerking");
  const title = `${TITLES[kind]} · ${state.title || flow.title}`;
  const content = await (deps.convert || convert)(markdown, { format, title });
  return { filename: name, contentType: CONTENT_TYPES[format], content };
}

module.exports = { completeDocument, exportDocument };
