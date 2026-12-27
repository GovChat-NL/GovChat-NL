'use strict';
// Gebruik van de apps buiten de chat (Vertaler, Versimpelaar, Anonimiseren,
// Transcriptie, Office-documenten): per dag en per app het aantal taken, hoeveel
// er lukten en mislukten, hoe lang ze duurden en hoeveel verschillende
// gebruikers ze startten.
//
// Op schijf staan alleen tellingen per dag (private/app-usage.json, 0600).
// Verschillende gebruikers tellen we met een HMAC van het gebruikers-id met een
// willekeurige waarde die alleen in het geheugen staat en elke dag wisselt. Het
// id zelf en de HMAC komen nooit op schijf. Na een herstart begint de telling
// van verschillende gebruikers voor die dag opnieuw; het aantal kan dan iets te
// laag zijn.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILENAME = 'app-usage.json';
const APPS = Object.freeze({
  vertaler: 'Vertaler', versimpelaar: 'Versimpelaar', anonimiseren: 'Anonimiseren', 'alt-teksten': 'Alt-teksten', vergelijken: 'Vergelijken', transcriptie: 'Transcriptie', office: 'Office-documenten',
});
// Grenzen van de duurklassen in seconden; de laatste klasse is "langer".
const BUCKETS = Object.freeze([1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1800]);
const DAY = 86_400_000;

function dayKey(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function bucketOf(ms) {
  const seconds = ms / 1000;
  const index = BUCKETS.findIndex(limit => seconds <= limit);
  return index < 0 ? BUCKETS.length : index;
}

/** Schatting van een percentiel uit duurklassen: de bovengrens van de klasse. */
function percentile(buckets, share) {
  const total = buckets.reduce((sum, n) => sum + n, 0);
  if (!total) return null;
  let seen = 0;
  for (let index = 0; index < buckets.length; index++) {
    seen += buckets[index];
    if (seen >= total * share) return index < BUCKETS.length ? BUCKETS[index] : null;
  }
  return null;
}

function emptyCell() { return { n: 0, ok: 0, fail: 0, ms: 0, timed: 0, b: new Array(BUCKETS.length + 1).fill(0), u: 0 }; }

function createAppUsage({ dataDir, now = () => Date.now(), saveDelayMs = 30_000, logger = console }) {
  const directory = path.resolve(dataDir, 'private');
  const file = path.join(directory, FILENAME);
  let state = null, timer = null;
  let salt = { day: '', key: null, seen: new Set() };
  function load() {
    if (state) return state;
    try {
      const stored = JSON.parse(fs.readFileSync(file, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (stored?.version === 1 && stored.days && typeof stored.days === 'object') { state = stored; return state; }
    } catch { /* nieuw of onleesbaar */ }
    state = { version: 1, days: {} };
    return state;
  }
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!state) return;
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
      fs.writeFileSync(temporary, JSON.stringify(state), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, file);
    } catch (error) { logger.error?.(`[gebruik] Kon tellingen van apps niet bewaren: ${error.code || error.message}`); }
  }
  function schedule() {
    if (timer) return;
    timer = setTimeout(flush, saveDelayMs);
    timer.unref?.();
  }

  /**
   * Een taak in een app is klaar of mislukt. `user` is alleen nodig om
   * verschillende gebruikers te tellen en wordt niet bewaard.
   */
  function record({ app, ok = true, durationMs = null, user = '' }) {
    if (!Object.hasOwn(APPS, app)) return;
    const at = now();
    const day = dayKey(at);
    const days = load().days;
    const cell = ((days[day] ||= {})[app] ||= emptyCell());
    cell.n++;
    if (ok) cell.ok++; else cell.fail++;
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      cell.ms += Math.round(durationMs); cell.timed++; cell.b[bucketOf(durationMs)]++;
    }
    if (user) {
      if (salt.day !== day) salt = { day, key: crypto.randomBytes(32), seen: new Set() };
      const hash = crypto.createHmac('sha256', salt.key).update(`${app}\u0000${user}`).digest('base64url').slice(0, 16);
      if (!salt.seen.has(hash)) { salt.seen.add(hash); cell.u++; }
    }
    schedule();
  }

  function prune(retentionDays = 400) {
    const cutoff = dayKey(now() - retentionDays * DAY);
    const days = load().days;
    let removed = false;
    for (const day of Object.keys(days)) if (day < cutoff) { delete days[day]; removed = true; }
    if (removed) schedule();
  }

  /**
   * Overzicht van de laatste `days` dagen per app, met de week ervoor als
   * vergelijking voor de duur. Apps met minder verschillende gebruikers dan
   * `minGroup` in de periode tonen geen aantallen.
   */
  function summary({ days = 30, dayKeys = null, minGroup = 5 } = {}) {
    const all = load().days;
    const at = now();
    const wanted = Array.isArray(dayKeys) ? dayKeys : Array.from({ length: days }, (_, index) => dayKey(at - (days - 1 - index) * DAY));
    const recent = new Set(wanted.slice(-7));
    const before = new Set(Array.from({ length: 28 }, (_, index) => dayKey(at - (7 + index) * DAY)));
    const apps = [];
    for (const [key, label] of Object.entries(APPS)) {
      const total = emptyCell(), lastWeek = emptyCell(), earlier = emptyCell();
      let maxDailyUsers = 0;
      const series = wanted.map(day => {
        const cell = all[day]?.[key];
        if (!cell) return 0;
        for (const [target, include] of [[total, true], [lastWeek, recent.has(day)]]) {
          if (!include) continue;
          target.n += cell.n; target.ok += cell.ok; target.fail += cell.fail; target.ms += cell.ms; target.timed += cell.timed;
          cell.b.forEach((count, index) => { target.b[index] += count; });
        }
        maxDailyUsers = Math.max(maxDailyUsers, cell.u);
        return cell.n;
      });
      for (const day of before) {
        const cell = all[day]?.[key];
        if (!cell) continue;
        earlier.timed += cell.timed; cell.b.forEach((count, index) => { earlier.b[index] += count; });
      }
      // Verschillende gebruikers per dag opgeteld is een bovengrens; voor de
      // groepsgrootte gebruiken we het hoogste aantal op één dag (een ondergrens).
      const userDays = wanted.reduce((sum, day) => sum + (all[day]?.[key]?.u || 0), 0);
      if (!total.n) { apps.push({ key, label, used: false }); continue; }
      if (maxDailyUsers < minGroup && userDays < minGroup) { apps.push({ key, label, used: true, hidden: true }); continue; }
      apps.push({
        key, label, used: true,
        tasks: total.n, ok: total.ok, failed: total.fail,
        failureRate: total.n ? Math.round(total.fail / total.n * 1000) / 10 : 0,
        userDays, maxDailyUsers,
        averageSeconds: total.timed ? Math.round(total.ms / total.timed / 100) / 10 : null,
        medianSeconds: percentile(total.b, 0.5), p95Seconds: percentile(total.b, 0.95),
        lastWeekMedian: percentile(lastWeek.b, 0.5), earlierMedian: percentile(earlier.b, 0.5),
        series,
      });
    }
    return { days: wanted, apps, minGroup, generatedAt: new Date(at).toISOString() };
  }

  return { record, prune, summary, flush, file };
}

module.exports = { APPS, BUCKETS, FILENAME, bucketOf, percentile, dayKey, createAppUsage };
