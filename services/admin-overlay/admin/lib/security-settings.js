'use strict';
// Instellingen voor de pagina Beveiliging. Voorrang zoals overal in het
// beheerpaneel: waarde uit het paneel → omgevingsvariabele → standaard.
// Wat de opbouw van de server raakt (vertrouwde proxy's, het pad naar de
// plaatsdatabase, de poort voor bezoekregels) staat hier bewust niet in: dat
// komt alleen uit de omgeving. Zie docs/beveiliging.md.
const { boolean, integer, fromEnvironment: fromSchema, validateOverrides: validateSchema, createSettingsStore } = require('./settings-store');
const { normalizeNetworks } = require('./client-address');

const FILENAME = 'security-settings.json';

function networks(value) {
  return normalizeNetworks(value);
}

const SCHEMA = Object.freeze([
  { key: 'enabled', env: 'GOVCHAT_SECURITY_OVERVIEW_ENABLED', fallback: true, parse: boolean, type: 'boolean', label: 'Beveiligingsoverzicht tonen', hint: 'Aanmeldingen, controle van de instellingen, gevoelige wijzigingen en actieve sessies. Leest het wijzigingslogboek; slaat zelf geen adressen op.' },
  { key: 'mapEnabled', env: 'GOVCHAT_SECURITY_MAP_ENABLED', fallback: false, parse: boolean, type: 'boolean', label: 'Kaart van aanmeldingen en bezoek bijhouden', hint: 'Zoekt bij elke aanmelding (en, als nginx bezoekregels stuurt, bij elk bezoek) de plaats op in de plaatsdatabase op deze server. Bewaart alleen tellingen per plaats per dag, geen adressen.' },
  { key: 'minGroup', env: 'GOVCHAT_SECURITY_MAP_MIN_GROUP', fallback: 5, parse: integer(2, 100), type: 'number', min: 2, max: 100, label: 'Minimale groepsgrootte op de kaart', hint: 'Een plaats met minder verschillende adressen dan dit aantal tonen we niet als plaats, maar tellen we op bij het land.' },
  { key: 'adminFailureCities', env: 'GOVCHAT_SECURITY_MAP_ADMIN_FAILURE_CITIES', fallback: true, parse: boolean, type: 'boolean', label: 'Plaats van mislukte aanmeldingen op het beheerpaneel altijd tonen', hint: 'Mislukte pogingen op het beheerpaneel komen vrijwel altijd van aanvallers. Zet uit als ook daar de groepsgrootte moet gelden.' },
  { key: 'retentionDays', env: 'GOVCHAT_SECURITY_MAP_RETENTION_DAYS', fallback: 90, parse: integer(7, 365), type: 'number', min: 7, max: 365, label: 'Bewaartermijn van de tellingen (dagen)', hint: 'Oudere tellingen per plaats worden verwijderd.' },
  { key: 'allowedNetworks', env: 'GOVCHAT_ADMIN_ALLOWED_NETWORKS', fallback: [], parse: networks, type: 'networks', label: 'Beheerpaneel alleen bereikbaar vanaf deze netwerken', hint: 'Adressen of netwerken (zoals 192.0.2.0/24), gescheiden door komma\'s. Leeg betekent: overal vandaan. Geldt voor aanmelden en voor bestaande sessies. Het paneel weigert een lijst waar je eigen adres niet in staat.' },
].map(Object.freeze));

const fromEnvironment = (env = process.env) => fromSchema(SCHEMA, env);
const validateOverrides = input => validateSchema(SCHEMA, input);

function createSecuritySettings({ dataDir, env = process.env }) {
  return createSettingsStore({ schema: SCHEMA, dataDir, filename: FILENAME, env, unreadable: 'Opgeslagen beveiligingsinstellingen zijn ongeldig of onleesbaar; herstel of reset vereist' });
}

module.exports = { SCHEMA, FILENAME, fromEnvironment, validateOverrides, createSecuritySettings };
