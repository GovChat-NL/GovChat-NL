'use strict';
// Een pakket voor het archief: een ZIP met de bestanden van één gesprek,
// transcriptie of uitwerking, met voor elk informatieobject en elk bestand
// metagegevens volgens MDTO 1.0 (Metagegevens voor duurzaam toegankelijke
// overheidsinformatie, Nationaal Archief). Een medewerker legt het pakket vast
// in het DMS; een e-depot kan de MDTO-bestanden overnemen. Zie docs/archief.md.
//
// GovChat-NL bepaalt de waardering niet: dat doet de organisatie bij het
// vastleggen in het DMS. Daarom staat de waardering op "Nog niet bepaald".

const crypto = require('node:crypto');
const { zipSync, strToU8 } = require('fflate');

const NAMESPACE = 'https://www.nationaalarchief.nl/mdto';
const SCHEMA_LOCATION = `${NAMESPACE} https://www.nationaalarchief.nl/mdto/MDTO-XML1.0.1.xsd`;
const BRON = 'GovChat-NL';

// PRONOM-codes van de bestandsformaten die GovChat-NL in een pakket zet.
const FORMATS = Object.freeze({
  md: { label: 'Markdown', code: 'fmt/1149', mime: 'text/markdown' },
  txt: { label: 'Plain Text File', code: 'x-fmt/111', mime: 'text/plain' },
  json: { label: 'JSON Data Interchange Format', code: 'fmt/817', mime: 'application/json' },
  docx: { label: 'Microsoft Word for Windows', code: 'fmt/412', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
});

function escapeXml(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]);
}

function element(name, content, indent) {
  if (content === undefined || content === null || content === '') return '';
  if (Array.isArray(content)) {
    const inner = content.filter(Boolean).join('');
    return inner ? `${indent}<${name}>\n${inner}${indent}</${name}>\n` : '';
  }
  return `${indent}<${name}>${escapeXml(content)}</${name}>\n`;
}

function verwijzing(name, naam, id, indent) {
  return element(name, [
    element('verwijzingNaam', naam, `${indent}  `),
    id ? identificatie('verwijzingIdentificatie', id, `${indent}  `) : '',
  ], indent);
}

function identificatie(name, { kenmerk, bron }, indent) {
  return element(name, [
    element('identificatieKenmerk', kenmerk, `${indent}  `),
    element('identificatieBron', bron, `${indent}  `),
  ], indent);
}

function begrip(name, { label, code, lijst }, indent) {
  return element(name, [
    element('begripLabel', label, `${indent}  `),
    element('begripCode', code, `${indent}  `),
    verwijzing('begripBegrippenlijst', lijst, null, `${indent}  `),
  ], indent);
}

function document(body) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<MDTO xmlns="${NAMESPACE}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="${SCHEMA_LOCATION}">\n${body}</MDTO>\n`;
}

/** Herkenning van de organisatie: een TOOI-adres, een OIN of een eigen code. */
function archiefvormerBron(id) {
  const text = String(id || '').trim();
  if (/^https?:\/\/identifier\.overheid\.nl\/tooi\//i.test(text)) return 'TOOI';
  if (/^\d{20}$/.test(text)) return 'OIN';
  return 'Organisatie';
}

function isoDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

/**
 * MDTO-metagegevens van het informatieobject (het gesprek of de transcriptie).
 * `item`: { id, naam, omschrijving, soort, aangemaakt, gewijzigd, betrokkene, bestanden: [{ id, naam }] }
 * `settings`: { archiefvormer, archiefvormerId, selectielijst, categorie }
 */
function informatieobjectXml(item, settings = {}) {
  const i = '  ', ii = '    ';
  const begin = isoDate(item.aangemaakt), eind = isoDate(item.gewijzigd || item.aangemaakt);
  const archiefvormer = String(settings.archiefvormer || '').trim() || 'Nog in te vullen door de organisatie';
  const omschrijving = [item.omschrijving, `Geëxporteerd uit ${BRON} op ${new Date(item.geexporteerd || Date.now()).toISOString()}.`].filter(Boolean).join(' ');
  const body = [
    identificatie('identificatie', { kenmerk: item.id, bron: `${BRON} ${item.soort}` }, ii),
    element('naam', item.naam, ii),
    begrip('aggregatieniveau', { label: 'Archiefstuk', lijst: 'Begrippenlijst Aggregatieniveaus MDTO' }, ii),
    element('omschrijving', omschrijving, ii),
    begin ? element('dekkingInTijd', [
      begrip('dekkingInTijdType', { label: 'Looptijd', lijst: 'Begrippenlijst DekkingInTijdType MDTO' }, `${ii}  `),
      element('dekkingInTijdBegindatum', begin, `${ii}  `),
      element('dekkingInTijdEinddatum', eind, `${ii}  `),
    ], ii) : '',
    element('taal', 'nl', ii),
    begrip('waardering', { label: 'Nog niet bepaald', lijst: 'Begrippenlijst Waarderingen MDTO' }, ii),
    settings.selectielijst && settings.categorie
      ? begrip('informatiecategorie', { label: settings.categorie, lijst: settings.selectielijst }, ii) : '',
    ...(item.bestanden || []).map(b => verwijzing('heeftRepresentatie', b.naam, { kenmerk: b.id, bron: BRON }, ii)),
    verwijzing('archiefvormer', archiefvormer, settings.archiefvormerId
      ? { kenmerk: settings.archiefvormerId, bron: archiefvormerBron(settings.archiefvormerId) } : null, ii),
    element('beperkingGebruik', [
      begrip('beperkingGebruikType', { label: 'Nog niet bepaald', lijst: 'Begrippenlijst BeperkingGebruik organisatie' }, `${ii}  `),
      element('beperkingGebruikNadereBeschrijving', 'De openbaarheid en eventuele beperkingen bepaalt de organisatie bij het vastleggen in het DMS. Het pakket kan persoonsgegevens bevatten.', `${ii}  `),
    ], ii),
  ].join('');
  return document(`${i}<informatieobject>\n${body}${i}</informatieobject>\n`);
}

/** MDTO-metagegevens van één bestand in het pakket. */
function bestandXml(file, parent, when = new Date()) {
  const i = '  ', ii = '    ';
  const format = FORMATS[file.ext] || { label: 'Onbekend', code: 'UNKNOWN' };
  const body = [
    identificatie('identificatie', { kenmerk: file.id, bron: BRON }, ii),
    element('naam', file.naam, ii),
    element('omvang', String(file.data.length), ii),
    begrip('bestandsformaat', { label: format.label, code: format.code, lijst: 'PRONOM-register' }, ii),
    element('checksum', [
      begrip('checksumAlgoritme', { label: 'SHA-256', lijst: 'Begrippenlijst ChecksumAlgoritme MDTO' }, `${ii}  `),
      element('checksumWaarde', crypto.createHash('sha256').update(file.data).digest('hex'), `${ii}  `),
      element('checksumDatum', when.toISOString(), `${ii}  `),
    ], ii),
    verwijzing('isRepresentatieVan', parent.naam, { kenmerk: parent.id, bron: `${BRON} ${parent.soort}` }, ii),
  ].join('');
  return document(`${i}<bestand>\n${body}${i}</bestand>\n`);
}

/** Bestandsnaam zonder tekens die Windows of een DMS weigert. */
function safeName(value, fallback = 'export') {
  const text = String(value || '').normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/^\.+/, '');
  return text || fallback;
}

function leesmij(item, names) {
  return [
    `Pakket voor het archief: ${item.naam}`,
    '',
    `Gemaakt met ${BRON} op ${new Date(item.geexporteerd || Date.now()).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam' })}.`,
    '',
    'Wat je hiermee doet',
    '-------------------',
    'GovChat-NL is een werkomgeving en geen archief: gesprekken en uitwerkingen worden na een vaste termijn automatisch verwijderd.',
    'Hoort deze informatie bij een zaak, besluit of dossier, leg het pakket dan vast in het documentmanagementsysteem (DMS) van je organisatie.',
    'De informatiebeheerder bepaalt daar de waardering, de bewaartermijn en de openbaarheid.',
    '',
    'Inhoud',
    '------',
    ...names.map(name => `- ${name}`),
    '- *.mdto.xml: metagegevens volgens MDTO 1.0 van het Nationaal Archief, voor het DMS of het e-depot.',
    '',
    'Controleer de inhoud: antwoorden van AI kunnen fouten bevatten.',
    '',
  ].join('\r\n');
}

/**
 * Bouwt het ZIP-pakket. `files`: [{ naam, ext, data (Buffer|string) }].
 * Geeft { body, filename, type } terug.
 */
function buildArchivePackage(item, files, settings = {}, { now = () => new Date() } = {}) {
  const when = now();
  const base = safeName(item.naam, item.soort || 'export');
  const prepared = files.map((file, index) => {
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data), 'utf8');
    const naam = `${base}${file.suffix || ''}.${file.ext}`;
    return { ...file, naam, data, id: `${item.id}-${index + 1}` };
  });
  const full = { ...item, geexporteerd: when, bestanden: prepared };
  const entries = {};
  const add = (name, data) => { entries[name] = [typeof data === 'string' ? strToU8(data) : new Uint8Array(data), { mtime: when }]; };
  for (const file of prepared) {
    add(file.naam, file.data);
    add(`${file.naam}.mdto.xml`, bestandXml(file, full, when));
  }
  add(`${base}.mdto.xml`, informatieobjectXml(full, settings));
  add('LEESMIJ.txt', leesmij(full, prepared.map(f => f.naam)));
  return {
    body: Buffer.from(zipSync(entries, { level: 6 })),
    filename: `${base} (archief).zip`,
    type: 'application/zip',
  };
}

module.exports = { NAMESPACE, FORMATS, escapeXml, informatieobjectXml, bestandXml, buildArchivePackage, archiefvormerBron, safeName };
