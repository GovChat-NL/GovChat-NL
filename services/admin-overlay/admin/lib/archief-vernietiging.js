'use strict';
// Verantwoording van vernietiging (docs/archief.md). De opruimtaak
// (scripts/govchat-retention-policy.js) schrijft per opruimronde één regel in
// <GOVCHAT_ARCHIEF_DIR>/vernietiging/<jaar>-<maand>.jsonl: wanneer, welke
// termijn, de grensdatum en hoeveel er per soort is verwijderd. Nooit inhoud,
// titels of gebruikers. Dit bestand leest die regels voor het beheerpaneel.
const fs = require('node:fs');
const path = require('node:path');

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])\.jsonl$/;
const PERIOD = /^\d{4}(-(0[1-9]|1[0-2]))?$/;
const SOORTEN = Object.freeze([
  { soort: 'gesprekken', label: 'Gesprekken en berichten' },
  { soort: 'uploads', label: 'Bestanden die gebruikers uploaden' },
  { soort: 'prompts', label: 'Prompts in de promptbibliotheek' },
  { soort: 'afbeeldingen', label: 'Afbeeldingen die GovChat heeft gemaakt' },
]);
const MAX_LINE = 64 * 1024;

function clean(value, max = 300) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max);
}

/** Alleen de velden die we kennen, met de juiste soort waarden. */
function normalize(record) {
  if (!record || typeof record !== 'object' || record.version !== 1) return null;
  const gestart = new Date(record.gestart);
  if (!Number.isFinite(gestart.getTime())) return null;
  const onderdelen = (Array.isArray(record.onderdelen) ? record.onderdelen : []).slice(0, 20).map(part => ({
    soort: clean(part?.soort, 40),
    label: clean(part?.label, 120),
    termijn: clean(part?.termijn, 40),
    grens: clean(part?.grens, 40),
    aantal: Number.isSafeInteger(part?.aantal) && part.aantal >= 0 ? part.aantal : 0,
  }));
  return {
    ronde: clean(record.ronde, 64),
    gestart: gestart.toISOString(),
    afgerond: clean(record.afgerond, 40),
    resultaat: record.resultaat === 'geslaagd' ? 'geslaagd' : 'mislukt',
    fout: record.fout ? clean(record.fout, 300) : '',
    selectielijst: clean(record.selectielijst, 200),
    categorie: clean(record.categorie, 200),
    onderdelen,
    totaal: onderdelen.reduce((sum, part) => sum + part.aantal, 0),
  };
}

function createVernietigingLog({ dir = '' } = {}) {
  const folder = dir ? path.join(dir, 'vernietiging') : '';

  function files() {
    if (!folder) return [];
    try { return fs.readdirSync(folder).filter(name => MONTH.test(name)).sort(); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  function read(name) {
    const records = [];
    let text;
    try { text = fs.readFileSync(path.join(folder, name), { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }); }
    catch (error) { if (error.code === 'ENOENT') return records; throw error; }
    for (const line of text.split('\n')) {
      if (!line.trim() || line.length > MAX_LINE) continue;
      try { const record = normalize(JSON.parse(line)); if (record) records.push(record); } catch { /* een half geschreven regel slaan we over */ }
    }
    return records;
  }
  function inPeriod(period) {
    if (!PERIOD.test(period)) { const error = new Error('Kies een jaar (2027) of een maand (2027-01)'); error.status = 400; throw error; }
    return files().filter(name => name.startsWith(period)).flatMap(read);
  }

  /** Totalen per maand, nieuwste eerst. */
  function months() {
    return files().reverse().map(name => {
      const records = read(name);
      const aantallen = Object.fromEntries(SOORTEN.map(({ soort }) => [soort, 0]));
      for (const record of records) for (const part of record.onderdelen) aantallen[part.soort] = (aantallen[part.soort] || 0) + part.aantal;
      return {
        maand: name.slice(0, 7),
        rondes: records.length,
        mislukt: records.filter(record => record.resultaat !== 'geslaagd').length,
        aantallen,
        totaal: records.reduce((sum, record) => sum + record.totaal, 0),
      };
    });
  }

  /** Rondes in een maand, nieuwste eerst. Standaard alleen rondes waarin iets is verwijderd of die mislukten. */
  function rounds({ maand, alles = false, limit = 200 } = {}) {
    const list = files();
    const name = maand ? `${maand}.jsonl` : list[list.length - 1];
    if (!name || !MONTH.test(name)) return [];
    return read(name).filter(record => alles || record.totaal > 0 || record.resultaat !== 'geslaagd').reverse().slice(0, limit);
  }

  function lastRound() {
    const list = files();
    for (let i = list.length - 1; i >= 0; i--) {
      const records = read(list[i]);
      if (records.length) return records[records.length - 1];
    }
    return null;
  }

  /** Eén regel per soort per ronde, zodat een informatiebeheerder kan filteren en optellen. */
  function csv(period) {
    const quote = value => /[";\n\r]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value);
    // Een tekst die met = + - @ begint, zou een spreadsheet als formule lezen.
    const cell = value => quote(/^[=+\-@]/.test(String(value)) ? `'${value}` : value);
    const header = ['ronde', 'gestart', 'afgerond', 'resultaat', 'soort', 'omschrijving', 'bewaartermijn', 'verwijderd tot en met', 'aantal', 'selectielijst', 'categorie', 'fout'];
    const lines = [header.join(';')];
    for (const record of inPeriod(period)) {
      const parts = record.onderdelen.length ? record.onderdelen : [{ soort: '', label: '', termijn: '', grens: '', aantal: 0 }];
      for (const part of parts) {
        lines.push([record.ronde, record.gestart, record.afgerond, record.resultaat, part.soort, part.label, part.termijn, part.grens, part.aantal, record.selectielijst, record.categorie, record.fout].map(cell).join(';'));
      }
    }
    // BOM, zodat Excel de tekens goed leest.
    return `\ufeff${lines.join('\r\n')}\r\n`;
  }

  function json(period) {
    return { version: 1, periode: period, gemaakt: new Date().toISOString(), rondes: inPeriod(period) };
  }

  return { configured: Boolean(folder), months, rounds, lastRound, csv, json };
}

module.exports = { SOORTEN, PERIOD, normalize, createVernietigingLog };
