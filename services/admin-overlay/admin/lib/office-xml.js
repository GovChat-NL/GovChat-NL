"use strict";
// Small helpers to change one place in the XML of an Office file and leave every
// other byte as it was. A file a user uploaded holds far more than the editors
// understand (styles, drawings, extensions); reading it into a tree and writing
// it back would risk losing that. So the editors look up where an element starts
// and ends and replace only that range.

const { cleanText } = require("./office-markdown");

const escapeXml = (value) => cleanText(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);

// One pass over the markup. Comments, processing instructions and CDATA are skipped as a whole,
// so a "<" inside them is never taken for a tag.
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*?)(\/?)>/g;

/** Yields every tag between `from` and `to`: { kind: "open" | "close" | "empty", name, start, end, attributes }. */
function* tags(xml, from = 0, to = xml.length) {
  const pattern = new RegExp(TOKEN.source, "g");
  pattern.lastIndex = from;
  let match;
  while ((match = pattern.exec(xml)) && match.index < to) {
    if (match[2] === undefined) continue;
    yield { kind: match[1] ? "close" : match[4] ? "empty" : "open", name: match[2], start: match.index, end: match.index + match[0].length, attributes: match[3] };
  }
}

/**
 * The elements called `name` between `from` and `to`, each as { start, end, innerStart, innerEnd, attributes, depth }.
 * depth counts the elements of the same name around it, so 0 is an element that is not nested in another one.
 * `skip` names elements whose content is not searched.
 */
function elements(xml, name, { from = 0, to = xml.length, skip = [] } = {}) {
  const found = [];
  const open = [];
  let skipping = null;
  let skipDepth = 0;
  for (const tag of tags(xml, from, to)) {
    if (skipping) {
      if (tag.name === skipping) {
        if (tag.kind === "open") skipDepth++;
        else if (tag.kind === "close" && --skipDepth === 0) skipping = null;
      }
      continue;
    }
    if (skip.includes(tag.name)) {
      if (tag.kind === "open") { skipping = tag.name; skipDepth = 1; }
      continue;
    }
    if (tag.name !== name) continue;
    if (tag.kind === "empty") found.push({ start: tag.start, end: tag.end, innerStart: tag.end, innerEnd: tag.end, attributes: tag.attributes, depth: open.length, empty: true });
    else if (tag.kind === "open") {
      const entry = { start: tag.start, end: -1, innerStart: tag.end, innerEnd: -1, attributes: tag.attributes, depth: open.length };
      open.push(entry);
      found.push(entry);
    } else if (open.length) {
      const entry = open.pop();
      entry.innerEnd = tag.start;
      entry.end = tag.end;
    }
  }
  // An element that is never closed cannot be edited safely.
  return found.filter((entry) => entry.end !== -1);
}

const first = (xml, name, options) => elements(xml, name, options)[0] || null;

function attribute(attributes, name) {
  const match = String(attributes).match(new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return match ? match[1] ?? match[2] : undefined;
}

/** The relationship id on an element (r:id), whatever prefix the file uses for that namespace. */
function relationId(attributes) {
  const match = String(attributes).match(/(?:^|\s)[A-Za-z_][\w.-]*:id\s*=\s*(?:"([^"]*)"|'([^']*)')/);
  return match ? match[1] ?? match[2] : undefined;
}

/**
 * A text with ranges that stay valid while the text is changed. Editors look up
 * the elements once, in the numbering the assistant was shown, and every change
 * moves the ranges behind it. A range that is removed gets `gone`.
 */
class Tracked {
  constructor(text) { this.text = text; this.ranges = []; }

  track(range) { this.ranges.push(range); return range; }

  slice(range) { return this.text.slice(range.start, range.end); }

  splice(start, end, replacement) {
    const delta = replacement.length - (end - start);
    this.text = this.text.slice(0, start) + replacement + this.text.slice(end);
    for (const range of this.ranges) {
      if (range.gone) continue;
      if (end > start && range.start >= start && range.end <= end) { range.gone = true; continue; }
      // Text put exactly at the start of a range goes in front of it; at its end, behind it.
      if (range.start >= end) { range.start += delta; range.end += delta; }
      else if (range.end <= start) continue;
      else range.end += delta;
    }
  }
}

/**
 * Replaces text that may run over several text elements. `segments` are the text elements of one
 * paragraph in order, each with its decoded `text`. Returns how often `find` occurs and the new text of every element that changes.
 * The replacement takes the place (and so the formatting) of the first element it touches.
 */
function replaceInSegments(segments, find, replacement, { all = false } = {}) {
  const joined = segments.map((segment) => segment.text).join("");
  const hits = [];
  for (let at = joined.indexOf(find); at !== -1; at = joined.indexOf(find, at + find.length)) hits.push(at);
  if (!hits.length) return { count: 0, changes: [] };
  const wanted = all ? hits : hits.slice(0, 1);
  const texts = segments.map((segment) => segment.text);
  // From the last hit to the first: everything in front of a hit is then still as it was.
  for (const hit of [...wanted].reverse()) {
    const stop = hit + find.length;
    let begin = 0;
    let placed = false;
    for (let index = 0; index < texts.length && begin < stop; index++) {
      const current = texts[index];
      const finish = begin + current.length;
      if (finish > hit) {
        texts[index] = current.slice(0, Math.max(0, hit - begin)) + (placed ? "" : replacement) + current.slice(Math.min(current.length, stop - begin));
        placed = true;
      }
      begin = finish;
    }
  }
  // What each changed element holds afterwards, last element first.
  const changes = [];
  for (let index = segments.length - 1; index >= 0; index--) {
    if (texts[index] !== segments[index].text) changes.push({ segment: segments[index], value: texts[index] });
  }
  return { count: hits.length, changes };
}

module.exports = { escapeXml, tags, elements, first, attribute, relationId, Tracked, replaceInSegments };
