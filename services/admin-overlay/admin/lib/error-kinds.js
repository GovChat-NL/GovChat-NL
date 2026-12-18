'use strict';
// Fouten per soort uit het foutregister (lib/error-references.js): per foutcode,
// of zonder code per HTTP-status, hoe vaak de fout voorkwam, in welke
// onderdelen, wanneer het laatst en per dag. Alleen aantallen; het register
// zelf bevat al geen inhoud, gebruikers of IP-adressen.
const { dayKey } = require('./app-usage');

const DAY = 86_400_000;
const LABELS = Object.freeze({
  CONTENT_FILTERED: 'Tegengehouden door het filter van de AI-aanbieder',
  MODEL_REFUSED: 'Het model weigerde te antwoorden',
  MODEL_UNAVAILABLE: 'Het taalmodel was niet bereikbaar',
  INVALID_MODEL_OUTPUT: 'Onbruikbaar antwoord van het taalmodel',
  SOURCE_UNAVAILABLE: 'Externe bron niet bereikbaar',
  UPSTREAM_TIMEOUT: 'Externe bron reageerde te laat',
  TIMEOUT: 'Te lang bezig',
  RATE_LIMITED: 'Te veel verzoeken',
  CONFIG_UNAVAILABLE: 'Instellingen niet leesbaar',
  INTERNAL_ERROR: 'Interne fout',
});
const SOURCES = Object.freeze({ server: 'Server', browser: 'Browser', taak: 'Taak in een app' });

function keyOf(entry) {
  if (entry.code) return entry.code;
  if (Number.isInteger(entry.status)) return `HTTP ${entry.status}`;
  return 'Onbekend';
}
function labelOf(key) {
  if (LABELS[key]) return LABELS[key];
  if (/^HTTP 5\d\d$/.test(key)) return `Serverfout zonder code (${key.slice(5)})`;
  if (/^HTTP \d+$/.test(key)) return `Fout zonder code (${key.slice(5)})`;
  return key;
}

/** Fouten in de laatste `days` dagen (of de dagen in `dayKeys`), gegroepeerd per soort, de vaakste eerst. */
function summarizeErrors(entries, { days = 7, dayKeys = null, now = Date.now() } = {}) {
  const wanted = Array.isArray(dayKeys) ? dayKeys : Array.from({ length: days }, (_, index) => dayKey(now - (days - 1 - index) * DAY));
  const first = wanted[0], index = new Map(wanted.map((day, i) => [day, i]));
  const kinds = new Map();
  let total = 0;
  for (const entry of entries) {
    const at = Date.parse(entry.at);
    if (!Number.isFinite(at)) continue;
    const day = dayKey(at);
    if (day < first || !index.has(day)) continue;
    total++;
    const key = keyOf(entry);
    const kind = kinds.get(key) || { key, label: labelOf(key), count: 0, parts: {}, sources: {}, last: '', series: new Array(wanted.length).fill(0) };
    kind.count++;
    kind.parts[entry.part || 'overig'] = (kind.parts[entry.part || 'overig'] || 0) + 1;
    kind.sources[entry.source || 'server'] = (kind.sources[entry.source || 'server'] || 0) + 1;
    if (entry.at > kind.last) kind.last = entry.at;
    kind.series[index.get(day)]++;
    kinds.set(key, kind);
  }
  const list = [...kinds.values()].map(kind => ({
    ...kind,
    parts: Object.entries(kind.parts).map(([part, count]) => ({ part, count })).sort((a, b) => b.count - a.count),
    sources: Object.entries(kind.sources).map(([source, count]) => ({ source, label: SOURCES[source] || source, count })).sort((a, b) => b.count - a.count),
  })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  const perDay = wanted.map((_, i) => list.reduce((sum, kind) => sum + kind.series[i], 0));
  return { days: wanted, total, kinds: list, perDay };
}

module.exports = { LABELS, keyOf, labelOf, summarizeErrors };
