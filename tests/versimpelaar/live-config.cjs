'use strict';
const fs = require('node:fs');
const path = require('node:path');
const repository = path.resolve(__dirname, '../..');

function requireOptIn(env) {
  if (env.GOVCHAT_LIVE_TESTS !== 'true') {
    throw new Error('Live tests require explicit GOVCHAT_LIVE_TESTS=true; use a disposable test account');
  }
}

function explicitURL(value, name, originOnly = false) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} must be an explicit HTTP(S) URL`); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
      || (originOnly && url.pathname !== '/')) {
    throw new Error(`${name} must not contain credentials, query, fragment${originOnly ? ' or a path' : ''}`);
  }
  return originOnly ? url.origin : url.href;
}

function privatePath(value, name) {
  if (!value) throw new Error(`${name} must be explicitly configured outside the repository`);
  const resolved = path.resolve(value);
  // Resolve existing ancestors too, so a symlink cannot write evidence into source.
  let ancestor = resolved;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const actual = path.resolve(fs.realpathSync(ancestor), path.relative(ancestor, resolved));
  const relative = path.relative(fs.realpathSync(repository), actual);
  if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw new Error(`${name} must be outside the repository`);
  }
  return resolved;
}

function browserConfig(env = process.env) {
  requireOptIn(env);
  const origin = explicitURL(env.LIVE_ORIGIN, 'LIVE_ORIGIN', true);
  const sessionFile = privatePath(env.SYNTHETIC_SESSION, 'SYNTHETIC_SESSION');
  const out = privatePath(env.VERSIMPELAAR_SCREENSHOTS, 'VERSIMPELAAR_SCREENSHOTS');
  const session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
  if (!session.id || typeof session.refreshToken !== 'string' || !session.refreshToken) {
    throw new Error('A disposable session with id and refreshToken is required');
  }
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  return { origin, session, out };
}

function extractionConfig(env = process.env) {
  requireOptIn(env);
  const url = explicitURL(env.VERSIMPELAAR_EXTRACTOR_URL, 'VERSIMPELAAR_EXTRACTOR_URL');
  if (typeof env.JWT_SECRET !== 'string' || env.JWT_SECRET.length < 32) {
    throw new Error('Explicit JWT_SECRET of at least 32 characters is required for the test extractor');
  }
  // Never inherit deployment webhook credentials or an implicit integration URL.
  return { VERSIMPELAAR_EXTRACTOR_URL: url, JWT_SECRET: env.JWT_SECRET };
}

module.exports = { browserConfig, extractionConfig, explicitURL, privatePath };
