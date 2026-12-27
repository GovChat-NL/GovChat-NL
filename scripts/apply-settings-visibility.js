#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createRequire } = require('node:module');
const { catalog, configure, createPolicy } = require('./settings-visibility');

function parser() {
  // Dependencies already shipped in the pinned image; never install at startup.
  try { return require('acorn'); } catch {
    return createRequire(process.env.GOVCHAT_LIBRECHAT_PACKAGE || '/app/package.json')('acorn');
  }
}
// JSON as a JavaScript literal for injected chunk code. Escapes characters that
// could close a script context or end a line, so data can never become code.
function jsLiteral(value) {
  return JSON.stringify(value).replace(/[<>\/\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
function parse(source) {
  return parser().parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
}
function walk(node, visit, ancestors = []) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, ancestors);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'start' || key === 'end') continue;
    if (Array.isArray(value)) value.forEach(child => walk(child, visit, [...ancestors, node]));
    else if (value && typeof value.type === 'string') walk(value, visit, [...ancestors, node]);
  }
}
function text(node) {
  if (!node) return undefined;
  if (node.type === 'Literal') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  if (node.type === 'Identifier') return node.name;
}
function property(node, name) {
  return node?.properties?.find(p => text(p.key) === name)?.value;
}
function jsx(node) {
  const c = node?.callee;
  return node?.type === 'CallExpression' && (c?.type === 'MemberExpression' ?
    ['jsx', 'jsxs', 'createElement'].includes(text(c.property)) :
    c?.type === 'SequenceExpression' && c.expressions.some(e => e.type === 'MemberExpression' && ['jsx', 'jsxs', 'createElement'].includes(text(e.property))));
}
function edits(source, changes) {
  let previous = source.length + 1;
  for (const e of changes.sort((a, b) => b.start - a.start || b.end - a.end)) {
    if (e.end > previous) throw new Error('Overlapping settings patch; refusing unsupported bundle');
    source = source.slice(0, e.start) + e.value + source.slice(e.end);
    previous = e.start;
  }
  return source;
}
function declaration(ast, predicate) {
  const found = [];
  walk(ast, n => { if (n.type === 'VariableDeclarator' && predicate(n.init)) found.push(n); });
  if (found.length !== 1) throw new Error(`Expected one settings declaration; found ${found.length}`);
  return found[0];
}

function patchSettings(source, config) {
  const ast = parse(source);
  const registry = declaration(ast, n => n?.type === 'ArrayExpression' && n.elements.some(e => text(property(e, 'id')) === 'atCommand'));
  const tabs = declaration(ast, n => n?.type === 'ArrayExpression' && n.elements.some(e => text(property(e, 'labelKey')) === (catalog.tabAnchor || 'com_ui_settings_tab_langfuse')));
  const ids = registry.init.elements.map(e => text(property(e, 'id')));
  if (JSON.stringify(ids) !== JSON.stringify(catalog.entries.map(e => e.id))) {
    throw new Error('LibreChat settings catalog changed; review the pinned image before upgrading');
  }
  const tabAliases = new Map();
  let tabDestructures = 0;
  walk(ast, n => {
    if (n.type !== 'VariableDeclarator' || n.id.type !== 'ObjectPattern' ||
        !['GENERAL','CHAT','SPEECH','DATA','ACCOUNT','ABOUT'].every(key => n.id.properties.some(p => text(p.key) === key))) return;
    for (const p of n.id.properties) tabAliases.set(text(p.value), text(p.key).toLowerCase());
    tabDestructures++;
  });
  if (tabDestructures !== 1) throw new Error('Unsupported native settings tab aliases');
  const metadata = registry.init.elements.map(e => {
    const tab = property(e, 'tab');
    const tabId = tab?.type === 'MemberExpression' ? text(tab.property)?.toLowerCase() : tabAliases.get(text(tab));
    return [text(property(e, 'id')), tabId, text(property(e, 'section')), text(property(e, 'labelKey'))];
  });
  if (JSON.stringify(metadata) !== JSON.stringify(catalog.entries.map(e => [e.id, e.tab, e.section, e.labelKey]))) {
    throw new Error('LibreChat settings catalog metadata changed; refusing unsupported registry');
  }
  const changes = [];
  const registryName = text(registry.id), tabsName = text(tabs.id);
  // The initializer/declarator have the same end offset in this build. Keep the
  // complete initializer suffix and following tab assignment in ONE edit so a
  // zero-width insertion cannot attach the filter to the tab assignment instead.
  changes.push({ start: registry.init.end, end: registry.init.end,
    value: `.filter(e=>__govchatSettings.entry(e)).map(e=>({...e,show:ctx=>(!e.show||e.show(ctx))&&__govchatSettings.available(e,ctx)}));${tabsName}=__govchatSettings.tabs(${tabsName},${registryName})` });
  // Hidden selected tabs must fall back to the first available tab, not General.
  let fallbacks = 0;
  walk(ast, (n, parents) => {
    if (n.type !== 'ConditionalExpression' || n.alternate.type !== 'MemberExpression' || text(n.alternate.property) !== 'GENERAL') return;
    const test = source.slice(n.test.start, n.test.end);
    if (!test.startsWith(`${tabsName}.filter(`) || !test.includes('.some(')) return;
    const filter = n.test.callee.object;
    changes.push({ start: n.alternate.start, end: n.alternate.end,
      value: `(${source.slice(filter.start, filter.end)}[0]?.id??null)` });
    fallbacks++;
  });
  if (fallbacks !== 1) throw new Error('Unsupported settings tab fallback');
  // No visible tabs is supported: Content renders nothing while Close/Search stay usable.
  let contents = 0;
  walk(ast, n => {
    if (n.type !== 'FunctionDeclaration' || n.params[0]?.type !== 'ObjectPattern' || !n.params[0].properties.some(p => text(p.key) === 'activeTab')) return;
    const returnNode = n.body.body.find(b => b.type === 'ReturnStatement');
    const active = n.params[0].properties.find(p => text(p.key) === 'activeTab').value.name;
    changes.push({ start: returnNode.start, end: returnNode.start,
      value: `if(${active}==null)return null;` });
    contents++;
  });
  if (contents !== 1) throw new Error('Unsupported settings Content component');
  // Expose existing preference values in native settings context for conditional
  // leaf availability. Add fixed-order hook calls, never hooks inside a predicate.
  let contexts = 0;
  walk(ast, n => {
    if (n.type !== 'FunctionDeclaration') return;
    const body = source.slice(n.start, n.end);
    if (!body.includes('hasMemoryOptOut:') || !body.includes('adminPanelURL:')) return;
    let engineRead;
    walk(n, call => {
      if (call.type === 'CallExpression' && call.arguments[0]?.type === 'MemberExpression' && text(call.arguments[0].property) === 'engineTTS') engineRead = call;
    });
    if (!engineRead) throw new Error('Unsupported settings context preference read');
    const hook = source.slice(engineRead.callee.start, engineRead.callee.end);
    const store = source.slice(engineRead.arguments[0].object.start, engineRead.arguments[0].object.end);
    changes.push({ start:n.body.start+1,end:n.body.start+1,value:`const __gcRemember=${hook}(${store}.rememberDefaultFork),__gcAutoSend=${hook}(${store}.autoSendText);` });
    // The context object is memoized: preference changes must invalidate it.
    let memoDependencies = 0;
    walk(n, call => {
      if (call.type !== 'CallExpression' || call.arguments[1]?.type !== 'ArrayExpression') return;
      const callback = call.arguments[0];
      if (!callback || !source.slice(callback.start, callback.end).includes('hasMemoryOptOut:')) return;
      changes.push({ start: call.arguments[1].start + 1, end: call.arguments[1].start + 1, value: '__gcRemember,__gcAutoSend,' });
      memoDependencies++;
    });
    if (memoDependencies !== 1) throw new Error('Unsupported settings context memo dependencies');
    let objects = 0;
    walk(n, obj => {
      if (obj.type !== 'ObjectExpression' || !property(obj,'hasMemoryOptOut') || !property(obj,'adminPanelURL')) return;
      changes.push({start:obj.start+1,end:obj.start+1,value:'govchatRememberFork:__gcRemember,govchatAutoSendText:__gcAutoSend,'});
      objects++;
    });
    if (objects !== 1) throw new Error('Unsupported settings context object');
    contexts++;
  });
  if (contexts !== 1) throw new Error('Unsupported settings context');
  source = edits(source, changes);
  // Inject a self-contained immutable policy into the lazy-loaded native chunk.
  return `const __govchatSettings=(${createPolicy.toString()})(${jsLiteral(config)},${jsLiteral(catalog.entries)},${jsLiteral(catalog.leaves)});\n${source}`;
}

function patchPreferences(source) {
  const ast = parse(source);
  const changes = [];
  let count = 0;
  // Use a writable constant selector at the existing store slots. Saved values
  // are left untouched, cannot influence reads, and cannot re-enable via setters.
  let selector, family, selectors = 0, families = 0;
  walk(ast, n => {
    if (n.type !== 'CallExpression') return;
    const key = property(n.arguments[0], 'key');
    if (text(key) === 'submissionKeysSelector') { selector = source.slice(n.callee.start, n.callee.end); selectors++; }
    if (text(key) === 'updateConversationSelector' && property(n.arguments[0], 'get') && property(n.arguments[0], 'set')) { family = source.slice(n.callee.start, n.callee.end); families++; }
  });
  if (selectors > 1 || families > 1) throw new Error('Ambiguous native Recoil selector');
  if (!selector && !family) throw new Error('Cannot identify native Recoil selector');
  walk(ast, n => {
    if (n.type !== 'Property' || !['atCommand', 'modularChat'].includes(text(n.key))) return;
    const value = n.value;
    if (value.type !== 'CallExpression' || text(value.arguments[0]) !== text(n.key)) return;
    changes.push({ start: value.start, end: value.end,
      value: selector ? `${selector}({key:${jsLiteral(text(n.key))},get:()=>false,set:()=>{}})` :
        `${family}({key:${jsLiteral(text(n.key))},get:()=>()=>false,set:()=>()=>{}})("govchat-disabled")` });
    count++;
  });
  if (count !== 2) throw new Error(`Expected exactly two native preferences; found ${count}`);
  return edits(source, changes);
}

function patchLeaves(source, definitions) {
  const ast = parse(source);
  const changes = [];
  const matched = new Set();
  const candidates = [];
  walk(ast, (n, parents) => { if (jsx(n)) candidates.push({ node: n, parents }); });
  // Wraps a record of a list (`[{…}, …]`) that carries every anchor as an exact literal.
  function wrapRecords(leaf, anchors) {
    let count = 0;
    walk(ast, (node, parents) => {
      if (node.type !== 'ObjectExpression') return;
      // A record is a list element, or (only where the catalog says so) the right-hand
      // side of a condition that is one: `[show && {…}]`. The whole element is wrapped.
      const parent = parents[parents.length - 1], list = parents[parents.length - 2];
      const conditional = leaf.conditional === true && parent?.type === 'LogicalExpression' && parent.right === node &&
        list?.type === 'ArrayExpression' && list.elements.includes(parent);
      if (!conditional && !parents.some(p => p.type === 'ArrayExpression' && p.elements.includes(node))) return;
      const element = conditional ? parent : node;
      // Exact localization literals: share must never also match share_public.
      const literals = new Set();
      walk(node, child => {
        if (child.type === 'Literal' || child.type === 'TemplateLiteral') literals.add(text(child));
      });
      if (!anchors.every(a => literals.has(a))) return;
      changes.push({ start:element.start, end:element.start, value:`...(__govchatLeaf(${jsLiteral(leaf.id)})?[` });
      changes.push({ start:element.end, end:element.end, value:']:[])' });
      matched.add(leaf.id);
      count++;
    });
    if (count > 1) throw new Error(`Unsupported leaf ${leaf.id}: ${count} matches`);
    return count;
  }
  for (const leaf of definitions) {
    if (leaf.type === 'permission') {
      wrapRecords(leaf, leaf.anchors);
      continue;
    }
    // A field that one release writes out and another renders from a record: both forms.
    if (leaf.record && leaf.record.every(a => source.includes(a))) wrapRecords(leaf, leaf.record);
    // Fingerprints use source keys/props, never translated text or mangled names.
    const found = candidates.filter(({ node, parents }) => {
      const body = source.slice(node.start, node.end);
      if (!leaf.anchors.every(a => body.includes(a))) return false;
      if (leaf.prop && !property(node.arguments[1], leaf.prop)) return false;
      if (leaf.propValue && text(property(node.arguments[1], leaf.prop)) !== leaf.propValue) return false;
      if (leaf.tag && text(node.arguments[0]) !== leaf.tag) return false;
      if (leaf.scope && !parents.some(p => ['FunctionDeclaration', 'ArrowFunctionExpression', 'FunctionExpression'].includes(p.type) && leaf.scope.every(a => source.slice(p.start, p.end).includes(a)))) return false;
      return true;
    });
    // Smallest whole row/component carrying the stable fingerprint.
    const minimal = found.filter(a => !found.some(b => b !== a && b.node.start >= a.node.start && b.node.end <= a.node.end));
    if (minimal.length === 0) continue; // Can be a different lazy chunk.
    if (leaf.count && minimal.length !== leaf.count) throw new Error(`Unsupported leaf ${leaf.id}: ${minimal.length} matches`);
    for (const { node } of minimal) {
      changes.push({ start: node.start, end: node.start, value: `(__govchatLeaf(${jsLiteral(leaf.id)})?` });
      changes.push({ start: node.end, end: node.end, value: ':null)' });
    }
    matched.add(leaf.id);
  }
  // Insertions can be nested, unlike replacements. Inner suffix before outer.
  let result = source;
  for (const e of changes.sort((a, b) => b.start - a.start)) result = result.slice(0, e.start) + e.value + result.slice(e.start);
  return { source: result, matched };
}

function apply({ assetsDir = process.env.LIBRECHAT_ASSETS_DIR || '/app/client/dist/assets',
  backupDir = process.env.GOVCHAT_SETTINGS_BACKUP_DIR || '/tmp/govchat-settings-original', env = process.env } = {}) {
  const config = configure(env);
  const serviceWorker = fs.readFileSync(path.join(path.dirname(assetsDir),'sw.js'),'utf8');
  if (!serviceWorker.includes('precacheAndRoute') || !serviceWorker.includes('cleanupOutdatedCaches')) {
    throw new Error('Unsupported LibreChat service worker; cannot invalidate cached settings');
  }
  const files = fs.readdirSync(assetsDir).filter(f => f.endsWith('.js') && !f.startsWith('locale-'));
  fs.mkdirSync(backupDir, { recursive: true, mode:0o700 });
  const originals = new Map(files.map(f => {
    const backup = path.join(backupDir, f);
    return [f, fs.readFileSync(fs.existsSync(backup) ? backup : path.join(assetsDir, f), 'utf8')];
  }));
  const settingsFiles = [...originals].filter(([, s]) => s.includes('id:`atCommand`'));
  const preferenceFiles = [...originals].filter(([, s]) => s.includes('atCommand:') && s.includes('`atCommand`,!0'));
  if (settingsFiles.length !== 1 || preferenceFiles.length !== 1) throw new Error('Unsupported LibreChat settings/store chunks');
  const output = new Map();
  const matched = new Set();
  const serialized = jsLiteral(config);
  for (const [f, original] of originals) {
    let source = original;
    let hasLeaves = false;
    // Match pristine upstream syntax, never the catalog/policy we inject below.
    const relevant = catalog.leaves.filter(e => e.anchors.every(a => original.includes(a)));
    if (relevant.length) {
      const result = patchLeaves(source, relevant);
      source = result.source;
      result.matched.forEach(id => matched.add(id));
      hasLeaves = result.matched.size > 0;
    }
    if (f === settingsFiles[0][0]) source = patchSettings(source, config);
    if (f === preferenceFiles[0][0]) source = patchPreferences(source);
    if (hasLeaves) source = `const __govchatLeaf=id=>id.split('.').every((_,i,a)=>(${serialized}).items[a.slice(0,i+1).join('.')]!==false);\n${source}`;
    if (source !== original) { parse(source); output.set(f, source); }
  }
  const missing = catalog.leaves.filter(e => !matched.has(e.id));
  if (missing.length) throw new Error(`Unsupported settings leaves: ${missing.map(e => e.id).join(', ')}`);
  // Validate everything before writing; invalid configuration/upgrades fail startup.
  const version = crypto.createHash('sha256').update([...output].map(([f,s]) => f+s).join('\n')).digest('hex').slice(0,16);
  for (const [f, source] of output) {
    const backup = path.join(backupDir, f);
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, originals.get(f),{mode:0o600});
    fs.writeFileSync(path.join(assetsDir, f), source);
  }
  // Hashed upstream names are retained for imports; force cached script revisions
  // through a versioned URL graph, including the HTML entry and service worker.
  rewriteAssetVersions(assetsDir, files, version);
  console.log(`GovChat settings visibility: ${catalog.entries.length} entries, ${catalog.leaves.length} leaves; revision ${version}`);
  return { version, chunks: output.size, entries: catalog.entries.length, leaves: matched.size };
}

function rewriteAssetVersions(assetsDir, files, version) {
  const dist = path.dirname(assetsDir);
  // Query suffixes change the browser module identity and Workbox URL cache key.
  const rewrite = s => s.replace(/((?:\.\/|\/?assets\/)[A-Za-z0-9_.-]+\.js)(?:\?govchat-settings=[a-f0-9]+)?(["'`])/g, `$1?govchat-settings=${version}$2`);
  for (const f of files) {
    const file = path.join(assetsDir, f);
    const source = rewrite(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, source);
    fs.writeFileSync(`${file}.gz`, zlib.gzipSync(source));
    fs.writeFileSync(`${file}.br`, zlib.brotliCompressSync(source, {params:{[zlib.constants.BROTLI_PARAM_QUALITY]:5}}));
  }
  const html = path.join(dist, 'index.html');
  fs.writeFileSync(html, rewrite(fs.readFileSync(html, 'utf8')));
  const worker = path.join(dist, 'sw.js');
  const originalWorker = fs.readFileSync(worker, 'utf8');
  if (!originalWorker.includes('precacheAndRoute') || !originalWorker.includes('cleanupOutdatedCaches')) {
    throw new Error('Unsupported LibreChat service worker; cannot invalidate cached settings');
  }
  const updatedWorker = rewrite(originalWorker);
  fs.writeFileSync(worker, updatedWorker);
  fs.writeFileSync(`${worker}.gz`, zlib.gzipSync(updatedWorker));
  fs.writeFileSync(`${worker}.br`, zlib.brotliCompressSync(updatedWorker, {params:{[zlib.constants.BROTLI_PARAM_QUALITY]:5}}));
}

module.exports = { apply, jsLiteral, patchSettings, patchPreferences, patchLeaves, parse, walk, text, property, rewriteAssetVersions };
if (require.main === module) {
  try { apply(); } catch (error) { console.error(`GovChat settings visibility: ${error.message}`); process.exitCode = 1; }
}
