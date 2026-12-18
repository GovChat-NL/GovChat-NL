'use strict';

// Hartslag voor diensten zonder eigen webadres (docs/deployment-configuration.md#gezondheid-logboeken-en-geheugen).
// De dienst schrijft regelmatig de tijd naar een bestand; de healthcheck van
// Docker controleert met `node govchat-heartbeat.js check` dat dat bestand
// recent is. Het bestand bevat alleen een tijdstip, nooit gegevens.

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FILE = '/tmp/govchat-heartbeat';
const DEFAULT_MAX_AGE_SECONDS = 300;

function heartbeatFile(env = process.env) {
  return env.GOVCHAT_HEARTBEAT_FILE || DEFAULT_FILE;
}

function maxAgeSeconds(env = process.env) {
  const value = Number.parseInt(env.GOVCHAT_HEARTBEAT_MAX_AGE_SECONDS || '', 10);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_MAX_AGE_SECONDS;
}

function beat(file = heartbeatFile(), now = Date.now()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  // Exclusief aanmaken met alleen rechten voor de eigen gebruiker: geen
  // bestaand bestand of symlink van een ander proces volgen.
  fs.rmSync(temporary, { force: true });
  fs.writeFileSync(temporary, `${Math.floor(now / 1000)}\n`, { flag: 'wx', mode: 0o600 });
  fs.renameSync(temporary, file);
}

function isFresh({ file = heartbeatFile(), maxAge = maxAgeSeconds(), now = Date.now() } = {}) {
  try {
    const seconds = Number.parseInt(fs.readFileSync(file, 'utf8').trim(), 10);
    return Number.isFinite(seconds) && now / 1000 - seconds <= maxAge;
  } catch {
    return false;
  }
}

// Schrijft elke intervalMs een hartslag zolang isHealthy() waar is.
function startHeartbeat({ isHealthy = () => true, intervalMs = 60_000, file = heartbeatFile(), logger = console } = {}) {
  const tick = () => {
    try {
      if (isHealthy()) beat(file);
    } catch (error) {
      logger.warn?.(`[govchat-heartbeat] Kon de hartslag niet schrijven: ${error.code || error.name}`);
    }
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

if (require.main === module) {
  if (process.argv[2] !== 'check') {
    console.error('Gebruik: node govchat-heartbeat.js check');
    process.exit(2);
  }
  process.exit(isFresh() ? 0 : 1);
}

module.exports = { DEFAULT_FILE, DEFAULT_MAX_AGE_SECONDS, beat, heartbeatFile, isFresh, maxAgeSeconds, startHeartbeat };
