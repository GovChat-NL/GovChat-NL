'use strict';
// Word documents (.docx) for the Alt-teksten app: find every picture and chart
// with its alternative text, and write approved texts back. Only the attributes
// of the <wp:docPr> element of each drawing change; every other byte of the
// document stays as it was, so the layout is kept.
const path = require('node:path/posix');
const { unzipSync, zipSync, strFromU8, strToU8 } = require('fflate');
const { tags } = require('./office-xml');
const { decodeXml, tagAttributes, relationTags } = require('./office-package');

const LIMITS = Object.freeze({ entries: 3000, unpackedBytes: 300 * 1024 * 1024, partBytes: 60 * 1024 * 1024 });
// Word's mark for a decorative picture (Office 2019 and later).
const DECORATIVE_URI = '{C183D7F6-B498-43B3-948B-1728B52AA6E4}';
const DECORATIVE_NS = 'http://schemas.microsoft.com/office/drawing/2017/decorative';
const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PICTURE_URI = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const CHART_URI = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
// The parts of a document that can hold pictures, in reading order.
const PART = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
const ORDER = name => (name === 'word/document.xml' ? 0 : /header/.test(name) ? 1 : /footer/.test(name) ? 2 : 3);

class DocxError extends Error {
  constructor(code) { super(code); this.code = code; }
}

function unpack(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) throw new DocxError('UNREADABLE_DOCUMENT');
  let count = 0, total = 0;
  try {
    return unzipSync(bytes, { filter(file) {
      count++; total += file.originalSize;
      if (count > LIMITS.entries || total > LIMITS.unpackedBytes || file.originalSize > LIMITS.partBytes) throw new DocxError('DOCUMENT_TOO_LARGE');
      if (file.name.startsWith('/') || file.name.includes('\\') || file.name.split('/').includes('..')) throw new DocxError('UNREADABLE_DOCUMENT');
      return true;
    } });
  } catch (error) {
    if (error instanceof DocxError) throw error;
    throw new DocxError('UNREADABLE_DOCUMENT');
  }
}
const text = (files, name) => (files[name] ? strFromU8(files[name]) : '');
const localName = name => name.slice(name.indexOf(':') + 1);

// The relationships of one part, by id, with the target as a path in the package.
function relations(files, part) {
  const rels = text(files, path.join(path.dirname(part), '_rels', `${path.basename(part)}.rels`));
  const map = new Map();
  for (const relation of relationTags(rels)) {
    if (!relation.id) continue;
    const target = relation.external ? '' : relation.target.startsWith('/') ? relation.target.slice(1) : path.normalize(path.join(path.dirname(part), relation.target));
    map.set(relation.id, { target, external: relation.external, type: relation.type });
  }
  return map;
}

// Visible words of a stretch of WordprocessingML, for the context of a picture.
function words(xml) {
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:p|br|tab)\b[^>]*\/?>/g)]
    .map(match => (match[1] !== undefined ? decodeXml(match[1]) : ' ')).join('').replace(/\s+/g, ' ').trim();
}
function around(xml, start, end, size = 400) {
  const before = words(xml.slice(Math.max(0, start - 12000), start));
  const after = words(xml.slice(end, end + 12000));
  return { before: before.slice(-size), after: after.slice(0, size) };
}

// The numbers and labels of a chart part, as a short table the model can describe.
function chartData(xml) {
  if (!xml) return '';
  const values = node => [...node.matchAll(/<c:pt\b[^>]*idx="(\d+)"[^>]*>\s*<c:v>([^<]*)<\/c:v>/g)].map(match => [Number(match[1]), decodeXml(match[2])]);
  const title = (() => { const block = xml.match(/<c:title>([\s\S]*?)<\/c:title>/); return block ? [...block[1].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => decodeXml(m[1])).join('') : ''; })();
  const kind = (xml.match(/<c:(bar|line|pie|pie3D|area|scatter|doughnut|radar|bubble|bar3D|line3D|area3D)Chart>/) || [])[1] || '';
  const lines = [];
  if (title) lines.push(`Titel: ${title}`);
  if (kind) lines.push(`Soort: ${{ bar: 'staafdiagram', bar3D: 'staafdiagram', line: 'lijngrafiek', line3D: 'lijngrafiek', pie: 'cirkeldiagram', pie3D: 'cirkeldiagram', doughnut: 'ringdiagram', area: 'vlakdiagram', area3D: 'vlakdiagram', scatter: 'spreidingsdiagram', radar: 'radardiagram', bubble: 'bellendiagram' }[kind]}`);
  for (const series of [...xml.matchAll(/<c:ser>([\s\S]*?)<\/c:ser>/g)].slice(0, 20)) {
    const body = series[1];
    const name = (body.match(/<c:tx>[\s\S]*?<c:v>([^<]*)<\/c:v>/) || [])[1];
    const categories = new Map(values((body.match(/<c:(?:cat|xVal)>([\s\S]*?)<\/c:(?:cat|xVal)>/) || [])[1] || ''));
    const numbers = values((body.match(/<c:(?:val|yVal)>([\s\S]*?)<\/c:(?:val|yVal)>/) || [])[1] || '');
    lines.push(`Reeks${name ? ` ${decodeXml(name)}` : ''}: ${numbers.slice(0, 60).map(([index, value]) => `${categories.get(index) ?? index + 1} = ${value}`).join('; ')}`);
  }
  return lines.join('\n').slice(0, 4000);
}

/**
 * Every drawing in the document with alternative text: pictures and charts get
 * a preview or data; other shapes are listed so that nothing is skipped silently.
 * Each item: { part, index, kind ('afbeelding'|'grafiek'|'vorm'), name, alt, title,
 * decorative, media, contentType, chart, context, linked }.
 */
function read(bytes) {
  const files = unpack(bytes);
  if (!files['word/document.xml']) throw new DocxError('UNREADABLE_DOCUMENT');
  const items = [];
  const parts = Object.keys(files).filter(name => PART.test(name)).sort((a, b) => ORDER(a) - ORDER(b) || a.localeCompare(b, 'en', { numeric: true }));
  for (const part of parts) {
    const xml = text(files, part);
    const rels = relations(files, part);
    const props = [...tags(xml)].filter(tag => tag.kind !== 'close' && localName(tag.name) === 'docPr');
    props.forEach((tag, index) => {
      const next = props[index + 1]?.start ?? xml.length;
      const body = xml.slice(tag.end, next);
      const attributes = tagAttributes(`<x ${tag.attributes}>`);
      const own = tag.kind === 'open' ? xml.slice(tag.end, xml.indexOf('docPr>', tag.end)) : '';
      const uri = (body.match(/<(?:\w+:)?graphicData\b[^>]*\buri="([^"]+)"/) || [])[1] || '';
      const blip = (body.match(/<(?:\w+:)?blip\b[^>]*?\b(?:\w+:)?(embed|link)="([^"]+)"/) || []);
      const chartId = uri === CHART_URI ? (body.match(/<(?:\w+:)?chart\b[^>]*\b\w+:id="([^"]+)"/) || [])[1] : undefined;
      const item = {
        part, index, kind: uri === CHART_URI ? 'grafiek' : blip[2] ? 'afbeelding' : 'vorm',
        name: String(attributes.name || '').slice(0, 200), alt: String(attributes.descr || ''), title: String(attributes.title || ''),
        decorative: new RegExp(`decorative\\b[^>]*\\bval="(?:1|true)"`).test(own),
        context: around(xml, tag.start, tag.end),
      };
      if (blip[2]) {
        const relation = rels.get(blip[2]);
        if (blip[1] === 'link' || relation?.external) item.linked = true;
        else if (relation && files[relation.target]) { item.media = relation.target; }
      }
      if (chartId) {
        const relation = rels.get(chartId);
        if (relation && files[relation.target]) item.chart = chartData(text(files, relation.target));
      }
      items.push(item);
    });
  }
  return { items, files };
}

/** The bytes of a picture in the package, or null. */
const media = (files, name) => (name && files[name] ? Buffer.from(files[name]) : null);

const escapeAttribute = value => String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]).replace(/\r?\n/g, '&#10;');
function setAttribute(attributes, name, value) {
  const pattern = new RegExp(`(\\s)${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
  // A function, so that "$&" or "$1" in the text of a user is never read as a replacement pattern.
  const replacement = (match, space) => `${space}${name}="${escapeAttribute(value)}"`;
  return pattern.test(attributes) ? attributes.replace(pattern, replacement) : `${attributes.replace(/\s*$/, '')} ${name}="${escapeAttribute(value)}"`;
}
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Remove Word's decorative extension from the children of a docPr, and an extLst left empty.
function withoutDecorative(inner) {
  const pattern = new RegExp(`<(\\w+:)?ext\\b[^>]*uri="${escapeRegExp(DECORATIVE_URI)}"[^>]*>[\\s\\S]*?</(\\w+:)?ext>`, 'g');
  return inner.replace(pattern, '').replace(/<(\w+:)?extLst\b[^>]*>\s*<\/(\w+:)?extLst>/g, '');
}
const DECORATIVE_EXT = `<a:ext xmlns:a="${DRAWING_NS}" uri="${DECORATIVE_URI}"><adec:decorative xmlns:adec="${DECORATIVE_NS}" val="1"/></a:ext>`;

/** The new docPr element: the alternative text in descr, and the decorative mark on or off. */
function docPr(xml, tag, { alt, decorative }) {
  let attributes = setAttribute(tag.attributes, 'descr', decorative ? '' : alt);
  const prefix = tag.name.slice(0, tag.name.length - 'docPr'.length);
  let inner = '';
  if (tag.kind === 'open') {
    const close = xml.indexOf(`</${tag.name}>`, tag.end);
    if (close < 0) throw new DocxError('UNREADABLE_DOCUMENT');
    inner = xml.slice(tag.end, close);
  }
  inner = withoutDecorative(inner);
  if (decorative) {
    const open = inner.match(/<((?:\w+:)?extLst)\b[^>]*>/);
    const close = open ? inner.indexOf(`</${open[1]}>`, open.index) : -1;
    if (close >= 0) inner = `${inner.slice(0, close)}${DECORATIVE_EXT}${inner.slice(close)}`;
    else inner = `${inner}<a:extLst xmlns:a="${DRAWING_NS}">${DECORATIVE_EXT}</a:extLst>`;
  }
  attributes = attributes.replace(/\s*\/$/, '');
  return inner ? `<${prefix}docPr${attributes}>${inner}</${prefix}docPr>` : `<${prefix}docPr${attributes}/>`;
}

/**
 * The document with new alternative texts. `updates`: [{ part, index, alt, decorative }].
 * Throws CHANGED_DOCUMENT when a picture is no longer where it was read.
 */
function write(bytes, updates) {
  const files = unpack(bytes);
  const byPart = new Map();
  for (const update of updates) {
    if (!PART.test(update.part) || !files[update.part]) throw new DocxError('CHANGED_DOCUMENT');
    if (!byPart.has(update.part)) byPart.set(update.part, new Map());
    byPart.get(update.part).set(update.index, update);
  }
  for (const [part, wanted] of byPart) {
    const xml = text(files, part);
    const props = [...tags(xml)].filter(tag => tag.kind !== 'close' && localName(tag.name) === 'docPr');
    let result = '', last = 0;
    for (const [index, tag] of props.entries()) {
      const update = wanted.get(index);
      if (!update) continue;
      const end = tag.kind === 'open' ? xml.indexOf(`</${tag.name}>`, tag.end) + `</${tag.name}>`.length : tag.end;
      result += xml.slice(last, tag.start) + docPr(xml, tag, update);
      last = end;
      wanted.delete(index);
    }
    if (wanted.size) throw new DocxError('CHANGED_DOCUMENT');
    files[part] = strToU8(result + xml.slice(last));
  }
  // Same entries in the same order; pictures are stored without compressing them again.
  const entries = {};
  for (const [name, data] of Object.entries(files)) entries[name] = [data, { level: /\.(png|jpe?g|gif|emf|wmf|tiff?)$/i.test(name) ? 0 : 6 }];
  return Buffer.from(zipSync(entries));
}

module.exports = { read, write, media, chartData, DocxError, DECORATIVE_URI, LIMITS };
