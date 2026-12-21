'use strict';
// Aanroepen van de hulpmiddelen van de assistent die via GovChat Admin lopen:
// de hulpmiddelen van de orkestrator (wetten, PDOK, CBS, nieuws, grafiek, ...),
// de Office-documenten, de datasets en de handleiding. Per dag en per
// hulpmiddel tellen we hoeveel aanroepen er waren, hoeveel lukten en
// mislukten, met welke foutcode, en hoe lang ze duurden.
//
// Op schijf staan alleen tellingen per dag (private/tool-calls.json, 0600).
// Geen vragen, geen antwoorden en geen gebruikers: een aanroep komt van de
// orkestrator met het interne token, niet van een persoon.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { BUCKETS, bucketOf, percentile, dayKey } = require('./app-usage');

const FILENAME = 'tool-calls.json';
const DAY = 86_400_000;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const KEY = /^[a-z][a-z0-9_:-]{0,47}$/;
const MAX_CODES = 20;
// De naam van het hulpmiddel komt uit het adres van de aanroep. Een onbekende naam telt
// ook (dan zie je dat de assistent iets aanroept wat er niet is), maar per dag hooguit
// zoveel verschillende; de rest komt onder "overig", zodat het bestand begrensd blijft.
const MAX_TOOLS_PER_DAY = 80;
const OTHER = 'overig';

const LABELS = Object.freeze({
  nos_news: 'Nieuws (NOS)', l1_news: 'Nieuws (L1)', holidays: 'Feestdagen', time: 'Tijd en datum', chart: 'Grafiek', diagram: 'Diagram',
  wetten: 'Wetten en regelgeving', pdok: 'PDOK (adressen en kaarten)', bekendmakingen: 'Officiële bekendmakingen', omgevingsloket: 'Omgevingsloket',
  cbs_statline: 'CBS StatLine', datasets: 'Datasets', handleiding: 'Handleiding',
});
// Een hulpmiddel dat hier nog geen korte naam heeft, krijgt de naam uit de handleiding
// (lib/manual-tools.js); die lijst wordt bij elk nieuw hulpmiddel bijgewerkt.
function labelOf(key) {
  if (LABELS[key]) return LABELS[key];
  if (key === OTHER) return 'Overige hulpmiddelen';
  if (key.startsWith('office:')) return `Office (${key.slice(7)})`;
  const known = require('./manual-tools').CATALOG.find(tool => tool.key === key);
  return known ? (known.sourceName || known.name) : key;
}

function emptyCell() { return { n: 0, ok: 0, fail: 0, ms: 0, timed: 0, b: new Array(BUCKETS.length + 1).fill(0), codes: {} }; }

function createToolCalls({ dataDir, now = () => Date.now(), saveDelayMs = 30_000, logger = console }) {
  const directory = path.resolve(dataDir, 'private');
  const file = path.join(directory, FILENAME);
  let state = null, timer = null;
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
    } catch (error) { logger.error?.(`[hulpmiddelen] Kon tellingen niet bewaren: ${error.code || error.message}`); }
  }
  function schedule() {
    if (timer) return;
    timer = setTimeout(flush, saveDelayMs);
    timer.unref?.();
  }

  function record({ tool, ok = true, code = '', durationMs = null }) {
    const key = String(tool || '').toLowerCase();
    if (!KEY.test(key)) return;
    const today = (load().days[dayKey(now())] ||= {});
    const cell = (today[key] || Object.keys(today).length < MAX_TOOLS_PER_DAY) ? (today[key] ||= emptyCell()) : (today[OTHER] ||= emptyCell());
    cell.n++;
    if (ok) cell.ok++;
    else {
      cell.fail++;
      const name = CODE.test(String(code || '')) ? code : 'ONBEKEND';
      if (cell.codes[name] !== undefined || Object.keys(cell.codes).length < MAX_CODES) cell.codes[name] = (cell.codes[name] || 0) + 1;
      else cell.codes.OVERIG = (cell.codes.OVERIG || 0) + 1;
    }
    if (Number.isFinite(durationMs) && durationMs >= 0) { cell.ms += Math.round(durationMs); cell.timed++; cell.b[bucketOf(durationMs)]++; }
    schedule();
  }

  /**
   * Express-middleware voor een route met een hulpmiddel. `toolOf(req)` geeft
   * de naam. Een geweigerde aanroep zonder geldig token (401) tellen we niet:
   * dat is geen aanroep van de assistent.
   */
  function middleware(toolOf) {
    return (req, res, next) => {
      const started = process.hrtime.bigint();
      let code = '';
      const json = res.json.bind(res);
      res.json = body => {
        if (body && typeof body === 'object' && body.error && typeof body.error === 'object' && body.error.code) code = String(body.error.code);
        return json(body);
      };
      res.on('finish', () => {
        if (res.statusCode === 401) return;
        let tool = '';
        try { tool = toolOf(req); } catch { tool = ''; }
        const ok = res.statusCode < 400;
        record({ tool, ok, code: ok ? '' : (code || `HTTP_${res.statusCode}`), durationMs: Number(process.hrtime.bigint() - started) / 1e6 });
      });
      next();
    };
  }

  function prune(retentionDays = 400) {
    const cutoff = dayKey(now() - retentionDays * DAY);
    const days = load().days;
    let removed = false;
    for (const day of Object.keys(days)) if (day < cutoff) { delete days[day]; removed = true; }
    if (removed) schedule();
  }

  /** Overzicht van de laatste `days` dagen (of de dagen in `dayKeys`) per hulpmiddel, het meest gebruikte eerst. */
  function summary({ days = 30, dayKeys = null } = {}) {
    const all = load().days;
    const at = now();
    const wanted = Array.isArray(dayKeys) ? dayKeys : Array.from({ length: days }, (_, index) => dayKey(at - (days - 1 - index) * DAY));
    const keys = new Set();
    for (const day of wanted) for (const key of Object.keys(all[day] || {})) keys.add(key);
    const tools = [...keys].map(key => {
      const total = emptyCell();
      const series = wanted.map(day => {
        const cell = all[day]?.[key];
        if (!cell) return { ok: 0, fail: 0 };
        total.n += cell.n; total.ok += cell.ok; total.fail += cell.fail; total.ms += cell.ms; total.timed += cell.timed;
        cell.b.forEach((count, index) => { total.b[index] += count; });
        for (const [name, count] of Object.entries(cell.codes || {})) total.codes[name] = (total.codes[name] || 0) + count;
        return { ok: cell.ok, fail: cell.fail };
      });
      return {
        key, label: labelOf(key), calls: total.n, ok: total.ok, failed: total.fail,
        failureRate: total.n ? Math.round(total.fail / total.n * 1000) / 10 : 0,
        medianSeconds: percentile(total.b, 0.5), p95Seconds: percentile(total.b, 0.95),
        codes: Object.entries(total.codes).map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count),
        series,
      };
    }).sort((a, b) => b.calls - a.calls || a.label.localeCompare(b.label, 'nl'));
    const calls = tools.reduce((sum, tool) => sum + tool.calls, 0), failed = tools.reduce((sum, tool) => sum + tool.failed, 0);
    return { days: wanted, calls, succeeded: calls - failed, failed, failureRate: calls ? Math.round(failed / calls * 1000) / 10 : 0, tools, generatedAt: new Date(at).toISOString() };
  }

  return { record, middleware, prune, summary, flush, file };
}

module.exports = { FILENAME, LABELS, labelOf, createToolCalls };
