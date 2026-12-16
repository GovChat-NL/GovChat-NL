const { test } = require('node:test');
const assert = require('node:assert/strict');

const { processEventStream } = require('../scripts/n8n-processEventStream.patched');

test('keeps a tool call open when the model event stream ends before the tool runs', async () => {
  const chunks = [];
  const ctx = {
    sendChunk: (...args) => chunks.push(args),
  };
  const eventStream = (async function* () {
    yield {
      event: 'on_chat_model_end',
      data: {
        output: {
          tool_calls: [
            {
              id: 'call_calc',
              name: 'Calculator',
              args: { input: '1 + 1' },
            },
          ],
        },
      },
    };
  })();

  await processEventStream(ctx, eventStream, 0);

  assert.deepEqual(
    chunks.map(([type]) => type),
    ['begin', 'tool_call', 'end'],
  );
});

test('a failing model call gives the chat a readable Dutch notice and still fails the execution', async () => {
  const { modelErrorNotice } = require('../scripts/n8n-processEventStream.patched');
  const chunks = [];
  const ctx = { sendChunk: (...args) => chunks.push(args) };
  const eventStream = (async function* () {
    throw Object.assign(new Error('400 /responses: Invalid model name passed in model=voorbeeld-model.'), { status: 400 });
  })();

  await assert.rejects(processEventStream(ctx, eventStream, 0), /Invalid model name/);

  assert.deepEqual(chunks.map(([type]) => type), ['begin', 'item', 'end']);
  assert.match(chunks[1][2], /taalmodel bestaat niet/);
  assert.doesNotMatch(chunks[1][2], /voorbeeld-model|responses|400/);
  assert.match(modelErrorNotice({ status: 429, message: 'rate limit' }), /te druk/);
  assert.match(modelErrorNotice({ status: 401, message: 'nope' }), /niet gebruiken/);
  assert.match(modelErrorNotice(new Error('socket hang up')), /geen antwoord/);
});

test('a model error after partial text adds the notice on a new paragraph', async () => {
  const chunks = [];
  const ctx = { sendChunk: (...args) => chunks.push(args) };
  const eventStream = (async function* () {
    yield { event: 'on_chat_model_stream', data: { chunk: { content: 'Begin' } } };
    throw new Error('connection reset');
  })();

  await assert.rejects(processEventStream(ctx, eventStream, 0), /connection reset/);
  assert.deepEqual(chunks.map(([type]) => type), ['begin', 'item', 'item', 'end']);
  assert.ok(chunks[2][2].startsWith('\n\n'));
});
