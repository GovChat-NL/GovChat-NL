// Preliminary text while recording, from the browser's own speech recognition.
//
// Only on-device recognition is used (`processLocally`, Chrome and Edge 139+
// with a language pack). Without it, Chrome, Edge and Safari send the audio
// to Google, Microsoft or Apple, which is not acceptable for meetings, so the
// preview then stays off. The server transcript stays the real text: each
// preview line disappears once the server has transcribed its time span.

const SR = typeof window !== "undefined" ? (window.SpeechRecognition || null) : null;

export function speechLang(language) {
  const map = { nl: "nl-NL", en: "en-US", de: "de-DE", fr: "fr-FR", es: "es-ES", it: "it-IT", pl: "pl-PL", tr: "tr-TR", ar: "ar-SA", uk: "uk-UA" };
  return map[language] || "nl-NL";
}

// 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported'
export async function localStatus(lang, Impl = SR) {
  if (!Impl || typeof Impl.available !== "function") return "unsupported";
  try { return await Impl.available({ langs: [lang], processLocally: true }); } catch { return "unavailable"; }
}

// Must be called from a click: downloads the language pack once.
export async function installLocal(lang, Impl = SR) {
  if (!Impl || typeof Impl.install !== "function") return false;
  try { return Boolean(await Impl.install({ langs: [lang], processLocally: true })); } catch { return false; }
}

// Keeps the recognised lines with the recording time they started at, and
// drops what the server has already covered.
export class PreviewLines {
  constructor() { this.final = []; this.interim = null; }
  update(results, startIndex, nowMs, startedAt) {
    this.interim = null;
    for (let i = startIndex; i < results.length; i++) {
      const r = results[i]; const text = String(r[0]?.transcript || "").trim();
      const atMs = startedAt.get(i) ?? nowMs;
      if (!startedAt.has(i)) startedAt.set(i, nowMs);
      if (!text) continue;
      if (r.isFinal) { this.final.push({ atMs, text }); startedAt.delete(i); }
      else this.interim = { atMs, text };
    }
  }
  // covered(atMs): whether the server has transcribed that moment.
  prune(covered) {
    this.final = this.final.filter(l => !covered(l.atMs));
    if (this.interim && covered(this.interim.atMs + 15000)) this.interim = null;
  }
  lines() { return this.interim ? [...this.final, { ...this.interim, interim: true }] : [...this.final]; }
  clear() { this.final = []; this.interim = null; }
}

// Runs the recogniser for as long as the recording runs. `timeline()` gives
// the current position in the recording (ms), so lines sit at the right time.
export class LivePreview extends EventTarget {
  constructor({ lang, track = null, timeline, Impl = SR }) {
    super();
    this.lang = lang; this.track = track; this.timeline = timeline; this.Impl = Impl;
    this.lines = new PreviewLines(); this.running = false; this.rec = null; this.startedAt = new Map(); this.failures = 0;
  }
  start() {
    if (this.running || !this.Impl) return;
    this.running = true; this.open();
  }
  open() {
    const rec = new this.Impl();
    rec.lang = this.lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    rec.processLocally = true; // never fall back to a cloud service
    this.startedAt = new Map();
    rec.onresult = e => {
      this.failures = 0;
      this.lines.update(e.results, e.resultIndex, this.timeline(), this.startedAt);
      this.dispatchEvent(new Event("change"));
    };
    rec.onerror = e => {
      // A missing pack, refused microphone or blocked service: stop for good.
      if (["language-not-supported", "not-allowed", "service-not-allowed", "audio-capture"].includes(e.error)) {
        this.running = false;
        this.dispatchEvent(new CustomEvent("unavailable", { detail: { reason: e.error } }));
      }
    };
    // The recogniser stops on long silences; start it again while recording.
    rec.onend = () => {
      if (!this.running) return;
      if (++this.failures > 20) { this.running = false; this.dispatchEvent(new CustomEvent("unavailable", { detail: { reason: "restarts" } })); return; }
      setTimeout(() => { if (this.running) this.open(); }, 250);
    };
    this.rec = rec;
    try { this.track ? rec.start(this.track) : rec.start(); }
    catch { try { if (this.track) rec.start(); } catch { this.running = false; } }
  }
  stop() {
    this.running = false;
    try { this.rec?.abort(); } catch { /* already stopped */ }
    this.rec = null;
  }
}

// Whether the server transcript already covers a moment of the recording:
// inside a transcribed chunk, or before the last transcribed chunk and not
// inside one still waiting (silent stretches are never sent).
export function coverage(chunks) {
  const done = chunks.filter(c => c.done);
  const waiting = chunks.filter(c => !c.done);
  const lastEnd = done.reduce((m, c) => Math.max(m, c.startMs + c.durationMs), 0);
  return atMs => done.some(c => atMs >= c.startMs - 500 && atMs < c.startMs + c.durationMs)
    || (atMs < lastEnd && !waiting.some(c => atMs >= c.startMs - 500 && atMs < c.startMs + c.durationMs));
}
