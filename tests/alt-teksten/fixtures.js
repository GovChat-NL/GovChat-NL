'use strict';
// Made-up sample documents for the Alt-teksten tests: a Word document, a tagged
// PDF and a PDF without tags. Everything here is invented; no real document,
// person or organisation is used.
const path = require('node:path');

const admin = path.resolve(__dirname, '../../services/admin-overlay/admin');
const load = name => { try { return require(require.resolve(name, { paths: [admin] })); } catch { return require(name); } };
const { zipSync, strToU8 } = load('fflate');
const sharp = load('sharp');
const { PDFDocument, PDFName, PDFNumber, PDFOperator, PDFString } = load('pdf-lib');

// A small picture with a coloured block, as PNG or JPEG.
async function picture(format = 'png', color = { r: 30, g: 110, b: 180 }, size = 64) {
  const image = sharp({ create: { width: size, height: Math.round(size * 0.75), channels: 3, background: color } });
  return format === 'jpeg' ? image.jpeg().toBuffer() : image.png().toBuffer();
}
// Drawn scenes for the demo and the screenshots: a bridge over a canal, a route map and a logo.
const SCENES = {
  brug: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#bfe3f7"/><circle cx="400" cy="60" r="28" fill="#ffd54a"/><rect y="200" width="480" height="120" fill="#3d8fc4"/><rect y="180" width="480" height="24" fill="#7bb661"/><path d="M40 190 Q240 80 440 190" fill="none" stroke="#e8eef2" stroke-width="14"/><rect x="30" y="182" width="420" height="12" fill="#9aa5ad"/><line x1="120" y1="150" x2="120" y2="188" stroke="#e8eef2" stroke-width="6"/><line x1="240" y1="128" x2="240" y2="188" stroke="#e8eef2" stroke-width="6"/><line x1="360" y1="150" x2="360" y2="188" stroke="#e8eef2" stroke-width="6"/><rect x="200" y="150" width="80" height="6" fill="#d33"/><circle cx="215" cy="176" r="7" fill="none" stroke="#333" stroke-width="3"/><circle cx="240" cy="176" r="7" fill="none" stroke="#333" stroke-width="3"/><path d="M215 176 L228 164 L240 176" stroke="#333" stroke-width="3" fill="none"/></svg>',
  kaart: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#f3efe3"/><path d="M0 170 C120 150 300 200 480 160" stroke="#7fb7e0" stroke-width="26" fill="none"/><path d="M60 60 L180 120 L240 175 L330 230 L420 270" stroke="#d33" stroke-width="7" fill="none" stroke-dasharray="14 8"/><circle cx="60" cy="60" r="12" fill="#1f6b4f"/><rect x="408" y="258" width="26" height="26" fill="#1f6b4f"/><text x="80" y="54" font-family="sans-serif" font-size="18">Dorpsplein</text><text x="330" y="300" font-family="sans-serif" font-size="18">Station</text></svg>',
  logo: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#fff"/><circle cx="50" cy="60" r="34" fill="#1f6b4f"/><path d="M32 70 L50 40 L68 70 Z" fill="#fff"/><text x="96" y="56" font-family="sans-serif" font-size="20" font-weight="700" fill="#1f6b4f">Gemeente</text><text x="96" y="82" font-family="sans-serif" font-size="18" fill="#1f6b4f">Voorbeelddorp</text></svg>',
  lijn: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="24"><rect width="480" height="24" fill="#fff"/><rect y="9" width="480" height="6" fill="#1f6b4f"/></svg>',
};
async function scene(name, format = 'png') {
  const image = sharp(Buffer.from(SCENES[name]));
  return format === 'jpeg' ? image.jpeg({ quality: 85 }).toBuffer() : image.png().toBuffer();
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"';
const paragraph = text => `<w:p><w:pPr><w:pStyle w:val="Standaard"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
function inline(id, { descr, decorative, rel }) {
  const ext = decorative ? '<a:extLst><a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext></a:extLst>' : '';
  const props = ext ? `<wp:docPr id="${id}" name="Afbeelding ${id}"${descr !== undefined ? ` descr="${descr}"` : ''}>${ext}</wp:docPr>` : `<wp:docPr id="${id}" name="Afbeelding ${id}"${descr !== undefined ? ` descr="${descr}"` : ''}/>`;
  return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0"><wp:extent cx="914400" cy="685800"/>${props}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="x.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel}"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}
const chartInline = (id, rel) => `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="5486400" cy="3200400"/><wp:docPr id="${id}" name="Grafiek ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="${rel}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
const CHART = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Fietsers per dag op de Kanaalbrug</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>2025</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>maandag</c:v></c:pt><c:pt idx="1"><c:v>dinsdag</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>1200</c:v></c:pt><c:pt idx="1"><c:v>1350</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`;

/**
 * A Word document with: a photo without alt text, a picture whose alt text is a
 * file name, a decorative line, a chart, and a logo in the header.
 */
async function sampleDocx() {
  const body = [
    paragraph('Nieuwe fietsbrug over het kanaal geopend'),
    paragraph('Wethouder Jansen knipte het lint door bij de nieuwe brug in Voorbeelddorp.'),
    inline(1, { rel: 'rIdFoto' }),
    paragraph('Figuur 1. De opening van de brug.'),
    inline(2, { rel: 'rIdKaart', descr: 'kaart.png' }),
    inline(3, { rel: 'rIdLijn', decorative: true, descr: '' }),
    paragraph('Het aantal fietsers per dag staat hieronder.'),
    chartInline(4, 'rIdGrafiek'),
  ].join('');
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rIdKop"/></w:sectPr></w:body></w:document>`),
    'word/_rels/document.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdFoto" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.jpeg"/><Relationship Id="rIdKaart" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/><Relationship Id="rIdLijn" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image3.png"/><Relationship Id="rIdGrafiek" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/><Relationship Id="rIdKop" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>'),
    'word/header1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${W}>${inline(10, { rel: 'rIdLogo', descr: 'Logo van de gemeente Voorbeelddorp' })}</w:hdr>`),
    'word/_rels/header1.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/></Relationships>'),
    'word/charts/chart1.xml': strToU8(CHART),
    'word/media/image1.jpeg': new Uint8Array(await scene('brug', 'jpeg')),
    'word/media/image2.png': new Uint8Array(await scene('kaart')),
    'word/media/image3.png': new Uint8Array(await scene('lijn')),
    'word/media/logo.png': new Uint8Array(await scene('logo')),
  };
  return Buffer.from(zipSync(files));
}

// Raw RGB pixels drawn as a Flate image XObject, so that the reader has to decode them itself.
async function embedRaw(doc, color) {
  const { data, info } = await sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).raw().toBuffer({ resolveWithObject: true });
  const zlib = require('node:zlib');
  const raw = doc.context.stream(zlib.deflateSync(data), { Type: 'XObject', Subtype: 'Image', Width: info.width, Height: info.height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode' });
  return doc.context.register(raw);
}

/** Two pages, two pictures (a JPEG and raw pixels), and some text. tagged: with a structure tree and Figure elements. */
async function samplePdf({ tagged }) {
  const doc = await PDFDocument.create();
  const jpeg = await doc.embedJpg(await scene('brug', 'jpeg'));
  const rawRef = await embedRaw(doc, { r: 30, g: 110, b: 180 });
  const font = await doc.embedFont('Helvetica');
  const pages = [doc.addPage([595, 842]), doc.addPage([595, 842])];
  const figures = [];
  for (const [index, page] of pages.entries()) {
    page.drawText(index ? 'Bijlage: kaart van de route' : 'Nieuwe fietsbrug geopend', { x: 50, y: 780, size: 18, font });
    const xName = index ? 'Kaart' : 'Foto';
    const node = page.node;
    const resources = node.normalizedEntries().Resources;
    const xobjects = resources.lookup(PDFName.of('XObject')) || doc.context.obj({});
    xobjects.set(PDFName.of(xName), index ? rawRef : jpeg.ref);
    resources.set(PDFName.of('XObject'), xobjects);
    const ops = [];
    if (tagged) ops.push(PDFOperator.of('BDC', [PDFName.of('Figure'), doc.context.obj({ MCID: 0 })]));
    ops.push(PDFOperator.of('q'), PDFOperator.of('cm', [200, 0, 0, 150, 50, 550].map(n => PDFNumber.of(n))), PDFOperator.of('Do', [PDFName.of(xName)]), PDFOperator.of('Q'));
    if (tagged) ops.push(PDFOperator.of('EMC'));
    page.pushOperators(...ops);
    figures.push({ page, mcid: 0 });
  }
  // The same picture drawn a second time counts once.
  pages[1].pushOperators(PDFOperator.of('q'), PDFOperator.of('cm', [20, 0, 0, 15, 400, 100].map(n => PDFNumber.of(n))), PDFOperator.of('Do', [PDFName.of('Kaart')]), PDFOperator.of('Q'));
  if (tagged) {
    const context = doc.context;
    const rootRef = context.nextRef();
    const docRef = context.nextRef();
    const elements = figures.map(({ page }, index) => context.register(context.obj({
      Type: 'StructElem', S: index ? 'Afbeelding' : 'Figure', P: docRef, Pg: page.ref, K: 0,
      ...(index ? {} : { Alt: PDFString.of('foto.jpg') }),
    })));
    context.assign(docRef, context.obj({ Type: 'StructElem', S: 'Document', P: rootRef, K: elements }));
    context.assign(rootRef, context.obj({ Type: 'StructTreeRoot', K: docRef, RoleMap: { Afbeelding: 'Figure' } }));
    doc.catalog.set(PDFName.of('StructTreeRoot'), rootRef);
    doc.catalog.set(PDFName.of('MarkInfo'), context.obj({ Marked: true }));
    doc.catalog.set(PDFName.of('Lang'), PDFString.of('nl-NL'));
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

module.exports = { picture, scene, sampleDocx, samplePdf, load };
