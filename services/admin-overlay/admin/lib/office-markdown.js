"use strict";
// Parses the Markdown an assistant writes into a small, format-neutral block
// model. The Office renderers (Word now, others later) build real document
// elements from this model, so model output never reaches a file as markup.

const MAX_BLOCKS = 5000;
const MAX_TABLE_COLUMNS = 30;
const SAFE_LINK = /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i;

// Every pattern below is written so that the time to read a text grows in step with its length:
// a label or link target has a maximum length and a label cannot hold another "[".
// Characters XML 1.0 cannot carry, plus Unicode format controls that can hide or reorder text.
function cleanText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F￾￿]/g, "")
    .replace(/[​-‏‪-‮⁠-⁩﻿]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

// A <br> the assistant writes, often inside a table cell, is a line break; no other HTML is read.
const BREAK = /<br\s*\/?>/i;

function inlines(source) {
  const lines = cleanText(source).split(BREAK);
  if (lines.length === 1) return inlineParts(lines[0]);
  const out = [];
  lines.forEach((line, index) => {
    if (index) out.push({ text: " ", break: true });
    out.push(...inlineParts(line.trim()));
  });
  return out;
}

function inlineParts(text) {
  const out = [];
  const push = (value, marks = {}) => { if (value) out.push({ text: value, ...marks }); };
  const pattern = /(\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|(?<![\p{L}\p{N}])_([^_\n]+)_(?![\p{L}\p{N}])|`([^`\n]+)`|\[([^[\]\n]{1,1000})\]\(([^)\s]{1,2048})\)|~~([^~\n]+)~~)/gu;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    push(text.slice(last, match.index));
    if (match[2] !== undefined || match[3] !== undefined) push(match[2] ?? match[3], { bold: true });
    else if (match[4] !== undefined || match[5] !== undefined) push(match[4] ?? match[5], { italic: true });
    else if (match[6] !== undefined) push(match[6], { code: true });
    else if (match[9] !== undefined) push(match[9], { strike: true });
    // An unsafe target (javascript:, file:, relative paths) keeps its label as plain text.
    else if (SAFE_LINK.test(match[8])) push(match[7], { link: match[8] });
    else push(match[7]);
    last = match.index + match[0].length;
  }
  push(text.slice(last));
  return out;
}

// The text of a heading without closing # marks. Read from the end, so the time grows with the length and no faster.
function headingText(value) {
  let end = value.length;
  while (end > 1 && value[end - 1] === "#") end--;
  while (end > 1 && /\s/.test(value[end - 1])) end--;
  return value.slice(0, end);
}

function rawRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function tableRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => inlines(cell.trim().replace(/\\\|/g, "|")));
}

function parseMarkdown(markdown) {
  const lines = cleanText(markdown).split(/\r?\n/);
  const blocks = [];
  const add = (block) => {
    if (blocks.length >= MAX_BLOCKS) throw new RangeError("Markdown has too many blocks");
    blocks.push(block);
  };
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) {
      // A line that ends with two spaces or a backslash asks for a line break within the paragraph.
      // The break part carries a space, so a renderer that does not know breaks still separates the words.
      const parts = [];
      let lines = [];
      paragraph.forEach((entry, index) => {
        const more = index < paragraph.length - 1;
        // A backslash at the very end of a paragraph is an ordinary character.
        lines.push(entry.backslash && more ? entry.text.slice(0, -1).trimEnd() : entry.text);
        if (entry.hard && more) { parts.push(...inlines(lines.join(" ")), { text: " ", break: true }); lines = []; }
      });
      parts.push(...inlines(lines.join(" ")));
      add({ type: "paragraph", inlines: parts });
    }
    paragraph = [];
  };
  // A numbered list restarts after anything that is not a list item.
  let listOpen = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      flush();
      const fence = trimmed.slice(0, 3);
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) code.push(lines[i].replace(/\t/g, "    "));
      add({ type: "code", lines: code });
      listOpen = false;
      continue;
    }
    if (!trimmed) { flush(); continue; }
    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flush();
      add({ type: "heading", level: Math.min(4, heading[1].length), inlines: inlines(headingText(heading[2])) });
      listOpen = false;
      continue;
    }
    if (/^([-*_])(?:\s*\1){2,}$/.test(trimmed)) { flush(); listOpen = false; continue; }
    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(lines[i + 1].trim())) {
      flush();
      const source = [trimmed];
      for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); i++) source.push(lines[i]);
      i--;
      const rows = source.map(tableRow);
      const columns = Math.min(MAX_TABLE_COLUMNS, Math.max(...rows.map((row) => row.length)));
      // raw keeps each cell as written, for renderers that read values (numbers, formulas) rather than formatted text.
      add({ type: "table", rows: rows.map((row) => Array.from({ length: columns }, (_, c) => row[c] || [])),
        raw: source.map((line) => { const cells = rawRow(line); return Array.from({ length: columns }, (_, c) => cells[c] || ""); }) });
      listOpen = false;
      continue;
    }
    const item = line.match(/^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(.+)$/);
    if (item) {
      flush();
      const level = Math.min(2, Math.floor(item[1].replace(/\t/g, "  ").length / 2));
      const ordered = item[3] !== undefined;
      add({ type: "item", ordered, level, start: ordered && !listOpen, inlines: inlines(item[4]) });
      listOpen = ordered ? true : listOpen;
      continue;
    }
    const quote = trimmed.match(/^>\s?(.*)$/);
    if (quote) { flush(); add({ type: "quote", inlines: inlines(quote[1]) }); listOpen = false; continue; }
    const backslash = trimmed.length > 1 && trimmed.endsWith("\\");
    paragraph.push({ text: trimmed, backslash, hard: backslash || /\S {2,}$/.test(line) });
    listOpen = false;
  }
  flush();
  return blocks;
}

function plainText(parts) {
  return (parts || []).map((part) => part.text).join("");
}

module.exports = { parseMarkdown, inlines, cleanText, plainText, SAFE_LINK };
