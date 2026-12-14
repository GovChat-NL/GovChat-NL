// Load test for the speech server (whisper-turbo behind LiteLLM).
// Simulates N live meetings: each sends a 20-second WAV fragment every
// 20 seconds (real time), for `durationS` per level. Levels go up slowly.
// Runs inside the admin container (it has the LiteLLM address and key);
// prints only timings and status codes.
const fs = require('fs');
const url = process.env.TRANSCRIPTIE_LITELLM_URL || process.env.LITELLM_URL;
const key = process.env.TRANSCRIPTIE_LITELLM_API_KEY || process.env.LITELLM_API_KEY;
const model = process.env.TRANSCRIPTIE_STT_MODEL || 'gpt-4o-transcribe';
const levels = (process.argv[2] || '1,2,4,8,12,16').split(',').map(Number);
const durationS = Number(process.argv[3] || 120);
// Usage: docker cp <16 kHz mono wav> <admin-container>:/tmp/vergadering.wav
//        docker exec <admin-container> node /tmp/transcriptie-load-stt.js 1,2,4,8 120
const wav = fs.readFileSync(process.env.LOAD_WAV || '/tmp/vergadering.wav');
const SR = 16000; const HEADER = 44; const CHUNK_S = 20;

function header(n) {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b;
}
const pcm = wav.subarray(HEADER);
const bytes = CHUNK_S * SR * 2;
const chunks = [];
for (let o = 0; o + bytes <= pcm.length; o += bytes) chunks.push(Buffer.concat([header(bytes), pcm.subarray(o, o + bytes)]));

async function stt(buf) {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'audio/wav' }), 'chunk.wav');
  form.append('model', model); form.append('response_format', 'verbose_json'); form.append('language', 'nl');
  const t = Date.now();
  try {
    const r = await fetch(`${url}/v1/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(180000) });
    const j = await r.json().catch(() => ({}));
    return { ms: Date.now() - t, status: r.status, words: String(j.text || '').split(/\s+/).filter(Boolean).length };
  } catch (e) { return { ms: Date.now() - t, status: e.name === 'TimeoutError' ? 'timeout' : 'error' }; }
}
const pct = (a, p) => a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : 0;

(async () => {
  // Warm up first so the cold start does not count.
  const w = await stt(chunks[0]);
  console.log(JSON.stringify({ warmup: w }));
  for (const n of levels) {
    const results = [];
    const start = Date.now();
    await Promise.all(Array.from({ length: n }, async (_, m) => {
      // Spread meetings over the 20-second cycle, like real meetings.
      await new Promise(r => setTimeout(r, (m * CHUNK_S * 1000) / n));
      let i = m;
      const pending = [];
      while (Date.now() - start < durationS * 1000) {
        const sentAt = Date.now();
        pending.push(stt(chunks[i % chunks.length]).then(r => results.push(r)));
        i++;
        await new Promise(r => setTimeout(r, Math.max(0, CHUNK_S * 1000 - (Date.now() - sentAt))));
      }
      await Promise.all(pending);
    }));
    const ok = results.filter(r => r.status === 200);
    const lat = ok.map(r => r.ms);
    console.log(JSON.stringify({
      meetings: n, requests: results.length, ok: ok.length, errors: results.length - ok.length,
      errorTypes: [...new Set(results.filter(r => r.status !== 200).map(r => r.status))],
      p50: pct(lat, 0.5), p95: pct(lat, 0.95), max: Math.max(0, ...lat),
      realtimeFactor: +(pct(lat, 0.95) / (CHUNK_S * 1000)).toFixed(2),
    }));
    if (results.length && (results.length - ok.length) / results.length > 0.2) { console.log(JSON.stringify({ stop: 'meer dan 20% fouten' })); break; }
    if (pct(lat, 0.95) > 60000) { console.log(JSON.stringify({ stop: 'p95 boven 60 s, niet meer bij te houden' })); break; }
    await new Promise(r => setTimeout(r, 15000));
  }
})();
