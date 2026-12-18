'use strict';
// Tests voor de demo zonder sleutels (docs/demo.md). Draaien zonder Docker:
// het nepmodel over echte HTTP, en scripts/demo.sh met een nagemaakte docker-opdracht.
// De hele keten met Docker controleert tests/e2e/demo.js (CI-job "Demo zonder sleutels").
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const { ANSWERS, NOTE, answerFor, createServer, isTitleRequest } = require('../demo/model/server.js');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const user = (content) => [{ role: 'system', content: 'Je bent een assistent.' }, { role: 'user', content }];

test('het nepmodel kiest een voorbeeldantwoord op woorden in de laatste vraag', () => {
  assert.equal(answerFor(user('Kun je dit memo samenvatten?')).id, 'samenvatten');
  assert.equal(answerFor(user('Schrijf een brief aan een inwoner')).id, 'brief');
  assert.equal(answerFor(user('Maak deze tekst eenvoudiger')).id, 'eenvoudig');
  assert.equal(answerFor(user('Geef een tabel met cijfers')).id, 'tabel');
  assert.equal(answerFor(user('Hoe zit het met privacy?')).id, 'privacy');
  assert.equal(answerFor(user('Hoe installeer ik het echt?')).id, 'installeren');
  assert.equal(answerFor(user('Hallo!')).id, 'welkom');
  assert.equal(answerFor(user('Wat is de hoofdstad van Peru?')).id, 'anders');
  assert.equal(answerFor([]).id, 'anders');
  // Alleen de laatste vraag telt, niet een eerdere beurt.
  const history = [...user('Vat dit samen'), { role: 'assistant', content: 'x' }, { role: 'user', content: 'Hallo' }];
  assert.equal(answerFor(history).id, 'welkom');
  // Inhoud als lijst van delen, zoals LibreChat die ook stuurt.
  assert.equal(answerFor([{ role: 'user', content: [{ type: 'text', text: 'Een tabel graag' }] }]).id, 'tabel');
});

test('elk inhoudelijk antwoord zegt dat het een demo is', () => {
  for (const question of ['samenvatten', 'brief', 'tabel', 'iets onbekends']) {
    const { text } = answerFor(user(question));
    assert.ok(text.endsWith(NOTE), question);
    assert.match(text, /Er draait geen echt taalmodel/);
  }
});

test('de voorbeeldantwoorden bevatten geen echte contactgegevens of adressen', () => {
  const all = ANSWERS.map((answer) => answer.text).join('\n');
  assert.doesNotMatch(all, /@[a-z0-9-]+\.[a-z]/i, 'geen e-mailadres');
  assert.doesNotMatch(all, /https?:\/\//, 'geen link naar buiten');
  assert.doesNotMatch(all, /\b06[- ]?\d{8}\b/, 'geen mobiel nummer');
  assert.match(all, /verzonnen/);
});

test('een titelverzoek van LibreChat krijgt een korte titel', () => {
  const prompt = 'Please generate a concise, 5-word-or-less title for the conversation, using its same language.';
  assert.ok(isTitleRequest(user(prompt)));
  assert.deepEqual(answerFor(user(prompt)), { id: 'titel', text: 'Demogesprek' });
});

async function withServer(fn) {
  const server = createServer({ delayMs: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise((resolve) => server.close(resolve)); }
}

test('het nepmodel spreekt chat completions, met en zonder streamen', async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const models = await (await fetch(`${base}/v1/models`)).json();
    assert.equal(models.data[0].id, 'govchat-demo');

    const plain = await (await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'govchat-demo', messages: user('Vat dit samen') }),
    })).json();
    assert.equal(plain.object, 'chat.completion');
    assert.match(plain.choices[0].message.content, /Samenvatting van het memo/);

    const streamed = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'govchat-demo', stream: true, stream_options: { include_usage: true }, messages: user('Hallo') }),
    });
    assert.match(streamed.headers.get('content-type'), /text\/event-stream/);
    const events = (await streamed.text()).split('\n\n').filter(Boolean).map((line) => line.replace(/^data: /, ''));
    assert.equal(events.at(-1), '[DONE]');
    const chunks = events.slice(0, -1).map((event) => JSON.parse(event));
    assert.ok(chunks.length > 5, 'in meerdere stukjes');
    const text = chunks.flatMap((chunk) => chunk.choices.map((choice) => choice.delta.content || '')).join('');
    assert.equal(text, answerFor(user('Hallo')).text);
    assert.ok(chunks.some((chunk) => chunk.choices[0] && chunk.choices[0].finish_reason === 'stop'));
    assert.ok(chunks.at(-1).usage, 'gebruik als laatste stukje');

    assert.equal((await fetch(`${base}/v1/chat/completions`, { method: 'POST', body: '{kapot' })).status, 400);
    assert.equal((await fetch(`${base}/v1/embeddings`, { method: 'POST', body: '{}' })).status, 404);
  });
});

test('de democonfiguratie bevat geen adressen of sleutels en wijst naar de kernmodellen', () => {
  const litellm = read('demo/litellm.demo.yaml');
  for (const name of ['govchat-default', 'govchat-terra', 'govchat-sol']) assert.match(litellm, new RegExp(`model_name: ${name}\\b`));
  assert.doesNotMatch(litellm, /https?:\/\//);
  assert.doesNotMatch(litellm, /sk-[A-Za-z0-9]/);
  assert.match(litellm, /turn_off_message_logging: true/);

  const librechat = read('demo/librechat.demo.yaml');
  assert.match(librechat, /apiKey: "\$\{LITELLM_API_KEY\}"/);
  assert.match(librechat, /baseURL: "\$\{LITELLM_URL\}\/v1"/);
  assert.match(librechat, /customWelcome: .*demo/i);
  assert.doesNotMatch(librechat, /govchat-orchestrator/, 'de orkestrator draait niet in de demo');

  const compose = read('demo/docker-compose.demo.yml');
  assert.doesNotMatch(compose, /profiles:/, 'de demo voegt geen profiel toe');
  assert.doesNotMatch(compose, /ports:/, 'het nepmodel heeft geen poort naar buiten');
  assert.match(compose, /image: node:[^\s]+@sha256:[0-9a-f]{64}/, 'image vastgezet op digest');
  assert.match(compose, /read_only: true/);
});

test('make demo, demo-stop en demo-wissen roepen scripts/demo.sh aan', () => {
  const makefile = read('Makefile');
  assert.match(makefile, /^demo: .*## /m);
  assert.match(makefile, /^\tscripts\/demo\.sh start$/m);
  assert.match(makefile, /^demo-stop: .*\n\tscripts\/demo\.sh stop$/m);
  assert.match(makefile, /^demo-wissen: .*\n\tscripts\/demo\.sh wissen$/m);
  assert.ok(fs.statSync(path.join(ROOT, 'scripts/demo.sh')).mode & 0o100, 'uitvoerbaar');
});

/** Een nagemaakte docker-opdracht: schrijft elke aanroep weg en doet alsof alles lukt. */
function fakeDocker(dir) {
  const log = path.join(dir, 'docker.log');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), `#!/usr/bin/env bash
echo "COMPOSE_PROFILES=[\${COMPOSE_PROFILES-unset}] $*" >> "${log}"
case "$*" in
  "compose version --short") echo "2.29.1" ;;
  "inspect librechat "*) exit 1 ;;
  "inspect librechat-seed-admin "*) echo "exited 0" ;;
esac
exit 0
`, { mode: 0o755 });
  return { bin, log };
}

function demo(args, { map, docker, extra = {} }) {
  return spawnSync('bash', [path.join(ROOT, 'scripts/demo.sh'), ...args], {
    encoding: 'utf8',
    env: { PATH: `${docker.bin}:${process.env.PATH}`, HOME: path.dirname(map), DEMO_MAP: map, ...extra },
  });
}

test('scripts/demo.sh maakt eigen geheimen buiten de repository en start alleen de kern', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-demo-'));
  try {
    const docker = fakeDocker(dir);
    const map = path.join(dir, 'demo');
    const first = demo(['start'], { map, docker });
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /http:\/\/localhost:3080/);
    assert.match(first.stdout, /demo@example\.test/);
    assert.match(first.stdout, /Niet voor\s+productie/);

    const geheimen = fs.readFileSync(path.join(map, 'geheimen.env'), 'utf8');
    const instellingen = fs.readFileSync(path.join(map, 'instellingen.env'), 'utf8');
    assert.equal(fs.statSync(map).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(map, 'geheimen.env')).mode & 0o077, 0);
    for (const name of ['JWT_SECRET', 'CREDS_KEY', 'CREDS_IV', 'MEILI_MASTER_KEY', 'LITELLM_MASTER_KEY', 'DEV_SEED_ADMIN_PASSWORD']) {
      const match = new RegExp(`^${name}='([^']+)'$`, 'm').exec(geheimen);
      assert.ok(match && match[1].length >= 12, name);
      assert.doesNotMatch(match[1], /change_me/);
    }
    assert.equal(/^CREDS_KEY='([0-9a-f]+)'$/m.exec(geheimen)[1].length, 64);
    assert.equal(/^CREDS_IV='([0-9a-f]+)'$/m.exec(geheimen)[1].length, 32);
    assert.match(first.stdout, new RegExp(/^DEV_SEED_ADMIN_PASSWORD='([^']+)'$/m.exec(geheimen)[1]));
    assert.match(instellingen, /^LC_BIND_IP='127\.0\.0\.1'$/m);
    assert.match(instellingen, /^LIBRECHAT_CONFIG_PATH='\.\/demo\/librechat\.demo\.yaml'$/m);
    assert.match(instellingen, /^LITELLM_CONFIG_PATH='\.\/demo\/litellm\.demo\.yaml'$/m);
    assert.match(instellingen, /^DEMO_UPSTREAM_API_BASE='http:\/\/demo-model:8080\/v1'$/m);
    assert.match(instellingen, /^CUSTOM_FOOTER='Demo van GovChat-NL/m);

    const calls = fs.readFileSync(docker.log, 'utf8').split('\n').filter((line) => line.includes(' compose -p govchat-demo '));
    const up = calls.find((line) => / up -d/.test(line));
    assert.ok(up, 'compose up is aangeroepen');
    assert.match(up, /^COMPOSE_PROFILES=\[\] /, 'zonder profielen: alleen de kern');
    assert.match(up, /--env-file \.env\.example --env-file \S+geheimen\.env --env-file \S+instellingen\.env/);
    assert.match(up, /-f docker-compose\.yml -f docker-compose\.override\.yml -f demo\/docker-compose\.demo\.yml/);

    // Een tweede start houdt dezelfde geheimen, zodat het account en de gesprekken blijven werken.
    assert.equal(demo(['start'], { map, docker }).status, 0);
    assert.equal(fs.readFileSync(path.join(map, 'geheimen.env'), 'utf8'), geheimen);

    // Een eigen model via DEMO_MODEL_URL, bijvoorbeeld Ollama op de laptop.
    const own = demo(['start'], { map, docker, extra: { DEMO_MODEL_URL: 'http://host.docker.internal:11434/v1', DEMO_MODEL_NAAM: 'klein-model' } });
    assert.equal(own.status, 0, own.stderr);
    const eigen = fs.readFileSync(path.join(map, 'instellingen.env'), 'utf8');
    assert.match(eigen, /^DEMO_UPSTREAM_MODEL='openai\/klein-model'$/m);
    assert.match(eigen, /^DEMO_UPSTREAM_API_BASE='http:\/\/host\.docker\.internal:11434\/v1'$/m);
    const missing = demo(['start'], { map, docker, extra: { DEMO_MODEL_URL: 'http://host.docker.internal:11434/v1' } });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /DEMO_MODEL_NAAM ontbreekt/);
    const quote = demo(['start'], { map, docker, extra: { DEMO_MODEL_URL: "http://x'y", DEMO_MODEL_NAAM: 'm' } });
    assert.notEqual(quote.status, 0);

    assert.equal(demo(['stop'], { map, docker }).status, 0);
    const wiped = demo(['wissen'], { map, docker });
    assert.equal(wiped.status, 0, wiped.stderr);
    assert.ok(!fs.existsSync(map), 'de demomap is weg');
    assert.ok(fs.readFileSync(docker.log, 'utf8').includes('down -v --remove-orphans'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scripts/demo.sh weigert naast een andere GovChat-installatie te starten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-demo-'));
  try {
    const docker = fakeDocker(dir);
    fs.writeFileSync(path.join(docker.bin, 'docker'), `#!/usr/bin/env bash
case "$*" in
  "compose version --short") echo "2.29.1" ;;
  "inspect librechat "*) echo "librechat" ;;
esac
exit 0
`, { mode: 0o755 });
    const result = demo(['start'], { map: path.join(dir, 'demo'), docker });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Er draait al een GovChat-installatie/);
    assert.ok(!fs.existsSync(path.join(dir, 'demo', 'geheimen.env')), 'geen geheimen gemaakt');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scripts/demo.sh weigert een te oude Docker Compose', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-demo-'));
  try {
    const docker = fakeDocker(dir);
    fs.writeFileSync(path.join(docker.bin, 'docker'), '#!/usr/bin/env bash\n[ "$*" = "compose version --short" ] && echo "v2.17.3"\nexit 0\n', { mode: 0o755 });
    const result = demo(['start'], { map: path.join(dir, 'demo'), docker });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /te oud/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('de demo is gedocumenteerd en staat in het overzicht', () => {
  const doc = read('docs/demo.md');
  for (const word of ['make demo', 'make demo-stop', 'make demo-wissen', 'DEMO_MODEL_URL', 'DEMO_POORT', 'DEMO_MAP', 'Niet voor productie']) {
    assert.ok(doc.includes(word), word);
  }
  assert.match(read('docs/README.md'), /\(demo\.md\)/);
  assert.match(read('README.md'), /make demo/);
});
