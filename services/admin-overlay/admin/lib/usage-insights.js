'use strict';
// Overzicht van gebruik en kosten per maand voor bestuur en budget (#337).
//
// Uit de gesprekkendatabase: actieve gebruikers, gesprekken en berichten per
// maand, en het gebruik per app en per hulpmiddel. De query leest alleen het
// tijdstip, het gebruikers-id (alleen om verschillende gebruikers te tellen;
// het verlaat de database niet), het gesprek-id, het endpoint en de namen van
// hulpmiddelen. Tekst van vragen of antwoorden wordt niet opgevraagd.
//
// Uit LiteLLM: verzoeken, tokens en geschatte kosten per model. Die zijn al
// opgeteld per dag en model en bevatten geen gebruikersgegevens.
//
// Een maand of onderdeel met minder verschillende gebruikers dan de minimale
// groepsgrootte wordt zonder aantallen teruggegeven.
const { TIMEZONE, APPS } = require('./feedback-insights');

function monthOf(time) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit' })
    .formatToParts(new Date(time)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}`;
}
function monthList(now, months) {
  const [year, month] = monthOf(now).split('-').map(Number);
  return Array.from({ length: months }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - (months - 1 - index), 1));
    return date.toISOString().slice(0, 7);
  });
}

function pipeline({ since }) {
  const sizes = fields => ({ $project: { _id: 0, month: '$_id.month', key: '$_id.key', ...Object.fromEntries(fields.map(field => [field, { $size: `$${field}` }])), count: 1 } });
  return [
    { $match: { createdAt: { $gte: since } } },
    { $project: {
      _id: 0, user: 1, conversation: '$conversationId', question: { $eq: ['$isCreatedByUser', true] },
      month: { $dateToString: { date: '$createdAt', format: '%Y-%m', timezone: TIMEZONE } },
      app: { $cond: [{ $in: ['$endpoint', Object.keys(APPS)] }, '$endpoint', 'chat'] },
      tools: { $map: {
        input: { $filter: { input: { $cond: [{ $isArray: '$content' }, '$content', []] }, as: 'part', cond: { $eq: ['$$part.type', 'tool_call'] } } },
        as: 'part', in: { $ifNull: ['$$part.tool_call.name', ''] },
      } },
    } },
    { $facet: {
      months: [
        { $match: { question: true } },
        { $group: { _id: { month: '$month' }, users: { $addToSet: '$user' }, conversations: { $addToSet: '$conversation' }, count: { $sum: 1 } } },
        sizes(['users', 'conversations']),
      ],
      app: [
        { $match: { question: true } },
        { $group: { _id: { month: '$month', key: '$app' }, users: { $addToSet: '$user' }, conversations: { $addToSet: '$conversation' }, count: { $sum: 1 } } },
        sizes(['users', 'conversations']),
      ],
      tool: [
        { $unwind: '$tools' }, { $match: { tools: { $ne: '' } } },
        { $group: { _id: { month: '$month', key: '$tools' }, users: { $addToSet: '$user' }, count: { $sum: 1 } } },
        sizes(['users']),
      ],
    } },
  ];
}

const appLabel = key => APPS[key] || 'Chat';

function summarizeConversations(result, { months, minGroup }) {
  const [facets] = result.length ? result : [{ months: [], app: [], tool: [] }];
  const perMonth = new Map((facets.months || []).map(row => [row.month, row]));
  const monthRows = months.map(month => {
    const row = perMonth.get(month);
    if (!row) return { month, users: 0, conversations: 0, questions: 0 };
    if (row.users < minGroup) return { month, hidden: true };
    return { month, users: row.users, conversations: row.conversations, questions: row.count };
  });
  const groups = {};
  for (const dimension of ['app', 'tool']) {
    const byKey = new Map();
    for (const row of facets[dimension] || []) {
      if (!months.includes(row.month)) continue;
      const entry = byKey.get(row.key) || { key: row.key, label: dimension === 'app' ? appLabel(row.key) : (row.key || 'Onbekend'), months: {} };
      entry.months[row.month] = row.users < minGroup ? { hidden: true }
        : dimension === 'app' ? { users: row.users, conversations: row.conversations, questions: row.count } : { users: row.users, calls: row.count };
      byKey.set(row.key, entry);
    }
    const weight = entry => Object.values(entry.months).reduce((sum, cell) => sum + (cell.questions || cell.calls || 0), 0);
    groups[dimension] = [...byKey.values()].sort((a, b) => weight(b) - weight(a) || a.label.localeCompare(b.label, 'nl'));
  }
  return { months: monthRows, groups };
}

// LiteLLM levert per dag een uitsplitsing per modelgroep (de modelnaam die de chat
// gebruikt). Hier opgeteld per maand.
function summarizeSpend(days, months) {
  const models = new Map();
  for (const day of days || []) {
    const month = String(day?.date || '').slice(0, 7);
    if (!months.includes(month)) continue;
    const breakdown = day.breakdown || {};
    const groups = Object.keys(breakdown.model_groups || {}).length ? breakdown.model_groups : (breakdown.models || {});
    for (const [name, entry] of Object.entries(groups)) {
      const metrics = entry?.metrics || {};
      const model = models.get(name) || { model: name, months: {} };
      const cell = model.months[month] || { requests: 0, promptTokens: 0, completionTokens: 0, cost: 0 };
      cell.requests += Number(metrics.api_requests) || 0;
      cell.promptTokens += Number(metrics.prompt_tokens) || 0;
      cell.completionTokens += Number(metrics.completion_tokens) || 0;
      cell.cost += Number(metrics.spend) || 0;
      model.months[month] = cell;
      models.set(name, model);
    }
  }
  const total = model => Object.values(model.months).reduce((sum, cell) => sum + cell.cost, 0);
  return [...models.values()].map(model => {
    for (const cell of Object.values(model.months)) cell.cost = Math.round(cell.cost * 100) / 100;
    return model;
  }).sort((a, b) => total(b) - total(a) || a.model.localeCompare(b.model));
}

// CSV voor een rapportage: puntkomma als scheidingsteken en een decimale komma,
// zodat Excel in het Nederlands het goed opent. Velden die met een formuleteken
// beginnen krijgen een apostrof, zodat een spreadsheet ze niet uitvoert.
function csvField(value) {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'number' ? String(value).replace('.', ',') : String(value);
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function toCsv(overview, month) {
  const header = ['onderdeel', 'soort', 'maand', 'actieve gebruikers', 'gesprekken', 'vragen', 'aanroepen', 'verzoeken', 'invoertokens', 'uitvoertokens', 'geschatte kosten (USD)'];
  const rows = [];
  const wanted = m => !month || m === month;
  const hidden = 'te klein';
  for (const row of overview.months.filter(r => wanted(r.month))) {
    rows.push(['Totaal', 'totaal', row.month, row.hidden ? hidden : row.users, row.hidden ? hidden : row.conversations, row.hidden ? hidden : row.questions, null, null, null, null, null]);
  }
  for (const [dimension, kind] of [['app', 'app'], ['tool', 'hulpmiddel']]) {
    for (const entry of overview.groups[dimension]) {
      for (const [m, cell] of Object.entries(entry.months).filter(([m]) => wanted(m)).sort()) {
        rows.push([entry.label, kind, m, cell.hidden ? hidden : cell.users, cell.hidden ? null : cell.conversations ?? null, cell.hidden ? null : cell.questions ?? null, cell.hidden ? null : cell.calls ?? null, null, null, null, null]);
      }
    }
  }
  for (const model of overview.models || []) {
    for (const [m, cell] of Object.entries(model.months).filter(([m]) => wanted(m)).sort()) {
      rows.push([model.model, 'model', m, null, null, null, null, cell.requests, cell.promptTokens, cell.completionTokens, cell.cost]);
    }
  }
  return `﻿${[header, ...rows].map(row => row.map(csvField).join(';')).join('\r\n')}\r\n`;
}

function createUsageInsights({ source, spend, settings, now = Date.now, cacheMs = 5 * 60_000 }) {
  let cached = null;
  async function overview({ fresh = false } = {}) {
    const values = settings.values();
    if (!values.usageEnabled) { const error = new Error('Het overzicht van gebruik staat uit'); error.code = 'DISABLED'; throw error; }
    const key = `${values.usageMonths}:${values.minGroup}`;
    if (!fresh && cached && cached.key === key && now() - cached.at < cacheMs) return cached.value;
    const months = monthList(now(), values.usageMonths);
    const since = new Date(`${months[0]}-01T00:00:00Z`);
    since.setUTCDate(since.getUTCDate() - 1); // ruim genoeg voor het tijdzoneverschil; de maandindeling doet de database
    const [result, costs] = await Promise.all([
      source.aggregate('messages', pipeline({ since })),
      spend?.configured ? spend.daily({ from: `${months[0]}-01`, to: new Date(now()).toISOString().slice(0, 10) }).then(
        days => ({ status: 'ok', models: summarizeSpend(days, months) }),
        error => { console.error(`[inzicht] Kosten uit LiteLLM: ${error.code || 'FOUT'}${error.status ? ` ${error.status}` : ''}`); return { status: 'unavailable', models: [] }; },
      ) : Promise.resolve({ status: 'not_configured', models: [] }),
    ]);
    const value = {
      ...summarizeConversations(result, { months, minGroup: values.minGroup }),
      models: costs.models, costs: costs.status, minGroup: values.minGroup,
      generatedAt: new Date(now()).toISOString(),
    };
    cached = { key, at: now(), value };
    return value;
  }
  return { overview };
}

module.exports = { monthOf, monthList, pipeline, summarizeConversations, summarizeSpend, toCsv, csvField, createUsageInsights };
