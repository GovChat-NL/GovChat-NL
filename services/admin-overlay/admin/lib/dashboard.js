'use strict';
// Eigen dashboard in het beheerpaneel: een vaste lijst blokken, voorinstellingen
// (Overzicht, Cybersecurity, Gebruik, Kosten), een standaardindeling voor
// iedereen en per beheerder een eigen indeling. Een blok toont alleen gegevens
// die de pagina's Beveiliging, Signalering, Gebruik en Waardering al tonen; dit
// bestand bewaart alleen welke blokken in welke volgorde en grootte staan.
//
// Opslag in ${DATA_DIR}/private/dashboards.json (versie 1, rechten 0600). Een
// eigen indeling staat onder een HMAC van de manier van aanmelden en de naam of
// het subject van de beheerder, met een willekeurige waarde per installatie:
// het bestand bevat geen namen.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { boolean, choice, createSettingsStore } = require('./settings-store');

const SIZES = Object.freeze(['klein', 'middel', 'breed']);
const MAX_BLOCKS = 30;

// id, titel, wat het toont, onderwerp, standaardgrootte, en de pagina met de details.
const BLOCKS = Object.freeze([
  { id: 'aandacht', title: 'Wat vraagt aandacht', topic: 'Algemeen', size: 'breed', page: 'signalering', description: 'Signalen, controles en sleutels die niet in orde zijn, het ernstigste eerst.' },
  { id: 'kerncijfers', title: 'Kerncijfers', topic: 'Algemeen', size: 'breed', page: 'signalering', description: 'Fouten, aanroepen van hulpmiddelen, taken, mislukte aanmeldingen en kosten in één rij, met het verloop per dag.' },
  { id: 'signalen', title: 'Signalen', topic: 'Algemeen', size: 'middel', page: 'signalering', description: 'Alle signalen van de pagina Signalering met hun uitkomst.' },
  { id: 'fouten', title: 'Fouten per soort', topic: 'Algemeen', size: 'middel', page: 'foutmeldingen', description: 'Hoe vaak elke fout voorkwam in de gekozen periode, per foutcode, met de onderdelen waar hij optrad.' },
  { id: 'aanmeldingen', title: 'Aanmeldingen op het beheerpaneel', topic: 'Cybersecurity', size: 'middel', page: 'beveiliging', description: 'Gelukte en mislukte aanmeldingen per dag, week en maand, en mislukte pogingen per uur.' },
  { id: 'aanvallen', title: 'Mogelijke aanvallen', topic: 'Cybersecurity', size: 'breed', page: 'beveiliging', description: 'Patronen die op een aanval kunnen wijzen, zoals wachtwoord raden, een onmogelijke reis of een piek in mislukte aanmeldingen, met uitleg en advies. Het paneel blokkeert zelf niets.' },
  { id: 'adressen', title: 'Adressen met mislukte pogingen', topic: 'Cybersecurity', size: 'middel', page: 'beveiliging', description: 'De adressen met de meeste mislukte aanmeldingen in 7 dagen, met de plaats.' },
  { id: 'plaatsen', title: 'Waar verbindingen vandaan komen', topic: 'Cybersecurity', size: 'breed', page: 'beveiliging', description: 'Een draaiende wereldbol met de plaatsen van bezoek, aanmeldingen en mislukte pogingen, en de plaatsen met de meeste verbindingen. Alleen als de kaart aan staat; nooit losse adressen.' },
  { id: 'controle', title: 'Controle van de instellingen', topic: 'Cybersecurity', size: 'middel', page: 'beveiliging', description: 'De uitkomst van de beveiligingscontrole per onderdeel.' },
  { id: 'sessies', title: 'Actieve sessies', topic: 'Cybersecurity', size: 'klein', page: 'beveiliging', description: 'Wie nu is aangemeld op het beheerpaneel.' },
  { id: 'wijzigingen', title: 'Gevoelige wijzigingen', topic: 'Cybersecurity', size: 'middel', page: 'beveiliging', description: 'De laatste wijzigingen aan accounts, beveiliging, toegang en meldingen.' },
  { id: 'sleutels', title: 'Sleutels en tokens', topic: 'Cybersecurity', size: 'middel', page: 'signalering', description: 'Leeftijd en vervaldatum van sleutels die bijna verlopen of te oud zijn.' },
  { id: 'meldingen', title: 'Laatste meldingen', topic: 'Cybersecurity', size: 'middel', page: 'signalering', description: 'De meldingen die het paneel het laatst verstuurde, en via welk kanaal.' },
  { id: 'kanalen', title: 'Kanalen voor meldingen', topic: 'Cybersecurity', size: 'klein', page: 'signalering', description: 'Of mail, webhook en SIEM zijn ingesteld en werken.' },
  { id: 'bereik', title: 'Bereik', topic: 'Gebruik', size: 'klein', page: 'gebruik', description: 'Actieve gebruikers deze maand, de vorige maand en het deel van de doelgroep.' },
  { id: 'vragen', title: 'Gebruik per maand', topic: 'Gebruik', size: 'middel', page: 'gebruik', description: 'Gebruikers, gesprekken en vragen per maand over het laatste jaar.' },
  { id: 'apps', title: 'Apps buiten de chat', topic: 'Gebruik', size: 'middel', page: 'gebruik', description: 'Taken, mislukte taken en duur per app in de gekozen periode.' },
  { id: 'chatapps', title: 'Apps en hulpmiddelen in de chat', topic: 'Gebruik', size: 'middel', page: 'gebruik', description: 'Gebruikers deze maand per app en per hulpmiddel in de chat.' },
  { id: 'responstijd', title: 'Responstijd per model', topic: 'Gebruik', size: 'middel', page: 'gebruik', description: 'Mediane tijd tot het antwoord deze week en ervoor, met een waarschuwing als een model trager wordt.' },
  { id: 'uploads', title: 'Uploads', topic: 'Gebruik', size: 'middel', page: 'gebruik', description: 'Geüploade bestanden per week en per soort.' },
  { id: 'hulpmiddelen', title: 'Hulpmiddelen van de assistent', topic: 'Gebruik', size: 'middel', page: 'gebruik', description: 'Geslaagde en mislukte aanroepen per hulpmiddel in de gekozen periode, met de foutcodes.' },
  { id: 'waardering', title: 'Waardering', topic: 'Gebruik', size: 'middel', page: 'waardering', description: 'Duimpjes omhoog en omlaag per model, app en hulpmiddel in de laatste 4 weken.' },
  { id: 'kosten', title: 'Kosten deze maand', topic: 'Kosten', size: 'klein', page: 'gebruik', description: 'Kosten tot nu toe, de verwachting voor de maand en de kosten per gebruiker.' },
  { id: 'budget', title: 'Maandbudget', topic: 'Kosten', size: 'klein', page: 'gebruik', description: 'Hoeveel van het maandbudget is gebruikt en wat de verwachting is.' },
  { id: 'modelkosten', title: 'Kosten per model', topic: 'Kosten', size: 'middel', page: 'gebruik', description: 'Kosten, verzoeken en tokens per model deze maand.' },
  { id: 'kostenverloop', title: 'Kosten per maand', topic: 'Kosten', size: 'middel', page: 'gebruik', description: 'De kosten per maand over het laatste jaar.' },
].map(Object.freeze));
const BLOCK_IDS = BLOCKS.map(block => block.id);
const byId = new Map(BLOCKS.map(block => [block.id, block]));

const preset = (...ids) => Object.freeze(ids.map(entry => {
  const [id, size] = entry.split(':');
  return Object.freeze({ id, size: size || byId.get(id).size });
}));
const PRESETS = Object.freeze({
  overzicht: Object.freeze({ label: 'Overzicht', description: 'Kerncijfers, wat aandacht vraagt, mogelijke aanvallen, bereik, kosten, fouten, hulpmiddelen en de belangrijkste cijfers over gebruik.', blocks: preset('kerncijfers', 'aandacht', 'aanvallen', 'bereik', 'kosten', 'budget', 'fouten', 'hulpmiddelen', 'apps', 'responstijd', 'aanmeldingen', 'sleutels') }),
  cybersecurity: Object.freeze({ label: 'Cybersecurity', description: 'Kerncijfers, mogelijke aanvallen, de wereldbol, aanmeldingen, controle, sessies, wijzigingen, sleutels en meldingen.', blocks: preset('kerncijfers', 'aanvallen', 'plaatsen', 'aandacht', 'aanmeldingen', 'adressen', 'controle', 'wijzigingen', 'sessies', 'kanalen', 'sleutels', 'meldingen') }),
  gebruik: Object.freeze({ label: 'Gebruik', description: 'Kerncijfers, bereik, gebruik per maand, hulpmiddelen, apps, responstijd, uploads en waardering.', blocks: preset('kerncijfers', 'bereik', 'vragen', 'chatapps', 'hulpmiddelen', 'apps', 'responstijd', 'uploads', 'waardering') }),
  kosten: Object.freeze({ label: 'Kosten', description: 'Kosten deze maand, budget, kosten per model en per maand.', blocks: preset('kosten', 'budget', 'bereik', 'modelkosten', 'kostenverloop') }),
});
const PRESET_KEYS = Object.keys(PRESETS);

const SCHEMA = Object.freeze([
  { key: 'preset', env: 'GOVCHAT_DASHBOARD_PRESET', fallback: 'overzicht', parse: choice(PRESET_KEYS), type: 'choice', options: PRESET_KEYS, label: 'Voorinstelling voor de standaardindeling', hint: 'Wat een beheerder ziet zolang er geen eigen standaardindeling is opgeslagen en hij geen eigen indeling heeft.' },
  { key: 'locked', env: 'GOVCHAT_DASHBOARD_LOCKED', fallback: false, parse: boolean, type: 'boolean', label: 'Iedereen ziet de standaardindeling', hint: 'Aan: beheerders kunnen geen eigen indeling maken en zien allemaal hetzelfde. Een beheerder met volledig beheer past de standaardindeling aan.' },
  { key: 'home', env: 'GOVCHAT_DASHBOARD_HOME', fallback: false, parse: boolean, type: 'boolean', label: 'Dashboard als startpagina', hint: 'Aan: na het aanmelden opent het dashboard in plaats van het overzicht met tegels. Geldt voor beheerders met volledig beheer.' },
].map(Object.freeze));

function createDashboardSettings({ dataDir, env = process.env } = {}) {
  return createSettingsStore({ schema: SCHEMA, dataDir, filename: 'dashboard-settings.json', env });
}

/** Controleert een indeling: bekende blokken, elk hoogstens één keer, geldige grootte. */
function validateLayout(input) {
  const list = Array.isArray(input) ? input : input?.blocks;
  if (!Array.isArray(list)) throw Object.assign(new Error('Een indeling is een lijst met blokken'), { status: 400 });
  if (list.length > MAX_BLOCKS) throw Object.assign(new Error(`Hoogstens ${MAX_BLOCKS} blokken`), { status: 400 });
  const seen = new Set();
  return list.map(item => {
    const id = String(item?.id ?? item ?? '');
    if (!byId.has(id)) throw Object.assign(new Error(`Onbekend blok: ${id.slice(0, 40)}`), { status: 400 });
    if (seen.has(id)) throw Object.assign(new Error(`Blok staat er twee keer in: ${id}`), { status: 400 });
    seen.add(id);
    const size = item?.size === undefined ? byId.get(id).size : String(item.size);
    if (!SIZES.includes(size)) throw Object.assign(new Error(`Onbekende grootte: ${size.slice(0, 20)}`), { status: 400 });
    return { id, size };
  });
}

function presetBlocks(key) { return (PRESETS[key] || PRESETS.overzicht).blocks.map(block => ({ ...block })); }

function createDashboardStore({ dataDir, settings, now = () => Date.now() }) {
  const directory = path.resolve(dataDir, 'private');
  const file = path.join(directory, 'dashboards.json');

  function read() {
    try {
      const stored = JSON.parse(fs.readFileSync(file, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (!stored || stored.version !== 1 || typeof stored.salt !== 'string') throw new Error('versie');
      const personal = {};
      for (const [key, entry] of Object.entries(stored.personal || {})) {
        if (!/^[a-f0-9]{64}$/.test(key)) continue;
        try { personal[key] = { blocks: validateLayout(entry.blocks), updatedAt: String(entry.updatedAt || '') }; } catch { /* ongeldige indeling overslaan */ }
      }
      let standard = null;
      if (stored.standard) { try { standard = { blocks: validateLayout(stored.standard.blocks), updatedAt: String(stored.standard.updatedAt || ''), by: String(stored.standard.by || '').slice(0, 120) }; } catch { standard = null; } }
      return { version: 1, salt: stored.salt, standard, personal };
    } catch (error) {
      if (error.code !== 'ENOENT' && fs.existsSync(file)) {
        // Onleesbaar bestand: niet overschrijven zonder dat iemand het ziet.
        const broken = new Error('Opgeslagen dashboards zijn onleesbaar; herstel of verwijder private/dashboards.json');
        broken.status = 500;
        throw broken;
      }
      return { version: 1, salt: crypto.randomBytes(32).toString('hex'), standard: null, personal: {} };
    }
  }
  function write(state) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.dashboards.json-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, file);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  const keyOf = (state, admin) => crypto.createHmac('sha256', state.salt).update(`${admin?.via || ''}:${admin?.subject || admin?.name || ''}`).digest('hex');

  function standardLayout(state = read()) {
    const values = settings.values();
    if (state.standard) return { blocks: state.standard.blocks, source: 'standaard', updatedAt: state.standard.updatedAt, by: state.standard.by };
    return { blocks: presetBlocks(values.preset), source: 'voorinstelling', preset: values.preset };
  }

  /** De indeling die deze beheerder ziet, en waar die vandaan komt. */
  function layoutFor(admin) {
    const state = read();
    const values = settings.values();
    const standard = standardLayout(state);
    const own = state.personal[keyOf(state, admin)];
    if (!values.locked && own) return { blocks: own.blocks, source: 'eigen', updatedAt: own.updatedAt, locked: false, standard };
    return { ...standard, locked: values.locked, standard, hasOwn: Boolean(own) };
  }
  function savePersonal(admin, input) {
    if (settings.values().locked) throw Object.assign(new Error('Iedereen ziet de standaardindeling; een eigen indeling is uitgezet'), { status: 409 });
    const blocks = validateLayout(input);
    const state = read();
    state.personal[keyOf(state, admin)] = { blocks, updatedAt: new Date(now()).toISOString() };
    write(state);
    return layoutFor(admin);
  }
  function resetPersonal(admin) {
    const state = read();
    const key = keyOf(state, admin);
    if (state.personal[key]) { delete state.personal[key]; write(state); }
    return layoutFor(admin);
  }
  function saveStandard(input, by = '') {
    const blocks = validateLayout(input);
    const state = read();
    state.standard = { blocks, updatedAt: new Date(now()).toISOString(), by: String(by).slice(0, 120) };
    write(state);
    return standardLayout(state);
  }
  function resetStandard() {
    const state = read();
    if (state.standard) { state.standard = null; write(state); }
    return standardLayout(state);
  }
  function counts() {
    try { const state = read(); return { personal: Object.keys(state.personal).length, standard: Boolean(state.standard) }; }
    catch { return { personal: 0, standard: false }; }
  }
  return { layoutFor, savePersonal, resetPersonal, saveStandard, resetStandard, standardLayout, counts, file };
}

module.exports = { SIZES, MAX_BLOCKS, BLOCKS, BLOCK_IDS, PRESETS, PRESET_KEYS, SCHEMA, KEYS: SCHEMA.map(row => row.key), createDashboardSettings, validateLayout, presetBlocks, createDashboardStore };
