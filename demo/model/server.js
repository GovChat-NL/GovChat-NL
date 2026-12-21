#!/usr/bin/env node
'use strict';
/**
 * Nepmodel voor de demo van GovChat-NL (docs/demo.md).
 *
 * Spreekt de OpenAI-koppeling "chat completions", zodat LiteLLM het als een
 * gewoon model ziet. Het denkt niet na: het kiest een vast voorbeeldantwoord
 * op basis van een paar woorden in de laatste vraag. Zo kun je de chat zien
 * werken zonder modelaanbieder, sleutel of internet naar buiten.
 *
 * Alleen Node-standaardbibliotheek, geen afhankelijkheden, geen netwerk naar buiten.
 * Het nepmodel bewaart en logt geen vragen of antwoorden.
 */
const http = require('node:http');

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MODEL_NAME = 'govchat-demo';
// Tijd tussen twee stukjes tekst, zodat het antwoord zichtbaar binnenkomt.
const STREAM_DELAY_MS = Number(process.env.DEMO_STREAM_DELAY_MS || 25);

const NOTE = '\n\n---\n*Dit is een vast voorbeeldantwoord uit de demo. Er draait geen echt taalmodel. '
  + 'In een echte installatie antwoordt hier het taalmodel dat je organisatie kiest.*';

const SUGGESTIONS = [
  '- "Vat dit memo samen"',
  '- "Schrijf een brief aan een inwoner"',
  '- "Maak deze tekst eenvoudiger"',
  '- "Geef een tabel met cijfers"',
  '- "Hoe gaat GovChat-NL om met privacy?"',
  '- "Hoe installeer ik het echt?"',
].join('\n');

/**
 * Voorbeeldantwoorden. Alle namen, bedragen en cijfers zijn verzonnen.
 * De eerste regel waarvan een woord in de vraag staat, wint.
 */
const ANSWERS = [
  {
    id: 'samenvatten',
    words: ['samenvat', 'vat ', 'samenvatting', 'kort samen'],
    text: [
      '**Samenvatting van het memo "Fietsparkeren in het centrum" (verzonnen voorbeeld)**',
      '',
      '- De gemeente Voorbeeldstad wil 400 extra fietsparkeerplekken bij het station.',
      '- Weesfietsen worden na vier weken weggehaald in plaats van na acht.',
      '- De kosten zijn ongeveer € 250.000, verdeeld over twee jaar.',
      '- Ondernemers en de fietsersbond worden in het voorjaar gehoord.',
      '',
      'Besluit gevraagd: instemmen met de aanpak en het budget voor het eerste jaar.',
    ].join('\n'),
  },
  {
    id: 'brief',
    words: ['brief', 'mail', 'bericht aan', 'schrijf'],
    text: [
      'Hier is een voorbeeldbrief. De gegevens zijn verzonnen.',
      '',
      '> Geachte heer of mevrouw,',
      '>',
      '> Op 2 maart heeft u een melding gedaan over een kapotte lantaarnpaal in de Lindelaan.',
      '> Wij hebben de lantaarnpaal op 9 maart gerepareerd. Bedankt voor uw melding.',
      '>',
      '> Heeft u nog vragen? Bel dan naar 14 0000 of kijk op de website van de gemeente.',
      '>',
      '> Met vriendelijke groet,',
      '>',
      '> Team Openbare Ruimte, gemeente Voorbeeldstad',
    ].join('\n'),
  },
  {
    id: 'eenvoudig',
    words: ['eenvoudig', 'makkelijk', 'begrijpelijk', 'b1', 'b2', 'taalniveau', 'herschrijf'],
    text: [
      '**Origineel:** "Teneinde de doorstroming te bevorderen, wordt het parkeren van rijwielen ter plaatse niet langer gedoogd."',
      '',
      '**Eenvoudiger (B1):** "We willen dat iedereen hier goed kan doorlopen. Daarom mag u hier geen fiets meer neerzetten."',
      '',
      'In GovChat-NL doet de app Versimpelaar dit voor hele teksten. Die app draait niet in deze demo.',
    ].join('\n'),
  },
  {
    id: 'tabel',
    words: ['tabel', 'cijfer', 'getal', 'overzicht', 'grafiek', 'statistiek'],
    text: [
      'Een voorbeeld met **verzonnen** cijfers over meldingen openbare ruimte in Voorbeeldstad:',
      '',
      '| Kwartaal | Meldingen | Binnen 5 werkdagen opgelost |',
      '| --- | ---: | ---: |',
      '| Q1 | 1.240 | 81% |',
      '| Q2 | 1.105 | 84% |',
      '| Q3 | 1.312 | 79% |',
      '| Q4 | 1.198 | 86% |',
      '',
      'In de volledige installatie kan de assistent ook echte cijfers ophalen, bijvoorbeeld bij het CBS, en er een grafiek van maken.',
    ].join('\n'),
  },
  {
    id: 'privacy',
    words: ['privacy', 'avg', 'persoonsgegeven', 'veilig', 'beveilig', 'gegevens'],
    text: [
      'Een paar uitgangspunten van GovChat-NL:',
      '',
      '- De organisatie draait het zelf en kiest zelf het taalmodel en waar dat staat.',
      '- Er is één verbinding met het taalmodel (LiteLLM). Sleutels staan alleen daar.',
      '- Oude gesprekken worden opgeruimd volgens een bewaarbeleid dat de beheerder instelt.',
      '- Een beheerder kan een AVG-verzoek afhandelen: alles van één gebruiker exporteren of verwijderen.',
      '',
      'Voer in deze demo geen echte gegevens in. De demo is alleen bedoeld om rond te kijken.',
    ].join('\n'),
  },
  {
    id: 'installeren',
    words: ['installeer', 'installatie', 'productie', 'echt model', 'taalmodel', 'aanbieder', 'sleutel'],
    text: [
      'Van demo naar een echte installatie gaat in drie stappen:',
      '',
      '1. Stop de demo met `make demo-stop`, of ruim alles op met `make demo-wissen`.',
      '2. Volg "Snel starten" in de README: maak een `.env`, vul de geheimen in en sluit een taalmodel aan in `litellm/config.yaml`.',
      '3. Start met `make up`, of alleen de kern met `make up-kern`.',
      '',
      'De demo deelt niets met een echte installatie: andere map, andere geheimen.',
    ].join('\n'),
  },
  {
    id: 'welkom',
    words: ['hallo', 'hoi', 'goedemorgen', 'goedemiddag', 'help', 'wat kun', 'wie ben', 'demo'],
    text: [
      'Welkom bij de demo van GovChat-NL. Je praat nu met een nepmodel dat vaste voorbeeldantwoorden geeft.',
      'Zo kun je zien hoe de chat werkt, zonder taalmodel en zonder sleutels.',
      '',
      'Probeer bijvoorbeeld:',
      SUGGESTIONS,
    ].join('\n'),
  },
];

function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

function lastUserText(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = list[index];
    if (message && message.role === 'user') return textOfContent(message.content);
  }
  return '';
}

/** LibreChat vraagt na de eerste beurt om een korte titel voor het gesprek. */
function isTitleRequest(messages) {
  return /title for the conversation|titel voor het gesprek/i.test(lastUserText(messages));
}

/** Kiest het antwoord op een gesprek. Geeft het id en de tekst terug. */
function answerFor(messages) {
  if (isTitleRequest(messages)) return { id: 'titel', text: 'Demogesprek' };
  const question = lastUserText(messages).toLowerCase();
  const match = ANSWERS.find((answer) => answer.words.some((word) => question.includes(word)));
  if (match) return { id: match.id, text: `${match.text}${NOTE}` };
  const shown = question.trim() ? 'Dank je voor je vraag.' : 'Er kwam geen vraag mee.';
  return {
    id: 'anders',
    text: [
      `${shown} Op deze vraag heeft de demo geen voorbeeldantwoord, want er draait geen echt taalmodel.`,
      '',
      'Probeer een van deze vragen:',
      SUGGESTIONS,
    ].join('\n') + NOTE,
  };
}

const USAGE = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

function completionId() {
  return `chatcmpl-demo-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function completionBody(text, model) {
  return {
    id: completionId(),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: USAGE,
  };
}

/** Het antwoord in stukjes van een paar woorden, zoals een echt model streamt. */
function streamChunks(text, model, includeUsage) {
  const id = completionId();
  const base = { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model };
  const chunk = (delta, finish = null) => ({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] });
  const chunks = [chunk({ role: 'assistant', content: '' })];
  for (const part of text.match(/\S*\s*/g).filter(Boolean)) chunks.push(chunk({ content: part }));
  chunks.push(chunk({}, 'stop'));
  if (includeUsage) chunks.push({ ...base, choices: [], usage: USAGE });
  return chunks;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (part) => {
      size += part.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Verzoek te groot'), { status: 413 }));
        req.destroy();
        return;
      }
      parts.push(part);
    });
    req.on('end', () => {
      if (!parts.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Ongeldige JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, value) {
  const payload = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createServer({ delayMs = STREAM_DELAY_MS } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://demo');
      if (req.method === 'GET' && url.pathname === '/health') return sendJson(res, 200, { ok: true });
      if (req.method === 'GET' && /\/models$/.test(url.pathname)) {
        return sendJson(res, 200, { object: 'list', data: [{ id: MODEL_NAME, object: 'model', owned_by: 'govchat-demo' }] });
      }
      if (req.method === 'POST' && /\/chat\/completions$/.test(url.pathname)) {
        const body = await readJson(req);
        const { text } = answerFor(body.messages);
        const model = typeof body.model === 'string' && body.model ? body.model : MODEL_NAME;
        if (!body.stream) return sendJson(res, 200, completionBody(text, model));
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        const includeUsage = Boolean(body.stream_options && body.stream_options.include_usage);
        for (const chunk of streamChunks(text, model, includeUsage)) {
          if (res.destroyed) return undefined;
          res.write(`data: ${JSON.stringify(chunk)}\n\n`);
          if (delayMs > 0) await sleep(delayMs);
        }
        res.end('data: [DONE]\n\n');
        return undefined;
      }
      return sendJson(res, 404, { error: { message: `Het demomodel kent ${req.method} ${url.pathname} niet`, type: 'not_found' } });
    } catch (error) {
      if (res.headersSent) return res.end();
      return sendJson(res, error.status || 500, { error: { message: error.message, type: 'demo_error' } });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  createServer().listen(port, '0.0.0.0', () => {
    console.log(`Demomodel luistert op poort ${port}. Het geeft vaste voorbeeldantwoorden en bewaart niets.`);
  });
}

module.exports = { ANSWERS, NOTE, answerFor, createServer, isTitleRequest, streamChunks };
