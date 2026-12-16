'use strict';
// Pure audio helpers for the transcription service: WAV headers and choosing
// cut points on pauses. 16 kHz mono 16-bit PCM is the only format used for
// chunks, so the maths stays simple: 32 000 bytes per second.

const SAMPLE_RATE = 16000;
const BYTES_PER_SECOND = SAMPLE_RATE * 2;
const WAV_HEADER_BYTES = 44;

function wavHeader(dataBytes, sampleRate = SAMPLE_RATE) {
  const header = Buffer.alloc(WAV_HEADER_BYTES);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

// Reads the format of a WAV buffer. Returns null when it is not a PCM WAV.
function parseWav(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44) return null;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let fmt = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buffer.readUInt16LE(body),
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        bitsPerSample: buffer.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      if (!fmt) return null;
      const dataBytes = Math.min(size, buffer.length - body);
      const bytesPerSecond = fmt.sampleRate * fmt.channels * (fmt.bitsPerSample / 8);
      return { ...fmt, dataOffset: body, dataBytes, durationMs: Math.round((dataBytes / bytesPerSecond) * 1000) };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

// RMS energy per frame of 16-bit mono PCM.
function frameEnergies(pcm, frameMs = 20, sampleRate = SAMPLE_RATE) {
  const samplesPerFrame = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const totalSamples = Math.floor(pcm.length / 2);
  const out = new Float32Array(Math.ceil(totalSamples / samplesPerFrame));
  for (let f = 0; f < out.length; f++) {
    let sum = 0;
    const start = f * samplesPerFrame;
    const end = Math.min(totalSamples, start + samplesPerFrame);
    for (let i = start; i < end; i++) {
      const v = pcm.readInt16LE(i * 2) / 32768;
      sum += v * v;
    }
    out[f] = Math.sqrt(sum / Math.max(1, end - start));
  }
  return out;
}

// Picks cut points (in frames) so that every piece is between minFrames and
// maxFrames long, preferring the middle of the longest quiet stretch after
// targetFrames. Quiet means below an adaptive threshold: a fraction of the
// median energy, so it works for loud and soft recordings alike.
function chooseCuts(energies, { frameMs = 20, minMs = 12000, targetMs = 25000, maxMs = 40000 } = {}) {
  const n = energies.length;
  const minF = Math.round(minMs / frameMs);
  const targetF = Math.round(targetMs / frameMs);
  const maxF = Math.round(maxMs / frameMs);
  if (n <= maxF) return [];
  const sorted = Array.from(energies).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0;
  const floor = sorted[Math.floor(sorted.length * 0.05)] || 0;
  // Quiet = close to the noise floor, but never above a third of normal speech.
  const threshold = Math.min(Math.max(median * 0.35, 0.002), Math.max(floor * 2.5, 0.003));
  const cuts = [];
  let start = 0;
  while (n - start > maxF) {
    const lo = start + minF;
    const hi = Math.min(n - 1, start + maxF);
    let best = -1;
    let bestScore = -Infinity;
    let runStart = -1;
    for (let f = lo; f <= hi + 1; f++) {
      const quiet = f <= hi && energies[f] < threshold;
      if (quiet && runStart < 0) runStart = f;
      if (!quiet && runStart >= 0) {
        const len = f - runStart;
        const mid = runStart + Math.floor(len / 2);
        // Longer pauses win; a small bonus for being near the target length.
        const score = len * 4 - Math.abs(mid - (start + targetF)) / 25;
        if (score > bestScore) { bestScore = score; best = mid; }
        runStart = -1;
      }
    }
    if (best < 0) {
      // No pause at all: cut at the quietest frame in the window.
      let min = Infinity;
      for (let f = lo; f <= hi; f++) if (energies[f] < min) { min = energies[f]; best = f; }
    }
    cuts.push(best);
    start = best;
  }
  return cuts;
}

module.exports = { SAMPLE_RATE, BYTES_PER_SECOND, WAV_HEADER_BYTES, wavHeader, parseWav, frameEnergies, chooseCuts };
