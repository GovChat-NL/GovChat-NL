// Pure, dependency-free helpers for the result view: word-level change
// marking, an indicative readability comparison and locating passages that
// warnings quote. No network, no storage, no HTML strings: callers build DOM
// with textContent only.

const VOWELS = /[aeiouyáéíóúàèëïöüâêîôû]+/gi;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

function sentences(text) {
  return String(text || "")
    .split(/(?<=[.!?…])\s+|\n+/)
    .map(s => s.trim())
    .filter(s => (s.match(WORD) || []).length > 0);
}
function syllables(word) {
  const groups = word.toLowerCase().replace(/ij/g, "i").match(VOWELS);
  return Math.max(1, groups ? groups.length : 1);
}

// Indicative readability, clearly labelled as such in the UI. Flesch-Douma is
// the Dutch adaptation of Flesch reading ease (higher = easier).
export function readability(text) {
  const list = sentences(text);
  const words = String(text || "").match(WORD) || [];
  if (!words.length || !list.length) return null;
  const syl = words.reduce((sum, w) => sum + syllables(w), 0);
  const avgSentence = words.length / list.length;
  const longSentences = list.filter(s => (s.match(WORD) || []).length > 20).length;
  const hardWords = words.filter(w => syllables(w) >= 4 || w.replace(/[^\p{L}]/gu, "").length >= 13).length;
  const hardPercent = Math.round((hardWords / words.length) * 100);
  const douma = Math.round(Math.max(0, Math.min(100, 206.835 - 0.93 * avgSentence - 77 * (syl / words.length))));
  const level = avgSentence <= 15 && hardPercent <= 10 ? "B1" : avgSentence <= 20 && hardPercent <= 16 ? "B2" : "C1+";
  return { words: words.length, sentences: list.length, avgSentence: Math.round(avgSentence * 10) / 10, longSentences, hardPercent, douma, level };
}

// Word-level diff (LCS). Returns segments {type: "same"|"add"|"del", text}.
// Long documents are compared paragraph by paragraph to keep it fast.
function tokens(text) { return String(text || "").match(/\s+|[^\s]+/g) || []; }
function lcsDiff(a, b) {
  const n = a.length, m = b.length;
  const table = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    table[i * (m + 1) + j] = a[i] === b[j] ? table[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(table[(i + 1) * (m + 1) + j], table[i * (m + 1) + j + 1]);
  }
  const out = []; let i = 0, j = 0;
  const push = (type, text) => { const last = out[out.length - 1]; if (last && last.type === type) last.text += text; else out.push({ type, text }); };
  while (i < n && j < m) {
    if (a[i] === b[j]) { push("same", a[i]); i++; j++; }
    else if (table[(i + 1) * (m + 1) + j] >= table[i * (m + 1) + j + 1]) { push("del", a[i]); i++; }
    else { push("add", b[j]); j++; }
  }
  while (i < n) push("del", a[i++]);
  while (j < m) push("add", b[j++]);
  // Whitespace-only changes between kept words read as noise: show them as kept.
  return out.map(s => (s.type !== "same" && !s.text.trim() ? { type: "same", text: s.type === "add" ? s.text : "" } : s)).filter(s => s.text);
}
// Heavy rewrites give confetti diffs ("del melding, add heeft"). Fold short
// kept fragments (at most two words) that sit between changes into one
// removed phrase and one added phrase, so a reader sees phrase-level edits.
function coalesce(segments) {
  const out = [];
  for (let k = 0; k < segments.length; k++) {
    const seg = segments[k];
    const between = seg.type === "same" && out.length && out[out.length - 1].type !== "same" && segments.slice(k + 1).some(s => s.type !== "same") && segments[k + 1] && segments[k + 1].type !== "same";
    if (between && !seg.text.includes("\n") && (seg.text.match(WORD) || []).length <= 2) {
      // Append the kept words to the trailing del/add pair of this change block.
      let i = out.length - 1, block = [];
      while (i >= 0 && out[i].type !== "same") block.unshift(out[i--]);
      const d = block.find(s => s.type === "del"), a = block.find(s => s.type === "add");
      if (d) d.text += seg.text; else out.splice(i + 1, 0, { type: "del", text: seg.text });
      if (a) a.text += seg.text; else out.push({ type: "add", text: seg.text });
      continue;
    }
    const last = out[out.length - 1];
    if (seg.type !== "same" && last && last.type !== "same") {
      let i = out.length - 1, block = [];
      while (i >= 0 && out[i].type !== "same") block.unshift(out[i--]);
      const same = block.find(s => s.type === seg.type);
      if (same) { same.text += seg.text; continue; }
    }
    out.push({ ...seg });
  }
  // Within a block always show removed text before added text.
  const ordered = []; let block = [];
  const flush = () => { ordered.push(...block.filter(s => s.type === "del"), ...block.filter(s => s.type === "add")); block = []; };
  for (const seg of out) { if (seg.type === "same") { flush(); ordered.push(seg); } else block.push(seg); }
  flush();
  return ordered;
}
export function diffWords(source, result, limit = 4_000_000) {
  return coalesce(rawDiff(source, result, limit));
}
function rawDiff(source, result, limit) {
  const pa = String(source).split(/\n\s*\n/), pb = String(result).split(/\n\s*\n/);
  // Same paragraph count (the normal case): compare paragraph with paragraph,
  // so a change never appears to jump across paragraphs.
  const a = tokens(source), b = tokens(result);
  if (pa.length !== pb.length && a.length * b.length <= limit) return lcsDiff(a, b);
  const out = [];
  for (let k = 0; k < Math.max(pa.length, pb.length); k++) {
    if (k) out.push({ type: "same", text: "\n\n" });
    const ta = tokens(pa[k] || ""), tb = tokens(pb[k] || "");
    if (ta.length * tb.length <= limit) out.push(...lcsDiff(ta, tb));
    else { if (pa[k]) out.push({ type: "del", text: pa[k] }); if (pb[k]) out.push({ type: "add", text: pb[k] }); }
  }
  return out;
}
export function diffStats(segments) {
  const count = type => segments.filter(s => s.type === type).reduce((n, s) => n + (s.text.match(WORD) || []).length, 0);
  return { added: count("add"), removed: count("del"), kept: count("same") };
}

// Warnings from the checker quote the doubtful passage ('…' or "…" or “…”).
// Returns [{start, end}] ranges in `text` for every quote that occurs there.
export function quotedPassages(warning) {
  const found = [];
  for (const m of String(warning || "").matchAll(/['‘’"“”]([^'‘’"“”]{6,240})['‘’"“”]/g)) found.push(m[1].trim());
  return found;
}
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function locate(text, warning) {
  for (const quote of quotedPassages(warning)) {
    const words = quote.split(/\s+/).filter(Boolean);
    for (const take of [words.length, Math.min(words.length, 6)]) {
      if (take < 2 && words.length > 1) continue;
      const match = new RegExp(words.slice(0, take).map(escape).join("\\s+"), "i").exec(String(text || ""));
      if (match) return { start: match.index, end: match.index + match[0].length };
    }
  }
  return null;
}
export function partNumber(warning) {
  const m = String(warning || "").match(/^Deel (\d+):/);
  return m ? Number(m[1]) : null;
}
// Three kinds, so the most important warnings stand out.
export function warningKind(warning) {
  if (/niet vereenvoudigd en staat er nog in de oorspronkelijke vorm/.test(warning)) return "original";
  if (/automatische controle twijfelt/.test(warning)) return "review";
  return "info";
}

// Suggest names and terms from the source that a writer may want to keep
// literally: abbreviations (CAK, Wmo) and capitalised multi-word names
// (Kamer van Koophandel). Numbers and legal references are protected anyway.
const SMALL = new Set(["van", "de", "der", "den", "het", "en", "'s"]);
const STARTERS = new Set(["De", "Het", "Een", "Wij", "We", "U", "Uw", "Dit", "Dat", "Deze", "Die", "Als", "Op", "In", "Met", "Voor", "Naar", "Bij", "Om", "Er", "Hij", "Zij", "Ik", "Graag", "Indien", "Teneinde", "Geachte", "Ook", "Dan", "Wilt", "Hierbij", "Daarom", "Omdat", "Wanneer", "Tot", "Na", "Aan", "Van", "Per", "Over", "Mocht", "Neem", "Lees", "Stuur", "Heeft", "Hebt", "Kunt", "Krijgt", "Is", "Zijn", "Wordt"]);
export function suggestTerms(text, existing = [], limit = 8) {
  const have = new Set(existing.map(term => term.toLowerCase()));
  const found = new Map();
  const add = (term, score) => {
    term = term.trim().replace(/[,.;:]+$/, "");
    if (term.length < 2 || term.length > 120 || have.has(term.toLowerCase())) return;
    const lower = term.toLowerCase();
    if ([...have].some(h => h.includes(lower) || lower.startsWith(h))) return;
    found.set(term, (found.get(term) || 0) + score);
  };
  const source = String(text).slice(0, 200_000);
  for (const match of source.matchAll(/\b[A-Z][A-Za-z]{0,1}[A-Z]{1,5}s?\b|\b[A-Z][a-z]{1,3}[A-Z]?\b(?=\s+\d{4}\b)/g)) add(match[0], 2);
  for (const match of source.matchAll(/\b(?:Wmo|Awb|Wlz|Zvw|Jeugdwet|Participatiewet|Omgevingswet)\b/g)) add(match[0], 2);
  const words = /[A-ZÀ-Ý][\p{L}'-]+(?:\s+(?:(?:van|de|der|den|het|en|'s)\s+)*(?:[A-ZÀ-Ý][\p{L}'-]+|\d{4}))+/gu;
  for (const sentence of source.split(/(?<=[.!?:])\s+|\n+/)) {
    for (const match of sentence.matchAll(words)) {
      let parts = match[0].split(/\s+/);
      if (match.index === 0 && STARTERS.has(parts[0])) parts = parts.slice(1);
      while (parts.length && SMALL.has(parts.at(-1))) parts.pop();
      while (parts.length && SMALL.has(parts[0])) parts.shift();
      if (parts.length >= 2 || (parts.length === 1 && match.index > 0 && parts[0].length > 3 && !STARTERS.has(parts[0]))) add(parts.join(" "), parts.length);
    }
  }
  const terms = [...found.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).map(entry => entry[0]);
  return terms.filter(term => !terms.some(other => other !== term && other.includes(term))).slice(0, limit);
}
