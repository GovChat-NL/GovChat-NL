'use strict';
// Tests voor de demo zonder sleutels (docs/demo.md). Draaien zonder Docker:
// het nepmodel over echte HTTP en de configuratie. scripts/demo.sh, de Makefile
// en de documentatie test tests/test_demo.py, omdat die bash nodig heeft.
// De hele keten met Docker controleert tests/e2e/demo.js (CI-job "Demo zonder sleutels").
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
