'use strict';
// Unittests voor de bouwstenen van de end-to-end tests. Draaien zonder Docker.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { evaluateTurn, validateScenario } = require('./lib/checks');
const { createClient, parseEvents, summarize } = require('./lib/librechat');
const { MASK, createScrubber, findLeaks } = require('./lib/scrub');
const { buildEnv, secretNames, serialize } = require('./make-env');
const { createServer, createState, decide, fillText, normalize } = require('./model-stub/server');
const { loadScenarios, markdown, writeOutputs } = require('./run');

// Verzonnen waarde met de vorm van een sleutel; geen echt geheim.
const DUMMY = 'sk-e2e-dummy-0123456789abcdef';
const ROOT = path.resolve(__dirname, '..', '..');

test('filter verbergt een geheim, ook base64- en URL-gecodeerd', () => {
  const secret = 'geheim/waarde+met=tekens';
  const scrub = createScrubber({ SLEUTEL: secret, KORT: 'abc' });
  const base64 = Buffer.from(secret).toString('base64');
  const text = `a ${secret} b ${base64} c ${encodeURIComponent(secret)} d abc`;
  const cleaned = scrub(text);
  assert.equal(findLeaks(cleaned, { SLEUTEL: secret }).length, 0);
  assert.equal(cleaned.split(MASK).length - 1, 3);
  assert.ok(cleaned.endsWith('d abc'), 'te korte waarden worden niet gefilterd');
});

test('eindcontrole meldt de naam van een gelekt geheim, nooit de waarde', () => {
  const leaks = findLeaks(`fout bij aanroep met ${DUMMY}`, { E2E_ANTHROPIC_API_KEY: DUMMY, ANDER: 'niet-aanwezig-1234' });
  assert.deepEqual(leaks, ['E2E_ANTHROPIC_API_KEY']);
  assert.ok(!JSON.stringify(leaks).includes(DUMMY));
});

test('lektest: een geheim in het rapport of in een logboek komt niet naar buiten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-lek-'));
  try {
    const secrets = { E2E_ANTHROPIC_API_KEY: DUMMY };
    // Het rapport gaat door het filter.
    assert.deepEqual(writeOutputs(dir, { 'rapport.md': `antwoord met ${DUMMY}` }, secrets), []);
    assert.ok(!fs.readFileSync(path.join(dir, 'rapport.md'), 'utf8').includes(DUMMY));
    // Een bestand dat het filter heeft gemist, wordt door de eindcontrole overschreven.
    fs.mkdirSync(path.join(dir, 'logboeken'));
    fs.writeFileSync(path.join(dir, 'logboeken', 'dienst.log'), `Authorization: Bearer ${DUMMY}`);
    assert.deepEqual(writeOutputs(dir, {}, secrets), ['E2E_ANTHROPIC_API_KEY']);
    assert.ok(!fs.readFileSync(path.join(dir, 'logboeken', 'dienst.log'), 'utf8').includes(DUMMY));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('envbestand: willekeurige geheimen, geen echte sleutel, nooit in de repository', () => {
  const first = buildEnv({ dataRoot: '/tmp/x' });
  const second = buildEnv({ dataRoot: '/tmp/x' });
  const names = secretNames(first);
  for (const name of ['LITELLM_MASTER_KEY', 'LITELLM_API_KEY', 'DEV_SEED_ADMIN_PASSWORD', 'MONGO_ROOT_PASS', 'N8N_ENCRYPTION_KEY']) {
    assert.ok(names.includes(name), `${name} hoort als geheim te tellen`);
    assert.notEqual(first[name], second[name], `${name} moet per run verschillen`);
  }
  assert.equal(first.E2E_UPSTREAM_API_BASE, 'http://e2e-model-stub:8080/v1');
  assert.throws(() => serialize({ A: "x'y" }));

  const inside = spawnSync(process.execPath, [path.join(__dirname, 'make-env.js'), path.join(ROOT, 'tests', 'e2e', 'lek.env')], { encoding: 'utf8' });
  assert.equal(inside.status, 2);
  assert.ok(!fs.existsSync(path.join(ROOT, 'tests', 'e2e', 'lek.env')));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-env-'));
  try {
    const file = path.join(dir, 'e2e.env');
    const made = spawnSync(process.execPath, [path.join(__dirname, 'make-env.js'), file],
      { encoding: 'utf8', env: { ...process.env, E2E_ANTHROPIC_API_KEY: DUMMY, E2E_MODEL: 'voorbeeld-model' } });
    assert.equal(made.status, 0, made.stderr);
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes(DUMMY), 'de modelsleutel mag niet op schijf komen');
    assert.ok(!(made.stdout + made.stderr).includes(DUMMY));
    assert.match(content, /E2E_UPSTREAM_MODEL='anthropic\/voorbeeld-model'/);
    assert.equal(fs.statSync(file).mode & 0o077, 0, 'alleen de eigenaar mag het bestand lezen');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('nepmodel: stap volgt uit het aantal toolresultaten en negeert het titelverzoek', () => {
  const state = createState();
  state.scripts.push({
    match: 'MARKER-0001',
    steps: [{ tools: [{ name: 'tool_a', arguments: { request: '{}' } }] }, { text: 'Klaar: {{tool.markdown}}' }],
    asides: [{ contains: 'title for the conversation', text: 'Titel' }],
  });
  const user = { role: 'user', content: 'vraag MARKER-0001' };
  assert.equal(decide(state, [user], ['tool_a']).kind, 'tools');
  assert.match(decide(state, [user], ['tool_b']).text, /STUB_TOOL_NIET_AANGEBODEN tool_a/);
  const toolResult = { role: 'tool', content: JSON.stringify([{ response: JSON.stringify({ markdown: 'BLOK' }) }]) };
  assert.equal(decide(state, [user, toolResult], ['tool_a']).text, 'Klaar: BLOK');
  const title = decide(state, [{ role: 'user', content: 'Provide a title for the conversation: vraag MARKER-0001' }], ['tool_a']);
  assert.deepEqual([title.kind, title.text, title.aside], ['text', 'Titel', true]);
  assert.equal(decide(state, [{ role: 'user', content: 'zonder markering' }], []).matched, null);
  assert.equal(fillText('{{tool.ontbreekt}}', [toolResult]), '');
  const nested = { role: 'tool', content: JSON.stringify([{ response: JSON.stringify({ file: { markdown_link: '[a.docx](/x)' } }) }]) };
  assert.equal(fillText('Zie {{tool.file.markdown_link}}', [nested]), 'Zie [a.docx](/x)');
  assert.equal(fillText('{{tool.file.ontbreekt}}', [nested]), '');

  // Bij een vervolgbeurt wint de markering die het laatst in het gesprek staat.
  state.scripts.push({ match: 'MARKER-0002', steps: [{ text: 'tweede' }], asides: [] });
  assert.equal(decide(state, [{ role: 'user', content: '[user] een MARKER-0001\n[user] twee MARKER-0002' }], []).text, 'tweede');
});

test('nepmodel: beide OpenAI-koppelingen worden naar dezelfde vorm gebracht', () => {
  const responses = normalize({
    instructions: 'systeem',
    input: [
      { role: 'user', content: [{ type: 'input_text', text: 'hallo' }] },
      { type: 'function_call', name: 'tool_a', call_id: 'c1', arguments: '{}' },
      { type: 'function_call_output', call_id: 'c1', output: 'resultaat' },
    ],
  }, 'responses');
  assert.deepEqual(responses.map((message) => message.role), ['system', 'user', 'assistant', 'tool']);
  const chat = normalize({ messages: [{ role: 'user', content: 'hallo' }, { role: 'tool', content: 'resultaat' }] }, 'chat');
  assert.deepEqual(chat.map((message) => message.content), ['hallo', 'resultaat']);
});

test('nepmodel: de server streamt een toolaanroep en daarna tekst', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (pathname, body) => new Promise((resolve, reject) => {
    const req = http.request(`${base}${pathname}`, { method: 'POST', agent: false }, (res) => {
      let text = '';
      res.on('data', (part) => { text += part; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
  try {
    assert.equal((await post('/__e2e/script', { match: 'kort', steps: [{ text: 'x' }] })).status, 400);
    assert.equal((await post('/__e2e/script', { match: 'MARKER-0003', steps: [{ tools: [{ name: 'tool_a' }] }, { text: 'Eindantwoord' }] })).status, 200);
    const tools = [{ type: 'function', name: 'tool_a', parameters: {} }];
    const first = await post('/v1/responses', { model: 'm', stream: true, tools, input: [{ role: 'user', content: 'MARKER-0003' }] });
    const firstEvents = parseEvents(first.text);
    assert.equal(firstEvents[firstEvents.length - 1].type, 'response.completed');
    assert.equal(firstEvents[firstEvents.length - 1].response.output[0].type, 'function_call');
    const second = await post('/v1/responses', { model: 'm', stream: true, tools, input: [
      { role: 'user', content: 'MARKER-0003' }, { type: 'function_call_output', call_id: 'c', output: 'ok' }] });
    const deltas = parseEvents(second.text).filter((event) => event.type === 'response.output_text.delta').map((event) => event.delta).join('');
    assert.equal(deltas, 'Eindantwoord');
    const chat = JSON.parse((await post('/v1/chat/completions', { model: 'm', messages: [{ role: 'user', content: 'MARKER-0003' }], tools: [{ type: 'function', function: { name: 'tool_a' } }] })).text);
    assert.equal(chat.choices[0].finish_reason, 'tool_calls');
    assert.equal((await post('/v1/embeddings', {})).status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('LibreChat-antwoord: tekst, tools en fouten uit de stream', () => {
  const stream = [
    'event: message', 'data: {"created":true}', '',
    'event: message', `data: ${JSON.stringify({ final: true, conversation: { conversationId: 'c1' }, responseMessage: { messageId: 'm1', content: [
      { type: 'tool_call', tool_call: { name: 'tool_a', args: {} } }, { type: 'text', text: 'Antwoord' }] } })}`, '', '',
  ].join('\n');
  const summary = summarize(parseEvents(stream));
  assert.deepEqual([summary.completed, summary.text, summary.tools[0].name, summary.conversationId, summary.messageId],
    [true, 'Antwoord', 'tool_a', 'c1', 'm1']);
  assert.equal(summarize(parseEvents('data: {"created":true}\n\n')).completed, false);
  // De chat toont een leesbare zin als naam; de technische naam staat in govchat_tool.
  const labelled = summarize([{ final: true, responseMessage: { content: [
    { type: 'tool_call', tool_call: { name: 'Datum en tijd opgezocht', args: { intent: 'Datum en tijd opgezocht', govchat_tool: 'govchat_time_tool' } } },
    { type: 'tool_call', tool_call: { name: 'Grafiek gemaakt', args: '{"intent":"Grafiek gemaakt","govchat_tool":"govchat_chart_tool"}' } }] } }]);
  assert.deepEqual(labelled.tools.map((tool) => tool.name), ['govchat_time_tool', 'govchat_chart_tool']);
  const failed = summarize([{ final: true, responseMessage: { content: [{ type: 'error', error: 'kapot' }] } }]);
  assert.deepEqual(failed.errors, ['kapot']);
});

test('beoordeling: een goede beurt slaagt en elke afwijking wordt gemeld', () => {
  const turn = { user: 'vraag', stub: { steps: [{ text: 'Antwoord' }] }, expect: {
    tools: ['tool_a'], forbid: ['tool_b'], answer_contains: ['Antw'],
    stub: { tool_result_pattern: 'ok', tools_offered: ['tool_a'], history_contains: ['eerder'], system_prompt: true } } };
  const good = { completed: true, errors: [], text: 'Antwoord', tools: [{ name: 'tool_a' }] };
  const request = { tools: ['tool_a'], messages: [
    { role: 'system', content: 'x'.repeat(60) }, { role: 'user', content: 'eerder en nu' }, { role: 'tool', content: '{"ok":true}' }] };
  const failed = (result, requests = [request]) => evaluateTurn({ turn, result, requests, mode: 'stub', expectedText: 'Antwoord' })
    .filter((item) => !item.ok).map((item) => item.check);
  assert.deepEqual(failed(good), []);
  assert.ok(failed({ ...good, tools: [] }).some((name) => name.startsWith('tools aangeroepen')));
  assert.ok(failed({ ...good, tools: [{ name: 'tool_a' }, { name: 'tool_b' }] }).includes('tool niet aangeroepen: tool_b'));
  assert.ok(failed({ ...good, text: 'Anders' }).includes('antwoord van het model komt ongewijzigd aan'));
  assert.ok(failed({ ...good, errors: ['kapot'] }).includes('geen foutmelding in het antwoord'));
  assert.ok(failed(good, []).includes('keten bereikte het model'));
  assert.ok(failed(good, [{ ...request, tools: [] }]).includes('tool aangeboden aan het model: tool_a'));
  assert.ok(failed(good, [{ unsupported: true, path: '/v1/onbekend' }, request]).includes('keten gebruikte een bekende koppeling'));
  // Met een echt model telt de keuze van de tool, niet de exacte tekst.
  const model = evaluateTurn({ turn: { ...turn, expect: { tools: ['tool_a'], model: { answer_pattern: 'antw' } } },
    result: { ...good, text: 'Een ander antwoord' }, mode: 'model' });
  assert.ok(model.every((item) => item.ok));
});

test('scenariobestanden zijn geldig, verzonnen en zonder geheimen', () => {
  const scenarios = loadScenarios();
  assert.ok(scenarios.length >= 3);
  assert.equal(new Set(scenarios.map((scenario) => scenario.id)).size, scenarios.length);
  for (const scenario of scenarios) assert.deepEqual(validateScenario(scenario), [], scenario.id);
  assert.ok(validateScenario({ id: 'Fout Id', turns: [{ user: '', stub: { steps: [] } }] }).length >= 4);
  const report = markdown({ mode: 'stub', total: 1, passed: 0, scenarios: [{ id: 'x', ok: false, beschrijving: 'b',
    turns: [{ ok: false, checks: [{ check: 'controle', ok: false, detail: 'regel 1\nregel 2 | `code`' }] }] }] });
  assert.match(report, /0 van 1 scenario's geslaagd/);
  assert.ok(report.includes("- Beurt 1: controle: `regel 1 regel 2    code `"), "tabel- en codetekens worden geneutraliseerd");
});

test('teststack: eigen LiteLLM-configuratie zonder vaste endpoints of sleutels', () => {
  const config = fs.readFileSync(path.join(__dirname, 'litellm.e2e.yaml'), 'utf8');
  assert.match(config, /api_key: os\.environ\/E2E_UPSTREAM_API_KEY/);
  assert.match(config, /api_base: os\.environ\/E2E_UPSTREAM_API_BASE/);
  assert.match(config, /turn_off_message_logging: true/);
  assert.ok(!/https?:\/\//.test(config));
  const compose = fs.readFileSync(path.join(__dirname, 'docker-compose.e2e.yml'), 'utf8');
  assert.match(compose, /127\.0\.0\.1:\$\{E2E_STUB_PORT:-18080\}:8080/, 'het nepmodel is alleen lokaal bereikbaar');
});

test('rooktest: containertoestand, rechtenfouten en overlaybestanden', async () => {
  const { judgeContainers, overlayAssets, permissionLines, runSmoke } = require('./lib/rook');
  const healthy = { Status: 'running', Health: { Status: 'healthy' } };
  assert.deepEqual(judgeContainers([
    { service: 'librechat', state: { Status: 'running' }, restarts: 0 },
    { service: 'anonimiseren', state: healthy, restarts: 0 },
    { service: 'n8n-bootstrap', state: { Status: 'exited', ExitCode: 0 }, restarts: 0 },
    { service: 'librechat-seed-admin', state: { Status: 'exited', ExitCode: 1 }, restarts: 0 },
    { service: 'librechat-permissions', state: { Status: 'exited', ExitCode: 0 }, restarts: 0, policy: 'no' },
  ]), []);
  assert.equal(judgeContainers([{ service: 'librechat', state: { Status: 'exited', ExitCode: 0 }, restarts: 0, policy: 'unless-stopped' }]).length, 1);
  const problems = judgeContainers([
    { service: 'anonimiseren', state: { Status: 'restarting', ExitCode: 1 }, restarts: 3 },
    { service: 'govchat-overlay-admin', state: { Status: 'running', Health: { Status: 'unhealthy' } }, restarts: 0 },
    { service: 'n8n-bootstrap', state: { Status: 'exited', ExitCode: 2 }, restarts: 0 },
  ]);
  assert.equal(problems.length, 4);
  assert.ok(problems.some((line) => line.includes('anonimiseren: 3 keer herstart')));

  assert.deepEqual(permissionLines('ok\nPermissionError: [Errno 13] Permission denied: \'/app/app.py\'\nok').length, 1);
  assert.equal(permissionLines('open() "/opt/librechat/overlay/src/overlay.js" failed (13: Permission denied)').length, 1);
  assert.equal(permissionLines('alles in orde').length, 0);

  const assets = overlayAssets(ROOT);
  assert.ok(assets.includes('/govchat-overlay/src/overlay.js'));
  assert.ok(assets.includes('/govchat-overlay/src/shared/tour.js'));
  assert.ok(assets.includes('/govchat-overlay/src/apps/start/index.html'));

  // Een proxy die één bestand weigert, zoals bij onleesbare bestanden, en een app-locatie die
  // ontbreekt en dus de indexpagina van LibreChat geeft (met status 200).
  const server = http.createServer((req, res) => {
    res.statusCode = req.url === '/govchat-overlay/src/overlay.js' ? 403 : 200;
    // Vaste antwoorden, geen tekst uit het verzoek terug in de pagina.
    const apps = ['start', 'versimpelaar', 'vertaler', 'alt-teksten', 'transcriptie', 'beleidskompas'];
    const app = apps.find((name) => req.url === `/${name}/`);
    if (req.url === '/anonimiseren/') res.end('<div id="root"></div><script type="module" src="/assets/index-abc.js"></script>');
    else if (app) res.end(`<link rel="stylesheet" href="/govchat-overlay/src/apps/${app}/x.css">`);
    else res.end('x');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const checks = await runSmoke({
      baseUrl: `http://127.0.0.1:${server.address().port}`, repoRoot: ROOT,
      containers: async () => [{ service: 'librechat', state: { Status: 'running' }, restarts: 0 }],
      logs: async (service) => (service === 'anonimiseren' ? 'PermissionError: /app/app.py' : ''),
    });
    assert.equal(checks.length, 4);
    assert.ok(checks[0].ok);
    assert.ok(!checks[1].ok);
    assert.match(checks[1].detail, /overlay\.js → 403/);
    assert.ok(!checks[2].ok, 'een 200 met de pagina van LibreChat telt niet als de app');
    assert.equal(checks[2].detail, '/anonimiseren/ geeft de pagina van LibreChat in plaats van de app');
    assert.ok(!checks[3].ok);
    assert.match(checks[3].detail, /^anonimiseren:/);
  } finally {
    server.close();
  }
});

test('teststack: kiest de LibreChat-versie en start de detectieservice van Anonimiseren', () => {
  const stack = require('./lib/stack');
  const previous = process.env.E2E_LIBRECHAT;
  try {
    delete process.env.E2E_LIBRECHAT;
    const base = stack.composeArgs('/tmp/e2e.env');
    assert.ok(base.includes('docker-compose.anonimiseren.yml'));
    assert.ok(!base.includes('docker-compose.librechat-v0.8.9.yml'));
    process.env.E2E_LIBRECHAT = 'v0.8.9';
    assert.ok(stack.composeArgs('/tmp/e2e.env').includes('docker-compose.librechat-v0.8.9.yml'));
    process.env.E2E_LIBRECHAT = 'v0.9.0-rc1';
    const rc = stack.composeArgs('/tmp/e2e.env');
    assert.ok(rc.includes('docker-compose.librechat-v0.9.0-rc1.yml'));
    assert.ok(!rc.includes('docker-compose.librechat-v0.8.9.yml'));
    process.env.E2E_LIBRECHAT = 'v9';
    assert.throws(() => stack.composeArgs('/tmp/e2e.env'), /E2E_LIBRECHAT/);
  } finally {
    if (previous === undefined) delete process.env.E2E_LIBRECHAT; else process.env.E2E_LIBRECHAT = previous;
  }
  assert.ok(stack.SERVICES.includes('anonimiseren'));
});

// Toegankelijkheidstoets: welke bevindingen tellen, en of elk scherm wordt getoetst.
const { ADMIN_PAGES, USER_PAGES, classify, isGovChatNode } = require('./lib/toegankelijkheid');
const { NAV_GROUPS } = require('../../services/admin-overlay/admin/lib/admin-shell');

test('toegankelijkheid: ernstige bevindingen blokkeren, lichtere staan ter informatie', () => {
  const node = (target, html = '<div>') => ({ target, html, summary: '' });
  const violations = [
    { id: 'label', impact: 'critical', help: 'x', nodes: [node('#veld')] },
    { id: 'region', impact: 'moderate', help: 'x', nodes: [node('main')] },
  ];
  const result = classify(violations);
  assert.deepEqual(result.blocking.map((item) => item.id), ['label']);
  assert.deepEqual(result.info.map((item) => item.id), ['region']);
});

test('toegankelijkheid: in de chat telt alleen GovChat-code mee, LibreChat staat ter informatie', () => {
  assert.equal(isGovChatNode({ target: '#gc-apps-button', html: '<button id="gc-apps-button">' }), true);
  assert.equal(isGovChatNode({ target: 'div > button', html: '<button class="gc-app-card">' }), true);
  assert.equal(isGovChatNode({ target: '#nav-user', html: '<button data-testid="nav-user">' }), false);
  assert.equal(isGovChatNode({ target: '.logic-gc-x', html: '<span class="logic-gc-x">' }), false);
  const result = classify([{ id: 'button-name', impact: 'critical', help: 'x', nodes: [
    { target: '#gc-help', html: '<button id="gc-help">', summary: '' },
    { target: '.lc-send', html: '<button class="lc-send">', summary: '' },
  ] }], { govchatOnly: true });
  assert.equal(result.blocking.length, 1);
  assert.equal(result.blocking[0].nodes[0].target, '#gc-help');
  assert.equal(result.info[0].librechat, true);
});

test('toegankelijkheid: elke app-pagina en elk scherm van het beheerpaneel wordt getoetst', () => {
  const appsDir = path.join(ROOT, 'overlay', 'src', 'apps');
  const apps = fs.readdirSync(appsDir).filter((name) => fs.existsSync(path.join(appsDir, name, 'index.html')));
  assert.deepEqual(USER_PAGES.map((item) => item.path).sort(), apps.map((name) => `/${name}/`).sort());
  const navPages = NAV_GROUPS.flatMap((group) => group.items.map((item) => `/${item.page}`));
  assert.deepEqual([...ADMIN_PAGES].sort(), navPages.sort());
});

test('teststack: de kern start zonder profiel en zonder de detectieservice', () => {
  const stack = require('./lib/stack');
  const previous = process.env.E2E_STACK;
  try {
    process.env.E2E_STACK = 'kern';
    const args = stack.composeArgs('/tmp/e2e.env');
    assert.ok(!args.includes('--profile'));
    assert.ok(!args.includes('docker-compose.anonimiseren.yml'));
    assert.ok(args.includes('tests/e2e/docker-compose.e2e.yml'));
    process.env.E2E_STACK = 'iets';
    assert.throws(() => stack.composeArgs('/tmp/e2e.env'), /E2E_STACK/);
  } finally {
    if (previous === undefined) delete process.env.E2E_STACK; else process.env.E2E_STACK = previous;
  }
  for (const name of ['n8n', 'n8n-openai-bridge', 'tika', 'qdrant', 'admin-panel', 'govchat-overlay-admin']) {
    assert.ok(stack.NOT_IN_KERN.includes(name), name);
  }
});

test('chat: een chatendpoint dat nog niet klaar is (503) wordt opnieuw geprobeerd, een echte weigering niet', async () => {
  let refusals = 2;
  let seen = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      seen += 1;
      if (req.url.endsWith('/weiger')) { res.writeHead(403); res.end('nee'); return; }
      if (refusals > 0) { refusals -= 1; res.writeHead(503); res.end('nog niet klaar'); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify({ final: true, responseMessage: { content: [{ type: 'text', text: 'Klaar' }] } })}\n\n`);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const result = await createClient({ baseUrl: base, endpoint: 'govchat', retryMs: 10 }).chat({ text: 'Hallo', model: 'govchat-default' });
    assert.equal(seen, 3);
    assert.equal(result.completed, true);
    seen = 0;
    await assert.rejects(createClient({ baseUrl: base, endpoint: 'weiger', retryMs: 10 }).chat({ text: 'Hallo' }), /status 403/);
    assert.equal(seen, 1);
  } finally {
    server.close();
  }
});

test('een mislukte bootstrap zet het gefilterde logboek in de joblog, maar nooit bij een echt model', () => {
  const stack = require('./lib/stack');
  const written = [];
  assert.equal(stack.printBootstrapLog('/bestaat/niet.env', String, { realModel: true, write: (text) => written.push(text) }), false);
  assert.deepEqual(written, []);
  const source = fs.readFileSync(path.join(__dirname, 'lib', 'stack.js'), 'utf8');
  assert.match(source, /printBootstrapLog\(envFile, scrub\);\s*throw new Error\('n8n-bootstrap is mislukt'\)/);
  // Hetzelfde voor een stack die niet start: het logboek van LibreChat, nooit bij een echt model.
  assert.equal(stack.printStartupLog('/bestaat/niet.env', String, { realModel: true, write: (text) => written.push(text) }), false);
  assert.equal(source.match(/printStartupLog\(envFile, scrub\);\s*throw new Error\('docker compose up is mislukt'\)/g).length, 2);
});

test('gebruikersronde: foutteksten, maten van de pagina en de markering van de rondleiding', () => {
  const { errorTextsIn, judgeFit, judgeTourStep, PERSONAS } = require('./lib/gebruikersronde');
  assert.equal(errorTextsIn('Je bent niet ingelogd. Log in om verder te gaan.').length, 1);
  assert.match(errorTextsIn('404 Not Found')[0], /404/);
  assert.equal(errorTextsIn('Er ging iets mis bij het laden.').length, 1);
  assert.deepEqual(errorTextsIn('Waarmee kan ik je helpen? Transcriptie Vertaler'), []);

  assert.deepEqual(judgeFit({ scrollHeight: 800, scrollWidth: 1280, innerHeight: 800, innerWidth: 1280 }), []);
  assert.deepEqual(judgeFit({ scrollHeight: 2400, scrollWidth: 1280, innerHeight: 800, innerWidth: 1280 }), [], 'een lange pagina mag scrollen');
  assert.match(judgeFit({ scrollHeight: 844, scrollWidth: 1280, innerHeight: 800, innerWidth: 1280 })[0], /44 px hoger .*net te hoog/);
  assert.match(judgeFit({ scrollHeight: 844, scrollWidth: 420, innerHeight: 844, innerWidth: 390 })[0], /30 px breder/);

  const viewport = { width: 1366, height: 768 };
  const spot = { left: 10, top: 100, width: 52, height: 52 };
  const button = { name: 'button[data-testid=nav-panel-conversations]', rect: { left: 16, top: 106, width: 40, height: 40 }, visible: true, why: '' };
  assert.deepEqual(judgeTourStep({ spot: null }), []);
  assert.deepEqual(judgeTourStep({ spot, viewport, dialog: { left: 80, top: 100, width: 360, height: 240 }, hits: [button] }), []);
  // De fout uit de praktijk: de markering stond op een doorzichtige gesprekkenlijst.
  const hidden = { name: 'button', rect: { left: 16, top: 106, width: 40, height: 40 }, visible: false, why: 'doorzichtig (nav)' };
  assert.match(judgeTourStep({ spot, viewport, dialog: null, hits: [hidden] })[0], /niet op een zichtbaar onderdeel.*doorzichtig/);
  // Een leeg vlak: alleen de grote achtergrond ligt onder de markering.
  const background = { name: 'main', rect: { left: 0, top: 0, width: 1366, height: 768 }, visible: true, why: '' };
  assert.equal(judgeTourStep({ spot, viewport, dialog: null, hits: [background, null] }).length, 1);
  assert.match(judgeTourStep({ spot, viewport, dialog: { left: 0, top: 90, width: 300, height: 200 }, hits: [button] })[0], /bedekt de markering/);
  assert.match(judgeTourStep({ spot: { left: 1300, top: 100, width: 120, height: 40 }, viewport, dialog: null, hits: [button] })[0], /buiten het venster/);

  assert.deepEqual(PERSONAS.map((persona) => persona.id), ['nieuwe-medewerker', 'ervaren-gebruiker', 'telefoon']);
});

test('een scenario krijgt alleen een nieuwe poging als een openbare bron niet bereikbaar was', async () => {
  const { sourceWasUnavailable } = require('./lib/checks');
  const { runWithSourceRetry } = require('./run');
  const down = { id: 'cbs', ok: false, turns: [{ ok: false, checks: [{ check: 'toolresultaat', ok: false, detail: '[{"response":"{\\"ok\\":false,\\"error\\":{\\"code\\":\\"SOURCE_UNAVAILABLE\\"}}"}]' }] }] };
  const wrong = { id: 'cbs', ok: false, turns: [{ ok: false, checks: [{ check: 'antwoord bevat "Bron"', ok: false, detail: 'ander antwoord' }] }] };
  const good = { id: 'cbs', ok: true, turns: [{ ok: true, checks: [{ check: 'toolresultaat', ok: true, detail: 'SOURCE_UNAVAILABLE' }] }] };
  assert.equal(sourceWasUnavailable(down), true);
  assert.equal(sourceWasUnavailable(wrong), false);
  assert.equal(sourceWasUnavailable(good), false);

  const options = { id: 'cbs', waitMs: 0, log: () => {} };
  const sequence = (...results) => { let calls = 0; const run = async () => results[Math.min(calls++, results.length - 1)]; return { run, calls: () => calls }; };
  const recovered = sequence(down, good);
  assert.deepEqual([(await runWithSourceRetry(recovered.run, options)).ok, recovered.calls()], [true, 2]);
  const stillDown = sequence(down);
  const failed = await runWithSourceRetry(stillDown.run, options);
  assert.deepEqual([failed.ok, failed.attempts, stillDown.calls()], [false, 3, 3], 'blijft de bron weg, dan mislukt het scenario');
  const realFailure = sequence(wrong, good);
  assert.deepEqual([(await runWithSourceRetry(realFailure.run, options)).ok, realFailure.calls()], [false, 1], 'een echte fout wordt niet opnieuw geprobeerd');
  assert.match(markdown({ mode: 'stub', total: 1, passed: 1, scenarios: [{ ...good, attempts: 2, beschrijving: 'CBS' }] }), /geslaagd \(na 2 pogingen: de bron was eerst niet bereikbaar\)/);
});
