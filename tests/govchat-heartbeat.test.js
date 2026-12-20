'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { beat, isFresh, maxAgeSeconds, startHeartbeat } = require('../scripts/govchat-heartbeat');

function tempFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hartslag-')), 'govchat-heartbeat');
}

test('een recente hartslag is gezond, een oude of ontbrekende niet', () => {
  const file = tempFile();
  assert.equal(isFresh({ file, maxAge: 300 }), false);
  beat(file, 1_000_000_000);
  assert.equal(fs.readFileSync(file, 'utf8'), '1000000\n');
  assert.equal(isFresh({ file, maxAge: 300, now: 1_000_200_000 }), true);
  assert.equal(isFresh({ file, maxAge: 300, now: 1_000_400_000 }), false);
});

test('de maximale leeftijd komt uit de omgeving, met een veilige standaard', () => {
  assert.equal(maxAgeSeconds({}), 300);
  assert.equal(maxAgeSeconds({ GOVCHAT_HEARTBEAT_MAX_AGE_SECONDS: '90' }), 90);
  assert.equal(maxAgeSeconds({ GOVCHAT_HEARTBEAT_MAX_AGE_SECONDS: 'nee' }), 300);
});

test('schrijft alleen een hartslag zolang de dienst gezond is', () => {
  const file = tempFile();
  const stop = startHeartbeat({ file, isHealthy: () => false, intervalMs: 60_000 });
  stop();
  assert.equal(fs.existsSync(file), false);
  const stopHealthy = startHeartbeat({ file, isHealthy: () => true, intervalMs: 60_000 });
  stopHealthy();
  assert.equal(isFresh({ file, maxAge: 60 }), true);
});

test('de opruimtaak meldt zich alleen gezond met een open MongoDB-verbinding', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'govchat-retention-worker.js'), 'utf8');
  assert.match(source, /startBeat\(\{ isHealthy: \(\) => mongoose\.connection\?\.readyState === 1/);
});
