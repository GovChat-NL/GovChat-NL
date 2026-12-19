'use strict';
// Exports a transcription session as text, Markdown, subtitles or Word.
// The Word export turns the Markdown of the AI outputs into real headings,
// lists and tables, so minutes are directly usable in a document.

const docx = require('docx');
const { formatTime } = require('./transcriptie-prompts');
const { buildArchivePackage } = require('./archief-mdto');

function speakerName(session, seg) {
  if (!seg.speaker) return '';
  return session.speakers?.[seg.speaker] || seg.speaker;
}

function transcriptLines(session, { timestamps = true } = {}) {
  return (session.segments || []).map(seg => {
    const who = speakerName(session, seg);
    return `${timestamps ? `[${formatTime(seg.start)}] ` : ''}${who ? `${who}: ` : ''}${seg.text}`;
  });
}

function metaLines(session) {
  const date = new Date(session.createdAt).toLocaleString('nl-NL', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Amsterdam' });
  return [`Datum: ${date}`, `Duur: ${formatTime(session.durationMs || 0)}`];
}

function selectedOutputs(session, include) {
  return Object.entries(session.outputs || {})
    .filter(([kind, o]) => o.status === 'done' && o.text && (!include || include.includes(kind)))
    .map(([kind, o]) => ({ kind, label: o.label || kind, text: o.text }));
}

function aiNote(aiLabel) {
  return `Gemaakt door ${aiLabel || 'AI'}. Controleer de inhoud voordat je deze deelt of vaststelt.`;
}

function toText(session, { include, timestamps, aiLabel } = {}) {
  const parts = [session.title, ...metaLines(session), ''];
  for (const o of selectedOutputs(session, include)) parts.push(o.label.toUpperCase(), '', o.text, '');
  if (!include || include.includes('transcriptie')) parts.push('TRANSCRIPTIE', '', ...transcriptLines(session, { timestamps }));
  parts.push('', `(${aiNote(aiLabel)})`);
  return parts.join('\n');
}

function toMarkdown(session, { include, timestamps, aiLabel } = {}) {
  const parts = [`# ${session.title}`, '', ...metaLines(session).map(l => `- ${l}`), ''];
  for (const o of selectedOutputs(session, include)) {
    // Shift headings one level down so they sit under the section heading.
    parts.push(`## ${o.label}`, '', o.text.replace(/^(#{1,5}) /gm, '#$1 '), '');
  }
  if (!include || include.includes('transcriptie')) {
    parts.push('## Transcriptie', '', ...transcriptLines(session, { timestamps }).map(l => `${l}  `));
  }
  parts.push('', '---', '', `_${aiNote(aiLabel)}_`);
  return parts.join('\n');
}

function srtTime(ms, sep) {
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), x = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(x).padStart(3, '0')}`;
}
function toSubtitles(session, format) {
  const sep = format === 'vtt' ? '.' : ',';
  const cues = (session.segments || []).map((seg, i) => {
    const end = Math.max(seg.end, seg.start + 800);
    const who = speakerName(session, seg);
    return `${format === 'srt' ? `${i + 1}\n` : ''}${srtTime(seg.start, sep)} --> ${srtTime(end, sep)}\n${who ? `${who}: ` : ''}${seg.text}\n`;
  });
  return (format === 'vtt' ? 'WEBVTT\n\n' : '') + cues.join('\n');
}

// ── Markdown → docx ─────────────────────────────────────────────────
function runs(text) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|_[^_]+_|\*[^*]+\*)/g;
  let last = 0; let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(new docx.TextRun(text.slice(last, m.index)));
    const t = m[0];
    if (t.startsWith('**')) out.push(new docx.TextRun({ text: t.slice(2, -2), bold: true }));
    else out.push(new docx.TextRun({ text: t.slice(1, -1), italics: true }));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(new docx.TextRun(text.slice(last)));
  return out;
}
function tableFrom(lines) {
  const rows = lines.filter(l => !/^\s*\|?\s*:?-{2,}/.test(l)).map(l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
  const cols = Math.max(...rows.map(r => r.length));
  return new docx.Table({
    width: { size: 100, type: docx.WidthType.PERCENTAGE },
    rows: rows.map((r, i) => new docx.TableRow({
      tableHeader: i === 0,
      children: Array.from({ length: cols }, (_, c) => new docx.TableCell({
        shading: i === 0 ? { fill: 'E8EEF2', type: docx.ShadingType.CLEAR, color: 'auto' } : undefined,
        children: [new docx.Paragraph({ children: i === 0 ? [new docx.TextRun({ text: r[c] || '', bold: true })] : runs(r[c] || '') })],
      })),
    })),
  });
}
function markdownBlocks(md, baseLevel) {
  const H = [docx.HeadingLevel.HEADING_1, docx.HeadingLevel.HEADING_2, docx.HeadingLevel.HEADING_3, docx.HeadingLevel.HEADING_4];
  const blocks = [];
  const lines = String(md || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.trim().startsWith('|')) {
      const table = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) table.push(lines[i++]);
      i--;
      blocks.push(tableFrom(table));
      blocks.push(new docx.Paragraph(''));
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { blocks.push(new docx.Paragraph({ heading: H[Math.min(3, baseLevel + h[1].length - 1)], children: runs(h[2]) })); continue; }
    const b = line.match(/^\s*[-*]\s+(.*)$/);
    if (b) { blocks.push(new docx.Paragraph({ bullet: { level: line.match(/^\s{2,}/) ? 1 : 0 }, children: runs(b[1]) })); continue; }
    const n = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (n) { blocks.push(new docx.Paragraph({ children: [new docx.TextRun(`${n[1]}. `), ...runs(n[2])], indent: { left: 360, hanging: 360 } })); continue; }
    blocks.push(new docx.Paragraph({ children: runs(line), spacing: { after: 120 } }));
  }
  return blocks;
}

async function toDocx(session, { include, timestamps, aiLabel } = {}) {
  const children = [
    new docx.Paragraph({ heading: docx.HeadingLevel.TITLE, children: [new docx.TextRun(session.title)] }),
    ...metaLines(session).map(l => new docx.Paragraph({ children: [new docx.TextRun({ text: l, color: '596878' })] })),
    new docx.Paragraph(''),
  ];
  for (const o of selectedOutputs(session, include)) {
    children.push(new docx.Paragraph({ heading: docx.HeadingLevel.HEADING_1, children: [new docx.TextRun(o.label)] }));
    children.push(...markdownBlocks(o.text, 1));
  }
  if (!include || include.includes('transcriptie')) {
    children.push(new docx.Paragraph({ heading: docx.HeadingLevel.HEADING_1, children: [new docx.TextRun('Transcriptie')], pageBreakBefore: selectedOutputs(session, include).length > 0 }));
    for (const seg of session.segments || []) {
      const who = speakerName(session, seg);
      children.push(new docx.Paragraph({
        spacing: { after: 80 },
        children: [
          ...(timestamps ? [new docx.TextRun({ text: `[${formatTime(seg.start)}] `, color: '7A8794' })] : []),
          ...(who ? [new docx.TextRun({ text: `${who}: `, bold: true })] : []),
          new docx.TextRun(seg.text),
        ],
      }));
    }
  }
  const doc = new docx.Document({
    creator: 'GovChat-NL Transcriptie',
    title: session.title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{
      footers: { default: new docx.Footer({ children: [new docx.Paragraph({ alignment: docx.AlignmentType.CENTER, children: [new docx.TextRun({ text: aiNote(aiLabel), size: 16, color: '7A8794' })] })] }) },
      children,
    }],
  });
  return docx.Packer.toBuffer(doc);
}

function safeFilename(title) {
  return (String(title || 'transcriptie').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'transcriptie');
}

const FORMATS = {
  txt: { type: 'text/plain; charset=utf-8', ext: 'txt' },
  md: { type: 'text/markdown; charset=utf-8', ext: 'md' },
  srt: { type: 'application/x-subrip; charset=utf-8', ext: 'srt' },
  vtt: { type: 'text/vtt; charset=utf-8', ext: 'vtt' },
  docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  // Pakket voor het DMS: Word en Markdown met MDTO-metagegevens (docs/archief.md).
  archief: { type: 'application/zip', ext: 'zip' },
};

/** Gegevens van de sessie zonder audio, voor het archiefpakket. */
function archiveData(session, include) {
  return {
    titel: session.title,
    aangemaakt: session.createdAt,
    duurMs: session.durationMs || 0,
    sprekers: session.speakers || {},
    uitwerkingen: selectedOutputs(session, include).map(({ kind, label, text }) => ({ soort: kind, label, tekst: text })),
    transcriptie: (!include || include.includes('transcriptie'))
      ? (session.segments || []).map(seg => ({ start: seg.start, eind: seg.end, spreker: speakerName(session, seg) || null, tekst: seg.text }))
      : [],
  };
}

async function toArchive(session, opts = {}) {
  const outputs = selectedOutputs(session, opts.include).map(o => o.label);
  const what = outputs.length ? `Transcriptie met ${outputs.join(', ').toLowerCase()}` : 'Transcriptie';
  return buildArchivePackage({
    id: String(session.id || 'transcriptie'),
    naam: session.title || 'Transcriptie',
    soort: 'transcriptie',
    omschrijving: `${what} van een opname, gemaakt met de app Transcriptie. ${aiNote(opts.aiLabel)}`,
    aangemaakt: session.createdAt,
    gewijzigd: session.updatedAt || session.createdAt,
  }, [
    { ext: 'docx', data: await toDocx(session, opts) },
    { ext: 'md', data: toMarkdown(session, opts) },
    { ext: 'json', data: JSON.stringify(archiveData(session, opts.include), null, 2) },
  ], opts.archive || {});
}

async function exportSession(session, format, opts = {}) {
  const f = FORMATS[format];
  if (!f) return null;
  let body;
  if (format === 'txt') body = Buffer.from(toText(session, opts), 'utf8');
  else if (format === 'md') body = Buffer.from(toMarkdown(session, opts), 'utf8');
  else if (format === 'srt' || format === 'vtt') body = Buffer.from(toSubtitles(session, format), 'utf8');
  else if (format === 'archief') return toArchive(session, opts);
  else body = await toDocx(session, opts);
  return { body, type: f.type, filename: `${safeFilename(session.title)}.${f.ext}` };
}

module.exports = { aiNote, exportSession, toMarkdown, toText, toSubtitles, markdownBlocks, FORMATS };
