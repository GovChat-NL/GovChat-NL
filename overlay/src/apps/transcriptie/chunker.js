// Pure audio logic for live recording, without browser APIs so it can be
// tested in Node: resampling to 16 kHz, cutting on pauses, WAV encoding.
//
// Timestamps come from the number of samples, never from timers: timers are
// throttled in background tabs and stop during sleep, samples are exact.

export const TARGET_RATE = 16000;
const FRAME = 320; // 20 ms at 16 kHz

// Downsamples by averaging the input samples that fall in each output
// sample: a simple low-pass that is good enough for speech recognition.
export class Resampler {
  constructor(inputRate, outputRate = TARGET_RATE) {
    this.ratio = inputRate / outputRate;
    this.pos = 0; // fractional position in the input for the next output sample
    this.acc = 0; this.count = 0;
  }
  process(input) {
    if (this.ratio === 1) return Float32Array.from(input);
    const out = new Float32Array(Math.ceil((input.length + 1) / this.ratio) + 1);
    let n = 0;
    for (let i = 0; i < input.length; i++) {
      this.acc += input[i]; this.count++;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        out[n++] = this.acc / this.count;
        this.pos -= this.ratio; this.acc = 0; this.count = 0;
      }
    }
    return out.subarray(0, n);
  }
}

export function rms(samples, start = 0, end = samples.length) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

// Collects 16 kHz samples and decides when a chunk is complete.
// - after minMs: cut at the first pause of pauseMs
// - after softMs: cut at any short pause (shortPauseMs)
// startIndex and startMs continue an earlier recording on the same timeline.
// - at maxMs: cut regardless
// Silent chunks are reported with voiced=false so the caller can skip them.
export class Chunker {
  constructor({ minMs = 4000, softMs = 12000, maxMs = 28000, pauseMs = 350, shortPauseMs = 200, startIndex = 0, startMs = 0, onChunk } = {}) {
    softMs = Math.max(softMs, minMs + 2000);
    shortPauseMs = Math.min(shortPauseMs, pauseMs);
    Object.assign(this, { minMs, softMs, maxMs, pauseMs, shortPauseMs, onChunk });
    this.buffers = []; this.length = 0;
    this.pending = new Float32Array(0);
    this.silentFrames = 0; this.voicedFrames = 0; this.frames = 0;
    this.noise = 0.004; // adaptive noise floor
    this.level = 0;
    this.offsetSamples = Math.round((startMs / 1000) * TARGET_RATE); // start of the current chunk on the meeting timeline
    this.index = startIndex;
  }
  get chunkMs() { return (this.length / TARGET_RATE) * 1000; }
  get timelineMs() { return ((this.offsetSamples + this.length) / TARGET_RATE) * 1000; }

  push(samples) {
    let data = samples;
    if (this.pending.length) { data = new Float32Array(this.pending.length + samples.length); data.set(this.pending); data.set(samples, this.pending.length); }
    let i = 0;
    for (; i + FRAME <= data.length; i += FRAME) this.frame(data.subarray(i, i + FRAME));
    this.pending = data.slice(i);
  }

  frame(frame) {
    const level = rms(frame);
    this.level = level;
    // Noise floor follows quiet passages quickly and loud ones slowly.
    this.noise = level < this.noise ? this.noise * 0.9 + level * 0.1 : this.noise * 0.9998 + level * 0.0002;
    const voiced = level > Math.max(this.noise * 3, 0.012);
    this.buffers.push(Float32Array.from(frame)); this.length += frame.length; this.frames++;
    if (voiced) { this.voicedFrames++; this.silentFrames = 0; } else this.silentFrames++;
    const ms = this.chunkMs;
    const pause = this.silentFrames * 20;
    if ((ms >= this.minMs && pause >= this.pauseMs) || (ms >= this.softMs && pause >= this.shortPauseMs) || ms >= this.maxMs) this.cut();
  }

  // Ends the current chunk. Also called on stop, pause and after a gap.
  cut() {
    if (!this.length) return null;
    const samples = new Float32Array(this.length);
    let o = 0; for (const b of this.buffers) { samples.set(b, o); o += b.length; }
    const chunk = {
      index: this.index++, startMs: Math.round((this.offsetSamples / TARGET_RATE) * 1000),
      durationMs: Math.round((this.length / TARGET_RATE) * 1000),
      voiced: this.voicedFrames >= Math.max(5, this.frames * 0.04), samples,
    };
    this.offsetSamples += this.length;
    this.buffers = []; this.length = 0; this.voicedFrames = 0; this.frames = 0; this.silentFrames = 0;
    this.onChunk?.(chunk);
    return chunk;
  }

  flush() { if (this.pending.length) { const p = this.pending; this.pending = new Float32Array(0); for (const b of [p]) { this.buffers.push(b); this.length += b.length; } } return this.cut(); }

  // Moves the timeline forward without audio, e.g. the time a phone was
  // locked, so later timestamps still match the clock of the meeting.
  skip(ms) {
    this.flush();
    this.offsetSamples += Math.round((ms / 1000) * TARGET_RATE);
  }
}

export function encodeWav(samples, sampleRate = TARGET_RATE) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

// Detects time the audio did not run (sleep, locked phone): compares the
// wall clock with the amount of audio received. Returns the gap in ms when
// it exceeds the tolerance, else 0.
export class GapDetector {
  constructor({ toleranceMs = 4000, now = () => Date.now() } = {}) { this.now = now; this.toleranceMs = toleranceMs; this.reset(); }
  reset() { this.startWall = this.now(); this.audioMs = 0; this.pausedMs = 0; }
  audio(ms) { this.audioMs += ms; }
  paused(ms) { this.pausedMs += ms; }
  check() {
    const wall = this.now() - this.startWall - this.pausedMs;
    const gap = wall - this.audioMs;
    if (gap > this.toleranceMs) { this.audioMs += gap; return Math.round(gap); }
    return 0;
  }
}
