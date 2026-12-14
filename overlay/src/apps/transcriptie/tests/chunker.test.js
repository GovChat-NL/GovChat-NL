// Unit tests for the live-recording logic. Run with `node --test` in this folder.
import test from "node:test";
import assert from "node:assert/strict";
import { Chunker, Resampler, GapDetector, encodeWav, TARGET_RATE } from "../chunker.js";
import { renderMarkdown } from "../markdown.js";

// Speech-like signal: tone with pauses of pauseMs every speakMs.
function speech(seconds, { speakMs = 4000, pauseMs = 600, rate = TARGET_RATE } = {}) {
  const n = Math.round(seconds * rate); const out = new Float32Array(n);
  const cycle = speakMs + pauseMs;
  for (let i = 0; i < n; i++) {
    const ms = (i / rate) * 1000;
    out[i] = (ms % cycle) < speakMs ? 0.25 * Math.sin(2 * Math.PI * 200 * i / rate) : 0.0005 * Math.sin(i);
  }
  return out;
}
function feed(chunker, samples, block = 1365) { for (let i = 0; i < samples.length; i += block) chunker.push(samples.subarray(i, i + block)); }

test("cuts on pauses between min and max length, timeline is continuous", () => {
  const chunks = [];
  const c = new Chunker({ onChunk: x => chunks.push(x) });
  feed(c, speech(120));
  c.flush();
  assert.ok(chunks.length >= 4 && chunks.length <= 30, `got ${chunks.length}`);
  let expected = 0;
  for (const ch of chunks) {
    assert.equal(ch.startMs, expected);
    expected += ch.durationMs;
    assert.ok(ch.durationMs <= 28000 + 20);
  }
  assert.ok(Math.abs(expected - 120000) < 50);
  assert.ok(chunks.slice(0, -1).every(ch => ch.durationMs >= 4000), "no tiny chunks except the last");
  assert.ok(chunks.every(ch => ch.voiced));
});

test("the first fragment is cut at the first pause after the minimum", () => {
  const fast = []; const slow = [];
  feed(new Chunker({ onChunk: x => fast.push(x) }), speech(30, { speakMs: 4500, pauseMs: 500 }));
  feed(new Chunker({ minMs: 10000, pauseMs: 450, onChunk: x => slow.push(x) }), speech(30, { speakMs: 4500, pauseMs: 500 }));
  assert.ok(fast[0].durationMs < 5500, `fast first fragment ${fast[0].durationMs} ms`);
  assert.ok(slow[0].durationMs >= 10000, `slow first fragment ${slow[0].durationMs} ms`);
});

test("a pause shorter than pauseMs does not cut before the soft limit", () => {
  const chunks = [];
  const c = new Chunker({ minMs: 4000, pauseMs: 800, onChunk: x => chunks.push(x) });
  feed(c, speech(20, { speakMs: 3000, pauseMs: 400 }));
  assert.ok(chunks[0].durationMs >= c.softMs, `cut at ${chunks[0].durationMs} ms`);
});

test("a continued recording carries on the timeline and chunk numbers", () => {
  const chunks = [];
  const c = new Chunker({ startIndex: 7, startMs: 600000, onChunk: x => chunks.push(x) });
  feed(c, speech(20));
  c.flush();
  assert.equal(chunks[0].index, 7);
  assert.equal(chunks[0].startMs, 600000);
  assert.equal(chunks[1].index, 8);
  assert.equal(chunks[1].startMs, 600000 + chunks[0].durationMs);
});

test("continuous speech without pauses is cut at the maximum", () => {
  const chunks = [];
  const c = new Chunker({ onChunk: x => chunks.push(x) });
  feed(c, speech(70, { speakMs: 100000, pauseMs: 1 }));
  c.flush();
  assert.equal(chunks[0].durationMs, 28000);
});

test("silence is reported as not voiced", () => {
  const chunks = [];
  const c = new Chunker({ onChunk: x => chunks.push(x) });
  feed(c, new Float32Array(TARGET_RATE * 30));
  c.flush();
  assert.ok(chunks.length >= 1);
  assert.ok(chunks.every(ch => !ch.voiced));
});

test("a gap (sleep, locked phone) moves the timeline forward", () => {
  const chunks = [];
  const c = new Chunker({ onChunk: x => chunks.push(x) });
  feed(c, speech(5));
  c.skip(60000); // device slept for a minute
  feed(c, speech(10));
  c.flush();
  assert.equal(chunks[0].startMs, 0);
  assert.ok(chunks.some(ch => ch.startMs === 65000), "audio after the gap starts at 65 s");
  assert.ok(chunks.every(ch => ch.startMs < 5000 || ch.startMs >= 65000));
});

test("gap detector notices wall clock running without audio", () => {
  let now = 0;
  const g = new GapDetector({ now: () => now });
  now = 10000; g.audio(10000); assert.equal(g.check(), 0);
  now = 70000; g.audio(500); // 59.5 s without audio
  assert.equal(g.check(), 59500);
  assert.equal(g.check(), 0, "reported once");
  g.paused(30000); now = 100000; g.audio(0); assert.equal(g.check(), 0, "pause is not a gap");
});

test("resampler 48k → 16k keeps duration", () => {
  const r = new Resampler(48000);
  let total = 0;
  for (let i = 0; i < 100; i++) total += r.process(new Float32Array(480)).length;
  assert.ok(Math.abs(total - 16000) <= 1);
  const r2 = new Resampler(44100);
  let t2 = 0; for (let i = 0; i < 100; i++) t2 += r2.process(new Float32Array(441)).length;
  assert.ok(Math.abs(t2 - 16000) <= 2);
});

test("wav encoding", () => {
  const buf = encodeWav(new Float32Array([0, 0.5, -1, 1.5]));
  const v = new DataView(buf);
  assert.equal(buf.byteLength, 52);
  assert.equal(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), "RIFF");
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getInt16(48, true), -32768);
  assert.equal(v.getInt16(50, true), 32767, "clipped");
});

test("markdown renderer escapes html and renders tables", () => {
  const html = renderMarkdown("## Kop\n<script>x</script>\n| a | b |\n|---|---|\n| **1** | 2 |\n- punt [01:05]");
  assert.ok(!html.includes("<script>"));
  assert.match(html, /<h4>Kop<\/h4>/);
  assert.match(html, /<td><strong>1<\/strong><\/td>/);
  assert.match(html, /data-ts="01:05"/);
});
