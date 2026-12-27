'use strict';
// The was-wordt table as a Word document, ready to put under a proposal to
// the council or the board. Removed text is struck through and red, new text
// is underlined and green: never colour alone, so it also reads in a black
// and white print and for readers who do not see the colours.
const docx = require('docx');
const { AI_NOTE, dutchDate, safeFilename } = require('./office-package');

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TYPE_LABELS = { changed: 'Gewijzigd', added: 'Nieuw', removed: 'Vervallen', moved: 'Verplaatst' };
const REMOVED = { strike: true, color: 'A1260D' }, ADDED = { underline: { type: docx.UnderlineType.SINGLE }, color: '1B6B34' };
// Characters XML cannot hold.
const clean = text => String(text ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '');
const run = (text, style = {}) => new docx.TextRun({ text: clean(text), size: 18, ...style });

function side(row, which) {
  const text = which === 'was' ? row.was : row.wordt;
  if (text === null) return [run(which === 'was' ? '(nieuw)' : '(vervallen)', { italics: true, color: '596878' })];
  if (row.type !== 'changed') return [run(text, row.type === 'removed' ? REMOVED : row.type === 'added' ? ADDED : {})];
  const keep = which === 'was' ? -1 : 1;
  return row.parts.filter(part => part[0] === 0 || part[0] === keep).map(part => run(part[1], part[0] === 0 ? {} : keep === -1 ? REMOVED : ADDED));
}
function cell(children, width, header = false) {
  return new docx.TableCell({
    width: { size: width, type: docx.WidthType.PERCENTAGE }, margins: { top: 60, bottom: 60, left: 100, right: 100 },
    ...(header ? { shading: { fill: 'E8EEF2', type: docx.ShadingType.CLEAR, color: 'auto' } } : {}),
    children: [new docx.Paragraph({ children })],
  });
}

// `rows` are the rows to print, already filtered by the caller.
async function renderDocx({ title, rows, stats, summary = [], labels, names = {}, withNotes = false, hidden = 0, now = new Date(), timeZone = 'Europe/Amsterdam' }) {
  const widths = withNotes ? [14, 31, 31, 24] : [16, 42, 42];
  const header = [labelCell('Plek', widths[0]), labelCell(labels.old, widths[1]), labelCell(labels.new, widths[2]), ...(withNotes ? [labelCell('Toelichting', widths[3])] : [])];
  const body = rows.map(row => new docx.TableRow({ cantSplit: false, children: [
    cell([run(row.location, { bold: true }), run('', { break: 1 }), run(TYPE_LABELS[row.type], { color: '596878', size: 16 })], widths[0]),
    cell(side(row, 'was'), widths[1]), cell(side(row, 'wordt'), widths[2]),
    ...(withNotes ? [cell(row.note ? [run(row.note.text)] : [run('')], widths[3])] : []),
  ] }));
  const count = [[stats.changed, 'gewijzigd'], [stats.added, 'nieuw'], [stats.removed, 'vervallen'], [stats.moved, 'verplaatst']].filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(', ');
  const aiNotes = withNotes && rows.some(row => row.note?.source === 'ai');
  const children = [
    new docx.Paragraph({ heading: docx.HeadingLevel.TITLE, children: [new docx.TextRun(clean(title))] }),
    new docx.Paragraph({ spacing: { after: 120 }, children: [new docx.TextRun({ text: `Was-wordt-tabel · ${dutchDate(now, timeZone)}`, color: '596878' })] }),
    ...(names.was || names.wordt ? [new docx.Paragraph({ children: [run(`${labels.old}: ${names.was || 'geplakte tekst'} · ${labels.new}: ${names.wordt || 'geplakte tekst'}`, { size: 20 })] })] : []),
    new docx.Paragraph({ spacing: { after: 120 }, children: [run(rows.length ? `Wijzigingen: ${count || 'geen'}.${hidden ? ` ${hidden} ${hidden === 1 ? 'wijziging' : 'wijzigingen'} in alleen hoofdletters, leestekens of nummering ${hidden === 1 ? 'staat' : 'staan'} niet in deze tabel.` : ''}` : 'De twee versies zijn gelijk.', { size: 20 })] }),
    new docx.Paragraph({ spacing: { after: 200 }, children: [run('Leeswijzer: ', { bold: true, size: 18 }), run('doorgehaald', REMOVED), run(' is vervallen, ', { size: 18 }), run('onderstreept', ADDED), run(' is nieuw.', { size: 18 })] }),
  ];
  if (summary.length) {
    children.push(new docx.Paragraph({ heading: docx.HeadingLevel.HEADING_1, children: [new docx.TextRun('Samenvatting van de wijzigingen')] }));
    for (const line of summary) children.push(new docx.Paragraph({ bullet: { level: 0 }, children: [run(line, { size: 20 })] }));
    children.push(new docx.Paragraph({ spacing: { after: 200 }, children: [run('Deze samenvatting is door AI geschreven. Controleer haar aan de hand van de tabel.', { italics: true, color: '596878', size: 16 })] }));
  }
  if (rows.length) children.push(new docx.Table({ width: { size: 100, type: docx.WidthType.PERCENTAGE }, rows: [new docx.TableRow({ tableHeader: true, children: header }), ...body] }));
  if (aiNotes) children.push(new docx.Paragraph({ spacing: { before: 200 }, children: [run('De toelichtingen zijn voorstellen van AI, tenzij ze zijn aangepast. Controleer ze voordat je dit document gebruikt.', { italics: true, color: '596878', size: 16 })] }));
  const document = new docx.Document({
    creator: 'GovChat-NL', title: clean(title),
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } },
      title: { run: { size: 40, bold: true, color: '1A365D', font: 'Calibri' }, paragraph: { spacing: { after: 80 } } },
      heading1: { run: { size: 26, bold: true, color: '1A365D', font: 'Calibri' }, paragraph: { spacing: { before: 200, after: 100 } } } } },
    sections: [{
      properties: { page: { size: { orientation: docx.PageOrientation.LANDSCAPE }, margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 } } },
      footers: { default: new docx.Footer({ children: [new docx.Paragraph({ alignment: docx.AlignmentType.CENTER, children: [new docx.TextRun({ text: aiNotes || summary.length ? AI_NOTE : 'Gemaakt met GovChat-NL. De vergelijking is automatisch gemaakt; controleer de tabel naast de brondocumenten.', size: 16, color: '7A8794' })] })] }) },
      children,
    }],
  });
  return docx.Packer.toBuffer(document);
}
function labelCell(text, width) { return cell([run(text, { bold: true })], width, true); }

module.exports = { renderDocx, DOCX_MIME, TYPE_LABELS, safeFilename };
