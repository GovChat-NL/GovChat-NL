'use strict';
const { readPreviewConfig } = require('./openbesluitvorming-preview-config');

// Self-contained so the same implementation can be embedded in n8n Code nodes.
function limburgPublicLinks(payload, config = { adapter: 'none' }) {
  // Historical helper name; only the configured source/portal determine behavior.
  if (config.adapter !== 'ibabs_public_portal' || payload.source_key !== config.source_key) return null;
  const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const entity = new RegExp('^document:ibabs:(provincie|gemeente|waterschap):([A-Za-z0-9_-]{1,100}):(' + uuid + ')$', 'i').exec(payload.source_id || '');
  if (!entity || entity[2] !== config.source_key) return null;
  const documentId = entity[3].toLowerCase();
  if (documentId === '00000000-0000-0000-0000-000000000000') return null;
  const base = config.portal_url;
  const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const detail = payload.entity_detail || {};
  const source = payload.source_payload || {};
  const prior = Object.hasOwn(payload, 'original_download_url')
    ? payload.original_download_url
    : source.original_url || payload.original_url || payload.download_url || payload.pdf_url || null;
  const validUuid = value => typeof value === 'string' && new RegExp('^' + uuid + '$', 'i').test(value)
    && value.toLowerCase() !== '00000000-0000-0000-0000-000000000000';
  const validViewer = value => {
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return false;
    const match = new RegExp('^' + escapedBase + '/(?:Agenda|Reports)/Document/(' + uuid + ')\\?([^#]+)$', 'i').exec(value);
    if (!match || !validUuid(match[1])) return false;
    try {
      const pairs = match[2].split('&').map(pair => pair.split('=').map(decodeURIComponent));
      const ids = pairs.filter(pair => pair[0] === 'documentId');
      const items = pairs.filter(pair => pair[0] === 'agendaItemId');
      return ids.length === 1 && validUuid(ids[0][1]) && ids[0][1].toLowerCase() === documentId
        && (items.length === 0 || (items.length === 1 && validUuid(items[0][1])));
    } catch { return false; }
  };
  // Do not overwrite an explicit portal link supplied by the source/migration.
  const existing = [payload.public_url, payload.original_url, source.public_url, source.original_url, detail.sourceUrl].find(validViewer);
  let publicUrl = existing;
  const context = payload.preview_context;
  if (!publicUrl && context?.source === config.adapter && context.portal_url === base
      && context.source_key === config.source_key && validUuid(context.document_id)
      && context.document_id.toLowerCase() === documentId && validUuid(context.context_id)
      && ['report', 'agenda'].includes(context.kind)
      && (context.agenda_item_id == null || validUuid(context.agenda_item_id))
      && (context.viewer_document_id == null || (context.kind === 'report' && validUuid(context.viewer_document_id)))) {
    // iBabs gives the report copy of an agenda document its own document ID.
    const viewerId = context.viewer_document_id ? context.viewer_document_id.toLowerCase() : documentId;
    publicUrl = base + '/' + (context.kind === 'report' ? 'Reports' : 'Agenda') + '/Document/'
      + context.context_id.toLowerCase() + '?documentId=' + viewerId;
    if (context.kind === 'agenda' && context.agenda_item_id) publicUrl += '&agendaItemId=' + context.agenda_item_id.toLowerCase();
  }
  if (!publicUrl) {
    const references = [payload.meeting_id, payload.referenced_by, detail.meetingId, detail.meeting_id, source.is_referenced_by];
    for (const reference of references) {
      const match = new RegExp('^(meeting|motion):ibabs:(provincie|gemeente|waterschap):([A-Za-z0-9_-]{1,100}):(' + uuid + ')$', 'i').exec(reference || '');
      if (!match || match[2] !== entity[1] || match[3] !== config.source_key || !validUuid(match[4])) continue;
      const route = match[1].toLowerCase() === 'motion' ? 'Reports' : 'Agenda';
      publicUrl = base + '/' + route + '/Document/' + match[4].toLowerCase() + '?documentId=' + documentId;
      break;
    }
  }
  // Missing context is resolved from the portal separately, never via a download URL.
  publicUrl ||= null;
  return { public_url: publicUrl, original_url: publicUrl, original_download_url: prior,
    preview_status: publicUrl ? 'resolved' : 'unresolved' };
}

function renderWorkflows(directory) {
  const fs = require('node:fs');
  const path = require('node:path');
  const helper = limburgPublicLinks.toString().replace(/\r\n/g, '\n');
  const markerStart = '// BEGIN LIMBURG PUBLIC LINKS';
  const markerEnd = '// END LIMBURG PUBLIC LINKS';
  for (const [file, nodeName] of [
    ['openbesluitvorming-search.json', '6. Dynamic Cut-off, Coverage And Provenance'],
    ['openbesluitvorming-document-worker.json', '9. Mean Pool And Build Point'],
  ]) {
    const filename = path.join(directory, file);
    const document = JSON.parse(fs.readFileSync(filename, 'utf8'));
    const workflow = Array.isArray(document) ? document[0] : document;
    const node = workflow.nodes.find(item => item.name === nodeName);
    if (!node) throw new Error('Missing node: ' + nodeName);
    let code = node.parameters.jsCode.replaceAll('limburgPublicLinks(p,previewConfig)', 'limburgPublicLinks(p)')
      .replaceAll('limburgPublicLinks(entry.json.point.payload,previewConfig)', 'limburgPublicLinks(entry.json.point.payload)');
    const start = code.indexOf(markerStart);
    if (start !== -1) {
      const end = code.indexOf(markerEnd, start);
      if (end === -1) throw new Error('Incomplete helper marker');
      // Replace only the shared helper; preserve the richer search/metadata code.
      code = code.slice(0, start) + code.slice(end + markerEnd.length + 1);
    }
    code = code.replace(/^const previewConfig=[^\n]+;\n/, '');
    code = markerStart + '\n' + helper + '\nconst readPreviewConfig = ' + readPreviewConfig.toString().replace(/\r\n/g, '\n')
      + ';\n' + markerEnd + '\nconst previewConfig=readPreviewConfig(typeof $env === "undefined" ? {} : $env);\n' + code;
    if (file.includes('search')) {
      const old = 'original_url:p.original_url||p.download_url||p.pdf_url||null,';
      const legacy = 'public_url:limburgPublicLinks(p)?.public_url||p.public_url||null,original_url:limburgPublicLinks(p)?.original_url||p.original_url||p.download_url||p.pdf_url||null,original_download_url:limburgPublicLinks(p)?.original_download_url||p.original_download_url||null,';
      const replacement = 'public_url:limburgPublicLinks(p)?limburgPublicLinks(p).public_url:p.public_url||null,original_url:limburgPublicLinks(p)?limburgPublicLinks(p).original_url:p.original_url||p.download_url||p.pdf_url||null,original_download_url:limburgPublicLinks(p)?limburgPublicLinks(p).original_download_url:p.original_download_url||null,preview_status:limburgPublicLinks(p)?.preview_status||null,';
      if (code.includes(replacement)) { /* Already rendered. */ }
      else if (code.includes(legacy)) code = code.replace(legacy, replacement);
      else if (code.includes(old)) code = code.replace(old, replacement);
      else throw new Error('Search output shape changed');
    } else {
      const insertion = 'for (const entry of output) { if (entry.json?.point?.payload) { const links = limburgPublicLinks(entry.json.point.payload); if (links) Object.assign(entry.json.point.payload, links); } }\n';
      if (!code.includes(insertion)) {
        if (!code.endsWith('return output;')) throw new Error('Worker output shape changed');
        code = code.slice(0, -'return output;'.length) + insertion + 'return output;';
      }
    }
    code = code.replace(/limburgPublicLinks\(p\)/g, 'limburgPublicLinks(p,previewConfig)')
      .replace('limburgPublicLinks(entry.json.point.payload)', 'limburgPublicLinks(entry.json.point.payload,previewConfig)');
    node.parameters.jsCode = code;
    fs.writeFileSync(filename, JSON.stringify(document, null, 2) + '\n');
    console.log('Rendered ' + file);
  }
}

async function backfill({ apply, backupPath }) {
  const fs = require('node:fs');
  const config = readPreviewConfig(process.env);
  if (config.adapter === 'none') throw new Error('Enable OBV_PREVIEW_ADAPTER and configure source/portal before backfill');
  if (apply && !process.env.QDRANT_COLLECTION) throw new Error('Applying changes requires an explicit QDRANT_COLLECTION');
  if (apply && (!backupPath || backupPath.startsWith('--'))) throw new Error('Applying changes requires --backup with a new backup path');
  const base = (process.env.QDRANT_URL || 'http://qdrant:6333').replace(/\/$/, '');
  const collection = process.env.QDRANT_COLLECTION || 'openraadsinformatie_v1';
  const url = base + '/collections/' + encodeURIComponent(collection);
  const request = async (endpoint, body) => {
    const response = await fetch(url + endpoint, {
      method: 'POST', headers: {
        'Content-Type': 'application/json',
        ...(process.env.QDRANT_API_KEY ? { 'api-key': process.env.QDRANT_API_KEY } : {}),
      }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
    });
    const result = await response.json();
    if (!response.ok || result.status !== 'ok') throw new Error(JSON.stringify(result));
    return result.result;
  };
  const fd = apply ? fs.openSync(backupPath, 'wx', 0o600) : null;
  let offset;
  const counts = { examined: 0, changed: 0, agenda: 0, reports: 0, unresolved: 0, applied: apply };
  try {
    do {
      const page = await request('/points/scroll', {
        limit: 500, offset, with_payload: true, with_vector: false,
        filter: { must: [{ key: 'source_key', match: { value: config.source_key } }, { key: 'entity_type', match: { value: 'Document' } }] },
      });
      const operations = [];
      for (const point of page.points) {
        counts.examined++;
        const links = limburgPublicLinks(point.payload, config);
        if (!links) continue;
        const route = links.public_url?.toLowerCase().includes('/agenda/') ? 'agenda' : links.public_url?.toLowerCase().includes('/reports/') ? 'reports' : 'unresolved';
        counts[route]++;
        if (Object.keys(links).every(key => point.payload[key] === links[key])) continue;
        counts.changed++;
        if (apply) {
          const previous = {}, missing = [];
          for (const key of Object.keys(links)) {
            if (Object.hasOwn(point.payload, key)) previous[key] = point.payload[key];
            else missing.push(key);
          }
          fs.writeSync(fd, JSON.stringify({ id: point.id, previous, missing }) + '\n');
          operations.push({ set_payload: { points: [point.id], payload: links } });
        }
      }
      if (operations.length) {
        fs.fsyncSync(fd); // Make rollback metadata durable before changing Qdrant.
        await request('/points/batch?wait=true', { operations });
      }
      offset = page.next_page_offset;
    } while (offset);
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  console.log(JSON.stringify(counts, null, 2));
  return counts;
}

module.exports = { limburgPublicLinks, renderWorkflows, backfill };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === '--render-workflows' && args[1]) renderWorkflows(args[1]);
  else if (args[0] === '--backfill') {
    backfill({ apply: args.includes('--apply'), backupPath: args.includes('--backup') ? args[args.indexOf('--backup') + 1] : null })
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  } else {
    console.error('Use --render-workflows DIRECTORY or --backfill [--apply --backup FILE]');
    process.exitCode = 2;
  }
}
