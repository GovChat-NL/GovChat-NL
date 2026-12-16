'use strict';
/**
 * Kleine LibreChat-client voor de end-to-end tests: inloggen en één chatbeurt
 * sturen via dezelfde routes als de webinterface.
 */
const { randomUUID } = require('node:crypto');
const http = require('node:http');

// LibreChat weigert verzoeken zonder browserachtige User-Agent.
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ROOT_MESSAGE = '00000000-0000-0000-0000-000000000000';

/** Leest de gebeurtenissen uit een text/event-stream-tekst. */
function parseEvents(text) {
  const events = [];
  for (const block of String(text).split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data || data === '[DONE]') continue;
    try { events.push(JSON.parse(data)); } catch { /* geen JSON: overslaan */ }
  }
  return events;
}

/**
 * De chat toont een leesbare zin als toolnaam; de technische naam staat dan in
 * het argument `govchat_tool` (zie scripts/librechat-tool-labels.js).
 */
function technicalToolName(call) {
  let args = call.args;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { args = null; }
  }
  return args && typeof args.govchat_tool === 'string' && args.govchat_tool ? args.govchat_tool : call.name;
}

/** Vat het eindbericht samen: tekst, aangeroepen tools en eventuele fout. */
function summarize(events) {
  const final = [...events].reverse().find((event) => event && event.final);
  if (!final) return { completed: false, text: '', tools: [], errors: [], events: events.length };
  const message = final.responseMessage || {};
  const content = Array.isArray(message.content) ? message.content : [];
  const text = content.filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text).join('\n') || (typeof message.text === 'string' ? message.text : '');
  return {
    completed: true,
    text,
    tools: content.filter((part) => part && part.type === 'tool_call' && part.tool_call)
      .map((part) => ({ name: technicalToolName(part.tool_call), args: part.tool_call.args })),
    errors: content.filter((part) => part && part.type === 'error').map((part) => String(part.error)),
    conversationId: (final.conversation && final.conversation.conversationId) || message.conversationId || null,
    messageId: message.messageId || null,
    events: events.length,
  };
}

/** Eén HTTP-verzoek over een eigen verbinding. */
function requestOnce(url, { method = 'GET', headers = {}, body } = {}, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { ...headers, connection: 'close' }, agent: false }, (res) => {
      const parts = [];
      res.on('data', (part) => parts.push(part));
      res.on('end', () => resolve({
        status: res.statusCode,
        type: String(res.headers['content-type'] || ''),
        body: Buffer.concat(parts).toString('utf8'),
      }));
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Geen antwoord binnen ${Math.round(timeoutMs / 1000)} seconden`)));
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/**
 * Direct na een gestreamd antwoord geeft de proxy soms een lege 400 terug:
 * het verzoek is dan niet bij LibreChat verwerkt. Zo'n antwoord is veilig om
 * te herhalen. Zie "Bekende beperkingen" in tests/e2e/README.md.
 */
async function request(url, options, timeoutMs) {
  let response = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    response = await requestOnce(url, options, timeoutMs);
    if (!(response.status === 400 && response.body === '')) return response;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return response;
}

// Statussen waarmee een nog niet gereed chatendpoint een verzoek weigert.
const NOT_READY = new Set([502, 503, 504]);
const CHAT_ATTEMPTS = 12;
const CHAT_RETRY_MS = 5000;

function createClient({ baseUrl, endpoint = 'govchat-orchestrator', timeoutMs = 180000, retryMs = CHAT_RETRY_MS }) {
  const headers = { 'content-type': 'application/json', 'user-agent': USER_AGENT };

  async function login(email, password) {
    let last = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      last = await request(`${baseUrl}/api/auth/login`,
        { method: 'POST', headers, body: JSON.stringify({ email, password }) }, 30000).catch((error) => ({ status: 0, body: String(error.message) }));
      if (last.status === 200) {
        const token = JSON.parse(last.body).token;
        if (!token) throw new Error('Inloggen gaf geen token terug');
        headers.authorization = `Bearer ${token}`;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    throw new Error(`Inloggen mislukt (status ${last && last.status})`);
  }

  /** Stuurt één gebruikersbericht en wacht op het volledige antwoord. */
  async function chat({ text, model = 'luna', conversationId = null, parentMessageId = null }) {
    const payload = {
      text, endpoint, endpointType: 'custom', model, resendFiles: true,
      parentMessageId: parentMessageId || ROOT_MESSAGE, conversationId,
      messageId: randomUUID(), isRegenerate: false, isContinued: false, files: [],
    };
    // Vlak na het starten kan LibreChat al /api/config geven terwijl het chatendpoint
    // nog 502, 503 of 504 antwoordt. Zo'n verzoek is niet aangenomen; opnieuw
    // proberen is dan veilig. Na een minuut telt het als echte fout.
    let response;
    for (let attempt = 1; ; attempt += 1) {
      response = await request(`${baseUrl}/api/agents/chat/${endpoint}`,
        { method: 'POST', headers, body: JSON.stringify(payload) }, timeoutMs);
      if (!NOT_READY.has(response.status) || attempt >= CHAT_ATTEMPTS) break;
      console.log(`Chatendpoint nog niet klaar (status ${response.status}); over ${retryMs / 1000} seconden opnieuw.`);
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
    if (response.status !== 200) throw new Error(`Chatverzoek geweigerd (status ${response.status})`);
    if (response.type.includes('application/json')) {
      const admission = JSON.parse(response.body);
      const streamId = admission.streamId || admission.conversationId;
      if (!streamId) throw new Error('Chatverzoek gaf geen stream terug');
      response = await request(`${baseUrl}/api/agents/chat/stream/${streamId}`, { headers }, timeoutMs);
      if (response.status !== 200) throw new Error(`Stream niet leesbaar (status ${response.status})`);
    }
    return summarize(parseEvents(response.body));
  }

  /** De Authorization-header van de aangemelde gebruiker, voor routes van het beheerpaneel. */
  const authorization = () => headers.authorization || '';

  return { login, chat, authorization };
}

module.exports = { ROOT_MESSAGE, createClient, parseEvents, summarize };
