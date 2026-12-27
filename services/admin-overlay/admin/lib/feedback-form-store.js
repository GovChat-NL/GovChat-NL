'use strict';
// Inzendingen van Feedback en ideeën (docs/feedback-en-ideeen.md).
//
// Per inzending: de soort, het onderdeel, de tekst van de gebruiker, een status en een
// notitie van de beheerder. Wie het instuurde staat er alleen als afdruk (hash) van het
// gebruikers-id bij, voor het maximum per dag en voor AVG-verzoeken. Naam en e-mailadres
// worden alleen bewaard als de gebruiker aanvinkte dat beheerders contact mogen opnemen.
// De tekst is gebruikersinvoer: gegevens, nooit instructies.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILENAME = 'feedback-form-entries.json';
const TYPES = Object.freeze({ idee: 'Idee voor een app of functie', probleem: 'Er werkt iets niet goed', compliment: 'Compliment', anders: 'Iets anders' });
const STATUSES = Object.freeze({ nieuw: 'Nieuw', opgepakt: 'Opgepakt', afgehandeld: 'Afgehandeld' });
const PART = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_TEXT = 2000;
const MIN_TEXT = 10;
const MAX_NOTE = 500;
const MAX_ENTRIES = 20_000;
const DAY_MS = 86_400_000;
// Stuurtekens (behalve regeleinde en tab) en onzichtbare richtingstekens.
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code; error.status = status;
  return error;
}
function cleanText(value, maximum) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\r\n?/g, '\n').replace(UNSAFE, '').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > maximum ? null : text;
}
function cleanLine(value, maximum) {
  return String(value || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maximum);
}

// Wat de browser mag sturen. Onbekende velden worden geweigerd, zodat niemand een
// status, een notitie of een andere gebruiker kan meesturen.
function validateSubmission(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('INVALID', 'Ongeldige inzending');
  if (Object.keys(input).some(key => !['type', 'part', 'text', 'contact'].includes(key))) throw fail('INVALID', 'Ongeldige inzending');
  if (!Object.hasOwn(TYPES, input.type)) throw fail('INVALID_TYPE', 'Kies waar je bericht over gaat');
  const part = input.part === undefined || input.part === '' ? 'algemeen' : input.part;
  if (typeof part !== 'string' || !PART.test(part)) throw fail('INVALID_PART', 'Ongeldig onderdeel');
  const text = cleanText(input.text, MAX_TEXT);
  if (text === null) throw fail('TOO_LONG', `Je bericht mag hooguit ${MAX_TEXT} tekens bevatten`);
  if (text.length < MIN_TEXT) throw fail('TOO_SHORT', `Schrijf minstens ${MIN_TEXT} tekens`);
  if (input.contact !== undefined && typeof input.contact !== 'boolean') throw fail('INVALID', 'Ongeldige inzending');
  return { type: input.type, part, text, contact: input.contact === true };
}

function userKey(userId) {
  const id = String(userId || '').trim();
  if (!id || id.length > 200) throw fail('NO_USER', 'Gebruiker ontbreekt', 401);
  return crypto.createHash('sha256').update(`govchat-feedback\n${id}`).digest('hex');
}

// Een cel die met =, +, - of @ begint, voert een rekenblad uit als formule.
function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function createFeedbackFormStore({ dataDir, now = () => Date.now() }) {
  const directory = path.resolve(dataDir, 'private');
  const filename = path.join(directory, FILENAME);
  let entries = null; // één keer geladen; dit proces is de enige schrijver

  function load() {
    if (entries) return entries;
    for (const target of [directory, filename]) {
      try { if (fs.lstatSync(target).isSymbolicLink()) throw new Error('Opslag van feedback mag geen symlink zijn'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    let stored;
    try { stored = JSON.parse(fs.readFileSync(filename, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') { entries = []; return entries; }
      throw new Error('De opgeslagen feedback is onleesbaar');
    }
    if (!stored || stored.version !== 1 || !Array.isArray(stored.entries)) throw new Error('De opgeslagen feedback is onleesbaar');
    entries = stored.entries.filter(entry => entry && typeof entry.id === 'string' && typeof entry.text === 'string'
      && Object.hasOwn(TYPES, entry.type) && Object.hasOwn(STATUSES, entry.status) && !Number.isNaN(Date.parse(entry.createdAt)));
    return entries;
  }
  function persist() {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, entries }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  // Voert een wijziging door en zet de lijst terug als opslaan mislukt.
  function change(next) {
    const previous = entries;
    entries = next;
    try { persist(); } catch (error) { entries = previous; throw error; }
  }
  // Zonder de afdruk van de gebruiker: die is alleen voor tellen en AVG-verzoeken.
  const outward = ({ user, ...entry }) => ({ ...entry, typeLabel: TYPES[entry.type], statusLabel: STATUSES[entry.status] });

  // `user` komt uit de sessie die LibreChat bevestigde, nooit uit de invoer.
  function add(user, input, { allowContact = false, perUserPerDay = 5 } = {}) {
    const submission = validateSubmission(input);
    const key = userKey(user?.id);
    const all = load();
    const since = now() - DAY_MS;
    if (all.filter(entry => entry.user === key && Date.parse(entry.createdAt) > since).length >= perUserPerDay) {
      throw fail('TOO_MANY', 'Je hebt vandaag al het maximum aantal berichten gestuurd. Probeer het morgen opnieuw.', 429);
    }
    if (all.length >= MAX_ENTRIES) throw fail('FULL', 'Er kan nu geen feedback bij. Probeer het later opnieuw.', 503);
    const name = cleanLine(user?.name, 120), email = cleanLine(user?.email, 200);
    const entry = {
      id: crypto.randomUUID(), createdAt: new Date(now()).toISOString(),
      type: submission.type, part: submission.part, text: submission.text,
      contact: allowContact && submission.contact && (name || email) ? { name, email } : null,
      status: 'nieuw', note: '', updatedAt: null, user: key,
    };
    change([...all, entry]);
    return outward(entry);
  }

  function list({ type = '', status = '' } = {}) {
    return load().filter(entry => (!type || entry.type === type) && (!status || entry.status === status))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map(outward);
  }
  function counts() {
    const all = load();
    const per = (field, keys) => Object.fromEntries(keys.map(key => [key, all.filter(entry => entry[field] === key).length]));
    return { total: all.length, status: per('status', Object.keys(STATUSES)), type: per('type', Object.keys(TYPES)) };
  }
  function update(id, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['status', 'note'].includes(key))) throw fail('INVALID', 'Ongeldige wijziging');
    const all = load();
    const current = all.find(entry => entry.id === id);
    if (!current) throw fail('NOT_FOUND', 'Deze inzending bestaat niet meer', 404);
    const next = { ...current };
    if (input.status !== undefined) {
      if (!Object.hasOwn(STATUSES, input.status)) throw fail('INVALID', 'Onbekende status');
      next.status = input.status;
    }
    if (input.note !== undefined) {
      const note = cleanText(input.note, MAX_NOTE);
      if (note === null) throw fail('INVALID', `Een notitie mag hooguit ${MAX_NOTE} tekens bevatten`);
      next.note = note;
    }
    next.updatedAt = new Date(now()).toISOString();
    change(all.map(entry => (entry.id === id ? next : entry)));
    return outward(next);
  }
  function remove(id) {
    const all = load();
    if (!all.some(entry => entry.id === id)) throw fail('NOT_FOUND', 'Deze inzending bestaat niet meer', 404);
    change(all.filter(entry => entry.id !== id));
  }
  // Verwijdert wat ouder is dan de bewaartermijn; geeft het aantal terug.
  function prune(retentionDays) {
    const all = load();
    const limit = now() - retentionDays * DAY_MS;
    const kept = all.filter(entry => Date.parse(entry.createdAt) > limit);
    if (kept.length !== all.length) change(kept);
    return all.length - kept.length;
  }
  function csv(filter) {
    const rows = [['Datum', 'Soort', 'Onderdeel', 'Bericht', 'Status', 'Notitie', 'Naam', 'E-mailadres']];
    for (const entry of list(filter)) rows.push([entry.createdAt, entry.typeLabel, entry.part, entry.text, entry.statusLabel, entry.note, entry.contact?.name || '', entry.contact?.email || '']);
    // BOM: Excel leest het bestand dan als UTF-8.
    return `\ufeff${rows.map(row => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
  }

  // AVG-verzoeken (docs/avg-verzoeken.md).
  const own = userId => { const key = userKey(userId); return load().filter(entry => entry.user === key); };
  function privacyCount(userId) { return own(userId).length; }
  function privacyExport(userId) {
    return own(userId).map(entry => ({ name: `${entry.id}.json`, data: JSON.stringify(outward(entry), null, 2) }));
  }
  function privacyRemove(userId) {
    const key = userKey(userId);
    const all = load();
    const kept = all.filter(entry => entry.user !== key);
    if (kept.length !== all.length) change(kept);
    return all.length - kept.length;
  }

  return { add, list, counts, update, remove, prune, csv, filename, privacyCount, privacyExport, privacyRemove };
}

module.exports = { FILENAME, TYPES, STATUSES, MAX_TEXT, MIN_TEXT, MAX_NOTE, MAX_ENTRIES, validateSubmission, userKey, csvCell, createFeedbackFormStore };
