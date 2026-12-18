'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { sanitizeAppsConfig } = require('../../services/admin-overlay/admin/lib/apps-config');

test('apps configuration never keeps a secret and turns the old transcription tile into a link', () => {
  const input = {
    title: 'Apps',
    apps: [
      { id: 'chat', name: 'Chat', url: '/', target: 'navigate' },
      { id: 'transcriptie', name: 'Live transcriptie', url: 'https://n8n.example.test/webhook/transcriptie-litellm', target: 'transcriptie',
        config: { webhook_token: 'synthetic-secret', title_webhook_token: 'synthetic-secret-2', chunk_ms: 5000 } },
      { id: 'eigen', name: 'Eigen app', url: 'https://example.test/', target: 'iframe',
        config: { label: 'ok', api_key: 'synthetic-key', nested: { Authorization: 'Bearer synthetic', keep: 1, list: [{ password: 'x', name: 'n' }] } } },
    ],
  };
  const frozen = JSON.stringify(input);
  const output = sanitizeAppsConfig(input);
  assert.equal(JSON.stringify(input), frozen, 'input is not changed');
  assert.deepEqual(output.apps[0], input.apps[0]);
  assert.deepEqual(output.apps[1], { id: 'transcriptie', name: 'Live transcriptie', url: '/transcriptie/', target: 'navigate' });
  assert.deepEqual(output.apps[2].config, { label: 'ok', nested: { keep: 1, list: [{ name: 'n' }] } });
  assert.doesNotMatch(JSON.stringify(output), /synthetic-(secret|key)|Bearer/);
  assert.equal(sanitizeAppsConfig(null), null);
  assert.deepEqual(sanitizeAppsConfig({ title: 'x' }), { title: 'x' });
});

test('the admin service filters the apps configuration wherever it is read, saved or published', () => {
  const server = read('services/admin-overlay/admin/server.js');
  assert.match(server, /const stored = normalizeLanding\(sanitizeAppsConfig\(req\.body\)\);\s*writeJSON\("apps\.json", stored\);/);
  // The only raw reads left are the filter itself and the dashboard's app count.
  assert.equal(server.match(/readJSON\("apps\.json"\)/g).length, 2);
  assert.match(server, /function readAppsConfig\(\) \{\s+return sanitizeAppsConfig\(readJSON\("apps\.json"\)\);/);
  // Published as the launcher shows it: the filtered configuration plus the Anonimiseren tile when that app is on,
  // without the apps of functionaliteiten that are off (docs/functionaliteiten.md).
  assert.match(server, /function readLauncherApps\(\) \{\s+const withAnonimiseren = withAnonimiserenTile\(readAppsConfig\(\), /);
  assert.match(server, /return filterApps\(apps, functionaliteitenStore\.manifests, state \? state\.aan : \[\]\);/);
  assert.match(server, /const apps = readLauncherApps\(\);\s+if \(apps\) publishFile\("apps\.json", apps\);/);
});

test('the built-in live transcription view, its token field, sessions route and speech bridge are gone', () => {
  const overlay = read('overlay/src/overlay.js');
  for (const gone of ['openTranscription', 'webhook_token', 'realtime-stt', 'transcript-sessions', 'x-govchat-token', 'WebSocket']) {
    assert.equal(overlay.includes(gone), false, `overlay.js still contains ${gone}`);
  }
  assert.match(overlay, /target === "transcriptie"\) \{[^}]*"\/transcriptie\/"/s);

  const editor = read('services/admin-overlay/admin/views/apps-editor.html');
  assert.doesNotMatch(editor, /webhook_token|Webhook token|transcriptie/i);

  const server = read('services/admin-overlay/admin/server.js');
  assert.doesNotMatch(server, /realtime|transcript-sessions|WebSocketServer|require\("ws"\)/i);
  assert.equal(Object.hasOwn(JSON.parse(read('services/admin-overlay/admin/package.json')).dependencies, 'ws'), false);

  const compose = read('docker-compose.yml');
  const admin = compose.slice(compose.indexOf('\n  govchat-overlay-admin:\n'), compose.indexOf('\n  pgadmin:\n'));
  assert.doesNotMatch(admin, /REALTIME/);
  assert.doesNotMatch(read('.env.example'), /REALTIME_STT|LITELLM_REALTIME/);

  const nginx = read('nginx/librechat-overlay.conf');
  assert.match(nginx, /location = \/govchat-api\/realtime-stt \{ return 404; \}/);
  assert.match(nginx, /location \^~ \/govchat-api\/transcript-sessions \{ return 404; \}/);
  assert.doesNotMatch(nginx, /proxy_pass [^;]*realtime-stt/);
});

test('no shipped apps configuration carries a token or the old transcription target', () => {
  for (const file of ['overlay/defaults/apps.json', 'services/admin-overlay/apps.json', 'services/admin-overlay/admin/defaults/apps.json']) {
    const data = JSON.parse(read(file));
    assert.deepEqual(sanitizeAppsConfig(data), data, file);
    assert.doesNotMatch(JSON.stringify(data), /webhook_token|n8n\.example\.com/, file);
  }
});

test('the old transcription webhooks are exported inactive, so the bootstrap unpublishes them', () => {
  for (const name of ['transcriptie-litellm', 'transcriptie-title-litellm']) {
    const [workflow] = JSON.parse(read(`agents/n8n/workflows/algemeen/${name}.json`));
    assert.equal(workflow.active, false, name);
    assert.equal(workflow.id, `govchat-${name}`);
  }
});

test('prototype keys in an app configuration are dropped and never change an object', () => {
  const input = JSON.parse('{"apps":[{"id":"x","target":"navigate","config":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"chunk_ms":5000}}]}');
  const out = sanitizeAppsConfig(input);
  assert.deepEqual(Object.keys(out.apps[0].config), ['chunk_ms']);
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.getPrototypeOf(out.apps[0].config), Object.prototype);
});
