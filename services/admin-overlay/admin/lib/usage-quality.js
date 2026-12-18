'use strict';
// Kwaliteit en bereik van het gebruik, voor Inzicht → Gebruik:
// - responstijd per model en per week: de tijd tussen een vraag en het
//   opgeslagen antwoord, met een waarschuwing als een model trager wordt;
// - uploads per week en per soort bestand;
// - adoptie (actieve gebruikers ten opzichte van de doelgroep), kosten per
//   actieve gebruiker en het maandbudget.
//
// De queries lezen alleen tijdstippen, het model, de grootte en het soort
// bestand, en het gebruikers-id om verschillende gebruikers te tellen (dat
// verlaat de database niet). Geen tekst van vragen of antwoorden, geen
// bestandsnamen.
const { TIMEZONE, weekList } = require('./feedback-insights');

// Grenzen van de duurklassen voor responstijd, in seconden. De laatste klasse is "langer".
const LIMITS = Object.freeze([2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300]);
const MAX_MS = 30 * 60_000;
const KINDS = Object.freeze([
  ['pdf', 'PDF', 'pdf'],
  ['word', 'Word', 'word|msword|opendocument\\.text|rtf'],
  ['excel', 'Excel en CSV', 'sheet|excel|csv|opendocument\\.spreadsheet'],
  ['powerpoint', 'PowerPoint', 'presentation|powerpoint'],
  ['afbeelding', 'Afbeelding', '^image/'],
  ['audio', 'Audio en video', '^(audio|video)/'],
  ['tekst', 'Tekst', '^text/|json|xml|markdown'],
]);

const weekExpr = field => ({ $dateToString: { date: { $dateTrunc: { date: field, unit: 'week', startOfWeek: 'monday', timezone: TIMEZONE } }, format: '%Y-%m-%d', timezone: TIMEZONE } });

function responsePipeline({ since }) {
  const branches = LIMITS.map((limit, index) => ({ case: { $lte: ['$ms', limit * 1000] }, then: index }));
  return [
    { $match: { isCreatedByUser: false, createdAt: { $gte: since }, parentMessageId: { $type: 'string' }, model: { $type: 'string' } } },
    { $project: { _id: 0, user: 1, model: 1, conversationId: 1, parentMessageId: 1, createdAt: 1 } },
    { $lookup: {
      from: 'messages', let: { parent: '$parentMessageId', conversation: '$conversationId' },
      pipeline: [
        { $match: { $expr: { $and: [{ $eq: ['$messageId', '$$parent'] }, { $eq: ['$conversationId', '$$conversation'] }] } } },
        { $project: { _id: 0, createdAt: 1, isCreatedByUser: 1 } },
        { $limit: 1 },
      ],
      as: 'parent',
    } },
    { $unwind: '$parent' },
    { $match: { 'parent.isCreatedByUser': true } },
    { $project: { user: 1, model: 1, week: weekExpr('$createdAt'), ms: { $subtract: ['$createdAt', '$parent.createdAt'] } } },
    { $match: { ms: { $gt: 0, $lte: MAX_MS } } },
    { $project: { user: 1, model: 1, week: 1, bucket: { $switch: { branches, default: LIMITS.length } } } },
    { $group: { _id: { week: '$week', model: '$model', bucket: '$bucket' }, count: { $sum: 1 }, users: { $addToSet: '$user' } } },
    { $group: { _id: { week: '$_id.week', model: '$_id.model' }, buckets: { $push: { bucket: '$_id.bucket', count: '$count' } }, users: { $push: '$users' } } },
    { $project: { _id: 0, week: '$_id.week', model: '$_id.model', buckets: 1,
      users: { $size: { $reduce: { input: '$users', initialValue: [], in: { $setUnion: ['$$value', '$$this'] } } } } } },
  ];
}

function uploadPipeline({ since }) {
  const branches = KINDS.map(([key, , pattern]) => ({ case: { $regexMatch: { input: { $toLower: { $ifNull: ['$type', ''] } }, regex: pattern } }, then: key }));
  return [
    { $match: { createdAt: { $gte: since } } },
    { $project: { _id: 0, user: 1, week: weekExpr('$createdAt'), bytes: { $ifNull: ['$bytes', 0] }, kind: { $switch: { branches, default: 'overig' } } } },
    { $facet: {
      weeks: [{ $group: { _id: '$week', count: { $sum: 1 }, bytes: { $sum: '$bytes' }, users: { $addToSet: '$user' } } }, { $project: { _id: 0, week: '$_id', count: 1, bytes: 1, users: { $size: '$users' } } }],
      kinds: [{ $group: { _id: '$kind', count: { $sum: 1 }, bytes: { $sum: '$bytes' }, users: { $addToSet: '$user' } } }, { $project: { _id: 0, kind: '$_id', count: 1, bytes: 1, users: { $size: '$users' } } }],
    } },
  ];
}

function percentile(buckets, share) {
  const total = buckets.reduce((sum, n) => sum + n, 0);
  if (!total) return null;
  let seen = 0;
  for (let index = 0; index < buckets.length; index++) {
    seen += buckets[index];
    if (seen >= total * share) return index < LIMITS.length ? LIMITS[index] : null;
  }
  return null;
}

/**
 * Responstijd per model: mediaan en 95e percentiel per week (als bovengrens van
 * een duurklasse), en of de laatste week trager is dan de vier weken ervoor.
 */
function summarizeResponses(rows, { weeks, minGroup, slowFactor = 1.5, minAnswers = 20 }) {
  const models = new Map();
  for (const row of rows || []) {
    if (!weeks.includes(row.week)) continue;
    const buckets = new Array(LIMITS.length + 1).fill(0);
    for (const item of row.buckets || []) if (Number.isInteger(item.bucket) && item.bucket >= 0 && item.bucket <= LIMITS.length) buckets[item.bucket] += Number(item.count) || 0;
    const entry = models.get(row.model) || { model: row.model, weeks: {}, raw: {} };
    entry.raw[row.week] = { buckets, users: row.users };
    models.set(row.model, entry);
  }
  const current = weeks[weeks.length - 1];
  const previous = weeks.slice(-5, -1);
  const out = [];
  for (const entry of models.values()) {
    let total = 0;
    for (const week of weeks) {
      const raw = entry.raw[week];
      if (!raw) continue;
      const count = raw.buckets.reduce((sum, n) => sum + n, 0);
      total += count;
      entry.weeks[week] = raw.users < minGroup ? { hidden: true } : { answers: count, median: percentile(raw.buckets, 0.5), p95: percentile(raw.buckets, 0.95), over: raw.buckets[LIMITS.length] };
    }
    const sum = list => list.reduce((acc, week) => { const raw = entry.raw[week]; if (raw) raw.buckets.forEach((n, i) => { acc[i] += n; }); return acc; }, new Array(LIMITS.length + 1).fill(0));
    const now = sum([current]), before = sum(previous);
    const nowCount = now.reduce((a, b) => a + b, 0), beforeCount = before.reduce((a, b) => a + b, 0);
    const nowMedian = percentile(now, 0.5), beforeMedian = percentile(before, 0.5);
    const visible = (entry.raw[current]?.users || 0) >= minGroup;
    const slower = visible && nowCount >= minAnswers && beforeCount >= minAnswers && nowMedian !== null && beforeMedian !== null && nowMedian >= beforeMedian * slowFactor;
    out.push({ model: entry.model, answers: total, weeks: entry.weeks, current: visible ? { median: nowMedian, answers: nowCount } : { hidden: true }, before: { median: beforeMedian, answers: beforeCount }, slower });
  }
  return out.sort((a, b) => b.answers - a.answers || a.model.localeCompare(b.model));
}

function summarizeUploads(result, { weeks, minGroup }) {
  const [facets] = result?.length ? result : [{ weeks: [], kinds: [] }];
  const perWeek = new Map((facets.weeks || []).map(row => [row.week, row]));
  const labels = Object.fromEntries([...KINDS.map(([key, label]) => [key, label]), ['overig', 'Overig']]);
  return {
    weeks: weeks.map(week => {
      const row = perWeek.get(week);
      if (!row) return { week, count: 0, bytes: 0 };
      return row.users < minGroup ? { week, hidden: true } : { week, count: row.count, bytes: row.bytes, users: row.users };
    }),
    kinds: (facets.kinds || []).filter(row => row.users >= minGroup).map(row => ({ kind: row.kind, label: labels[row.kind] || row.kind, count: row.count, bytes: row.bytes }))
      .sort((a, b) => b.count - a.count),
    hiddenKinds: (facets.kinds || []).filter(row => row.users < minGroup).length,
  };
}

/**
 * Adoptie, kosten per actieve gebruiker en budget voor de lopende maand.
 * `usage` is het maandoverzicht uit usage-insights (months en models).
 */
function reach({ usage, targetUsers = 0, budget = 0, now = Date.now() }) {
  const months = usage?.months || [];
  const current = months[months.length - 1] || null;
  const previous = months[months.length - 2] || null;
  const monthCost = month => (usage?.models || []).reduce((sum, model) => sum + (model.months?.[month]?.cost || 0), 0);
  const date = new Date(now);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map(p => [p.type, p.value]));
  const daysInMonth = new Date(Date.UTC(Number(parts.year), Number(parts.month), 0)).getUTCDate();
  const dayOfMonth = Number(parts.day);
  const out = { month: current?.month || null, costs: usage?.costs || 'not_configured' };
  if (current && !current.hidden) {
    out.activeUsers = current.users;
    if (targetUsers > 0) out.adoption = Math.round(current.users / targetUsers * 1000) / 10;
  }
  if (previous && !previous.hidden) out.previousActiveUsers = previous.users;
  if (usage?.costs === 'ok' && current) {
    const cost = monthCost(current.month);
    out.cost = Math.round(cost * 100) / 100;
    out.projected = Math.round(cost / Math.max(1, dayOfMonth) * daysInMonth * 100) / 100;
    if (!current.hidden && current.users) out.costPerUser = Math.round(cost / current.users * 100) / 100;
    if (previous && !previous.hidden && previous.users) out.previousCostPerUser = Math.round(monthCost(previous.month) / previous.users * 100) / 100;
    if (budget > 0) {
      out.budget = budget;
      out.budgetUsed = Math.round(cost / budget * 1000) / 10;
      out.budgetProjected = Math.round(out.projected / budget * 1000) / 10;
      out.budgetState = cost >= budget ? 'ernstig' : out.projected >= budget ? 'waarschuwing' : out.projected >= budget * 0.8 ? 'info' : 'ok';
    }
  }
  return out;
}

function createUsageQuality({ source, settings, usage, now = Date.now, cacheMs = 15 * 60_000, weeks = 9 }) {
  let cached = null;
  async function overview({ fresh = false } = {}) {
    const values = settings.values();
    if (!values.usageEnabled) { const error = new Error('Het overzicht van gebruik staat uit'); error.code = 'DISABLED'; throw error; }
    const key = `${values.minGroup}:${values.slowFactor}:${values.targetUsers}:${values.monthlyBudget}`;
    if (!fresh && cached && cached.key === key && now() - cached.at < cacheMs) return cached.value;
    const list = weekList(now(), weeks);
    const since = new Date(`${list[0]}T00:00:00Z`);
    since.setUTCDate(since.getUTCDate() - 1);
    const settled = await Promise.allSettled([
      source.aggregate('messages', responsePipeline({ since })),
      source.aggregate('files', uploadPipeline({ since })),
      usage ? usage.overview() : Promise.resolve(null),
    ]);
    const [responses, uploads, monthly] = settled.map(item => (item.status === 'fulfilled' ? item.value : null));
    for (const item of settled) if (item.status === 'rejected') console.error(`[inzicht] Kwaliteit: ${item.reason?.code || 'FOUT'}`);
    if (settled.every(item => item.status === 'rejected')) throw settled[0].reason;
    const value = {
      weeks: list,
      responses: responses ? summarizeResponses(responses, { weeks: list, minGroup: values.minGroup, slowFactor: values.slowFactor / 100 }) : null,
      uploads: uploads ? summarizeUploads(uploads, { weeks: list, minGroup: values.minGroup }) : null,
      reach: reach({ usage: monthly, targetUsers: values.targetUsers, budget: values.monthlyBudget, now: now() }),
      limits: LIMITS, minGroup: values.minGroup, slowFactor: values.slowFactor,
      generatedAt: new Date(now()).toISOString(),
    };
    cached = { key, at: now(), value };
    return value;
  }
  return { overview };
}

module.exports = { LIMITS, KINDS, responsePipeline, uploadPipeline, percentile, summarizeResponses, summarizeUploads, reach, createUsageQuality };
