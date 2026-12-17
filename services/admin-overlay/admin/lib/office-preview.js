"use strict";
// A read-only HTML view of a generated document, so a user can look at the
// content in the chat before downloading. It is built from the same block model
// as the file, with every piece of text escaped; it holds no scripts and loads nothing.

const { parseMarkdown, cleanText } = require("./office-markdown");

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

function inlineHtml(parts) {
  return (parts || []).map((part) => {
    if (part.break) return "<br>";
    let html = escape(part.text);
    if (part.strike) html = `<s>${html}</s>`;
    if (part.code) html = `<code>${html}</code>`;
    if (part.bold) html = `<strong>${html}</strong>`;
    if (part.italic) html = `<em>${html}</em>`;
    // Links are shown, not followed: the view runs in a sandboxed frame.
    if (part.link) html = `<span class="link" title="${escape(part.link)}">${html}</span>`;
    return html;
  }).join("");
}

function blocksHtml(blocks) {
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const block of blocks) {
    if (block.type === "item") {
      const tag = block.ordered ? "ol" : "ul";
      if (list !== tag || (block.ordered && block.start)) { close(); out.push(`<${tag}>`); list = tag; }
      out.push(`<li class="l${block.level}">${inlineHtml(block.inlines)}</li>`);
      continue;
    }
    close();
    if (block.type === "heading") out.push(`<h${block.level + 1}>${inlineHtml(block.inlines)}</h${block.level + 1}>`);
    else if (block.type === "paragraph") out.push(`<p>${inlineHtml(block.inlines)}</p>`);
    else if (block.type === "quote") out.push(`<blockquote>${inlineHtml(block.inlines)}</blockquote>`);
    else if (block.type === "code") out.push(`<pre>${escape(block.lines.join("\n"))}</pre>`);
    else if (block.type === "table" && block.rows.length) {
      out.push("<table>" + block.rows.map((row, index) => `<tr>${row.map((cell) => `<t${index ? "d" : "h"}>${inlineHtml(cell)}</t${index ? "d" : "h"}>`).join("")}</tr>`).join("") + "</table>");
    }
  }
  close();
  return out.join("\n");
}

const STYLE = `html{background:#e9edf2}body{margin:0;padding:24px 16px 40px;font:15px/1.6 Calibri,"Segoe UI",system-ui,sans-serif;color:#1f2933}
.note{max-width:780px;margin:0 auto 12px;font-size:12.5px;color:#52606d}
.page{box-sizing:border-box;max-width:780px;margin:0 auto;padding:56px 64px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.18);overflow-wrap:anywhere}
h1{font-size:28px;line-height:1.25;margin:0 0 4px;color:#1a365d}.sub{font-size:17px;color:#596878;margin:0 0 4px}.meta{color:#596878;margin:0 0 28px;font-size:13.5px}
h2{font-size:21px;margin:26px 0 8px;color:#1a365d}h3{font-size:17.5px;margin:22px 0 6px;color:#1a365d}h4,h5{font-size:15.5px;margin:18px 0 4px;color:#1a365d}
p{margin:0 0 10px}ul,ol{margin:0 0 12px;padding-left:28px}li.l1{margin-left:22px}li.l2{margin-left:44px}
table{border-collapse:collapse;width:100%;margin:6px 0 16px}th,td{border:1px solid #9aa5b1;padding:5px 9px;text-align:left;vertical-align:top}th{background:#e8eef2}
blockquote{margin:0 0 12px 28px;font-style:italic}pre{font:13px/1.5 Consolas,ui-monospace,monospace;white-space:pre-wrap;margin:0 0 12px}code{font-family:Consolas,ui-monospace,monospace;font-size:.92em}
.link{color:#1d4ed8;text-decoration:underline}
@media(max-width:560px){body{padding:12px 8px 24px}.page{padding:28px 22px}}`;

// The watermark as the file shows it: diagonally over the page, see-through, ignored by screen readers.
const WATERMARK_STYLE = `.wm-host{position:relative}.wm{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;overflow:hidden}
.wm span{transform:rotate(-45deg);font:700 clamp(28px,11cqw,120px)/1 Calibri,"Segoe UI",system-ui,sans-serif;color:rgba(128,128,128,.28);white-space:nowrap}`;
const watermarkHtml = (text) => (text ? `<div class="wm" aria-hidden="true"><span>${escape(text)}</span></div>` : "");
const watermarkNote = (text) => (text ? ` Het bestand heeft het watermerk “${escape(text)}”.` : "");

function previewHtml({ title, subtitle, markdown, dateText, template, fields = {}, watermark = "" }) {
  const extra = Object.entries(fields).filter(([, value]) => value).map(([key, value]) => `${escape(key.charAt(0).toUpperCase() + key.slice(1))}: ${escape(value)}`);
  const note = template
    ? `Voorbeeld van de inhoud. In Word staat dit in het sjabloon “${escape(template)}”, met de koptekst, het logo en de stijlen daarvan.`
    : "Voorbeeld van de inhoud. Het bestand zelf open je in Word.";
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(cleanText(title))}</title><style>${STYLE}${watermark ? `\n.page{container-type:inline-size}${WATERMARK_STYLE}` : ""}</style></head>
<body><p class="note">${note}${watermarkNote(watermark)}</p>
<main class="page${watermark ? " wm-host" : ""}">${watermarkHtml(watermark)}<h1>${escape(cleanText(title))}</h1>${subtitle ? `\n<p class="sub">${escape(cleanText(subtitle))}</p>` : ""}
<p class="meta">${[escape(dateText), ...extra].join(" · ")}</p>
${blocksHtml(parseMarkdown(markdown))}
</main></body></html>
`;
}

const SLIDE_STYLE = `html{background:#e9edf2}body{margin:0;padding:24px 16px 40px;font:15px/1.5 Calibri,"Segoe UI",system-ui,sans-serif;color:#1f2933}
.note{max-width:720px;margin:0 auto 12px;font-size:12.5px;color:#52606d}
ol.deck{list-style:none;max-width:720px;margin:0 auto;padding:0}ol.deck>li{margin:0 0 22px}
.slide{container-type:inline-size;box-sizing:border-box;aspect-ratio:16/9;background:#fff;border-top:6px solid #1a365d;box-shadow:0 1px 4px rgba(0,0,0,.18);overflow:hidden}
.inner{box-sizing:border-box;height:100%;padding:5cqw 6cqw 4cqw;font-size:2.1cqw;line-height:1.4;overflow:hidden;overflow-wrap:anywhere}
.cover .inner{display:flex;flex-direction:column;justify-content:center}
h1{font-size:4.6cqw;line-height:1.15;margin:0 0 1.6cqw;color:#1a365d}h2{font-size:3.3cqw;line-height:1.2;margin:0 0 2cqw;color:#1a365d}h3,h4,h5{font-size:2.1cqw;margin:1.2cqw 0 .6cqw}
.sub{color:#596878;margin:0 0 .4cqw;font-size:2.3cqw}
p{margin:0 0 1.1cqw}ul,ol{margin:0 0 1.2cqw;padding-left:3.2cqw}ul{list-style:disc}li{margin:0 0 .7cqw}li.l1{margin-left:3cqw;font-size:.92em}li.l2{margin-left:6cqw;font-size:.85em}
table{border-collapse:collapse;width:100%;font-size:.8em}th,td{border:1px solid #7d8794;padding:.7cqw 1cqw;text-align:left;vertical-align:top}th{background:#1a365d;color:#fff}
blockquote{margin:0 0 1.1cqw;font-style:italic}pre{font:1.6cqw/1.45 Consolas,ui-monospace,monospace;white-space:pre-wrap;margin:0 0 1.1cqw}code{font-family:Consolas,ui-monospace,monospace;font-size:.92em}
.link{color:#1d4ed8;text-decoration:underline}.count{margin:6px 2px 0;font-size:12.5px;color:#52606d}
@media(max-width:560px){body{padding:12px 8px 24px}}`;

// The same slides as in the file, one card per slide, in a neutral look.
function slidesPreviewHtml({ title, subtitle, markdown, dateText, template, watermark = "" }) {
  const { planSlides } = require("./office-powerpoint");
  const slides = planSlides(markdown, title);
  const total = slides.length + 1;
  const card = (number, html, cover = false) => `<li><section class="slide${cover ? " cover" : ""}${watermark ? " wm-host" : ""}" aria-label="Dia ${number} van ${total}">${watermarkHtml(watermark)}<div class="inner">${html}</div></section><p class="count">Dia ${number} van ${total}</p></li>`;
  const note = template
    ? `Voorbeeld van de inhoud per dia. In PowerPoint staan de dia's in het sjabloon “${escape(template)}”, met de achtergrond, het logo en de lettertypen daarvan.`
    : "Voorbeeld van de inhoud per dia. Het bestand zelf open je in PowerPoint.";
  const cards = [card(1, `<h1>${escape(cleanText(title))}</h1>${subtitle ? `<p class="sub">${escape(cleanText(subtitle))}</p>` : ""}<p class="sub">${escape(dateText)}</p>`, true)];
  slides.forEach((slide, index) => {
    const blocks = slide.kind === "table" ? [{ type: "table", rows: slide.rows }]
      : slide.blocks.map((block) => (block.type === "subheading" ? { type: "heading", level: 3, inlines: block.inlines } : block));
    cards.push(card(index + 2, `<h2>${escape(slide.title)}</h2>${blocksHtml(blocks)}`));
  });
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(cleanText(title))}</title><style>${SLIDE_STYLE}${watermark ? `\n${WATERMARK_STYLE}` : ""}</style></head>
<body><p class="note">${note}${watermarkNote(watermark)}</p>
<ol class="deck">
${cards.join("\n")}
</ol></body></html>
`;
}

const SHEET_STYLE = `html{background:#e9edf2}body{margin:0;padding:24px 16px 40px;font:14px/1.45 Calibri,"Segoe UI",system-ui,sans-serif;color:#1f2933}
.note{max-width:900px;margin:0 auto 12px;font-size:12.5px;color:#52606d}
section{max-width:900px;margin:0 auto 22px}h2{display:inline-block;margin:0;padding:5px 14px;font-size:13.5px;font-weight:600;color:#fff;background:#107c41;border-radius:6px 6px 0 0}
.grid{background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.18);overflow-x:auto}
table{border-collapse:collapse;min-width:100%}th,td{border:1px solid #c8d0d9;padding:4px 9px;text-align:left;vertical-align:top;white-space:nowrap}
td.wrap,th.wrap{white-space:normal;min-width:16em;overflow-wrap:anywhere}
th{background:#1a365d;color:#fff;font-weight:600}th.ref,td.ref{background:#eef1f5;color:#6b7785;font-weight:400;text-align:center;font-size:12px;padding:4px 7px}
td.num{text-align:right;font-variant-numeric:tabular-nums}td.formula{text-align:right;font-family:Consolas,ui-monospace,monospace;font-size:12.5px;color:#0b5c4d}td.bold{font-weight:700}
.notes{background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.18);padding:14px 18px}.notes p{margin:0 0 6px;white-space:pre-wrap;overflow-wrap:anywhere}.notes p.bold{font-weight:700;margin-top:10px}
@media(max-width:560px){body{padding:12px 8px 24px}}`;

// The same sheets as in the file. Formulas are shown as written; Excel calculates them.
const PREVIEW_ROWS = 200;

function sheetsPreviewHtml({ title, markdown, template, tables = [] }) {
  const { planWorkbook, shown, NOTES_SHEET } = require("./office-excel");
  // The preview shows the start of a large dataset; the file itself holds every row.
  const shortened = tables.some((table) => table.rows.length > PREVIEW_ROWS);
  const plan = planWorkbook(markdown, [], tables.map((table) => ({ ...table, rows: table.rows.slice(0, PREVIEW_ROWS) })));
  const letter = (index) => { let name = ""; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; };
  const hasFormula = plan.sheets.some((sheet) => sheet.rows.some((row) => row.some((cell) => cell.kind === "formula")));
  const note = `${template ? `Voorbeeld van de werkbladen. In Excel staan ze in het sjabloon “${escape(template)}”, met de opmaak daarvan.` : "Voorbeeld van de werkbladen. Het bestand zelf open je in Excel."}${hasFormula ? " Formules zie je hier zoals ze zijn geschreven; Excel rekent ze uit." : ""}${shortened ? ` Van een groot werkblad zie je hier de eerste ${PREVIEW_ROWS} rijen; het bestand bevat alle rijen.` : ""}`;
  const sheets = plan.sheets.map((sheet) => {
    const classes = (cell) => [cell.kind === "number" ? "num" : cell.kind === "formula" ? "formula" : cell.value.length > 40 ? "wrap" : "", cell.bold ? "bold" : ""].filter(Boolean).join(" ");
    const head = `<tr><th class="ref"></th>${sheet.rows[0].map((_, c) => `<th class="ref">${letter(c)}</th>`).join("")}</tr>`;
    const rows = sheet.rows.map((row, r) => `<tr><td class="ref">${r + 1}</td>${row.map((cell) => (r === 0 ? `<th>${escape(cell.value)}</th>` : `<td${classes(cell) ? ` class="${classes(cell)}"` : ""}>${escape(shown(cell))}</td>`)).join("")}</tr>`);
    return `<section><h2>${escape(sheet.name)}</h2><div class="grid"><table>${head}${rows.join("")}</table></div></section>`;
  });
  if (plan.notes.length) {
    sheets.push(`<section><h2>${escape(NOTES_SHEET)}</h2><div class="notes">${plan.notes.map((line) => `<p${line.bold ? ' class="bold"' : ""}>${escape(line.text)}</p>`).join("")}</div></section>`);
  }
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(cleanText(title))}</title><style>${SHEET_STYLE}</style></head>
<body><p class="note">${note}</p>
${sheets.join("\n")}
</body></html>
`;
}

// ── A file that was changed ──────────────────────────────────────────
// These views are read from the changed file itself and not from what the assistant
// wrote, so the user sees what is really in the file. They show text only.
const page = (title, style, body) => `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(cleanText(title))}</title><style>${style}</style></head>
<body>${body}</body></html>
`;

function editedDocumentHtml({ title, blocks }) {
  return page(title, STYLE, `<p class="note">Voorbeeld van de tekst van het aangepaste document. De opmaak, afbeeldingen en kop- en voetteksten zie je in Word.</p>
<main class="page">
${blocksHtml(blocks)}
</main>`);
}

function editedSlidesHtml({ title, slides }) {
  const cards = slides.map((slide, index) => `<li><section class="slide${index === 0 ? " cover" : ""}" aria-label="Dia ${index + 1} van ${slides.length}"><div class="inner">`
    + `<h${index === 0 ? 1 : 2}>${escape(cleanText(slide.title))}</h${index === 0 ? 1 : 2}>${blocksHtml(slide.blocks)}</div></section><p class="count">Dia ${index + 1} van ${slides.length}</p></li>`);
  return page(title, SLIDE_STYLE, `<p class="note">Voorbeeld van de tekst per dia van de aangepaste presentatie. Het ontwerp, de afbeeldingen en de grafieken zie je in PowerPoint.</p>
<ol class="deck">
${cards.join("\n")}
</ol>`);
}

function editedSheetsHtml({ title, sheets }) {
  const letter = (index) => { let name = ""; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; };
  const sections = sheets.map((sheet) => {
    if (!sheet.rows.length) return `<section><h2>${escape(sheet.name)}</h2><div class="notes"><p>Dit werkblad is leeg.</p></div></section>`;
    const head = `<tr><th class="ref"></th>${Array.from({ length: sheet.columns }, (_, c) => `<th class="ref">${letter(c)}</th>`).join("")}</tr>`;
    const rows = sheet.rows.map((row) => `<tr><td class="ref">${row.number}</td>${row.cells.map((value) => {
      const kind = value.startsWith("=") ? "formula" : /^-?\d+(\.\d+)?$/.test(value) ? "num" : value.length > 40 ? "wrap" : "";
      return `<td${kind ? ` class="${kind}"` : ""}>${escape(kind === "num" ? value.replace(".", ",") : value)}</td>`;
    }).join("")}</tr>`);
    return `<section><h2>${escape(sheet.name)}</h2><div class="grid"><table>${head}${rows.join("")}</table></div>${sheet.more ? '<p class="note">Niet alle rijen of kolommen zijn hier getoond.</p>' : ""}</section>`;
  });
  return page(title, SHEET_STYLE, `<p class="note">Voorbeeld van de inhoud van de aangepaste werkmap. Formules zie je hier zoals ze zijn geschreven; de opmaak en grafieken zie je in Excel.</p>
${sections.join("\n")}`);
}

module.exports = { previewHtml, slidesPreviewHtml, sheetsPreviewHtml, editedDocumentHtml, editedSlidesHtml, editedSheetsHtml, blocksHtml };
