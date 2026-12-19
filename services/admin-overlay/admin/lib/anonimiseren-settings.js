'use strict';
// Settings of the Anonimiseren app. Precedence per setting, like the
// orchestrator name: value saved in the admin panel → environment variable →
// default. Addresses and keys (detection service, LiteLLM) are deployment
// values and are read from the environment only; they are never stored or
// shown here.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { KINDS, LOCAL_KINDS } = require('./anonimiseren-core');

const FILENAME = 'anonimiseren-settings.json';
const MODES = ['hybride', 'beeld'];
const STYLES = ['zwart', 'wit'];
const integer = (min, max) => value => {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`moet een geheel getal van ${min} tot ${max} zijn`);
  return n;
};
function kinds(value) {
  const list = typeof value === 'string' ? value.split(',').map(item => item.trim()).filter(Boolean) : value;
  if (!Array.isArray(list) || !list.length || list.some(item => !LOCAL_KINDS.includes(item))) throw new Error(`moet minstens één van deze soorten bevatten: ${LOCAL_KINDS.join(', ')}`);
  return LOCAL_KINDS.filter(item => list.includes(item));
}
function terms(value) {
  let list = value;
  if (typeof value === 'string') { try { list = JSON.parse(value); } catch { throw new Error('moet een JSON-lijst zijn, bijvoorbeeld ["Provinciale Staten"]'); } }
  if (!Array.isArray(list) || list.length > 500 || list.some(term => typeof term !== 'string' || term.trim().length < 2 || term.length > 120 || /[\x00-\x1f]/.test(term))) throw new Error('mag maximaal 500 namen of woorden van 2 tot 120 tekens bevatten');
  return [...new Set(list.map(term => term.trim()))];
}
function boolean(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error('moet true of false zijn');
}
function modelName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(value.trim())) throw new Error('moet een modelnaam uit LiteLLM zijn (letters, cijfers, punt, streepje)');
  return value.trim();
}
function ocrLanguages(value) {
  if (typeof value !== 'string' || !/^[a-z]{3}(?:_[a-z]+)?(?:\+[a-z]{3}(?:_[a-z]+)?){0,5}$/.test(value.trim())) throw new Error('moet taalcodes van drie letters zijn met een plus ertussen, bijvoorbeeld nld+eng');
  return value.trim();
}
const choice = options => value => { if (!options.includes(value)) throw new Error(`moet een van deze waarden zijn: ${options.join(', ')}`); return value; };

// One row per setting. `group`, `label` and `hint` are used by the admin page.
const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'ANONIMISEREN_ENABLED', fallback: false, parse: boolean, type: 'boolean', group: 'Algemeen', label: 'Anonimiseren is beschikbaar voor gebruikers', hint: 'Zet dit pas aan als de detectieservice draait (zie de status bovenaan).' },
  { key: 'orchestratorHint', env: 'ANONIMISEREN_ORCHESTRATOR_HINT', fallback: true, parse: boolean, type: 'boolean', group: 'Algemeen', label: 'Laat de orkestrator in de chat naar deze app verwijzen', hint: 'Vraagt iemand in de chat om een document te lakken of te anonimiseren, dan verwijst de orkestrator met een link naar deze app. Werkt alleen als de app aan staat. De orkestrator lakt zelf nooit iets.' },
  { key: 'chatMaskEnabled', env: 'ANONIMISEREN_CHAT_MASK_ENABLED', fallback: false, parse: boolean, type: 'boolean', group: 'Persoonsgegevens verbergen in de chat', label: 'Bied in de chat de schakelaar “Persoonsgegevens verbergen” aan', hint: 'De browser vervangt namen, adressen en nummers door placeholders zoals [PERSOON_1] voordat een bericht naar het taalmodel gaat, en zet de echte waarden terug in wat de gebruiker ziet. Werkt los van de app hierboven, maar gebruikt dezelfde herkenning en dezelfde lijsten hieronder. Zonder bereikbare detectieservice verbergt de browser alleen e-mailadressen, nummers en postcodes, geen namen.' },
  { key: 'chatMaskAlwaysOn', env: 'ANONIMISEREN_CHAT_MASK_ALWAYS_ON', fallback: false, parse: boolean, type: 'boolean', group: 'Persoonsgegevens verbergen in de chat', label: 'Altijd aan: gebruikers kunnen de schakelaar niet uitzetten', hint: 'Uit: de gebruiker kiest zelf per browser (met de standaardstand hieronder). Aan: elk bericht in de chat gaat met placeholders naar het taalmodel en de schakelaar staat vast aan. Welke gegevens worden verborgen en welke namen leesbaar blijven, stel je in onder Voorstellen.' },
  { key: 'chatMaskDefaultOn', env: 'ANONIMISEREN_CHAT_MASK_DEFAULT_ON', fallback: true, parse: boolean, type: 'boolean', group: 'Persoonsgegevens verbergen in de chat', label: 'De schakelaar staat bij gebruikers standaard aan', hint: 'Een gebruiker kan hem zelf uitzetten; de browser onthoudt die keuze. Geldt niet als de schakelaar altijd aan staat.' },
  { key: 'detectKinds', env: 'ANONIMISEREN_DETECT_KINDS', fallback: [...LOCAL_KINDS], parse: kinds, type: 'choices', group: 'Voorstellen', label: 'Gegevens waarvoor de app voorstellen doet', hint: 'De gebruiker beoordeelt elk voorstel en kan altijd zelf passages toevoegen.' },
  { key: 'keepTerms', env: 'ANONIMISEREN_KEEP_TERMS', fallback: [], parse: terms, type: 'terms', group: 'Voorstellen', label: 'Namen en woorden die standaard leesbaar blijven', hint: 'Bijvoorbeeld namen van bestuurders en van medewerkers die uit hoofde van hun functie in de openbaarheid treden. Een voorstel met zo’n naam staat klaar als “niet lakken”; de gebruiker kan dat per document wijzigen.' },
  { key: 'ocrEnabled', env: 'ANONIMISEREN_OCR_ENABLED', fallback: true, parse: boolean, type: 'boolean', group: 'Scans en afbeeldingen', label: 'Lees gescande pagina’s en tekst in afbeeldingen (tekstherkenning)', hint: 'De tekstherkenning (OCR) draait in de detectieservice; er gaat niets naar buiten. Een scan van 50 pagina’s kost enkele minuten. Uit: op scans doet de app geen voorstellen.' },
  { key: 'ocrLanguages', env: 'ANONIMISEREN_OCR_LANGUAGES', fallback: 'nld+eng', parse: ocrLanguages, type: 'text', group: 'Scans en afbeeldingen', label: 'Talen voor tekstherkenning', hint: 'Taalcodes van Tesseract met een plus ertussen, bijvoorbeeld nld+eng of nld+eng+deu. Een taal die niet in de detectieservice is geïnstalleerd, wordt overgeslagen.' },
  { key: 'officeEnabled', env: 'ANONIMISEREN_OFFICE_ENABLED', fallback: true, parse: boolean, type: 'boolean', group: 'Word-documenten', label: 'Sta Word-documenten toe (docx, doc, odt, rtf)', hint: 'De detectieservice zet het document met LibreOffice om naar PDF; er gaat niets naar buiten. Opmerkingen komen in de kantlijn en bijgehouden wijzigingen blijven zichtbaar, zodat de gebruiker ze beoordeelt. Uit: gebruikers slaan een Word-document eerst zelf op als PDF.' },
  { key: 'llmEnabled', env: 'ANONIMISEREN_LLM_ENABLED', fallback: false, parse: boolean, type: 'boolean', group: 'Extra controle door het taalmodel', label: 'Laat het taalmodel meelezen', hint: 'Uit: alle detectie gebeurt in de eigen detectieservice en er gaat geen documenttekst naar een taalmodel. Aan: de tekst gaat per pagina via LiteLLM naar het gekozen model, dat ook bijzondere persoonsgegevens, bedrijfsgegevens en persoonlijke beleidsopvattingen voorstelt.' },
  { key: 'model', env: 'ANONIMISEREN_MODEL', fallback: 'govchat-default', parse: modelName, type: 'text', group: 'Extra controle door het taalmodel', label: 'Model (naam in LiteLLM)', hint: 'De alias uit de LiteLLM-configuratie, niet de naam bij de aanbieder.' },
  { key: 'outputMode', env: 'ANONIMISEREN_OUTPUT_MODE', fallback: 'hybride', parse: choice(MODES), type: 'choice', options: [{ value: 'hybride', label: 'Alleen gelakte pagina’s als afbeelding (kleiner bestand, overige pagina’s blijven scherp)' }, { value: 'beeld', label: 'Alle pagina’s als afbeelding (strengst)' }], group: 'Gelakte PDF', label: 'Opbouw van de gelakte PDF', hint: 'Een gelakte pagina wordt altijd opnieuw opgebouwd uit een afbeelding, zodat er niets onder een balk achterblijft.' },
  { key: 'outputDpi', env: 'ANONIMISEREN_OUTPUT_DPI', fallback: 200, parse: integer(100, 300), type: 'number', min: 100, max: 300, group: 'Gelakte PDF', label: 'Scherpte van gelakte pagina’s (dpi)', hint: 'Hoger is scherper en geeft een groter bestand.' },
  { key: 'barStyle', env: 'ANONIMISEREN_BAR_STYLE', fallback: 'zwart', parse: choice(STYLES), type: 'choice', options: [{ value: 'zwart', label: 'Zwarte balk' }, { value: 'wit', label: 'Witte balk met rand (spaart inkt)' }], group: 'Gelakte PDF', label: 'Uiterlijk van de balk' },
  { key: 'showGround', env: 'ANONIMISEREN_SHOW_GROUND', fallback: true, parse: boolean, type: 'boolean', group: 'Gelakte PDF', label: 'Zet de weigergrond in de balk', hint: 'Bijvoorbeeld 5.1.2.e. De grond staat ook in de inventarislijst.' },
  { key: 'legendPage', env: 'ANONIMISEREN_LEGEND_PAGE', fallback: true, parse: boolean, type: 'boolean', group: 'Gelakte PDF', label: 'Voeg een legenda toe als laatste pagina', hint: 'Een slotpagina die per gebruikte weigergrond de code, de omschrijving en het aantal gelakte passages noemt. Alleen als er iets gelakt is.' },
  { key: 'finalCheckOcrPages', env: 'ANONIMISEREN_FINAL_CHECK_OCR_PAGES', fallback: 20, parse: integer(0, 1000), type: 'number', min: 0, max: 1000, group: 'Gelakte PDF', label: 'Eindcontrole: aantal pagina’s dat ook als beeld wordt teruggelezen', hint: 'Na elke export leest de app het gelakte bestand terug. Gelakte pagina’s en scans worden daarbij ook met tekstherkenning gelezen, tot dit aantal per bestand; dat kost ongeveer een seconde per pagina. 0 slaat alleen dit onderdeel over. Werkt alleen als tekstherkenning aan staat.' },
  { key: 'maxUploadBytes', env: 'ANONIMISEREN_MAX_UPLOAD_BYTES', fallback: 26214400, parse: integer(1024, 52428800), type: 'number', min: 1024, max: 52428800, group: 'Limieten', label: 'Maximale bestandsgrootte (bytes)', hint: '26214400 bytes is 25 MB. Hooguit 52428800 (50 MB).' },
  { key: 'maxPages', env: 'ANONIMISEREN_MAX_PAGES', fallback: 200, parse: integer(1, 1000), type: 'number', min: 1, max: 1000, group: 'Limieten', label: 'Maximaal aantal pagina’s per document' },
  { key: 'concurrency', env: 'ANONIMISEREN_CONCURRENCY', fallback: 2, parse: integer(1, 8), type: 'number', min: 1, max: 8, group: 'Limieten', label: 'Documenten tegelijk in verwerking (alle gebruikers samen)' },
  { key: 'timeoutMs', env: 'ANONIMISEREN_TIMEOUT_MS', fallback: 120000, parse: integer(5000, 600000), type: 'number', min: 5000, max: 600000, group: 'Limieten', label: 'Wachttijd per aanroep (milliseconden)' },
  { key: 'retentionDays', env: 'ANONIMISEREN_RETENTION_DAYS', fallback: 14, parse: integer(1, 365), type: 'number', min: 1, max: 365, group: 'Bewaren', label: 'Bewaartermijn van documenten (dagen)', hint: 'Het ongelakte document staat zolang op de server. Geldt voor nieuwe documenten; bestaande houden hun eigen einddatum.' },
  { key: 'historyLimit', env: 'ANONIMISEREN_HISTORY_LIMIT', fallback: 25, parse: integer(1, 200), type: 'number', min: 1, max: 200, group: 'Bewaren', label: 'Maximaal aantal bewaarde documenten per gebruiker', hint: 'Is het maximum bereikt, dan verwijdert de gebruiker eerst een document.' },
].map(Object.freeze));
const BY_KEY = new Map(SCHEMA.map(row => [row.key, row]));

function fromEnvironment(env = process.env) {
  const values = {}, sources = {};
  for (const row of SCHEMA) {
    const raw = env[row.env];
    if (raw === undefined || String(raw).trim() === '') { values[row.key] = structuredClone(row.fallback); sources[row.key] = 'default'; continue; }
    try { values[row.key] = row.parse(String(raw).trim()); } catch (e) { throw new Error(`Ongeldige ${row.env}: ${e.message}`); }
    sources[row.key] = 'environment';
  }
  return { values, sources };
}
function validateOverrides(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Instellingen moeten een object zijn');
  const overrides = {};
  for (const [key, value] of Object.entries(input)) {
    const row = BY_KEY.get(key);
    if (!row) throw new Error(`Onbekende instelling: ${key}`);
    // null removes the override, so the environment or the default applies again.
    if (value === null) continue;
    try { overrides[key] = row.parse(value); } catch (e) { throw new Error(`${row.label}: ${e.message}`); }
  }
  return overrides;
}

function createAnonimiserenSettings({ dataDir, env = process.env }) {
  const directory = path.resolve(dataDir, 'private');
  const filename = path.join(directory, FILENAME);
  const base = fromEnvironment(env);
  let cache = null;
  function readOverrides() {
    try {
      // O_NOFOLLOW refuses a symbolic link in the same step as opening.
      const stored = JSON.parse(fs.readFileSync(filename, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1) throw new Error('version');
      return validateOverrides(stored.overrides);
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw new Error('Opgeslagen Anonimiseren-instellingen zijn ongeldig of onleesbaar; herstel of reset vereist');
    }
  }
  function load() {
    const overrides = readOverrides();
    const values = { ...structuredClone(base.values), ...overrides };
    const sources = { ...base.sources, ...Object.fromEntries(Object.keys(overrides).map(key => [key, 'admin'])) };
    cache = { values, sources, overrides };
    return cache;
  }
  // Effective values. A broken override file never takes the app down: the
  // environment values apply and the admin page reports the problem.
  function current() {
    if (cache) return cache.values;
    try { return load().values; } catch { return base.values; }
  }
  function describe() {
    const state = load();
    return {
      settings: SCHEMA.map(({ parse, fallback, ...row }) => ({ ...row, value: state.values[row.key], source: state.sources[row.key], environmentValue: base.values[row.key] })),
      kinds: KINDS.filter(kind => kind.local).map(({ id, label }) => ({ id, label })),
    };
  }
  function save(input) {
    const overrides = validateOverrides(input);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.anonimiseren-settings-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, overrides }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally { fs.rmSync(temporary, { force: true }); }
    cache = null;
    return describe();
  }
  function reset() { fs.rmSync(filename, { force: true }); cache = null; return describe(); }
  return { current, describe, save, reset, filename };
}

module.exports = { SCHEMA, FILENAME, MODES, STYLES, fromEnvironment, validateOverrides, createAnonimiserenSettings };
