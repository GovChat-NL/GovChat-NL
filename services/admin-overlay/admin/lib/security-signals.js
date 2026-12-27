'use strict';
// Signalen voor de pagina Signalering: tellingen uit het wijzigingslogboek,
// het foutregister (referentiecodes), de kosten uit LiteLLM, de leeftijd van
// sleutels en de back-up. Elk signaal heeft een uitkomst (ok, waarschuwing,
// ernstig, onbekend of uit) en een korte uitleg. Geen inhoud, geen
// gebruikers: alleen aantallen. Zie docs/signalering.md.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FILTER_CODES = Object.freeze(['CONTENT_FILTERED', 'MODEL_REFUSED']);
const PART_LABELS = Object.freeze({
  chat: 'Chat', vertaler: 'Vertaler', versimpelaar: 'Versimpelaar', anonimiseren: 'Anonimiseren', 'alt-teksten': 'Alt-teksten', transcriptie: 'Transcriptie',
  beleidskompas: 'Beleidskompas', start: 'Startscherm', beheer: 'Beheerpaneel', overig: 'Overig',
});

const time = entry => { const value = Date.parse(entry?.at || ''); return Number.isFinite(value) ? value : NaN; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pct = value => new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 1 }).format(value) + '%';
const money = value => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value);

function countBy(items, key) {
  const out = {};
  for (const item of items) { const name = key(item); out[name] = (out[name] || 0) + 1; }
  return Object.entries(out).map(([name, count]) => ({ name, label: PART_LABELS[name] || name, count })).sort((a, b) => b.count - a.count);
}

function hourly(items, now, hours = 24) {
  const out = new Array(hours).fill(0);
  for (const item of items) {
    const index = hours - 1 - Math.floor((now - time(item)) / HOUR);
    if (index >= 0 && index < hours) out[index]++;
  }
  return out;
}

function daily(items, now, days = 7) {
  const out = new Array(days).fill(0);
  for (const item of items) {
    const index = days - 1 - Math.floor((now - time(item)) / DAY);
    if (index >= 0 && index < days) out[index]++;
  }
  return out;
}

/** Kosten per dag uit de resultaten van LiteLLM (/user/daily/activity). */
function costPerDay(results) {
  const out = new Map();
  for (const day of results || []) {
    const date = String(day?.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    let spend = Number(day?.metrics?.spend);
    if (!Number.isFinite(spend)) {
      const breakdown = day?.breakdown || {};
      const groups = Object.keys(breakdown.model_groups || {}).length ? breakdown.model_groups : (breakdown.models || {});
      spend = Object.values(groups).reduce((sum, entry) => sum + (Number(entry?.metrics?.spend) || 0), 0);
    }
    out.set(date, (out.get(date) || 0) + spend);
  }
  return out;
}

function costSignal({ spend, factor, now }) {
  const base = { id: 'kosten', label: 'Kostenpiek', group: 'Kosten' };
  if (!factor) return { ...base, state: 'uit', detail: 'Dit signaal staat uit.' };
  if (!spend) return { ...base, state: 'onbekend', detail: 'Geen kostensleutel voor LiteLLM ingesteld (GOVCHAT_USAGE_LITELLM_KEY).' };
  if (spend.error) return { ...base, state: 'onbekend', detail: `De kosten konden niet worden opgehaald: ${spend.error}.` };
  const days = costPerDay(spend.results);
  const dayKey = offset => new Date(now - offset * DAY).toISOString().slice(0, 10);
  const yesterday = dayKey(1);
  const previous = Array.from({ length: 14 }, (_, i) => days.get(dayKey(i + 2)) || 0);
  const average = previous.reduce((sum, value) => sum + value, 0) / previous.length;
  const value = days.get(yesterday) || 0;
  const today = days.get(dayKey(0)) || 0;
  const series = Array.from({ length: 15 }, (_, i) => ({ date: dayKey(14 - i), cost: Math.round((days.get(dayKey(14 - i)) || 0) * 100) / 100 }));
  const ratio = average > 0 ? value / average : null;
  const detail = `Gisteren ${money(value)}, gemiddeld ${money(average)} per dag in de 14 dagen daarvoor; vandaag tot nu ${money(today)}.`;
  const spike = ratio !== null && ratio >= factor && value >= 1;
  return { ...base, state: spike ? (ratio >= factor * 2 ? 'ernstig' : 'waarschuwing') : 'ok', value: Math.round(value * 100) / 100, average: Math.round(average * 100) / 100, ratio: ratio === null ? null : Math.round(ratio * 10) / 10, date: yesterday, detail, series };
}

/**
 * Berekent alle signalen. `audit` is het hele logboek (oudste eerst), `errors`
 * de fouten van de laatste zeven dagen. `spend` is null zonder kostensleutel,
 * { error } bij een storing, anders { results }.
 */
function computeSignals({ audit = [], errors = [], spend = null, secrets = [], backup = null, quality = null, apps = null, tools = null, attacks = null, limits = null, settings, now = Date.now() }) {
  const lastHour = now - HOUR, lastDay = now - DAY;
  const failed = audit.filter(entry => entry.event === 'mislukte aanmelding' && time(entry) >= lastDay);
  const failedHour = failed.filter(entry => time(entry) >= lastHour).length;
  const refused = audit.filter(entry => entry.event === 'toegang geweigerd' && time(entry) >= lastDay);
  const errorsDay = errors.filter(entry => time(entry) >= lastDay);
  const errorsHour = errorsDay.filter(entry => time(entry) >= lastHour).length;
  const filtered = errors.filter(entry => FILTER_CODES.includes(entry.code));
  const filteredDay = filtered.filter(entry => time(entry) >= lastDay);
  const tasks = errorsDay.filter(entry => entry.source === 'taak');
  const signals = [];

  const threshold = settings.failedLoginsPerHour;
  signals.push({
    id: 'aanmelden-mislukt', label: 'Mislukte aanmeldingen op het beheerpaneel', group: 'Toegang', value: failedHour, threshold,
    state: !threshold ? 'uit' : failedHour >= threshold * 5 ? 'ernstig' : failedHour >= threshold ? 'waarschuwing' : 'ok',
    detail: `${plural(failedHour, 'mislukte poging', 'mislukte pogingen')} in het afgelopen uur, ${failed.length} in 24 uur${threshold ? `; grens ${threshold} per uur` : ''}.`,
    series: hourly(failed, now),
  });
  signals.push({
    id: 'toegang-geweigerd', label: 'Toegang geweigerd van buiten de toegestane netwerken', group: 'Toegang', value: refused.length,
    state: refused.length ? 'waarschuwing' : 'ok',
    detail: refused.length ? `${plural(refused.length, 'poging', 'pogingen')} in 24 uur, laatste vanaf ${refused[refused.length - 1].ip || 'onbekend adres'}.` : 'Geen geweigerde pogingen in 24 uur (of geen netwerken ingesteld).',
  });
  signals.push({
    id: 'fouten', label: 'Fouten met een referentiecode', group: 'Werking', value: errorsHour, threshold: settings.errorsPerHour,
    state: !settings.errorsPerHour ? 'uit' : errorsHour >= settings.errorsPerHour * 5 ? 'ernstig' : errorsHour >= settings.errorsPerHour ? 'waarschuwing' : 'ok',
    detail: `${plural(errorsHour, 'fout', 'fouten')} in het afgelopen uur, ${errorsDay.length} in 24 uur${settings.errorsPerHour ? `; grens ${settings.errorsPerHour} per uur` : ''}.`,
    series: hourly(errorsDay, now), parts: countBy(errorsDay, entry => entry.part),
  });
  signals.push({
    id: 'filter', label: 'Tegengehouden door het filter van de AI-aanbieder', group: 'Misbruik', value: filteredDay.length, threshold: settings.filterBlocksPerDay,
    state: !settings.filterBlocksPerDay ? 'uit' : filteredDay.length >= settings.filterBlocksPerDay * 5 ? 'ernstig' : filteredDay.length >= settings.filterBlocksPerDay ? 'waarschuwing' : 'ok',
    detail: `${plural(filteredDay.length, 'keer', 'keer')} in 24 uur, ${filtered.length} in 7 dagen. Telt teksten in de apps die het inhoudsfilter van de aanbieder tegenhield of die het model weigerde.`,
    daily: daily(filtered, now), parts: countBy(filteredDay, entry => entry.part),
  });
  signals.push({
    id: 'taken', label: 'Mislukte taken in de apps', group: 'Werking', value: tasks.length, state: tasks.length ? 'info' : 'ok',
    detail: tasks.length ? `${plural(tasks.length, 'taak', 'taken')} mislukt in 24 uur.` : 'Geen mislukte taken in 24 uur.', parts: countBy(tasks, entry => entry.part),
  });
  signals.push(costSignal({ spend, factor: settings.costFactor, now }));
  const keysBad = secrets.filter(row => row.state !== 'ok');
  const worst = keysBad.some(row => row.state === 'ernstig') ? 'ernstig' : keysBad.length ? 'waarschuwing' : 'ok';
  signals.push({
    id: 'sleutels', label: 'Leeftijd en vervaldatum van sleutels', group: 'Sleutels', value: keysBad.length, state: worst,
    detail: keysBad.length ? keysBad.slice(0, 3).map(row => `${row.name}: ${row.detail.toLowerCase()}`).join('; ') + (keysBad.length > 3 ? ` en ${keysBad.length - 3} meer` : '') + '.' : `${plural(secrets.length, 'sleutel', 'sleutels')} gecontroleerd, alles binnen de grenzen.`,
    items: keysBad.map(row => ({ name: row.name, state: row.state, detail: row.detail })),
  });
  // Uit Inzicht → Gebruik (alleen als die gegevens er zijn).
  const reach = quality?.reach;
  if (reach?.budget) {
    signals.push({ id: 'budget', label: 'Maandbudget voor de taalmodellen', group: 'Kosten', value: reach.budgetUsed, month: reach.month,
      state: reach.budgetState === 'info' ? 'info' : reach.budgetState,
      detail: `${pct(reach.budgetUsed)} van ${money(reach.budget)} gebruikt in ${reach.month}; verwachting voor de hele maand ${money(reach.projected)} (${pct(reach.budgetProjected)}).` });
  }
  // Limieten per gebruiker en groep (docs/limieten.md): een groep die zijn maandlimiet nadert of bereikt.
  if (limits?.enabled) {
    const kindLabel = kind => (kind === 'questions' ? 'vragen' : kind === 'images' ? 'afbeeldingen' : `vragen aan ${kind.slice(6)}`);
    const capped = limits.groups.flatMap(group => group.rows.filter(row => row.limit).map(row => ({ ...row, group: group.name || group.id, id: group.id })));
    const full = capped.filter(row => row.state === 'op'), near = capped.filter(row => row.state === 'bijna');
    const name = row => `${row.group}: ${row.used} van ${row.limit} ${kindLabel(row.kind)} (${pct(row.percent)})`;
    signals.push({ id: 'limieten', label: 'Limieten per groep', group: 'Kosten', value: full.length + near.length, month: limits.month,
      state: full.length ? 'ernstig' : near.length ? 'waarschuwing' : 'ok', items: [...full, ...near].map(row => `${row.id}:${row.kind}:${row.state}`),
      detail: full.length || near.length ? [...full, ...near].slice(0, 5).map(name).join('; ') + '.'
        : capped.length ? `Geen groep zit op ${limits.warnPercent || 100}% of meer van zijn maandlimiet (${plural(capped.length, 'limiet', 'limieten')} voor een groep samen).` : 'Er is geen groep met een maandlimiet voor de groep samen.' });
  }
  if (Array.isArray(quality?.responses)) {
    const slow = quality.responses.filter(model => model.slower);
    signals.push({ id: 'traag', label: 'Responstijd van de modellen', group: 'Werking', value: slow.length, state: slow.length ? 'waarschuwing' : 'ok',
      detail: slow.length ? slow.map(model => `${model.model}: mediaan ${model.current.median} s, was ${model.before.median} s`).join('; ') + '.' : 'Geen model is deze week duidelijk trager dan de vier weken ervoor.',
      items: slow.map(model => model.model) });
  }
  if (Array.isArray(apps?.apps)) {
    const failing = apps.apps.filter(app => !app.hidden && app.tasks >= 10 && app.failureRate >= 20);
    signals.push({ id: 'apps', label: 'Mislukte taken per app (7 dagen)', group: 'Werking', value: failing.length, state: failing.length ? 'waarschuwing' : 'ok',
      detail: failing.length ? failing.map(app => `${app.label}: ${pct(app.failureRate)} van ${app.tasks} taken mislukt`).join('; ') + '.' : 'Geen app met 20% of meer mislukte taken.' });
  }
  if (Array.isArray(tools?.tools)) {
    const failing = tools.tools.filter(tool => tool.calls >= 10 && tool.failureRate >= 20);
    signals.push({ id: 'hulpmiddelen', label: 'Mislukte aanroepen per hulpmiddel (7 dagen)', group: 'Werking', value: failing.length, state: failing.length ? 'waarschuwing' : 'ok',
      detail: failing.length ? failing.map(tool => `${tool.label}: ${pct(tool.failureRate)} van ${tool.calls} aanroepen mislukt${tool.codes[0] ? ` (vooral ${tool.codes[0].code})` : ''}`).join('; ') + '.' : `${tools.calls} aanroepen, geen hulpmiddel met 20% of meer mislukt.` });
  }
  // Mogelijke aanvallen van de laatste 24 uur (lib/attack-patterns.js); "let op" alleen ter informatie.
  if (attacks) {
    const serious = attacks.findings.filter(f => f.severity !== 'let op');
    signals.push({ id: 'aanvallen', label: 'Mogelijke aanvallen (24 uur)', group: 'Toegang', value: serious.length,
      state: attacks.counts.ernstig ? 'ernstig' : attacks.counts.waarschuwing ? 'waarschuwing' : 'ok',
      detail: serious.length ? serious.slice(0, 3).map(f => `${f.title}${f.place ? ` (${f.place})` : ''}`).join('; ') + (serious.length > 3 ? ` en ${serious.length - 3} meer` : '') + '. Het paneel blokkeert zelf niets.' : `Geen patronen herkend die op een aanval wijzen${attacks.counts['let op'] ? `; ${plural(attacks.counts['let op'], 'punt', 'punten')} om op te letten op het dashboard` : ''}.`,
      items: serious.map(f => `${f.kind}|${f.first}`) });
  }
  if (backup) signals.push({ id: 'backup', label: 'Back-up', group: 'Werking', state: backup.state === 'storing' ? 'ernstig' : backup.state === 'onbekend' ? 'onbekend' : 'ok', detail: backup.detail });
  return signals;
}

module.exports = { FILTER_CODES, PART_LABELS, computeSignals, costPerDay, costSignal };
