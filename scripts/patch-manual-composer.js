'use strict';

// Exact source patch for the pinned release AFTER patch-manual-native.js.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const fingerprints = {
  'client/src/components/Chat/Input/ChatForm.tsx': [
    '54fe403498ae53089a4fe3978d3841462fdf68561171ac07f5443ae970259c57',
    'a467f5365be9136036ee83e3738325fb093d9858b5bd8981a8388f478f8789eb',
  ],
  'client/src/hooks/Messages/useSubmitMessage.ts': [
    'fec0e706fcae8bcc5f3d8167e801dd3bf67e763658e565337ab3063532a3fa77',
    '5b4e941b25cfab4bf1ea0cb5266ba1b6934171c1d4256d6218efe300ee3cfe63',
  ],
  'client/src/hooks/Input/useAutoSave.ts': [
    '4b3a9b581d78a59fd3c61c6d3fc5ec99d1d8838ae11e234d2310454ba7d040f9',
    '391f3ea469c6c146d8fcc95c267b93aaa63f8778854c8bd0ecd53304c22076cc',
  ],
};
const hookPath = 'client/src/components/Chat/useManualComposer.ts';
const hookHash = '7d413305192c0f521556662f9124ea311f36c56cabdc04c67760f7c327578752';

function parsePatch(text) {
  if (!text.endsWith('\n') || text.includes('\r')) throw Error('Patch must use LF and a final newline');
  const lines = text.slice(0, -1).split('\n'), sections = new Map();
  let i = 0;
  while (i < lines.length) {
    const file = lines[i++].match(/^--- a\/(.+)$/)?.[1];
    if (!Object.hasOwn(fingerprints, file) || sections.has(file) || lines[i++] !== `+++ b/${file}`) throw Error('Patch file outside allowlist or duplicate');
    const hunks = [];
    while (i < lines.length && !lines[i].startsWith('--- ')) {
      const match = lines[i++].match(/^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/);
      if (!match) throw Error('Invalid unified-diff hunk header');
      const [oldStart, oldCount, newStart, newCount] = match.slice(1).map(Number);
      const body = [];
      while (i < lines.length && /^[ +\-]/.test(lines[i]) && !lines[i].startsWith('--- ')) body.push(lines[i++]);
      const before = body.filter(line => line[0] !== '+').map(line => line.slice(1));
      const after = body.filter(line => line[0] !== '-').map(line => line.slice(1));
      if (before.length !== oldCount || after.length !== newCount || oldStart < 1 || newStart < 1 || !body.some(line => /^[+\-]/.test(line))) throw Error('Invalid unified-diff counts');
      hunks.push({ oldStart, newStart, before, after });
    }
    if (!hunks.length) throw Error('Empty patch section');
    sections.set(file, hunks);
  }
  if (sections.size !== Object.keys(fingerprints).length) throw Error('Incomplete patch allowlist');
  return sections;
}

function applyHunks(source, hunks, reverse = false) {
  if (!source.endsWith('\n') || source.includes('\r')) throw Error('Unexpected source line endings');
  const lines = source.slice(0, -1).split('\n'), result = [];
  let cursor = 0;
  for (const hunk of hunks) {
    const start = (reverse ? hunk.newStart : hunk.oldStart) - 1;
    const outputStart = (reverse ? hunk.oldStart : hunk.newStart) - 1;
    const before = reverse ? hunk.after : hunk.before, after = reverse ? hunk.before : hunk.after;
    if (start < cursor || start + before.length > lines.length) throw Error('Overlapping or out-of-bounds hunk');
    result.push(...lines.slice(cursor, start));
    if (result.length !== outputStart || before.some((line, index) => lines[start + index] !== line)) throw Error('Patch offset/context drift');
    result.push(...after);
    cursor = start + before.length;
  }
  return result.concat(lines.slice(cursor)).join('\n') + '\n';
}

function safeFilename(root, relative, optional = false) {
  let current = root;
  for (const [index, component] of relative.split('/').entries()) {
    current = path.join(current, component);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if (optional && index === relative.split('/').length - 1 && error.code === 'ENOENT') break;
      throw error;
    }
    if (stat.isSymbolicLink() || (index < relative.split('/').length - 1 ? !stat.isDirectory() : !stat.isFile())) throw Error('Unsafe native source path');
  }
  return current;
}

function atomicWrite(filename, content, mode) {
  const temporary = filename + '.manual-' + randomBytes(8).toString('hex');
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', mode);
    fs.writeFileSync(fd, content);
    fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(temporary, filename);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function patchManualComposer(root, patchFile, hookFile) {
  root = fs.realpathSync(root);
  const sections = parsePatch(fs.readFileSync(patchFile, 'utf8'));
  const hook = fs.readFileSync(hookFile);
  if (sha256(hook) !== hookHash) throw Error('Composer helper fingerprint changed');
  const staged = [];
  let stage;
  for (const [file, hunks] of sections) {
    const filename = safeFilename(root, file), original = fs.readFileSync(filename);
    const hashes = fingerprints[file], current = hashes.indexOf(sha256(original));
    if (current < 0 || (stage !== undefined && stage !== current)) throw Error(`Pinned source drift or partial composer patch: ${file}`);
    stage = current;
    const result = Buffer.from(applyHunks(original.toString('utf8'), hunks, current === 1));
    if (sha256(result) !== hashes[1 - current]) throw Error(`Patch result fingerprint changed: ${file}`);
    staged.push({ filename, original, result: current === 1 ? original : result, mode: fs.statSync(filename).mode });
  }
  const filename = safeFilename(root, hookPath, true);
  const original = fs.existsSync(filename) ? fs.readFileSync(filename) : null;
  if (original && sha256(original) !== hookHash) throw Error('Installed composer helper drift');
  if (stage === 1 && !original) throw Error('Partial composer installation: helper missing');
  staged.push({ filename, original, result: hook, mode: original ? fs.statSync(filename).mode : 0o644 });
  // All fingerprints, patch counts, offsets, context and paths checked before writes.
  const written = [];
  try {
    for (const entry of staged) {
      if (entry.original?.equals(entry.result)) continue;
      atomicWrite(entry.filename, entry.result, entry.mode);
      written.push(entry);
    }
  } catch (error) {
    const failed = [];
    for (const entry of written.reverse()) {
      try {
        if (entry.original === null) fs.unlinkSync(entry.filename);
        else atomicWrite(entry.filename, entry.original, entry.mode);
      } catch { failed.push(path.relative(root, entry.filename)); }
    }
    if (failed.length) throw Error(`Composer write failed; rollback incomplete: ${failed.join(', ')}`);
    throw Error('Composer write failed; prior replacements rolled back', { cause: error });
  }
  return [...sections.keys(), hookPath];
}

module.exports = { patchManualComposer, parsePatch, applyHunks, fingerprints, hookPath, hookHash };
if (require.main === module) {
  if (process.argv.length !== 5) throw Error('Usage: node patch-manual-composer.js SOURCE_ROOT PATCH_FILE HOOK_FILE');
  patchManualComposer(...process.argv.slice(2));
}
