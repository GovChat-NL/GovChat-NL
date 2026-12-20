'use strict';
// PDF files for the Alt-teksten app. A tagged PDF has a structure tree with a
// Figure element per picture; its /Alt entry is the alternative text and can be
// filled in. A PDF without tags has no place for it: the app then lists its
// pictures with proposals only. The pictures themselves are read from the image
// XObjects the page content draws inside each figure's marked content.
const zlib = require('node:zlib');
const { PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber, PDFRef, PDFString, PDFHexString, PDFRawStream, decodePDFRawStream } = require('pdf-lib');

const LIMITS = Object.freeze({ nodes: 100000, streamBytes: 64 * 1024 * 1024, pixels: 40 * 1000 * 1000, formDepth: 4, images: 500 });

class PdfError extends Error {
  constructor(code) { super(code); this.code = code; }
}

async function load(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new PdfError('UNREADABLE_DOCUMENT');
  let doc;
  try { doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false }); } catch { throw new PdfError('UNREADABLE_DOCUMENT'); }
  if (doc.isEncrypted) throw new PdfError('ENCRYPTED_DOCUMENT');
  return doc;
}

const name = value => (value instanceof PDFName ? value.decodeText() : '');
const textOf = value => (value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : '');
const number = value => (value instanceof PDFNumber ? value.asNumber() : undefined);
const filters = dict => {
  const filter = dict.lookup(PDFName.of('Filter'));
  if (filter instanceof PDFName) return [name(filter)];
  if (filter instanceof PDFArray) return filter.asArray().map(item => name(dict.context.lookup(item)));
  return [];
};
const parms = (dict, index) => {
  const value = dict.lookup(PDFName.of('DecodeParms'));
  const item = value instanceof PDFArray ? dict.context.lookup(value.get(index)) : value;
  return item instanceof PDFDict ? item : null;
};

function inflate(data) {
  try { return zlib.inflateSync(data, { maxOutputLength: LIMITS.streamBytes, finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch (error) {
    if (error.code === 'ERR_BUFFER_TOO_LARGE') throw new PdfError('DOCUMENT_TOO_LARGE');
    throw new PdfError('UNREADABLE_DOCUMENT');
  }
}
// The PNG predictors (10 to 15) that Flate streams of pictures often use.
function unpredict(data, decodeParms) {
  const predictor = number(decodeParms?.lookup(PDFName.of('Predictor'))) || 1;
  if (predictor < 10) return data;
  const colors = number(decodeParms.lookup(PDFName.of('Colors'))) || 1;
  const bits = number(decodeParms.lookup(PDFName.of('BitsPerComponent'))) || 8;
  const columns = number(decodeParms.lookup(PDFName.of('Columns'))) || 1;
  const bpp = Math.max(1, Math.ceil(colors * bits / 8)), row = Math.ceil(colors * bits * columns / 8);
  const rows = Math.floor(data.length / (row + 1));
  const out = Buffer.alloc(rows * row);
  for (let y = 0; y < rows; y++) {
    const type = data[y * (row + 1)], source = y * (row + 1) + 1, target = y * row;
    for (let x = 0; x < row; x++) {
      const raw = data[source + x], left = x >= bpp ? out[target + x - bpp] : 0, up = y ? out[target - row + x] : 0, corner = y && x >= bpp ? out[target - row + x - bpp] : 0;
      let value = raw;
      if (type === 1) value = raw + left;
      else if (type === 2) value = raw + up;
      else if (type === 3) value = raw + ((left + up) >> 1);
      else if (type === 4) { const p = left + up - corner, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - corner); value = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : corner); }
      out[target + x] = value & 0xff;
    }
  }
  return out;
}
/** The decoded bytes of a stream, up to `stop` (a filter that is left in place, such as DCTDecode). */
function decode(stream, stop = []) {
  const chain = filters(stream.dict);
  const until = chain.findIndex(filter => stop.includes(filter));
  const apply = until < 0 ? chain : chain.slice(0, until);
  let data = Buffer.from(stream.contents);
  if (apply.every(filter => filter === 'FlateDecode')) {
    apply.forEach((filter, index) => { data = unpredict(inflate(data), parms(stream.dict, index)); });
    return data;
  }
  if (until >= 0) return null;
  try { return Buffer.from(decodePDFRawStream(stream).decode()); } catch { return null; }
}

// ---- Content streams -----------------------------------------------------------
const WHITE = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set('()<>[]{}/%'.split('').map(c => c.charCodeAt(0)));
/** Calls `visit(operator, operands)` for every operator; operands are simple tokens. */
function scan(data, visit) {
  let i = 0, operands = [], dict = 0;
  const n = data.length;
  while (i < n) {
    const c = data[i];
    if (WHITE.has(c)) { i++; continue; }
    if (c === 0x25) { while (i < n && data[i] !== 10 && data[i] !== 13) i++; continue; }
    if (c === 0x28) { // literal string
      let depth = 1; i++;
      while (i < n && depth) { if (data[i] === 0x5c) i += 2; else { if (data[i] === 0x28) depth++; else if (data[i] === 0x29) depth--; i++; } }
      operands.push({ string: true }); continue;
    }
    if (c === 0x3c && data[i + 1] === 0x3c) { dict++; operands.push({ open: '<<' }); i += 2; continue; }
    if (c === 0x3e && data[i + 1] === 0x3e) { dict = Math.max(0, dict - 1); operands.push({ close: '>>' }); i += 2; continue; }
    if (c === 0x3c) { while (i < n && data[i] !== 0x3e) i++; i++; operands.push({ string: true }); continue; }
    if (c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d) { i++; operands.push({ bracket: true }); continue; }
    if (c === 0x2f) {
      let j = i + 1; while (j < n && !WHITE.has(data[j]) && !DELIM.has(data[j])) j++;
      operands.push({ name: data.toString('latin1', i + 1, j).replace(/#([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))) }); i = j; continue;
    }
    let j = i; while (j < n && !WHITE.has(data[j]) && !DELIM.has(data[j])) j++;
    if (j === i) { i++; continue; }
    const word = data.toString('latin1', i, j); i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { operands.push({ number: Number(word) }); continue; }
    if (word === 'true' || word === 'false' || word === 'null') { operands.push({ value: word }); continue; }
    if (word === 'BI') { // inline image: skip its data up to EI
      const id = data.indexOf('ID', i, 'latin1');
      if (id < 0) return;
      let k = id + 3;
      for (;;) { k = data.indexOf('EI', k, 'latin1'); if (k < 0) return; if (WHITE.has(data[k - 1]) && (k + 2 >= n || WHITE.has(data[k + 2]))) break; k += 2; }
      visit('BI', []); i = k + 2; operands = []; continue;
    }
    if (dict) { operands.push({ value: word }); continue; }
    visit(word, operands); operands = [];
  }
}
// The MCID of a BDC operator: an inline dictionary, or a named one in the Properties resource.
function mcidOf(operands, resources) {
  const tokens = operands.slice(1);
  if (tokens[0]?.open) {
    const at = tokens.findIndex(token => token.name === 'MCID');
    return at >= 0 && typeof tokens[at + 1]?.number === 'number' ? tokens[at + 1].number : undefined;
  }
  const props = tokens[0]?.name && resources?.lookup(PDFName.of('Properties'));
  const dict = props instanceof PDFDict ? props.lookup(PDFName.of(tokens[0].name)) : null;
  return dict instanceof PDFDict ? number(dict.lookup(PDFName.of('MCID'))) : undefined;
}
/**
 * The image XObjects a content stream draws, each with the MCID it is marked with
 * (or undefined) and whether it is inside an artifact. Form XObjects are followed.
 */
function drawnImages(context, data, resources, inherited = { mcid: undefined, artifact: false }, depth = 0, seen = new Set()) {
  const found = [];
  const stack = [];
  const current = () => stack.findLast(entry => entry.mcid !== undefined)?.mcid ?? inherited.mcid;
  const artifact = () => inherited.artifact || stack.some(entry => entry.artifact);
  scan(data, (operator, operands) => {
    if (operator === 'BMC') stack.push({ artifact: operands[0]?.name === 'Artifact' });
    else if (operator === 'BDC') stack.push({ artifact: operands[0]?.name === 'Artifact', mcid: mcidOf(operands, resources) });
    else if (operator === 'EMC') stack.pop();
    else if (operator === 'Do' && operands.at(-1)?.name) {
      const xobjects = resources?.lookup(PDFName.of('XObject'));
      const ref = xobjects instanceof PDFDict ? xobjects.get(PDFName.of(operands.at(-1).name)) : null;
      const object = ref && context.lookup(ref);
      if (!(object instanceof PDFRawStream)) return;
      const subtype = name(object.dict.lookup(PDFName.of('Subtype')));
      const key = ref instanceof PDFRef ? ref.toString() : `inline-${found.length}`;
      if (subtype === 'Image') found.push({ key, stream: object, mcid: current(), artifact: artifact() });
      else if (subtype === 'Form' && depth < LIMITS.formDepth && !seen.has(key)) {
        const inner = decode(object);
        const formResources = object.dict.lookup(PDFName.of('Resources'));
        if (inner) found.push(...drawnImages(context, inner, formResources instanceof PDFDict ? formResources : resources, { mcid: current(), artifact: artifact() }, depth + 1, new Set([...seen, key])));
      }
    }
  });
  return found;
}
function pageContent(page) {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map(item => page.doc.context.lookup(item)) : [contents];
  const parts = [];
  for (const stream of streams) if (stream instanceof PDFRawStream) { const data = decode(stream); if (data) parts.push(data); }
  return Buffer.concat(parts.flatMap(part => [part, Buffer.from('\n')]));
}

// ---- Pictures --------------------------------------------------------------------
/** A picture the service can show: { format: 'jpeg', data } or { format: 'raw', data, width, height, channels }, or null. */
function picture(stream) {
  const dict = stream.dict, context = dict.context;
  if (dict.lookup(PDFName.of('ImageMask'))?.toString() === 'true') return null;
  const width = number(dict.lookup(PDFName.of('Width'))), height = number(dict.lookup(PDFName.of('Height')));
  if (!width || !height || width * height > LIMITS.pixels) return null;
  const chain = filters(dict);
  if (chain.includes('DCTDecode')) {
    const data = decode(stream, ['DCTDecode']);
    return data ? { format: 'jpeg', data, width, height } : null;
  }
  if (chain.some(filter => ['JPXDecode', 'JBIG2Decode', 'CCITTFaxDecode'].includes(filter))) return null;
  const bits = number(dict.lookup(PDFName.of('BitsPerComponent'))) || 8;
  let space = dict.lookup(PDFName.of('ColorSpace'));
  let palette = null, components = 0;
  const resolve = value => {
    const item = context.lookup(value);
    if (item instanceof PDFName) return { components: { DeviceGray: 1, CalGray: 1, DeviceRGB: 3, CalRGB: 3, DeviceCMYK: 4 }[name(item)] || 0, cmyk: name(item) === 'DeviceCMYK' };
    if (item instanceof PDFArray) {
      const kind = name(context.lookup(item.get(0)));
      if (kind === 'ICCBased') { const icc = context.lookup(item.get(1)); const n = icc instanceof PDFRawStream ? number(icc.dict.lookup(PDFName.of('N'))) : 0; return { components: n || 0, cmyk: n === 4 }; }
      if (kind === 'CalRGB' || kind === 'Lab') return { components: 3 };
      if (kind === 'CalGray') return { components: 1 };
    }
    return { components: 0 };
  };
  let base = resolve(space);
  const array = context.lookup(space);
  if (array instanceof PDFArray && name(context.lookup(array.get(0))) === 'Indexed') {
    base = resolve(array.get(1));
    const lookup = context.lookup(array.get(3));
    palette = lookup instanceof PDFRawStream ? decode(lookup) : lookup instanceof PDFString || lookup instanceof PDFHexString ? Buffer.from(lookup.asBytes()) : null;
    if (!palette || !base.components) return null;
    components = 1;
  } else components = base.components;
  if (!components || ![1, 2, 4, 8].includes(bits)) return null;
  const data = decode(stream);
  if (!data) return null;
  const rowBytes = Math.ceil(width * components * bits / 8);
  if (data.length < rowBytes * height) return null;
  const channels = palette ? (base.cmyk ? 3 : base.components) : base.cmyk ? 3 : components;
  const out = Buffer.alloc(width * height * channels);
  const sample = (row, index) => {
    if (bits === 8) return data[row * rowBytes + index];
    const bit = index * bits, byte = data[row * rowBytes + (bit >> 3)];
    return (byte >> (8 - bits - (bit & 7))) & ((1 << bits) - 1);
  };
  const scale = palette ? 1 : 255 / ((1 << bits) - 1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * channels;
      let values = [];
      if (palette) { const index = sample(y, x); values = [...palette.subarray(index * base.components, index * base.components + base.components)]; }
      else for (let c = 0; c < components; c++) values.push(Math.round(sample(y, x * components + c) * scale));
      if (base.cmyk) { const [c, m, ye, k] = values; values = [255 - Math.min(255, c + k), 255 - Math.min(255, m + k), 255 - Math.min(255, ye + k)]; }
      for (let c = 0; c < channels; c++) out[target + c] = values[c] ?? 0;
    }
  }
  return { format: 'raw', data: out, width, height, channels };
}

// ---- Structure tree --------------------------------------------------------------
function isTagged(doc) {
  const catalog = doc.catalog;
  const mark = catalog.lookup(PDFName.of('MarkInfo'));
  const marked = mark instanceof PDFDict && String(mark.lookup(PDFName.of('Marked'))) === 'true';
  return marked && catalog.lookup(PDFName.of('StructTreeRoot')) instanceof PDFDict;
}
/** The Figure elements in reading order: { dict, page (index or -1), mcids }. */
function figures(doc) {
  const context = doc.context;
  const root = doc.catalog.lookup(PDFName.of('StructTreeRoot'));
  if (!(root instanceof PDFDict)) return [];
  const roles = root.lookup(PDFName.of('RoleMap'));
  const role = value => {
    let current = value;
    for (let step = 0; step < 10 && roles instanceof PDFDict; step++) { const mapped = roles.lookup(PDFName.of(current)); if (!(mapped instanceof PDFName)) break; current = name(mapped); }
    return current;
  };
  const pages = new Map(doc.getPages().map((page, index) => [page.ref.toString(), index]));
  const pageOf = value => (value instanceof PDFRef && pages.has(value.toString()) ? pages.get(value.toString()) : undefined);
  const found = [], seen = new Set();
  let nodes = 0;
  const collect = (kids, page, target) => {
    const list = kids instanceof PDFArray ? kids.asArray() : kids === undefined ? [] : [kids];
    for (const kid of list) {
      if (++nodes > LIMITS.nodes) throw new PdfError('DOCUMENT_TOO_LARGE');
      const item = context.lookup(kid);
      if (item instanceof PDFNumber) { if (target) target.push({ page, mcid: item.asNumber() }); continue; }
      if (!(item instanceof PDFDict)) continue;
      const type = name(item.lookup(PDFName.of('Type')));
      if (type === 'MCR') { if (target) target.push({ page: pageOf(item.get(PDFName.of('Pg'))) ?? page, mcid: number(item.lookup(PDFName.of('MCID'))) }); continue; }
      if (type === 'OBJR') continue;
      walk(kid, item, page, target);
    }
  };
  const walk = (ref, dict, inheritedPage, target) => {
    const key = ref instanceof PDFRef ? ref.toString() : null;
    if (key) { if (seen.has(key)) return; seen.add(key); }
    const page = pageOf(dict.get(PDFName.of('Pg'))) ?? inheritedPage;
    const kind = role(name(dict.lookup(PDFName.of('S'))));
    if (kind === 'Figure' && !target) {
      const marks = [];
      found.push({ dict, page, marks });
      collect(dict.get(PDFName.of('K')), page, marks);
      return;
    }
    collect(dict.get(PDFName.of('K')), page, target);
  };
  collect(root.get(PDFName.of('K')), undefined, null);
  return found;
}

/**
 * What the app needs from a PDF: whether it is tagged, the page count and the
 * pictures. Tagged: one item per Figure, with its /Alt. Untagged: one item per
 * picture that is drawn (each image only once).
 */
async function readPdf(bytes, { maxPages = 500, maxImages = LIMITS.images } = {}) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  if (pages.length > maxPages) throw new PdfError('TOO_MANY_PAGES');
  const tagged = isTagged(doc);
  const lang = textOf(doc.catalog.lookup(PDFName.of('Lang')));
  const drawn = new Map();
  const drawnOn = index => {
    if (!drawn.has(index)) {
      const page = pages[index];
      const resources = page.node.Resources();
      drawn.set(index, drawnImages(doc.context, pageContent(page), resources));
    }
    return drawn.get(index);
  };
  const largest = list => list.map(entry => ({ entry, size: (number(entry.stream.dict.lookup(PDFName.of('Width'))) || 0) * (number(entry.stream.dict.lookup(PDFName.of('Height'))) || 0) })).sort((a, b) => b.size - a.size)[0]?.entry;
  const items = [];
  if (tagged) {
    for (const [index, figure] of figures(doc).entries()) {
      if (items.length >= maxImages) throw new PdfError('TOO_MANY_IMAGES');
      const images = [];
      for (const mark of figure.marks) if (mark.page !== undefined && mark.mcid !== undefined) images.push(...drawnOn(mark.page).filter(entry => entry.mcid === mark.mcid));
      const best = largest(images);
      const alt = figure.dict.lookup(PDFName.of('Alt'));
      items.push({ index, page: figure.page ?? figure.marks.find(mark => mark.page !== undefined)?.page ?? -1, alt: textOf(alt), hasAlt: alt !== undefined, image: best ? picture(best.stream) : null });
    }
  } else {
    const seen = new Set();
    for (let index = 0; index < pages.length; index++) {
      for (const entry of drawnOn(index)) {
        if (seen.has(entry.key) || entry.artifact) continue;
        seen.add(entry.key);
        const width = number(entry.stream.dict.lookup(PDFName.of('Width'))) || 0, height = number(entry.stream.dict.lookup(PDFName.of('Height'))) || 0;
        // Spacers and lines of a pixel or two are no pictures.
        if (width < 16 && height < 16) continue;
        if (items.length >= maxImages) throw new PdfError('TOO_MANY_IMAGES');
        items.push({ index: items.length, page: index, alt: '', hasAlt: false, image: picture(entry.stream) });
      }
    }
  }
  return { tagged, pageCount: pages.length, lang, items };
}

/** A tagged PDF with new alternative texts: updates are [{ index, alt }]. */
async function writePdf(bytes, updates) {
  const doc = await load(bytes);
  if (!isTagged(doc)) throw new PdfError('NOT_TAGGED');
  const list = figures(doc);
  for (const update of updates) {
    const figure = list[update.index];
    if (!figure) throw new PdfError('CHANGED_DOCUMENT');
    figure.dict.set(PDFName.of('Alt'), PDFHexString.fromText(String(update.alt)));
  }
  return Buffer.from(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
}

// A damaged file can break pdf-lib in many places; the user only ever sees our own code.
const guarded = fn => async (...args) => {
  try { return await fn(...args); } catch (error) { throw error instanceof PdfError ? error : new PdfError('UNREADABLE_DOCUMENT'); }
};
const read = guarded(readPdf);
const write = guarded(writePdf);

module.exports = { read, write, isTagged, picture, scan, PdfError, LIMITS };
