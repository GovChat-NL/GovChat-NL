'use strict';
// Overzicht van gebruikersfeedback voor functioneel beheer (#336).
//
// Telt per week hoe vaak gebruikers een antwoord met duim omhoog of omlaag
// waardeerden, en splitst dat uit naar model, app en gebruikt hulpmiddel.
// De query leest alleen de waardering, het tijdstip, het model, het endpoint,
// de namen van hulpmiddelen en het gebruikers-id (dat laatste alleen om
// verschillende gebruikers te tellen; het verlaat de database niet). Tekst van
// vragen, antwoorden of toelichting wordt niet opgevraagd.
//
// Een week of onderdeel met minder verschillende gebruikers dan de minimale
// groepsgrootte wordt zonder aantallen teruggegeven.
const TIMEZONE = 'Europe/Amsterdam';
const DAY = 86_400_000;
const APPS = Object.freeze({ 'govchat-beleidskompas': 'Beleidskompas' });
// Wijzigingen aan de assistent die als markering op de tijdlijn komen.
const MARKERS = Object.freeze([
  [/^\/api\/orchestrator\/prompt\b/, 'Masterprompt gewijzigd'],
  [/^\/api\/orchestrator\/models\b/, 'Modelkeuze gewijzigd'],
  [/^\/api\/orchestrator\/name\b/, 'Naam van de assistent gewijzigd'],
  [/^\/api\/orchestrator\/tools\b/, 'Hulpmiddelen gewijzigd'],
  [/^\/api\/n8n\/disabled-workflows\b/, 'Hulpmiddelen gewijzigd'],
  [/^\/api\/config\/orchestrator\b/, 'Instellingen van de assistent gewijzigd'],
]);

// Maandag 00:00 in Nederlandse tijd van de week waarin `time` valt, als ISO-datum.
function weekStart(time) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
    .formatToParts(new Date(time)).map(part => [part.type, part.value]));
  const offset = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
  const day = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) - offset * DAY);
  return day.toISOString().slice(0, 10);
}
function weekList(now, weeks) {
  const last = Date.parse(`${weekStart(now)}T00:00:00Z`);
  return Array.from({ length: weeks }, (_, index) => new Date(last - (weeks - 1 - index) * 7 * DAY).toISOString().slice(0, 10));
}

function pipeline({ since, recentFrom }) {
  const counts = {
    up: { $sum: { $cond: [{ $eq: ['$rating', 'thumbsUp'] }, 1, 0] } },
    down: { $sum: { $cond: [{ $eq: ['$rating', 'thumbsDown'] }, 1, 0] } },
    users: { $addToSet: '$user' },
  };
  const shape = extra => ({ $project: { _id: 0, ...extra, up: 1, down: 1, users: { $size: '$users' } } });
  const byKey = field => [
    { $group: { _id: { key: field, recent: { $gte: ['$at', recentFrom] } }, ...counts } },
    shape({ key: '$_id.key', recent: '$_id.recent' }),
  ];
  return [
    { $match: { 'feedback.rating': { $in: ['thumbsUp', 'thumbsDown'] }, isCreatedByUser: { $ne: true }, updatedAt: { $gte: since } } },
    { $project: {
      _id: 0, user: 1, at: '$updatedAt', rating: '$feedback.rating',
      week: { $dateToString: { date: { $dateTrunc: { date: '$updatedAt', unit: 'week', startOfWeek: 'monday', timezone: TIMEZONE } }, format: '%Y-%m-%d', timezone: TIMEZONE } },
      model: { $ifNull: ['$model', ''] },
      // Apps met een eigen endpoint; al het andere is de chat. In de database samengevoegd,
      // zodat de telling van verschillende gebruikers per app klopt.
      app: { $cond: [{ $in: ['$endpoint', Object.keys(APPS)] }, '$endpoint', 'chat'] },
      tools: { $setUnion: [{ $map: {
        input: { $filter: { input: { $cond: [{ $isArray: '$content' }, '$content', []] }, as: 'part', cond: { $eq: ['$$part.type', 'tool_call'] } } },
        as: 'part', in: { $ifNull: ['$$part.tool_call.name', ''] },
      } }, []] },
    } },
    { $facet: {
      weeks: [{ $group: { _id: '$week', ...counts } }, shape({ week: '$_id' })],
      model: byKey('$model'),
      app: byKey('$app'),
      tool: [{ $unwind: '$tools' }, { $match: { tools: { $ne: '' } } }, ...byKey('$tools')],
    } },
  ];
}

const label = (dimension, key) => {
  if (dimension === 'app') return APPS[key] || 'Chat';
  return key || 'Onbekend';
};
// Alleen tellingen van groepen die groot genoeg zijn.
function cell(row, minGroup) {
  if (!row || row.up + row.down === 0) return null;
  if (row.users < minGroup) return { hidden: true };
  return { up: row.up, down: row.down };
}
function summarize(result, { weeks, minGroup, markers = [] }) {
  const [facets] = result.length ? result : [{ weeks: [], model: [], app: [], tool: [] }];
  const perWeek = new Map(facets.weeks.map(row => [row.week, row]));
  const groups = {};
  for (const dimension of ['model', 'app', 'tool']) {
    const merged = new Map();
    for (const row of facets[dimension] || []) {
      const entry = merged.get(row.key) || { key: row.key, recent: null, earlier: null };
      entry[row.recent ? 'recent' : 'earlier'] = { up: row.up, down: row.down, users: row.users };
      merged.set(row.key, entry);
    }
    groups[dimension] = [...merged.values()]
      .map(entry => ({ key: entry.key, label: label(dimension, entry.key), recent: cell(entry.recent, minGroup), earlier: cell(entry.earlier, minGroup) }))
      .filter(entry => entry.recent || entry.earlier)
      .sort((a, b) => ((b.recent?.up ?? 0) + (b.recent?.down ?? 0)) - ((a.recent?.up ?? 0) + (a.recent?.down ?? 0)) || a.label.localeCompare(b.label, 'nl'));
  }
  return {
    weeks: weeks.map(week => ({ week, ...(cell(perWeek.get(week), minGroup) || { up: 0, down: 0 }) })),
    groups, markers, minGroup,
  };
}

function markersFrom(entries, since) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    if (!entry || entry.event !== 'wijziging' || !(entry.status < 400) || Date.parse(entry.at) < since) continue;
    const match = MARKERS.find(([pattern]) => pattern.test(String(entry.route || '')));
    if (!match) continue;
    // Eén markering per soort wijziging per dag.
    const id = `${String(entry.at).slice(0, 10)} ${match[1]}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ at: entry.at, week: weekStart(Date.parse(entry.at)), label: match[1] });
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function createFeedbackInsights({ source, settings, audit, now = Date.now, cacheMs = 5 * 60_000 }) {
  let cached = null;
  async function overview({ fresh = false } = {}) {
    const values = settings.values();
    if (!values.feedbackEnabled) { const error = new Error('Het overzicht van waarderingen staat uit'); error.code = 'DISABLED'; throw error; }
    const key = `${values.weeks}:${values.minGroup}`;
    if (!fresh && cached && cached.key === key && now() - cached.at < cacheMs) return cached.value;
    const weeks = weekList(now(), values.weeks);
    const since = new Date(`${weeks[0]}T00:00:00Z`);
    since.setUTCDate(since.getUTCDate() - 1); // ruim genoeg voor het tijdzoneverschil; de week-indeling doet de database
    const recentFrom = new Date(`${weeks[Math.max(0, weeks.length - 4)]}T00:00:00Z`);
    const result = await source.aggregate('messages', pipeline({ since, recentFrom }));
    const markers = markersFrom(audit?.list?.(1000) || [], since.getTime());
    const value = { ...summarize(result, { weeks, minGroup: values.minGroup, markers }), recentFrom: weeks[Math.max(0, weeks.length - 4)], generatedAt: new Date(now()).toISOString() };
    cached = { key, at: now(), value };
    return value;
  }
  return { overview };
}

module.exports = { TIMEZONE, APPS, weekStart, weekList, pipeline, summarize, markersFrom, createFeedbackInsights };
