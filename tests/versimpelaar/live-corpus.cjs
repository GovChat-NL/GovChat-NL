'use strict';
// Opt-in live measurement of delivery and quality on the synthetic corpus.
// Sends every corpus text (B1, and B2 for the longer ones) to a chosen n8n
// Versimpelaar webhook and reports per text: status, per-part outcome
// (verified / review / original / unchanged), attempts, reasons and duration.
// Never runs in CI. Use a test or acceptance environment, not production data.
//
//   GOVCHAT_LIVE_TESTS=true VERSIMPELAAR_WEBHOOK_URL=http://n8n:5678/webhook/versimpelaar \
//   N8N_WEBHOOK_TOKEN=... node tests/versimpelaar/live-corpus.cjs [--out report.json]
const fs = require('node:fs');
const path = require('node:path');
if (process.env.GOVCHAT_LIVE_TESTS !== 'true') { console.error('Set GOVCHAT_LIVE_TESTS=true to run this live probe.'); process.exit(2); }
const url = process.env.VERSIMPELAAR_WEBHOOK_URL, token = process.env.N8N_WEBHOOK_TOKEN || process.env.VERSIMPELAAR_WEBHOOK_TOKEN;
if (!url || !token) { console.error('VERSIMPELAAR_WEBHOOK_URL and N8N_WEBHOOK_TOKEN are required.'); process.exit(2); }
const outIndex = process.argv.indexOf('--out');
const dir = path.join(__dirname, 'corpus');
const terms = ['Provinciale Staten', 'Gedeputeerde Staten', 'Commissaris van de Koning', 'Gemeenteraad', 'Burgemeester', 'Wethouder', 'Subsidie', 'Begroting', 'Verordening'];
(async () => {
  const rows = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort()) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const level of text.length > 1000 ? ['B1', 'B2'] : ['B1']) {
      const started = Date.now(); let row;
      try {
        const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-govchat-token': token }, body: JSON.stringify({ text, level, preserved_words: terms }), signal: AbortSignal.timeout(600000) });
        const data = await response.json();
        row = { file, level, http: response.status, ok: data.ok === true, status: data.status || data.error?.code, outcomes: (data.chunk_report || []).map(r => `${r.outcome}${r.attempts > 1 ? `×${r.attempts}` : ''}${r.reason ? `(${r.reason})` : ''}`).join(' '), warnings: data.warnings || [], seconds: Math.round((Date.now() - started) / 1000) };
      } catch (e) { row = { file, level, ok: false, status: e.name, seconds: Math.round((Date.now() - started) / 1000) }; }
      rows.push(row);
      console.log(`${row.ok ? 'GELEVERD' : 'MISLUKT '} ${file} ${level} ${row.status} ${row.outcomes || ''} ${row.seconds}s`);
    }
  }
  const delivered = rows.filter(r => r.ok).length;
  console.log(`\nGeleverd: ${delivered}/${rows.length}. Volledig geverifieerd: ${rows.filter(r => r.ok && r.status === 'simplified' && !/review|original/.test(r.outcomes)).length}.`);
  if (outIndex > 0) fs.writeFileSync(process.argv[outIndex + 1], JSON.stringify(rows, null, 2));
})();
