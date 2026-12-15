'use strict';
// Static contracts of the Vertaler page and its wiring. No browser, no
// dependencies: this file runs in every image of the regression suite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('the page loads only its own modules and has no inline script', () => {
  const html = read('overlay/src/apps/vertaler/index.html');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
  assert.ok(scripts.length > 0);
  for (const [, attributes, body] of scripts) {
    assert.match(attributes, /\bsrc="[^":]+"/, 'script must come from the own origin');
    assert.equal(body.trim(), '');
  }
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event handlers');
  assert.doesNotMatch(html, /https?:\/\//, 'no external resources');
  assert.match(html, /lang="nl"/);
});

test('the browser only talks to the proxied Vertaler API and stores no text', () => {
  const api = read('overlay/src/apps/vertaler/api.js');
  const page = read('overlay/src/apps/vertaler/page.js');
  assert.match(api, /['"]\/govchat-api\/vertaler['"]/);
  for (const source of [api, page]) {
    assert.doesNotMatch(source, /https?:\/\//);
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|document\.write/);
    assert.doesNotMatch(source, /sessionStorage|indexedDB/);
  }
  const keys = [...page.matchAll(/localStorage\.(?:get|set|remove)Item\(\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
  for (const key of keys) assert.ok(['vertaler-target', 'vertaler-sidebar', 'color-theme'].includes(key), key);
});

test('launcher, start page and proxy know the page', () => {
  for (const file of ['overlay/defaults/apps.json', 'services/admin-overlay/admin/defaults/apps.json']) {
    const text = read(file);
    JSON.parse(text);
    assert.match(text, /"url":\s*"\/vertaler\/"/, file);
  }
  const nginx = read('nginx/librechat-overlay.conf');
  assert.match(nginx, /location = \/vertaler\/ \{/);
  assert.match(nginx, /location = \/govchat-api\/vertaler\/uploads \{/);
  const block = nginx.slice(nginx.indexOf('location = /vertaler/ {'));
  const policy = block.slice(0, block.indexOf('\n    }'));
  assert.match(policy, /script-src 'self';/);
  assert.match(policy, /object-src 'none'/);
  assert.match(read('overlay/src/launcher.js'), /versimpelaar\|transcriptie\|vertaler/);
});

test('every setting is documented with its environment variable', () => {
  const settings = read('services/admin-overlay/admin/lib/vertaler-settings.js');
  const names = [...new Set([...settings.matchAll(/env: '(VERTALER_[A-Z_]+)'/g)].map(match => match[1]))];
  assert.ok(names.length >= 14);
  const example = read('.env.example'), compose = read('docker-compose.yml'), docs = read('docs/vertaler.md');
  const guide = read('services/admin-overlay/README.md');
  for (const name of names) {
    assert.match(example, new RegExp(`^${name}=''`, 'm'), `${name} in .env.example with an empty value`);
    assert.ok(compose.includes(name), `${name} in docker-compose.yml`);
    assert.ok(docs.includes(name), `${name} in docs/vertaler.md`);
    assert.ok(guide.includes(name), `${name} in the admin guide`);
  }
  assert.match(read('README.md'), /docs\/vertaler\.md/);
});
