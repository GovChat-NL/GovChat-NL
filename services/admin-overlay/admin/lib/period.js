'use strict';
// Periode voor de dashboardblokken: een vast aantal dagen tot en met vandaag
// (`dagen`) of een eigen periode (`van` en `tot`, JJJJ-MM-DD). Dagen zijn
// kalenderdagen in Nederlandse tijd, net als in de tellingen zelf. De vorige
// periode is even lang en ligt er direct voor, voor de vergelijking.
const { dayKey } = require('./app-usage');

const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function validDay(value) {
  if (!ISO.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function shift(day, count) { return new Date(Date.parse(`${day}T12:00:00Z`) + count * DAY).toISOString().slice(0, 10); }
function between(from, to) {
  const days = [];
  for (let day = from; day <= to; day = shift(day, 1)) days.push(day);
  return days;
}

/**
 * Leest de periode uit de query. Geeft { days, previous, from, to, custom }
 * of gooit een fout met code INVALID_PERIOD.
 */
function periodFromQuery(query = {}, { now = Date.now(), allowed = [1, 7, 30, 90], fallback = 30, maxDays = 400 } = {}) {
  const today = dayKey(now);
  let from, to, custom = false;
  if (query.van !== undefined || query.tot !== undefined) {
    from = String(query.van || ''); to = String(query.tot || '');
    const problem = !validDay(from) || !validDay(to) ? 'Gebruik voor van en tot de vorm JJJJ-MM-DD.'
      : from > to ? 'De begindatum ligt na de einddatum.'
        : to > today ? 'De einddatum ligt in de toekomst.'
          : (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY + 1 > maxDays ? `Kies een periode van hooguit ${maxDays} dagen.` : '';
    if (problem) throw Object.assign(new Error(problem), { code: 'INVALID_PERIOD', status: 400 });
    custom = true;
  } else {
    const count = allowed.includes(Number(query.dagen)) ? Number(query.dagen) : fallback;
    to = today; from = shift(today, -(count - 1));
  }
  const days = between(from, to);
  const previous = between(shift(from, -days.length), shift(from, -1));
  return { days, previous, from, to, custom };
}

module.exports = { periodFromQuery, between, shift, validDay };
