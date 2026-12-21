'use strict';

// Exact source patch for the pinned release AFTER patch-manual-native.js.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const DEFAULT_RELEASE = 'v0.8.8';
// [pristine, patched] fingerprints per supported LibreChat release.
const fingerprintsV088 = {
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
const fingerprintsV089 = {
  'client/src/components/Chat/Input/ChatForm.tsx': [
    'e6f34869e138f771fd2a5927f750a256911e289162aaeba76f412618c352e3ea',
    'a9286c7a214378009f7abb279fc7e3213a05d206374adbf8dc33f59cfb639ad7',
  ],
  'client/src/hooks/Messages/useSubmitMessage.ts': [
    'aaa7720b14686d0a1a9cdd47d6e50ee960621bcc1100c51bba996a3f53a01fcd',
    'f6ec560974d26c8316c5c02566c51d12e3321e7251498b7ca9527c45a39b2da1',
  ],
  'client/src/hooks/Input/useAutoSave.ts': [
    '643bcaf85603381c6f494cb13043f2aaf587f90912d627767966b1b26feb4ae6',
    '12754df465831cc17ca17d8e3b62ab24d06c604c7e6016cac971c9a3c007011d',
  ],
};
// Upstream release branch, prepared ahead of the release; see patch-manual-native.js.
const fingerprintsV090rc1 = {
  'client/src/components/Chat/Input/ChatForm.tsx': [
    'd0e5d13761805a6549e0e5edbb33e1342e544929d50f969abb1afdd33d571b86',
    '1d1cd4ded21d6940b245d2310ecd0bffd5cf6b1cea745b75f8e7432d5b710c9f',
  ],
  'client/src/hooks/Messages/useSubmitMessage.ts': [
    'f3a574d1547d82455fb590d7794adc9042c25c65a206adb6056b258b1845f846',
    'c861171efdb84fff7a65369ce971dd7f3c3ef8cd2a42df07a9c4ce58808b41d9',
  ],
  'client/src/hooks/Input/useAutoSave.ts': [
    '7bf6bfa3486ab73bda8be7703670928297abee6102f26d60e174c81e207ba931',
    'affd05a41867841f87f4377b37fc40c837a6d62f8f6dcf930b8243c8784698d2',
  ],
};
const fingerprintsByRelease = { 'v0.8.8': fingerprintsV088, 'v0.8.9': fingerprintsV089 };
const preparedByRelease = { 'v0.9.0-rc1': fingerprintsV090rc1 };
const fingerprints = fingerprintsByRelease[DEFAULT_RELEASE];

function fingerprintsFor(release = DEFAULT_RELEASE) {
  if (Object.hasOwn(fingerprintsByRelease, release)) return fingerprintsByRelease[release];
  if (Object.hasOwn(preparedByRelease, release)) return preparedByRelease[release];
  throw Error(`Unsupported LibreChat release: ${release}`);
}
const hookPath = 'client/src/components/Chat/useManualComposer.ts';
const hookHash = 'cbd3a1c62ca7927a69e69dfe619f5fc11d05fdee9248fd53df2b034892cabe14';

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

function patchManualComposer(root, patchFile, hookFile, release = DEFAULT_RELEASE) {
  const releaseFingerprints = fingerprintsFor(release);
  root = fs.realpathSync(root);
  const sections = parsePatch(fs.readFileSync(patchFile, 'utf8'));
  const hook = fs.readFileSync(hookFile);
  if (sha256(hook) !== hookHash) throw Error('Composer helper fingerprint changed');
  const staged = [];
  let stage;
  for (const [file, hunks] of sections) {
    const filename = safeFilename(root, file), original = fs.readFileSync(filename);
    const hashes = releaseFingerprints[file], current = hashes.indexOf(sha256(original));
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

module.exports = { patchManualComposer, parsePatch, applyHunks, fingerprints, fingerprintsFor, fingerprintsByRelease, preparedByRelease, DEFAULT_RELEASE, hookPath, hookHash };
if (require.main === module) {
  if (![5, 6].includes(process.argv.length)) throw Error('Usage: node patch-manual-composer.js SOURCE_ROOT PATCH_FILE HOOK_FILE [RELEASE]');
  patchManualComposer(...process.argv.slice(2, 5), process.argv[5] || DEFAULT_RELEASE);
}
