"use strict";
// A read-only HTML view of a generated document, so a user can look at the
// content in the chat before downloading. It is built from the same block model
// as the file, with every piece of text escaped; it holds no scripts and loads nothing.

const { parseMarkdown, cleanText } = require("./office-markdown");

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

function inlineHtml(parts) {
  return (parts || []).map((part) => {
    let html = escape(part.text);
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

function previewHtml({ title, subtitle, markdown, dateText, template, fields = {} }) {
  const extra = Object.entries(fields).filter(([, value]) => value).map(([key, value]) => `${escape(key.charAt(0).toUpperCase() + key.slice(1))}: ${escape(value)}`);
  const note = template
    ? `Voorbeeld van de inhoud. In Word staat dit in het sjabloon “${escape(template)}”, met de koptekst, het logo en de stijlen daarvan.`
    : "Voorbeeld van de inhoud. Het bestand zelf open je in Word.";
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escape(cleanText(title))}</title><style>${STYLE}</style></head>
<body><p class="note">${note}</p>
<main class="page"><h1>${escape(cleanText(title))}</h1>${subtitle ? `\n<p class="sub">${escape(cleanText(subtitle))}</p>` : ""}
<p class="meta">${[escape(dateText), ...extra].join(" · ")}</p>
${blocksHtml(parseMarkdown(markdown))}
</main></body></html>
`;
}

module.exports = { previewHtml, blocksHtml };
