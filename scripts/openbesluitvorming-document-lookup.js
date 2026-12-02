'use strict';

const { workflowFunctionSource } = require('./workflow-function-source');

function documentReferences(config) {
  const values = [config.query, ...(config.query_variants || [])];
  const refs = new Set();
  for (const value of values) for (const match of String(value).matchAll(/\bDOC[-\s]?(\d{6,12})\b/gi)) refs.add('DOC-' + match[1]);
  return [...refs].slice(0, 4);
}

async function lookupDocumentReferences(config, post) {
  const references = documentReferences(config);
  if (!references.length) return { points: [], attempted: false, references: [], truncated: false };
  // Use the title text index created by ingest. Do not scan full document text.
  // The existing hard filter is ANDed, never broadened or mutated.
  const filter = { ...config.qdrant_filter, must: [...(config.qdrant_filter.must || []),
    { should: references.map(text => ({ key: 'title', match: { text } })) }] };
  const points = [], seen = new Set();
  let offset, truncated = false;
  for (let page = 0; page < 5; page++) {
    const result = await post('/collections/' + encodeURIComponent(config.collection) + '/points/scroll', {
      filter, limit: 100, ...(offset !== undefined ? { offset } : {}),
      with_payload: { include: ['source_id', 'source_key', 'kind', 'title'] }, with_vector: false,
    });
    if (!result || !Array.isArray(result.points)) throw new Error('Ongeldig resultaat van documentnummercontrole');
    for (const point of result.points) {
      const p = point?.payload || {};
      if (!point || !p.source_id || ['ori_checkpoint', 'ori_dead_letter'].includes(p.kind)) continue;
      if (config.source_key && p.source_key !== config.source_key) throw new Error('Documentnummercontrole buiten ingestelde bron');
      // Text tokenizers can return related IDs: require the literal reference,
      // allowing only a hyphen/space separator and exact digit boundaries.
      const matches = references.filter(ref => new RegExp('\\bDOC[-\\s]?' + ref.slice(4) + '\\b', 'i').test(String(p.title || '')));
      const identity = JSON.stringify([p.source_key || '', p.source_id]);
      if (matches.length && !seen.has(identity)) {
        points.push({ ...point, score: 1, exact_document_references: matches });
        seen.add(identity);
      }
    }
    const next = result.next_page_offset;
    if (next === undefined || next === null) break;
    if (JSON.stringify(next) === JSON.stringify(offset)) throw new Error('Documentnummercontrole herhaalt dezelfde pagina');
    offset = next;
    truncated = page === 4;
  }
  return { points, attempted: true, references, truncated };
}

function applyDocumentLookup(workflow) {
  const node = id => workflow.nodes.find(n => n.id === id);
  const lookupName = 'Documentnummer letterlijk controleren';
  const guardName = 'Documentnummer opgegeven?';
  const previousGuardName = node('ob-search-exact-guard')?.name;
  const lookupCode = `const documentReferences = ${workflowFunctionSource(documentReferences)};
const lookupDocumentReferences = ${workflowFunctionSource(lookupDocumentReferences)};
const config=$input.first().json;
const http=require('http'),https=require('https'),{URL}=require('url');
const post=(path,body)=>new Promise((resolve,reject)=>{
  const url=new URL(config.qdrant_base+path),data=JSON.stringify(body);
  const req=(url.protocol==='https:'?https:http).request(url,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data),...($env.OBV_QDRANT_API_KEY?{'api-key':$env.OBV_QDRANT_API_KEY}:{})}},res=>{
    const chunks=[];let size=0;
    res.on('data',chunk=>{size+=chunk.length;if(size>2*1024*1024){req.destroy(new Error('Documentnummercontrole overschrijdt gegevenslimiet'));return;}chunks.push(chunk);});
    res.on('end',()=>{try{const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(res.statusCode!==200||data.status!=='ok')throw new Error('Documentnummercontrole mislukt');resolve(data.result);}catch(e){reject(e);}});res.on('error',reject);
  });
  req.setTimeout(15000,()=>req.destroy(new Error('Documentnummercontrole duurt te lang')));req.on('error',reject);req.end(data);
});
const exact_lookup=await lookupDocumentReferences(config,post);
return [{json:{...config,exact_lookup}}];`;
  if (!node('ob-search-exact')) {
    workflow.nodes.push({ id: 'ob-search-exact', name: lookupName, type: 'n8n-nodes-base.code', typeVersion: 2, position: [-620, 0], parameters: {} });
    workflow.nodes.push({ id: 'ob-search-exact-guard', name: guardName, type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [-400, 0], parameters: {
      conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: [{ id: 'document-reference-supplied', leftValue: '={{ $json.exact_lookup.attempted === true }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {},
    } });
  }
  node('ob-search-exact').parameters.jsCode = lookupCode;
  node('ob-search-exact-guard').name = guardName;
  node('ob-search-exact-guard').parameters.conditions.conditions[0].leftValue = '={{ $json.exact_lookup.attempted === true }}';
  if (previousGuardName && previousGuardName !== guardName) delete workflow.connections[previousGuardName];
  workflow.connections[node('ob-search-validate').name] = { main: [[{ node: lookupName, type: 'main', index: 0 }]] };
  workflow.connections[lookupName] = { main: [[{ node: guardName, type: 'main', index: 0 }]] };
  workflow.connections[guardName] = { main: [[{ node: node('ob-search-format').name, type: 'main', index: 0 }], [{ node: node('ob-search-embed').name, type: 'main', index: 0 }]] };
  const format = node('ob-search-format').parameters;
  const original = "const requests=$('3. Retrieve Broad Candidate Pool (Qdrant)').all(),responses=$input.all(),byDocument=new Map();";
  const replacement = "const exactLookup=$input.first().json?.exact_lookup;\nconst requests=exactLookup?.attempted?[{json:{variant:'exact_document_reference'}}]:$('3. Retrieve Broad Candidate Pool (Qdrant)').all(),responses=exactLookup?.attempted?[{json:{result:{points:exactLookup.points}}}]:$input.all(),byDocument=new Map();";
  if (!format.jsCode.includes('const exactLookup=')) {
    if (!format.jsCode.includes(original)) throw new Error('Onbekende kandidaatfusiestructuur');
    format.jsCode = format.jsCode.replace(original, replacement);
    format.jsCode = format.jsCode.replace('candidate_pool:{', "candidate_pool:{retrieval_method:exactLookup?.attempted?'exact_document_reference':'semantic_rrf',exact_references:exactLookup?.references||[],exact_lookup_truncated:exactLookup?.truncated===true,");
  }
  format.jsCode = format.jsCode.replaceAll('exactLookup?.points.length?', 'exactLookup?.attempted?');
  if (!format.jsCode.includes('exact_references:')) format.jsCode = format.jsCode.replace('exact_lookup_truncated:', 'exact_references:exactLookup?.references||[],exact_lookup_truncated:');
  return workflow;
}

module.exports = { documentReferences, lookupDocumentReferences, applyDocumentLookup };
