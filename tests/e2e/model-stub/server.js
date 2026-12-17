#!/usr/bin/env node
'use strict';
/**
 * Scriptbaar nepmodel met de OpenAI-koppelingen "responses" en "chat completions".
 * n8n praat via LiteLLM met "responses"; "chat completions" is er voor de
 * gezondheidscontrole en voor onderdelen die die koppeling gebruiken.
 *
 * De end-to-end tests gebruiken dit als er geen modelsleutel is. De testrunner
 * zet per scenario een script klaar: welke tool het "model" aanroept en wat het
 * daarna antwoordt. De rest van de keten is echt: LibreChat, de bridge, n8n,
 * LiteLLM en de tools zelf. De stub bewaart elk verzoek, zodat een test kan
 * controleren welke tools zijn aangeboden en wat een tool teruggaf.
 *
 * Alleen Node-standaardbibliotheek, geen afhankelijkheden, geen netwerk naar buiten.
 */
const http = require('node:http');

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_RECORDED = 500;

function createState() {
  return { scripts: [], requests: [] };
}

function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

function toolNames(body) {
  return (Array.isArray(body.tools) ? body.tools : [])
    .map((tool) => tool && ((tool.function && tool.function.name) || tool.name))
    .filter(Boolean);
}

/**
 * Brengt beide koppelingen terug tot één vorm: een lijst berichten met rol,
 * tekst en eventuele toolnamen. Een toolresultaat krijgt de rol "tool".
 */
function normalize(body, api) {
  if (api === 'chat') {
    return (Array.isArray(body.messages) ? body.messages : []).map((message) => ({
      role: message && message.role,
      content: textOfContent(message && message.content),
      tool_calls: Array.isArray(message && message.tool_calls)
        ? message.tool_calls.map((call) => call && call.function && call.function.name) : undefined,
    }));
  }
  const messages = [];
  if (typeof body.instructions === 'string' && body.instructions) {
    messages.push({ role: 'system', content: body.instructions });
  }
  const input = typeof body.input === 'string' ? [{ role: 'user', content: body.input }]
    : (Array.isArray(body.input) ? body.input : []);
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'function_call') {
      messages.push({ role: 'assistant', content: '', tool_calls: [item.name] });
    } else if (item.type === 'function_call_output') {
      messages.push({ role: 'tool', content: textOfContent(item.output) });
    } else if (item.role) {
      messages.push({ role: item.role, content: textOfContent(item.content) });
    }
  }
  return messages;
}

/**
 * Kiest het script waarvan de markering het laatst in het gesprek voorkomt.
 * Bij een vervolgbeurt staan de markeringen van eerdere beurten er ook nog in.
 */
function findScript(state, messages) {
  const haystack = messages.map((message) => message.content).join('\n');
  let best = null;
  let bestAt = -1;
  for (const script of state.scripts) {
    const at = haystack.lastIndexOf(script.match);
    if (at > bestAt) { best = script; bestAt = at; }
  }
  return best;
}

/**
 * Haalt een veld uit het laatste toolresultaat. n8n levert een toolresultaat
 * als [{"response":"<JSON als tekst>"}]; die verpakking wordt hier uitgepakt.
 * Een pad met punten (file.markdown_link) gaat een genest object in.
 */
function toolField(content, field) {
  let value = content;
  let rest = String(field).split('.');
  for (let depth = 0; depth < 16; depth += 1) {
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { return ''; }
    } else if (Array.isArray(value)) {
      [value] = value;
    } else if (value && typeof value === 'object') {
      if (Object.prototype.hasOwnProperty.call(value, rest[0])) {
        value = value[rest[0]];
        rest = rest.slice(1);
        if (!rest.length) return typeof value === 'string' ? value : JSON.stringify(value);
      } else {
        value = value.response;
      }
    } else {
      return '';
    }
  }
  return '';
}

/** Vervangt {{tool.veld}} door dat veld uit het laatste toolresultaat. */
function fillText(text, messages) {
  const last = [...messages].reverse().find((message) => message.role === 'tool');
  return String(text || '').replace(/\{\{tool\.([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)\}\}/g,
    (_, field) => (last ? toolField(last.content, field) : ''));
}

/**
 * Bepaalt het antwoord op een verzoek. De stap volgt uit het aantal
 * toolresultaten dat al in het gesprek staat, zodat de stub geen eigen
 * voortgang hoeft bij te houden en herhaalde verzoeken hetzelfde antwoord geven.
 */
function decide(state, messages, offered) {
  const script = findScript(state, messages);
  if (!script) {
    return { kind: 'text', text: 'Stub zonder script.', matched: null, step: null };
  }
  // Bijverzoeken van de applicatie zelf, zoals het bedenken van een gesprekstitel,
  // bevatten de markering ook. Die mogen het script niet opnieuw afspelen.
  const lastUser = [...messages].reverse().find((message) => message.role === 'user');
  const aside = (script.asides || []).find((item) => lastUser && lastUser.content.includes(item.contains));
  if (aside) {
    return { kind: 'text', text: aside.text, matched: script.match, step: null, aside: true };
  }
  const done = messages.filter((message) => message.role === 'tool').length;
  let cursor = 0;
  let consumed = 0;
  let step = script.steps[script.steps.length - 1];
  for (let index = 0; index < script.steps.length; index += 1) {
    cursor = index;
    step = script.steps[index];
    if (consumed >= done) break;
    consumed += Array.isArray(step.tools) ? step.tools.length : 0;
  }
  if (Array.isArray(step.tools) && step.tools.length) {
    const missing = step.tools.map((tool) => tool.name).filter((name) => !offered.includes(name));
    if (missing.length) {
      return {
        kind: 'text',
        text: `STUB_TOOL_NIET_AANGEBODEN ${missing.join(',')}`,
        matched: script.match,
        step: cursor,
      };
    }
    return { kind: 'tools', tools: step.tools, matched: script.match, step: cursor };
  }
  return { kind: 'text', text: fillText(step.text, messages), matched: script.match, step: cursor };
}

function completionId() {
  return `chatcmpl-e2e-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function toolCalls(decision, id) {
  return decision.tools.map((tool, index) => ({
    index,
    id: `call_${id.slice(-8)}_${index}`,
    type: 'function',
    function: { name: tool.name, arguments: JSON.stringify(tool.arguments || {}) },
  }));
}

const USAGE = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };

function completionBody(decision, model) {
  const id = completionId();
  const message = decision.kind === 'tools'
    ? { role: 'assistant', content: null, tool_calls: toolCalls(decision, id).map(({ index, ...call }) => call) }
    : { role: 'assistant', content: decision.text };
  return {
    id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message, finish_reason: decision.kind === 'tools' ? 'tool_calls' : 'stop' }],
    usage: USAGE,
  };
}

function streamChunks(decision, model, includeUsage) {
  const id = completionId();
  const base = { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model };
  const chunk = (delta, finish = null) => ({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] });
  const chunks = [chunk({ role: 'assistant', content: '' })];
  if (decision.kind === 'tools') {
    chunks.push(chunk({ tool_calls: toolCalls(decision, id) }));
    chunks.push(chunk({}, 'tool_calls'));
  } else {
    // In stukken, zodat de keten echt moet streamen.
    const parts = decision.text.match(/[\s\S]{1,40}/g) || [''];
    for (const part of parts) chunks.push(chunk({ content: part }));
    chunks.push(chunk({}, 'stop'));
  }
  if (includeUsage) chunks.push({ ...base, choices: [], usage: USAGE });
  return chunks;
}

function responseItems(decision, id) {
  if (decision.kind === 'tools') {
    return decision.tools.map((tool, index) => ({
      type: 'function_call',
      id: `fc_${id}_${index}`,
      call_id: `call_${id}_${index}`,
      name: tool.name,
      arguments: JSON.stringify(tool.arguments || {}),
      status: 'completed',
    }));
  }
  return [{
    type: 'message',
    id: `msg_${id}`,
    status: 'completed',
    role: 'assistant',
    content: [{ type: 'output_text', text: decision.text, annotations: [] }],
  }];
}

function responseObject(decision, model, id, status, output) {
  return {
    id: `resp_${id}`,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status,
    model,
    output,
    parallel_tool_calls: true,
    tool_choice: 'auto',
    tools: [],
    usage: status === 'completed'
      ? { input_tokens: 1, output_tokens: 1, total_tokens: 2 } : null,
  };
}

function responseBody(decision, model) {
  const id = completionId().slice('chatcmpl-'.length);
  return responseObject(decision, model, id, 'completed', responseItems(decision, id));
}

/** De gebeurtenissen van een gestreamd "responses"-antwoord, in volgorde. */
function responseEvents(decision, model) {
  const id = completionId().slice('chatcmpl-'.length);
  const items = responseItems(decision, id);
  const events = [
    { type: 'response.created', response: responseObject(decision, model, id, 'in_progress', []) },
    { type: 'response.in_progress', response: responseObject(decision, model, id, 'in_progress', []) },
  ];
  items.forEach((item, outputIndex) => {
    const at = { item_id: item.id, output_index: outputIndex };
    if (item.type === 'function_call') {
      events.push({ type: 'response.output_item.added', output_index: outputIndex, item: { ...item, arguments: '', status: 'in_progress' } });
      events.push({ type: 'response.function_call_arguments.delta', ...at, delta: item.arguments });
      events.push({ type: 'response.function_call_arguments.done', ...at, name: item.name, arguments: item.arguments });
    } else {
      const text = item.content[0].text;
      const empty = { type: 'output_text', text: '', annotations: [] };
      events.push({ type: 'response.output_item.added', output_index: outputIndex, item: { ...item, content: [], status: 'in_progress' } });
      events.push({ type: 'response.content_part.added', ...at, content_index: 0, part: empty });
      // In stukken, zodat de keten echt moet streamen.
      for (const part of text.match(/[\s\S]{1,40}/g) || []) {
        events.push({ type: 'response.output_text.delta', ...at, content_index: 0, delta: part });
      }
      events.push({ type: 'response.output_text.done', ...at, content_index: 0, text });
      events.push({ type: 'response.content_part.done', ...at, content_index: 0, part: item.content[0] });
    }
    events.push({ type: 'response.output_item.done', output_index: outputIndex, item });
  });
  events.push({ type: 'response.completed', response: responseObject(decision, model, id, 'completed', items) });
  return events.map((event, index) => ({ ...event, sequence_number: index }));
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

function validScript(script) {
  return script && typeof script.match === 'string' && script.match.length >= 8
    && Array.isArray(script.steps) && script.steps.length > 0
    && script.steps.every((step) => step && (typeof step.text === 'string'
      || (Array.isArray(step.tools) && step.tools.length > 0
        && step.tools.every((tool) => tool && typeof tool.name === 'string'))))
    && (script.asides === undefined || (Array.isArray(script.asides)
      && script.asides.every((item) => item && typeof item.contains === 'string' && item.contains
        && typeof item.text === 'string')));
}

function createServer(state = createState()) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://stub');
    try {
      if (req.method === 'GET' && url.pathname === '/health') return sendJson(res, 200, { ok: true });

      if (url.pathname === '/__e2e/reset' && req.method === 'POST') {
        state.scripts = [];
        state.requests = [];
        return sendJson(res, 200, { ok: true });
      }
      if (url.pathname === '/__e2e/script' && req.method === 'POST') {
        const script = await readJson(req);
        if (!validScript(script)) return sendJson(res, 400, { error: 'ongeldig script' });
        state.scripts = state.scripts.filter((existing) => existing.match !== script.match);
        state.scripts.push({ match: script.match, steps: script.steps, asides: script.asides || [] });
        return sendJson(res, 200, { ok: true });
      }
      if (url.pathname === '/__e2e/requests' && req.method === 'GET') {
        return sendJson(res, 200, { requests: state.requests });
      }

      if (req.method === 'GET' && /\/models$/.test(url.pathname)) {
        return sendJson(res, 200, { object: 'list', data: [{ id: 'e2e-stub', object: 'model' }] });
      }

      const api = /\/chat\/completions$/.test(url.pathname) ? 'chat'
        : (/\/responses$/.test(url.pathname) ? 'responses' : null);
      if (req.method === 'POST' && api) {
        const body = await readJson(req);
        const messages = normalize(body, api);
        const offered = toolNames(body);
        const decision = decide(state, messages, offered);
        state.requests.push({
          path: url.pathname,
          api,
          stream: body.stream === true,
          tools: offered,
          tool_choice: body.tool_choice === undefined ? null : body.tool_choice,
          matched: decision.matched,
          step: decision.step,
          answer: decision.kind,
          aside: decision.aside === true,
          messages,
        });
        if (state.requests.length > MAX_RECORDED) state.requests.shift();
        const model = typeof body.model === 'string' ? body.model : 'e2e-stub';
        if (body.stream !== true) {
          return sendJson(res, 200, api === 'chat' ? completionBody(decision, model) : responseBody(decision, model));
        }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        if (api === 'chat') {
          const includeUsage = Boolean(body.stream_options && body.stream_options.include_usage);
          for (const item of streamChunks(decision, model, includeUsage)) res.write(`data: ${JSON.stringify(item)}\n\n`);
          res.end('data: [DONE]\n\n');
        } else {
          for (const event of responseEvents(decision, model)) {
            res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
          }
          res.end();
        }
        return undefined;
      }

      // Onbekende routes worden bewaard, zodat een test ziet als de keten een
      // koppeling gebruikt die de stub niet kent.
      state.requests.push({ path: url.pathname, method: req.method, unsupported: true });
      return sendJson(res, 404, { error: { message: `stub kent ${req.method} ${url.pathname} niet`, type: 'not_found' } });
    } catch (error) {
      return sendJson(res, error.status || 500, { error: { message: error.message, type: 'stub_error' } });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8080);
  createServer().listen(port, '0.0.0.0', () => console.log(`e2e-model-stub luistert op ${port}`));
}

module.exports = { createServer, createState, decide, fillText, normalize, responseEvents, validScript };
