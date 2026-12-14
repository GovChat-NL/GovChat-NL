'use strict';

const { workflowFunctionSource } = require('./workflow-function-source');
const { limburgPublicLinks, renderWorkflows } = require('./openbesluitvorming-public-links');
const { applySearchPerformance } = require('./openbesluitvorming-search-performance');
const { readPreviewConfig } = require('./openbesluitvorming-preview-config');

const PREVIEW_RULE = 'Citeer beschikbare openbare documentlinks, bij voorkeur source.public_url. Voor de server-side geconfigureerde previewbron is public_url de webpreview; gebruik original_download_url, download_url, pdf_url en /Document/View/ daar niet als gewone bronverwijzing. Verzin of herschrijf geen URL of rapport-/vergadering-ID. Als voor die bron public_url ontbreekt, vermeld dat de preview niet kon worden vastgesteld. Alleen bij een expliciet downloadverzoek mag je de afzonderlijke downloadlink aanbieden.';

// Kept self-contained for n8n. Numeric types are the portal's documented-by-client
// ObjectType enum: 7 Document, 5 ListEntry, 8 List/category, 2 AgendaItem, 1 Agenda.
function portalPreviewContext(result) {
  const uuid = value => typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    && value.toLowerCase() !== '00000000-0000-0000-0000-000000000000';
  if (result?.ObjectType !== 7 || !uuid(result.ObjectId) || !Array.isArray(result.Relations)) return null;
  const reports = new Set(), agendas = new Set(), items = new Set();
  for (const relation of result.Relations) {
    if (!relation || !uuid(relation.ObjectId)) continue;
    if (relation.ObjectType === 5) reports.add(relation.ObjectId.toLowerCase());
    else if (relation.ObjectType === 1) agendas.add(relation.ObjectId.toLowerCase());
    else if (relation.ObjectType === 2 && uuid(relation.AgendaId)) {
      agendas.add(relation.AgendaId.toLowerCase());
      items.add(relation.AgendaId.toLowerCase() + ':' + relation.ObjectId.toLowerCase());
    }
  }
  if (!reports.size && !agendas.size) return null;
  const contextId = [...(reports.size ? reports : agendas)].sort()[0];
  const agendaItem = !reports.size ? [...items].sort().find(item => item.startsWith(contextId + ':'))?.split(':')[1] : null;
  return { document_id: result.ObjectId.toLowerCase(), source: 'ibabs_public_portal',
    kind: reports.size ? 'report' : 'agenda', context_id: contextId,
    ...(agendaItem ? { agenda_item_id: agendaItem } : {}) };
}

// iBabs stores a document published on an agenda item and the same file in a
// report list (e.g. "Ingekomen stukken") as two document objects. When the exact
// document only has agenda relations, prefer the report copy's viewer if exactly
// one other result has the same title and extension and a report relation.
function reportTwinContext(exact, rows) {
  const context = portalPreviewContext(exact);
  if (!context || context.kind !== 'agenda') return context;
  const norm = value => typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase() : '';
  const title = norm(exact.Title);
  if (!title) return context;
  const twins = new Map();
  for (const row of rows) {
    if (row?.ObjectType !== 7 || typeof row.ObjectId !== 'string') continue;
    const id = row.ObjectId.toLowerCase();
    if (id === context.document_id || norm(row.Title) !== title || norm(row.Extension) !== norm(exact.Extension)) continue;
    const twin = portalPreviewContext(row);
    if (twin?.kind === 'report') twins.set(id, twin);
  }
  if (twins.size !== 1) return context; // Ambiguous or absent: keep the agenda preview.
  const [twin] = twins.values();
  return { document_id: context.document_id, source: context.source, kind: 'report',
    context_id: twin.context_id, viewer_document_id: twin.document_id };
}

async function resolvePortalPreview(source, post, budget, config) {
  const parts = /^document:ibabs:(provincie|gemeente|waterschap):([A-Za-z0-9_-]{1,100}):([0-9a-f-]{36})$/i.exec(source.source_id || '');
  if (config.adapter === 'none' || !parts || parts[2] !== config.source_key) return { status: 'unresolved' };
  const doc = parts[3].toLowerCase();
  if (!doc || typeof source.title !== 'string' || !source.title.trim()) return { status: 'unresolved' };
  const query = source.title.trim().replace(/\.pdf$/i, '').replace(/_/g, ' ').slice(0, 500);
  const matches = [], seen = [];
  let signature;
  for (let page = 1; page <= 3; page++) {
    const remaining = budget.deadline - Date.now();
    if (remaining <= 0) return { status: 'lookup_budget_exceeded' };
    const response = await post({ Page: page, NumberOfItemsPerPage: 100, Query: query,
      AgendaTypeIds: [], ListIds: [], DateFrom: null, DateTo: null, OrderBy: 0, ShowDocumentsOnly: true },
    Math.min(4000, remaining));
    const pager = response?.Pager, rows = response?.Results;
    if (!pager || !Array.isArray(rows) || !['CurrentPage', 'TotalNumberOfItems', 'TotalNumberOfPages', 'NumberOfItemsPerPage']
      .every(key => Number.isInteger(pager[key]))) throw new Error('Invalid portal search schema');
    const { CurrentPage: current, TotalNumberOfItems: total, TotalNumberOfPages: pages, NumberOfItemsPerPage: size } = pager;
    if (current !== page || total < 0 || size < 1 || size > 100 || rows.length > size
        || (total === 0 ? rows.length !== 0 || ![0, 1].includes(pages)
          : pages !== Math.ceil(total / size) || page > pages || rows.length !== Math.min(size, total - (page - 1) * size))) {
      throw new Error('Invalid portal paging');
    }
    const nextSignature = JSON.stringify([total, pages, size]);
    if (signature && signature !== nextSignature) throw new Error('Portal changed during lookup');
    signature = nextSignature;
    seen.push(...rows);
    matches.push(...rows.filter(row => row?.ObjectType === 7 && typeof row.ObjectId === 'string' && row.ObjectId.toLowerCase() === doc));
    if (page >= pages || total === 0) break;
    if (page === 3) return { status: 'unresolved' }; // Cannot prove identity uniqueness in a truncated list.
  }
  const rawContext = matches.length === 1 ? reportTwinContext(matches[0], seen) : null;
  const context = rawContext ? { ...rawContext, portal_url: config.portal_url, source_key: config.source_key } : null;
  if (!context) return { status: 'unresolved' };
  // The fresh portal context replaces a stored agenda viewer.
  const links = limburgPublicLinks({ ...source, public_url: null, original_url: null, preview_context: context }, config);
  return links?.public_url ? { status: 'resolved', context, links } : { status: 'unresolved' };
}

async function enrichPreviewResults(items, post, options = {}) {
  const config = options.config || readPreviewConfig(options.env || {});
  if (config.adapter === 'none') return items; // No hidden requests or result mutations.
  const budget = { deadline: Date.now() + (options.budgetMs ?? 20000), lookups: 0 };
  const jobs = [], pending = new Map();
  for (const item of items) {
    for (const result of Array.isArray(item.json?.results) ? item.json.results : []) {
      const source = result.source;
      if (source?.source_key !== config.source_key) continue;
      const links = limburgPublicLinks(source, config);
      if (!links) {
        // Malformed Limburg identities may not expose a download as a preview.
        source.public_url = null;
        source.original_url = null;
        source.preview_status = 'unresolved';
        continue;
      }
      Object.assign(source, links);
      // An agenda viewer is usable, but a report viewer is preferred when the portal has one.
      const agendaFallback = /\/agenda\/document\//i.test(links.public_url || '');
      if (links.public_url && !agendaFallback) continue;
      jobs.push(async () => {
        let promise = pending.get(source.source_id);
        if (!promise) {
          if (budget.lookups >= 100 || Date.now() >= budget.deadline) {
            if (!agendaFallback) source.preview_status = 'lookup_budget_exceeded';
            return;
          }
          budget.lookups++;
          promise = resolvePortalPreview(source, post, budget, config).catch(() => ({ status: 'lookup_failed' }));
          pending.set(source.source_id, promise);
        }
        const resolved = await promise;
        if (agendaFallback && !/\/reports\/document\//i.test(resolved.links?.public_url || '')) return;
        source.preview_status = resolved.status;
        if (resolved.links) Object.assign(source, resolved.links, { preview_context: resolved.context });
      });
    }
  }
  let cursor = 0;
  await Promise.all([0, 1].map(async () => { while (cursor < jobs.length) await jobs[cursor++](); }));
  return items;
}

function applyPreviewWorkflow(workflow) {
  const output = workflow.nodes.find(node => node.id === 'ob-search-output');
  if (!output) throw new Error('Missing search output node');
  const name = '7. Resolve Configured Web Previews';
  let node = workflow.nodes.find(node => node.id === 'ob-search-previews');
  if (!node) {
    node = { id: 'ob-search-previews', name, type: 'n8n-nodes-base.code', typeVersion: 2, position: [900, 0], parameters: {} };
    workflow.nodes.push(node);
  }
  const previousName = node.name;
  node.name = name;
  if (previousName !== name) delete workflow.connections[previousName];
  node.parameters.jsCode = `const limburgPublicLinks = ${workflowFunctionSource(limburgPublicLinks)};
const readPreviewConfig = ${workflowFunctionSource(readPreviewConfig)};
const previewConfig = readPreviewConfig($env);
const portalPreviewContext = ${workflowFunctionSource(portalPreviewContext)};
const reportTwinContext = ${workflowFunctionSource(reportTwinContext)};
const resolvePortalPreview = ${workflowFunctionSource(resolvePortalPreview)};
const enrichPreviewResults = ${workflowFunctionSource(enrichPreviewResults)};
const https = require('https');
const post = (body, timeoutMs) => new Promise((resolve, reject) => {
  const data = JSON.stringify(body);
  const req = https.request(previewConfig.portal_url + '/search/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json',
      'Content-Length': Buffer.byteLength(data), 'User-Agent': 'GovChat-NL-Preview-Resolver/1.0' }
  }, res => {
    if (res.statusCode !== 200 || !String(res.headers['content-type'] || '').startsWith('application/json')) {
      res.resume(); reject(new Error('Unexpected portal response')); return;
    }
    const chunks = []; let size = 0;
    res.on('data', chunk => { size += chunk.length; if (size > 16 * 1024 * 1024) {
      req.destroy(new Error('Portal response size exceeded')); return;
    } chunks.push(chunk); });
    res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('Invalid portal JSON')); } });
    res.on('error', reject);
  });
  const timer = setTimeout(() => req.destroy(new Error('Portal lookup timed out')), timeoutMs);
  req.on('close', () => clearTimeout(timer)); req.on('error', reject); req.end(data);
});
return await enrichPreviewResults($input.all(), post, { config: previewConfig });`;
  workflow.connections[output.name] = { main: [[{ node: name, type: 'main', index: 0 }]] };
  return workflow;
}

function render() {
  const fs = require('node:fs'), path = require('node:path');
  const directory = path.resolve(__dirname, '../agents/n8n/workflows/openbesluitvorming');
  renderWorkflows(directory);
  const file = path.join(directory, 'openbesluitvorming-search.json');
  const workflow = JSON.parse(fs.readFileSync(file, 'utf8'));
  applySearchPerformance(workflow);
  fs.writeFileSync(file, JSON.stringify(applyPreviewWorkflow(workflow), null, 2) + '\n');
  const orchestrator = path.resolve(__dirname, '../agents/n8n/workflows/algemeen/orchestrator-litellm.json');
  const document = JSON.parse(fs.readFileSync(orchestrator, 'utf8'));
  const exported = Array.isArray(document) ? document[0] : document;
  for (const tool of exported.nodes.filter(n => n.name === 'openbesluitvorming_search_tool')) {
    tool.parameters.description = tool.parameters.description.replace('Citeer beschikbare oorspronkelijke document- en downloadlinks.', PREVIEW_RULE);
    const oldRule = 'Citeer voor Limburg uitsluitend source.public_url als documentbron: dit is de webpreview op het provinciale portaal. Gebruik original_download_url, download_url, pdf_url en /Document/View/ niet als gewone bronverwijzing; die downloaden het bestand. Verzin of herschrijf geen URL of rapport-/vergadering-ID. Als public_url ontbreekt, vermeld dat de preview niet kon worden vastgesteld. Alleen bij een expliciet downloadverzoek mag je de afzonderlijke downloadlink aanbieden.';
    tool.parameters.description = tool.parameters.description.replace(oldRule, PREVIEW_RULE);
  }
  fs.writeFileSync(orchestrator, JSON.stringify(document, null, 2) + '\n');
}

module.exports = { PREVIEW_RULE, portalPreviewContext, reportTwinContext, resolvePortalPreview, enrichPreviewResults, applyPreviewWorkflow, render };
if (require.main === module) render();
