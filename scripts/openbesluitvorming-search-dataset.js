'use strict';

const { workflowFunctionSource } = require('./workflow-function-source');

function resolveSearchDataset(env, deployment = {}) {
  const collection = String(env.OBV_SEARCH_COLLECTION || '').trim();
  const source = String(env.OBV_SEARCH_SOURCE_KEY || '').trim();
  if (Boolean(collection) !== Boolean(source)) throw new Error('Zoekdataset vereist zowel collectie als broncode');
  const selected = collection ? { collection, source_key: source, embedding_model: deployment.embedding_model || 'govchat-embedding' } : deployment;
  if (!selected.collection && !selected.source_key) return {};
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(selected.collection || '') || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(selected.source_key || '')) {
    throw new Error('Ongeldige server-side zoekdataset');
  }
  return { collection: selected.collection, source_key: selected.source_key, embedding_model: selected.embedding_model || 'govchat-embedding' };
}

function readDeploymentDataset(code) {
  const match = code.match(/^const deploymentDataset = (\{[^\n]*\});$/m);
  return match ? JSON.parse(match[1]) : null;
}

function applySearchDatasetBinding(workflow, deployment = {}) {
  // Validate operator-controlled values before embedding them in executable code.
  const selected = resolveSearchDataset({}, deployment);
  const node = workflow.nodes.find(n => n.id === 'ob-search-validate');
  let code = node.parameters.jsCode;
  const block = `// BEGIN OBV DATASET BINDING
const resolveSearchDataset = ${workflowFunctionSource(resolveSearchDataset)};
const deploymentDataset = ${JSON.stringify(selected)};
const dataset = resolveSearchDataset($env, deploymentDataset);
if(dataset.source_key){
  if(filters.source_key && filters.source_key !== dataset.source_key) throw new Error('Bron valt buiten de ingestelde dataset');
  filters.source_key=dataset.source_key;
  qdrantFilter.must ||= [];
  if(!qdrantFilter.must.some(c=>c.key==='source_key')) qdrantFilter.must.push({key:'source_key',match:{value:dataset.source_key}});
}
// END OBV DATASET BINDING`;
  if (code.includes('// BEGIN OBV DATASET BINDING')) {
    code = code.replace(/\/\/ BEGIN OBV DATASET BINDING[\s\S]*?\/\/ END OBV DATASET BINDING/, () => block);
  } else {
    const marker = 'const sourceKey=filters.source_key||null;';
    if (!code.includes(marker)) throw new Error('Onbekende zoekdatasetstructuur');
    code = code.replace(marker, block + '\n' + marker);
  }
  code = code.replace('const sourceKey=filters.source_key||null;', 'const sourceKey=dataset.source_key||filters.source_key||null;')
    .replace("const collection=String(input.collection||input.collectionName||'openraadsinformatie_v1').trim();", "const collection=dataset.collection||String(input.collection||input.collectionName||'openraadsinformatie_v1').trim();")
    .replace("embedding_model:String(input.embedding_model||input.embeddingModel||'govchat-embedding')", "embedding_model:dataset.embedding_model||String(input.embedding_model||input.embeddingModel||'govchat-embedding')");
  node.parameters.jsCode = code;
  return workflow;
}

module.exports = { resolveSearchDataset, readDeploymentDataset, applySearchDatasetBinding };
