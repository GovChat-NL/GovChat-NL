'use strict';
// Instellingen voor de pagina Signalering: welke signalen een melding geven,
// naar wie, en wanneer een sleutel te oud is. Voorrang: paneel → omgeving →
// standaard. Waar een melding naartoe gaat buiten de mail (webhookadres,
// mailserver, SIEM) staat bewust alleen in de omgeving: wie het paneel
// overneemt, kan meldingen en het logboek dan niet naar een eigen adres
// omleiden. Zie docs/signalering.md.
const { boolean, integer, choice, fromEnvironment: fromSchema, validateOverrides: validateSchema, createSettingsStore } = require('./settings-store');

const FILENAME = 'alert-settings.json';
const SEVERITIES = Object.freeze(['info', 'waarschuwing', 'ernstig']);
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
const SECRET_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_RECIPIENTS = 20;

function emails(value) {
  const list = (Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/)).map(item => String(item).trim().toLowerCase()).filter(Boolean);
  const unique = [...new Set(list)];
  if (unique.length > MAX_RECIPIENTS) throw new Error(`hoogstens ${MAX_RECIPIENTS} adressen`);
  for (const address of unique) if (address.length > 254 || !EMAIL.test(address)) throw new Error(`"${address.slice(0, 60)}" is geen e-mailadres`);
  return unique;
}

// "NAAM=2027-03-31, ANDERE=2027-06-30" of een object { NAAM: "2027-03-31" }.
function expiries(value) {
  const pairs = value && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value)
    : String(value ?? '').split(/[\s,;]+/).filter(Boolean).map(item => { const at = item.indexOf('='); return at < 0 ? [item, ''] : [item.slice(0, at), item.slice(at + 1)]; });
  if (pairs.length > 50) throw new Error('hoogstens 50 sleutels');
  const out = {};
  for (const [rawName, rawDate] of pairs) {
    const name = String(rawName).trim().toUpperCase(), date = String(rawDate).trim();
    if (!SECRET_NAME.test(name)) throw new Error(`"${name.slice(0, 40)}" is geen geldige naam van een variabele`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error(`de vervaldatum van ${name} moet de vorm JJJJ-MM-DD hebben`);
    out[name] = date;
  }
  return out;
}

const SCHEMA = Object.freeze([
  { key: 'enabled', group: 'Meldingen', env: 'GOVCHAT_ALERTS_ENABLED', fallback: false, parse: boolean, type: 'boolean', label: 'Meldingen versturen', hint: 'Stuurt een melding per mail en naar de webhook als een signaal hieronder afgaat. De signalen zelf staan altijd op deze pagina, ook als meldingen uit staan.' },
  { key: 'recipients', env: 'GOVCHAT_ALERT_RECIPIENTS', fallback: [], parse: emails, type: 'emails', label: 'Ontvangers van de mail', hint: 'E-mailadressen, gescheiden door komma\'s. Bijvoorbeeld de functionele mailbox van het beheerteam of de securityafdeling.' },
  { key: 'minSeverity', env: 'GOVCHAT_ALERT_MIN_SEVERITY', fallback: 'waarschuwing', parse: choice(SEVERITIES), type: 'choice', options: SEVERITIES, label: 'Vanaf welk niveau een melding sturen', hint: 'Info: ook nieuwe aanmeldingen en wijzigingen. Waarschuwing: iets vraagt aandacht. Ernstig: direct handelen.' },
  { key: 'failedLoginsPerHour', group: 'Grenzen voor signalen', env: 'GOVCHAT_ALERT_FAILED_LOGINS_PER_HOUR', fallback: 20, parse: integer(0, 1000), type: 'number', min: 0, max: 1000, label: 'Mislukte aanmeldingen per uur op het beheerpaneel', hint: 'Een melding als er in een uur zoveel mislukte pogingen zijn. 0 zet dit signaal uit.' },
  { key: 'newCountryLogin', env: 'GOVCHAT_ALERT_NEW_COUNTRY_LOGIN', fallback: true, parse: boolean, type: 'boolean', label: 'Aanmelding op het beheerpaneel vanuit een nieuw land', hint: 'Een geslaagde aanmelding vanuit een land waar de 90 dagen ervoor niemand vandaan aanmeldde. Werkt alleen met de plaatsdatabase.' },
  { key: 'sensitiveChanges', env: 'GOVCHAT_ALERT_SENSITIVE_CHANGES', fallback: true, parse: boolean, type: 'boolean', label: 'Gevoelige wijzigingen', hint: 'Wijzigingen aan beheerders, toegang, beveiliging of de assistent, een beëindigde sessie en geweigerde toegang van buiten de toegestane netwerken.' },
  { key: 'errorsPerHour', env: 'GOVCHAT_ALERT_ERRORS_PER_HOUR', fallback: 50, parse: integer(0, 100000), type: 'number', min: 0, max: 100000, label: 'Fouten per uur (alle onderdelen)', hint: 'Fouten met een referentiecode in het afgelopen uur. 0 zet dit signaal uit.' },
  { key: 'filterBlocksPerDay', env: 'GOVCHAT_ALERT_FILTER_BLOCKS_PER_DAY', fallback: 10, parse: integer(0, 100000), type: 'number', min: 0, max: 100000, label: 'Tegengehouden door het filter van de AI-aanbieder (per 24 uur)', hint: 'Teksten die het inhoudsfilter van de aanbieder tegenhield of die het model weigerde, in de apps. Een plotselinge stijging kan wijzen op misbruik of op pogingen om het model te misleiden. 0 zet dit signaal uit.' },
  { key: 'costFactor', env: 'GOVCHAT_ALERT_COST_FACTOR', fallback: 3, parse: integer(0, 50), type: 'number', min: 0, max: 50, label: 'Kostenpiek: factor boven het gemiddelde', hint: 'Een melding als de kosten van gisteren zoveel keer hoger zijn dan het gemiddelde van de 14 dagen daarvoor. Werkt alleen met de kostensleutel van LiteLLM. 0 zet dit signaal uit.' },
  { key: 'cooldownMinutes', env: 'GOVCHAT_ALERT_COOLDOWN_MINUTES', fallback: 60, parse: integer(5, 1440), type: 'number', min: 5, max: 1440, label: 'Rustperiode per signaal (minuten)', hint: 'Hetzelfde signaal geeft binnen deze tijd geen tweede melding.' },
  { key: 'secretMaxAgeDays', group: 'Sleutels en tokens', env: 'GOVCHAT_SECRET_MAX_AGE_DAYS', fallback: 365, parse: integer(0, 3650), type: 'number', min: 0, max: 3650, label: 'Maximale leeftijd van sleutels en tokens (dagen)', hint: 'Een sleutel die langer ongewijzigd is, krijgt een waarschuwing. 0 zet deze controle uit.' },
  { key: 'secretWarnDays', env: 'GOVCHAT_SECRET_EXPIRY_WARN_DAYS', fallback: 30, parse: integer(1, 180), type: 'number', min: 1, max: 180, label: 'Waarschuwen voor het verlopen van een sleutel (dagen vooraf)', hint: 'Geldt voor de vervaldatums hieronder.' },
  { key: 'secretExpiry', env: 'GOVCHAT_SECRET_EXPIRY', fallback: {}, parse: expiries, type: 'expiries', label: 'Vervaldatums van sleutels', hint: 'Naam van de variabele en de datum waarop de sleutel bij de aanbieder verloopt, zoals AZURE_API_KEY=2027-03-31. Gescheiden door komma\'s. Alleen de naam en de datum; nooit de sleutel zelf.' },
  { key: 'siemEnabled', group: 'SIEM', env: 'GOVCHAT_SIEM_ENABLED', fallback: true, parse: boolean, type: 'boolean', label: 'Logboek en meldingen doorsturen naar de SIEM', hint: 'Alleen als er een doel is ingesteld in GOVCHAT_SIEM_SYSLOG. Stuurt elke regel van het wijzigingslogboek en elke melding als syslogbericht.' },
].map(Object.freeze));

const KEYS = Object.freeze(SCHEMA.map(row => row.key));
const fromEnvironment = (env = process.env) => fromSchema(SCHEMA, env);
const validateOverrides = input => validateSchema(SCHEMA, input);

function createAlertSettings({ dataDir, env = process.env }) {
  return createSettingsStore({ schema: SCHEMA, dataDir, filename: FILENAME, env, unreadable: 'Opgeslagen instellingen voor signalering zijn ongeldig of onleesbaar; herstel of reset vereist' });
}

module.exports = { SCHEMA, KEYS, FILENAME, SEVERITIES, emails, expiries, fromEnvironment, validateOverrides, createAlertSettings };
