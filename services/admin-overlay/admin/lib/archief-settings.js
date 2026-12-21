'use strict';
// Archief en bewaartermijnen (docs/archief.md). Voorrang zoals overal in het
// beheerpaneel: waarde uit het paneel → omgevingsvariabele → standaard.
//
// De opruimtaak (govchat-retention) draait in een andere container. Het paneel
// zet daarom de bewaartermijnen die hier zijn gekozen, en de gegevens voor de
// verantwoording, in de gedeelde map GOVCHAT_ARCHIEF_DIR (instellingen.json).
// Alleen keuzes uit het paneel gaan mee: zonder keuze houdt de opruimtaak
// zijn eigen omgevingsvariabelen aan.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSettingsStore, integer, boolean } = require('./settings-store');

const FILENAME = 'archief-settings.json';
const PUBLISHED = 'instellingen.json';
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff<>]/;

const line = maximum => value => {
  if (typeof value !== 'string') throw new Error('moet tekst zijn');
  const text = value.trim().replace(/\s+/g, ' ');
  if (text.length > maximum) throw new Error(`mag hooguit ${maximum} tekens bevatten`);
  if (UNSAFE.test(text)) throw new Error('mag geen stuurtekens of HTML bevatten');
  return text;
};

// Dezelfde standaarden en grenzen als scripts/govchat-retention-policy.js.
const RETENTION = Object.freeze([
  { key: 'chatsHours', env: 'GOVCHAT_CHAT_RETENTION_HOURS', fallback: 720, parse: integer(1, 87600), type: 'number', unit: 'uur', min: 1, max: 87600,
    group: 'bewaartermijnen', soort: 'gesprekken', label: 'Gesprekken en berichten', hint: 'In uren, gerekend vanaf het laatste bericht. 720 uur is 30 dagen.' },
  { key: 'uploadsDays', env: 'GOVCHAT_UPLOAD_RETENTION_DAYS', fallback: 30, parse: integer(1, 3650), type: 'number', unit: 'dagen', min: 1, max: 3650,
    group: 'bewaartermijnen', soort: 'uploads', label: 'Bestanden die gebruikers uploaden', hint: 'In dagen, gerekend vanaf het uploaden.' },
  { key: 'promptsDays', env: 'GOVCHAT_PROMPT_RETENTION_DAYS', fallback: 730, parse: integer(1, 3650), type: 'number', unit: 'dagen', min: 1, max: 3650,
    group: 'bewaartermijnen', soort: 'prompts', label: 'Prompts in de promptbibliotheek', hint: 'In dagen, gerekend vanaf de laatste wijziging.' },
  { key: 'imagesDays', env: 'GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS', fallback: 30, parse: integer(1, 3650), type: 'number', unit: 'dagen', min: 1, max: 3650,
    group: 'bewaartermijnen', soort: 'afbeeldingen', label: 'Afbeeldingen die GovChat heeft gemaakt', hint: 'In dagen, gerekend vanaf het maken.' },
].map(Object.freeze));

const ARCHIVE = Object.freeze([
  { key: 'chatButton', env: 'GOVCHAT_ARCHIEF_KNOP', fallback: true, parse: boolean, type: 'boolean',
    group: 'archief', label: 'Knop "Bewaren voor het archief" boven een gesprek tonen', hint: 'Medewerkers downloaden daarmee een gesprek als pakket voor het DMS. De export in Transcriptie staat er altijd.' },
  { key: 'archiefvormer', env: 'GOVCHAT_ARCHIEF_ARCHIEFVORMER', fallback: '', parse: line(200), type: 'text', maxLength: 200,
    group: 'archief', label: 'Archiefvormer', hint: 'De naam van de organisatie, zoals die in het DMS staat. Komt in de metagegevens van elk pakket voor het archief.' },
  { key: 'archiefvormerId', env: 'GOVCHAT_ARCHIEF_ARCHIEFVORMER_ID', fallback: '', parse: line(200), type: 'text', maxLength: 200,
    group: 'archief', label: 'Kenmerk van de archiefvormer (optioneel)', hint: 'Het TOOI-adres (https://identifier.overheid.nl/tooi/id/...) of het OIN van de organisatie.' },
  { key: 'selectielijst', env: 'GOVCHAT_ARCHIEF_SELECTIELIJST', fallback: '', parse: line(200), type: 'text', maxLength: 200,
    group: 'archief', label: 'Selectielijst of selectiebesluit', hint: 'De naam en versie van de selectielijst die de organisatie gebruikt, zoals vastgesteld met de archivaris.' },
  { key: 'categorie', env: 'GOVCHAT_ARCHIEF_CATEGORIE', fallback: '', parse: line(200), type: 'text', maxLength: 200,
    group: 'archief', label: 'Categorie voor werkgegevens in GovChat-NL', hint: 'De categorie uit de selectielijst waaronder de gegevens in GovChat-NL vallen (tijdelijke werkgegevens). Staat in de verantwoording van elke vernietiging.' },
].map(Object.freeze));

const SCHEMA = Object.freeze([...RETENTION, ...ARCHIVE]);

// Een ongeldige termijn in .env laat de opruimtaak terugvallen op de standaard;
// het paneel doet hetzelfde in plaats van niet te starten.
function lenientEnvironment(env) {
  const copy = { ...env };
  for (const row of RETENTION) {
    const raw = copy[row.env];
    if (raw === undefined || String(raw).trim() === '') continue;
    try { row.parse(String(raw).trim()); } catch { delete copy[row.env]; }
  }
  return copy;
}

// Het beheerpaneel draait als root, de opruimtaak als gebruiker 1000. Zonder
// deze stap is instellingen.json van root en kan de opruimtaak het niet lezen:
// elke ronde mislukt dan met ArchiveSettingsUnreadable en er wordt niets vernietigd.
const OWNERSHIP = { getuid: () => (typeof process.getuid === 'function' ? process.getuid() : -1), statSync: fs.statSync, chownSync: fs.chownSync };

function createArchiefSettings({ dataDir, archiveDir = '', env = process.env, logger = console, ownership = OWNERSHIP }) {
  const store = createSettingsStore({ schema: SCHEMA, dataDir, filename: FILENAME, env: lenientEnvironment(env),
    unreadable: 'Opgeslagen archiefinstellingen zijn ongeldig of onleesbaar; herstel of reset vereist' });
  const directory = String(archiveDir || '').trim();

  function published() {
    const rows = store.describe();
    const value = key => rows.find(row => row.key === key);
    return {
      version: 1,
      // Alleen keuzes uit het paneel; anders gelden de omgevingsvariabelen van de opruimtaak zelf.
      bewaartermijnen: Object.fromEntries(RETENTION.filter(row => value(row.key).source === 'admin').map(row => [row.key, value(row.key).value])),
      selectielijst: value('selectielijst').value,
      categorie: value('categorie').value,
      archiefvormer: value('archiefvormer').value,
    };
  }

  /** Geeft een nieuw bestand de eigenaar van de gedeelde map, zodat de opruimtaak het kan lezen. */
  function ownLikeDirectory(file) {
    if (ownership.getuid() !== 0) return;
    try {
      const parent = ownership.statSync(directory);
      ownership.chownSync(file, parent.uid, parent.gid);
    } catch (error) { logger.error?.('[archief] Eigenaar van de instellingen voor de opruimtaak niet gezet:', error.message); }
  }

  /** Zet de instellingen voor de opruimtaak in de gedeelde map. */
  function publish() {
    if (!directory) return false;
    fs.mkdirSync(directory, { recursive: true });
    const target = path.join(directory, PUBLISHED);
    const temporary = path.join(directory, `.${PUBLISHED}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(published(), null, 2)}\n`, { encoding: 'utf8', mode: 0o640, flag: 'wx' });
      ownLikeDirectory(temporary);
      fs.renameSync(temporary, target);
    } finally { fs.rmSync(temporary, { force: true }); }
    return true;
  }
  function safePublish() {
    try { return publish(); } catch (error) { logger.error?.('[archief] Instellingen voor de opruimtaak niet gepubliceerd:', error.message); return false; }
  }

  return {
    describe: () => store.describe(),
    values: () => store.values(),
    /** Gegevens voor de MDTO-metagegevens van een pakket. */
    archive: () => { const v = store.values(); return { archiefvormer: v.archiefvormer, archiefvormerId: v.archiefvormerId, selectielijst: v.selectielijst, categorie: v.categorie }; },
    save(input) { const values = store.save(input); if (directory) publish(); return values; },
    reset(keys) { const values = store.reset(keys); if (directory) publish(); return values; },
    publish: safePublish,
    published,
    shared: Boolean(directory),
  };
}

module.exports = { SCHEMA, RETENTION, ARCHIVE, FILENAME, PUBLISHED, createArchiefSettings, lenientEnvironment };
