// Opt-in integration probe for an explicitly configured test extractor.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
function pdf() {
  const objects = [null, '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  for (let p = 1; p <= 3; p++) {
    const index = objects.length;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${index + 1} 0 R >>`);
    const stream = `BT /F1 12 Tf 50 790 Td (Synthetic page ${p}: Provinciale Staten behandelen de aanvraag.) Tj 0 -25 Td (De subsidie bedraagt 125 euro. Artikel 4 blijft van toepassing.) Tj 0 -25 Td (Naam                 Bedrag                 Datum) Tj 0 -25 Td (Gemeente             125 euro               30 november 2026) Tj ET`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let body = '%PDF-1.4\n'; const offsets = [0];
  for (let i = 1; i < objects.length; i++) { offsets.push(Buffer.byteLength(body)); body += `${i} 0 obj\n${objects[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n` + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body);
}
module.exports = { pdf };
if (require.main === module) (async () => {
  const env = require('./live-config.cjs').extractionConfig();
  const { createVersimpelaarService } = require(process.env.SERVICE_MODULE || '../../services/admin-overlay/admin/lib/versimpelaar-service');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-extraction-'));
  const observations = [];
  const service = createVersimpelaarService({ dataDir, env, fetchImpl: async (...args) => {
    const r = await fetch(...args); const data = await r.clone().json(); const text = data.text || '';
    observations.push({ status: r.status, detail: /^[a-z_]+$/.test(data.detail) ? data.detail : undefined, characters: text.length,
      formFeeds: (text.match(/\f/g) || []).length, verticalTabs: (text.match(/\v/g) || []).length,
      forbiddenControls: (text.match(/[\x00-\x08\x0e-\x1f]/g) || []).length });
    return r;
  } });
  try {
    const documents = [['pdf', pdf()], ['txt', Buffer.from('Provinciale Staten — café, naïef, €125.\nNaam\tBedrag\nGemeente\t125 euro.\n')], ['txt', Buffer.from('Provinciale Staten behandelen de aanvraag.\fDe subsidie bedraagt 125 euro.\vArtikel 4 blijft van toepassing.\n')], ['rtf', Buffer.from('{\\rtf1\\ansi Dit is een synthetische aanvraag.\\par De subsidie bedraagt 125 euro.}')]];
    for (const ext of ['docx', 'doc']) {
      const fixture = process.env[`SYNTHETIC_${ext.toUpperCase()}`];
      if (fixture) documents.push([ext, fs.readFileSync(fixture)]);
    }
    for (const [ext, bytes] of documents) {
      try { const record = await service.upload('synthetic-extractor-probe', bytes, `synthetic.${ext}`, 'application/octet-stream');
        if (ext === 'pdf') for (const p of [1, 2, 3]) assert.ok(record.text.includes(`Synthetic page ${p}`));
        console.log(JSON.stringify({ format: ext, service: 'accepted', ...observations.at(-1) }));
        if (process.env.SYNTHETIC_OUTPUT && ext === 'pdf') fs.writeFileSync(process.env.SYNTHETIC_OUTPUT, bytes, { mode: 0o600 });
      } catch (e) {
        const expectedRejection = ext === 'doc' && process.env.EXPECT_INCOMPLETE_DOC === 'true' && e.code === 'INCOMPLETE_EXTRACTION';
        console.log(JSON.stringify({ format: ext, service: e.code || e.name, expectedRejection, ...observations.at(-1) }));
        if (!expectedRejection) process.exitCode = 1;
      }
    }
  } finally { service.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
})().catch(e => { console.error(e.name); process.exitCode = 1; });
