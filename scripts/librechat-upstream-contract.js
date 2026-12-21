'use strict';

// Static contract check: does a LibreChat source tree still offer every hook
// GovChat-NL relies on? Reads a checkout of LibreChat (a tag, a release
// candidate or the upstream dev branch) and never starts it, so it needs no
// Docker, no database and no network. See docs/librechat-vooruitblik.md.
//
//   node scripts/librechat-upstream-contract.js LIBRECHAT_SOURCE_ROOT [--release vX.Y.Z] [--json]
//
// Exit code 0: every hook is intact. 1: at least one hook needs work. 2: usage.

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { patchCallbacksSource, patchInitializeSource } = require('./librechat-tool-event-overlay');
const { patchUploadSource } = require('./librechat-tika-upload-preload');
const native = require('./patch-manual-native');
const composer = require('./patch-manual-composer');

const sha256 = text => createHash('sha256').update(text).digest('hex');
const count = (text, needle) => text.split(needle).length - 1;

const OK = 'ok';
const DRIFT = 'drift';   // the hook still fits, only a recorded fingerprint must be refreshed
const BROKEN = 'broken'; // the hook no longer fits; the overlay needs real work

// Files the preloads match by absolute path inside the image (/app/...).
const HOOKED_FILES = [
  ['api/server/index.js', 'entrypoint recognised by the manual and project preloads'],
  ['api/server/middleware/config/app.js', 'config middleware wrapped for manual and project context'],
  ['api/server/services/Config/app.js', 'getAppConfig overlay (assistant name, models, speech language)'],
  ['api/server/services/Config/getEndpointsConfig.js', 'getEndpointsConfig overlay (assistant name)'],
  ['api/server/controllers/agents/request.js', 'agent request controller wrapped by the manual lifecycle'],
  ['api/server/controllers/agents/callbacks.js', 'tool event sideband decoder'],
  ['api/server/services/Endpoints/agents/initialize.js', 'content parts for tool step indexing'],
  ['api/server/services/Files/process.js', 'Tika upload guard and retention file deletion'],
  ['api/models/index.js', 'retention worker database methods'],
  ['api/db/index.js', 'retention worker connectDb'],
];

// [file, pattern, what GovChat-NL needs it for]
const SOURCE_CONTRACTS = [
  ['api/server/services/Config/app.js', /module\.exports\s*=\s*\{[^}]*\bgetAppConfig\b/, 'getAppConfig is a named CommonJS export'],
  ['api/server/services/Config/getEndpointsConfig.js', /module\.exports\s*=\s*\{[^}]*\bgetEndpointsConfig\b/, 'getEndpointsConfig is a named CommonJS export'],
  ['api/server/services/Config/index.js', /getAppConfig|require\(['"]\.\/app['"]\)/, 'services/Config re-exports getAppConfig'],
  ['api/server/middleware/config/app.js', /^module\.exports\s*=\s*\w+/m, 'config middleware is the module export (a function)'],
  ['api/server/controllers/agents/request.js', /^module\.exports\s*=\s*(\w+;|\(|async |function)/m, 'agent request controller is the module export (a function)'],
  ['api/server/services/Files/process.js', /module\.exports\s*=\s*\{[^}]*\bprocessDeleteRequest\b/, 'processDeleteRequest export (retention, AVG requests)'],
  ['api/server/services/Files/process.js', /module\.exports\s*=\s*\{[^}]*\bsweepExpiredFiles\b/, 'sweepExpiredFiles export (retention)'],
  ['api/models/index.js', /\.\.\.methods\b/, 'models re-export the data-schemas methods'],
  ['api/db/index.js', /\bconnectDb\b/, 'connectDb export'],
  ['api/package.json', /"module-alias"\s*:/, 'module-alias dependency (retention worker bootstrap)'],
  ['api/package.json', /"mongoose"\s*:/, 'mongoose dependency resolvable from api/'],
  ['packages/api/src/app/cdn.ts', /export\s+(async\s+)?function\s+initializeFileStorage\b|export\s+const\s+initializeFileStorage\b/, '@librechat/api initializeFileStorage'],
  ['packages/data-schemas/src/config/tenantContext.ts', /export\s+(async\s+)?function\s+runAsSystem\b|export\s+const\s+runAsSystem\b/, '@librechat/data-schemas runAsSystem'],
  ['packages/data-schemas/src/schema/convo.ts', /\bchatProjectId\b/, 'conversation field chatProjectId (chat projects)'],
  ['packages/data-schemas/src/models/chatProject.ts', /createChatProjectModel/, 'ChatProject model (chat projects)'],
  ['packages/data-schemas/src/schema/file.ts', /\bembedded\b[\s\S]*\bexpiredAt\b|\bexpiredAt\b[\s\S]*\bembedded\b/, 'file fields embedded and expiredAt (project files, retention)'],
];

// Method names the retention worker calls on require('/app/api/models').
const DB_METHODS = ['deleteConvos', 'deleteMessages', 'getExpiredFiles', 'deleteFiles'];

function read(root, file) {
  try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return null; }
}

function grepTree(dir, pattern) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      if (grepTree(full, pattern)) return true;
    } else if (/\.ts$/.test(entry.name) && !/\.(spec|test)\.ts$/.test(entry.name)) {
      if (pattern.test(fs.readFileSync(full, 'utf8'))) return true;
    }
  }
  return false;
}

function attempt(fn) {
  try { return { status: OK, detail: fn() || '' }; } catch (error) { return { status: BROKEN, detail: error.message }; }
}

function nearestRelease(version, known) {
  if (known.includes(version)) return version;
  return known[known.length - 1];
}

function checkNativeFile(root, patch) {
  const source = read(root, patch.file);
  if (source === null) return { status: BROKEN, detail: 'file is gone' };
  if (sha256(source) === patch.sha256) return { status: OK, detail: 'identical to the recorded source' };
  const lost = patch.changes.filter(([from]) => count(source, from) !== 1);
  if (lost.length) {
    const first = lost[0][0].trim().split('\n')[0].slice(0, 70);
    return { status: BROKEN, detail: `${lost.length} of ${patch.changes.length} anchors no longer match exactly once (first: "${first}")` };
  }
  return { status: DRIFT, detail: 'file changed, all anchors still match once: record a new fingerprint' };
}

function applyNativeInMemory(source, patch) {
  let result = source;
  for (const [from, to] of patch.changes) {
    if (count(result, from) !== 1) return null;
    result = result.replace(from, to);
  }
  return result;
}

function checkComposer(root, release, repoRoot) {
  const patchName = release === 'v0.8.8' ? 'ChatForm.manual-composer.patch' : `ChatForm.manual-composer.${release}.patch`;
  const patchText = read(repoRoot, path.join('overlay/native', patchName));
  if (patchText === null) return [{ id: `composer:${patchName}`, status: BROKEN, detail: 'composer patch file for this release is missing' }];
  const fingerprints = composer.fingerprintsFor(release);
  const nativePatches = new Map(native.patchesFor(release).map(patch => [patch.file, patch]));
  const results = [];
  for (const [file, hunks] of composer.parsePatch(patchText)) {
    let source = read(root, file);
    if (source === null) { results.push({ id: `composer:${file}`, status: BROKEN, detail: 'file is gone' }); continue; }
    // The composer patch is applied after the native entrypoint patch.
    if (nativePatches.has(file)) source = applyNativeInMemory(source, nativePatches.get(file));
    if (source === null) { results.push({ id: `composer:${file}`, status: BROKEN, detail: 'native entrypoint patch no longer applies, so the composer patch cannot follow it' }); continue; }
    if (sha256(source) === fingerprints[file][0]) { results.push({ id: `composer:${file}`, status: OK, detail: 'identical to the recorded source' }); continue; }
    const applied = attempt(() => { composer.applyHunks(source, hunks); });
    results.push(applied.status === OK
      ? { id: `composer:${file}`, status: DRIFT, detail: 'file changed, the patch still applies cleanly: record new fingerprints' }
      : { id: `composer:${file}`, status: BROKEN, detail: `patch no longer applies (${applied.detail})` });
  }
  return results;
}

function inspect(root, { release, repoRoot = path.join(__dirname, '..') } = {}) {
  const results = [];
  const add = (id, status, detail, group) => results.push({ id, group, status, detail });
  const packageJson = JSON.parse(read(root, 'package.json') || '{}');
  const version = typeof packageJson.version === 'string' ? packageJson.version : 'unknown';
  const known = [...Object.keys(native.patchesByRelease), ...Object.keys(native.preparedByRelease)];
  const nativeRelease = release || nearestRelease(version, known);
  if (!known.includes(nativeRelease)) throw new Error(`No native patch set for ${nativeRelease}; known: ${known.join(', ')}`);

  for (const [file, purpose] of HOOKED_FILES) {
    add(file, read(root, file) === null ? BROKEN : OK, purpose, 'backend files');
  }
  for (const [file, pattern, purpose] of SOURCE_CONTRACTS) {
    const source = read(root, file);
    add(`${file}: ${purpose}`, source !== null && pattern.test(source) ? OK : BROKEN,
      source === null ? 'file is gone' : '', 'backend exports');
  }
  for (const name of DB_METHODS) {
    const found = grepTree(path.join(root, 'packages/data-schemas/src/methods'), new RegExp(`\\b${name}\\b`));
    add(`data-schemas method ${name}`, found ? OK : BROKEN, found ? '' : 'not found under packages/data-schemas/src/methods', 'backend exports');
  }

  const callbacks = read(root, 'api/server/controllers/agents/callbacks.js');
  const initialize = read(root, 'api/server/services/Endpoints/agents/initialize.js');
  const upload = read(root, 'api/server/services/Files/process.js');
  const sourcePatches = [
    ['tool events: callbacks.js', callbacks, source => {
      const patched = patchCallbacksSource(source);
      if (patched === source || patchCallbacksSource(patched) !== patched) throw new Error('patch is not idempotent');
    }],
    ['tool events: initialize.js', initialize, source => { patchInitializeSource(source); }],
    ['Tika upload guard: Files/process.js', upload, source => { patchUploadSource(source); }],
  ];
  for (const [id, source, run] of sourcePatches) {
    const outcome = source === null ? { status: BROKEN, detail: 'file is gone' } : attempt(() => run(source));
    add(id, outcome.status, outcome.detail, 'backend source patches');
  }

  for (const patch of native.patchesFor(nativeRelease)) {
    const outcome = checkNativeFile(root, patch);
    add(`native:${patch.file}`, outcome.status, outcome.detail, `client patches (compared with ${nativeRelease})`);
  }
  for (const outcome of checkComposer(root, nativeRelease, repoRoot)) {
    add(outcome.id, outcome.status, outcome.detail, `client patches (compared with ${nativeRelease})`);
  }

  const dockerfile = read(root, 'Dockerfile') || '';
  const config = read(root, 'packages/data-provider/src/config.ts') || '';
  const info = {
    version,
    comparedWith: nativeRelease,
    nodeImage: /^FROM\s+(\S*node:\S+)/m.exec(dockerfile)?.[1] || 'unknown',
    configVersion: /CONFIG_VERSION\s*=\s*'([^']+)'/.exec(config)?.[1] || 'unknown',
  };
  const totals = { ok: 0, drift: 0, broken: 0 };
  for (const result of results) totals[result.status] += 1;
  return { info, totals, results };
}

function render({ info, totals, results }) {
  const mark = { ok: 'ok    ', drift: 'DRIFT ', broken: 'BROKEN' };
  const lines = [
    `LibreChat source: version ${info.version}, config ${info.configVersion}, ${info.nodeImage}`,
    `Client patches compared with the set for ${info.comparedWith}`,
  ];
  let group = null;
  for (const result of results) {
    if (result.group !== group) { group = result.group; lines.push('', `== ${group}`); }
    lines.push(`${mark[result.status]} ${result.id}${result.detail && result.status !== OK ? `\n         ${result.detail}` : ''}`);
  }
  lines.push('', `${totals.ok} ok, ${totals.drift} drift (fingerprint to refresh), ${totals.broken} broken (overlay needs work)`);
  return lines.join('\n');
}

module.exports = { inspect, render, checkNativeFile, OK, DRIFT, BROKEN };

if (require.main === module) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const releaseIndex = args.indexOf('--release');
  const release = releaseIndex >= 0 ? args[releaseIndex + 1] : undefined;
  const positional = args.filter((arg, index) => !arg.startsWith('--') && (releaseIndex < 0 || index !== releaseIndex + 1));
  if (positional.length !== 1 || (releaseIndex >= 0 && !release)) {
    console.error('Usage: node scripts/librechat-upstream-contract.js LIBRECHAT_SOURCE_ROOT [--release vX.Y.Z] [--json]');
    process.exit(2);
  }
  const root = path.resolve(positional[0]);
  if (!fs.existsSync(path.join(root, 'api/package.json'))) {
    console.error(`Not a LibreChat source tree: ${root}`);
    process.exit(2);
  }
  const report = inspect(root, { release });
  console.log(json ? JSON.stringify(report, null, 2) : render(report));
  process.exit(report.totals.broken || report.totals.drift ? 1 : 0);
}
