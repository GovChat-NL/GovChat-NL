'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'overlay/src/shared/learning-links.js'), 'utf8');
const context = vm.createContext({ URL });
vm.runInContext(source.replace(/^export /gm, '') + '\nthis.api = { parseLearningLinks, loadLearningLinks, resetLearningLinks };', context);
const { parseLearningLinks, loadLearningLinks, resetLearningLinks } = context.api;
const plain = value => JSON.parse(JSON.stringify(value));

test('the chat takes over only valid links and never markup', () => {
  const links = parseLearningLinks({ version: 1, source: 'admin', links: [
    { title: 'Leerplatform', description: 'Gratis e-learnings.', url: 'https://leren.example.org/ai' },
    { title: '<img src=x onerror=alert(1)>', url: 'https://example.org/b' },
    { title: 'Script', url: 'javascript:alert(1)' },
    { title: 'Met wachtwoord', url: 'https://naam:geheim@example.org' },
    { title: '', url: 'https://example.org/c' },
    { title: 'Dubbel', url: 'https://leren.example.org/ai' },
    null,
  ] });
  assert.deepEqual(plain(links), [
    { title: 'Leerplatform', description: 'Gratis e-learnings.', url: 'https://leren.example.org/ai' },
    // Kept as text: the chat sets textContent, so this is shown, not run.
    { title: '<img src=x onerror=alert(1)>', description: '', url: 'https://example.org/b' },
  ]);
  for (const value of [null, {}, { version: 2, links: [] }, { version: 1, links: 'x' }]) assert.deepEqual(plain(parseLearningLinks(value)), []);
});

test('an unreachable or missing list means no links', async () => {
  resetLearningLinks();
  assert.deepEqual(plain(await loadLearningLinks({ fetchImpl: async () => { throw new Error('offline'); } })), []);
  resetLearningLinks();
  assert.deepEqual(plain(await loadLearningLinks({ fetchImpl: async () => ({ ok: false }) })), []);
  resetLearningLinks();
  const seen = [];
  const fetchImpl = async (url, options) => { seen.push([url, options.credentials]); return { ok: true, json: async () => ({ version: 1, links: [{ title: 'A', url: 'https://example.org/a' }] }) }; };
  assert.equal((await loadLearningLinks({ fetchImpl })).length, 1);
  await loadLearningLinks({ fetchImpl });
  assert.deepEqual(seen, [['/govchat-overlay/learning-links.json', 'same-origin']], 'fetched once per page, from the installation itself');
});

test('links open in a new tab without a referrer, in the tour and in the manual', () => {
  assert.match(source, /anchor\.target = '_blank'/);
  assert.match(source, /anchor\.rel = 'noopener noreferrer'/);
  const tour = fs.readFileSync(path.join(root, 'overlay/src/shared/tour.js'), 'utf8');
  const help = fs.readFileSync(path.join(root, 'overlay/src/shared/help.js'), 'utf8');
  assert.match(tour, /learningListNode\(learning, 'gc-tour-learning'\)/);
  assert.match(help, /passage\.id !== 'meer-leren-over-ai'/);
});
