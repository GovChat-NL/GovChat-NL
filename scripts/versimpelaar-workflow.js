const fs = require('node:fs');
const path = require('node:path');
const { createVersimpelaarCore } = require('../services/admin-overlay/admin/lib/versimpelaar-core');

// Everyday Dutch word list (CC BY-SA 4.0, see file header) for the rule-based B1 word check.
const commonWords = fs.readFileSync(path.join(__dirname, '../services/admin-overlay/admin/lib/versimpelaar-common-words.txt'), 'utf8')
  .split('\n').filter(line => line && !line.startsWith('#')).join(' ');

function executionCode() {
  return `${createVersimpelaarCore.toString()}
const core = createVersimpelaarCore({ commonWords: ${JSON.stringify(commonWords)} });
try {
  const key = String($env.LITELLM_API_KEY || '').trim();
  if (!key) { const e = new Error(); e.code = 'MODEL_NOT_CONFIGURED'; throw e; }
  const base = String($env.LITELLM_URL || 'http://litellm:4000').replace(/\\/$/, '').replace(/\\/v1$/, '');
  const model = String($env.VERSIMPELAAR_MODEL || 'govchat-versimpelaar');
  const filtered = text => /content[_ ]?filter|content management policy|ResponsibleAIPolicyViolation|jailbreak|prompt shield/i.test(text || '');
  const error = code => { const e = new Error(); e.code = code; return e; };
  const complete = async (messages, meta = {}) => {
    let response;
    for (let transient = 0; ; transient++) {
      try {
        response = await this.helpers.httpRequest({ method: 'POST', url: base + '/v1/chat/completions',
          headers: { Authorization: 'Bearer ' + key }, body: { model, messages, response_format: {type:'json_object'}, max_completion_tokens: meta.attempt > 1 ? 24000 : 16000 }, json: true, timeout: 120000 });
        break;
      } catch (e) {
        const detail = [e?.message, e?.description, (() => { try { return JSON.stringify(e?.response?.data ?? e?.response?.body ?? e?.cause?.response?.data ?? ''); } catch { return ''; } })()].join(' ');
        if (filtered(detail)) throw error('CONTENT_FILTERED');
        const status = Number(e?.httpCode || e?.response?.status || e?.statusCode || 0);
        // Respect the provider's Retry-After on rate limits (bounded), with a few more tries for 429.
        const headers = e?.response?.headers || e?.cause?.response?.headers || {};
        const after = Number(headers['retry-after-ms']) / 1000 || Number(headers['retry-after']) || 0;
        if ((status === 429 && transient < 4) || (transient < 2 && (!status || status === 408 || status >= 500))) { if (typeof setTimeout === 'function') await new Promise(r => setTimeout(r, Math.min(60000, Math.max(after * 1000, 2000 * (transient + 1))))); continue; }
        throw error('MODEL_UNAVAILABLE');
      }
    }
    const choice = response?.choices?.[0];
    if (choice?.finish_reason === 'content_filter') throw error('CONTENT_FILTERED');
    if (typeof choice?.message?.refusal === 'string' && choice.message.refusal) throw error('MODEL_REFUSED');
    if (!choice || choice.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' || choice.message.content.length > 60000) throw error('INVALID_MODEL_OUTPUT');
    return choice.message.content;
  };
  const policy = String($env.VERSIMPELAAR_UNVERIFIED_POLICY || 'review').trim() === 'original' ? 'original' : 'review';
  // Requests from the chat tool can be whole documents: process their parts in parallel
  // (the admin backend already sends one part per call and paces them itself).
  const concurrency = Math.max(1, Math.min(8, Number.parseInt($env.VERSIMPELAAR_CHUNK_CONCURRENCY || '4', 10) || 4));
  // A request with a revision rewrites an earlier result following the user's
  // instruction (the MCP tool versimpelaar_herschrijven); the source text stays
  // the reference for the facts.
  const { revision, ...request } = $json.request && typeof $json.request === 'object' ? $json.request : {};
  const result = revision !== undefined
    ? await core.revise(request, revision && revision.current, revision && revision.instruction, complete, { maxAttempts: 3, timeBudgetMs: 480000, unverifiedPolicy: policy })
    : await core.simplify($json.request, complete, { maxAttempts: 3, timeBudgetMs: 480000, unverifiedPolicy: policy, concurrency });
  return [{json: {...result, httpCode:200}}];
} catch (e) {
  const allowed = ['INVALID_INPUT','INPUT_TOO_LARGE','SENTENCE_TOO_LONG','TOO_MANY_CHUNKS','INVALID_MODEL_OUTPUT','FACT_CHECK_FAILED','MODEL_NOT_CONFIGURED','MODEL_UNAVAILABLE','REVISE_TOO_LONG'];
  const code = allowed.includes(e.code) ? e.code : 'MODEL_UNAVAILABLE';
  return [{json:{ok:false,error:{code,message:'Vereenvoudiging mislukt; er is geen resultaat.'},httpCode:['INVALID_INPUT','SENTENCE_TOO_LONG','TOO_MANY_CHUNKS'].includes(code)?400:['INPUT_TOO_LARGE','REVISE_TOO_LONG'].includes(code)?413:502}}];
}`;
}
// Chat-tool results are stored in the user's Versimpelaar history (same checks as
// the app) so the chat can link to them. Storing is best effort: without it the
// tool still returns its result, just without open_url.
const saveForApp = `const {httpCode,...result}=$json;
const input = $('Workflow Input').first().json;
const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
if (result.ok !== false && typeof result.text === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(userId)) {
  try {
    const base = String($env.VERSIMPELAAR_ADMIN_URL || $env.CRAWLER_ADMIN_BASE_URL || 'http://govchat-overlay-admin:3002').replace(/\\/+$/, '');
    const token = String($env.VERSIMPELAAR_WEBHOOK_TOKEN || '').trim();
    if (token && /^https?:\\/\\/[^/?#@]+$/.test(base)) {
      const saved = await this.helpers.httpRequest({ method: 'POST', url: base + '/api/internal/versimpelaar/import', headers: { Authorization: 'Bearer ' + token }, body: { userId, request: input.request, result }, json: true, timeout: 15000 });
      if (saved && saved.ok === true && /^\\/versimpelaar\\/#open=[0-9a-f-]{36}$/.test(String(saved.url))) result.open_url = saved.url;
    }
  } catch { /* the result itself is still returned */ }
}
return [{json:result}];`;

function workflow() {
  const simplify = executionCode();
  return {
    id: 'govchat-versimpelaar-b1-litellm', name: 'GovChat Versimpelaar B1/B2 (verified JSON)', active: true,
    nodes: [
      { id: 'WebhookVersimpelaar', name: 'Webhook Versimpelaar', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 0], webhookId: 'govchat-versimpelaar', parameters: { httpMethod: 'POST', path: 'versimpelaar', responseMode: 'responseNode', options: {} } },
      { id: 'Authenticate', name: 'Authenticate Webhook', type: 'n8n-nodes-base.code', typeVersion: 2, position: [220, 0], parameters: { jsCode: `const expected = String($env.VERSIMPELAAR_WEBHOOK_TOKEN || '');
const supplied = String($json.headers?.['x-govchat-token'] || '');
let difference = expected.length ^ supplied.length;
for (let i=0; i<expected.length; i++) difference |= expected.charCodeAt(i) ^ (supplied.charCodeAt(i) || 0);
const authorized = !!expected && difference === 0;
return [{json:authorized ? {authorized:true,request:$json.body} : {authorized:false,ok:false,error:{code:expected?'UNAUTHORIZED':'WEBHOOK_NOT_CONFIGURED',message:'Webhook authentication failed'},httpCode:expected?401:503}}];` } },
      { id: 'Authorized', name: 'Authorized', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [440, 0], parameters: { conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 }, conditions: [{ id: 'authorized', leftValue: '={{ $json.authorized }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} } },
      { id: 'Simplify', name: 'Simplify and Verify', type: 'n8n-nodes-base.code', typeVersion: 2, position: [660, -100], parameters: { jsCode: simplify } },
      { id: 'Respond', name: 'Respond JSON', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.4, position: [900, 0], parameters: { respondWith: 'json', responseBody: '={{ (() => { const {httpCode,authorized,...body}=$json; return body; })() }}', options: { responseCode: '={{ $json.httpCode }}' } } },
      // Trusted internal n8n execution: same core, no public token bypass.
      { id: 'ExecuteTrigger', name: 'Workflow Input', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1, position: [0, 300], parameters: { inputSource: 'workflowInputs', workflowInputs: { values: [{ name: 'request', type: 'object' }, { name: 'userId', type: 'string' }] } } },
      { id: 'SimplifyInternal', name: 'Simplify Internal Request', type: 'n8n-nodes-base.code', typeVersion: 2, position: [220, 300], parameters: { jsCode: simplify } },
      { id: 'ReturnInternal', name: 'Return Structured Result', type: 'n8n-nodes-base.code', typeVersion: 2, position: [440, 300], parameters: { jsCode: saveForApp } },
    ],
    connections: {
      'Webhook Versimpelaar': { main: [[{ node: 'Authenticate Webhook', type: 'main', index: 0 }]] },
      'Authenticate Webhook': { main: [[{ node: 'Authorized', type: 'main', index: 0 }]] },
      Authorized: { main: [[{ node: 'Simplify and Verify', type: 'main', index: 0 }], [{ node: 'Respond JSON', type: 'main', index: 0 }]] },
      'Simplify and Verify': { main: [[{ node: 'Respond JSON', type: 'main', index: 0 }]] },
      'Workflow Input': { main: [[{ node: 'Simplify Internal Request', type: 'main', index: 0 }]] },
      'Simplify Internal Request': { main: [[{ node: 'Return Structured Result', type: 'main', index: 0 }]] },
    },
    // Never persist government source documents in n8n execution history.
    settings: { executionOrder: 'v1', saveDataErrorExecution: 'none', saveDataSuccessExecution: 'none', saveManualExecutions: false, saveExecutionProgress: false, executionTimeout: 600 },
  };
}
function toolWorkflow() {
  return {
    // n8n assigns the existing parent ID; an invented ID breaks its execution FK.
    name: 'Inline Versimpelaar B1/B2 Tool',
    nodes: [
      { id: 'trigger', name: 'Tool Input', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1, position: [0, 0], parameters: { inputSource: 'workflowInputs', workflowInputs: { values: [{ name: 'request', type: 'string' }] } } },
      { id: 'prepare', name: 'Prepare Request', type: 'n8n-nodes-base.code', typeVersion: 2, position: [220, 0], parameters: { jsCode: `${createVersimpelaarCore.toString()}
const raw=$json.request;
if(typeof raw!=='string' || raw.length>200000) throw new Error('request moet een begrensde JSON-string zijn');
let request; try { request=JSON.parse(raw); } catch { throw new Error('Ongeldige JSON request'); }
request=createVersimpelaarCore().input(request);
if(!String($env.VERSIMPELAAR_WEBHOOK_TOKEN || '')) throw new Error('VERSIMPELAAR_WEBHOOK_TOKEN ontbreekt');
return [{json:{request}}];` } },
      { id: 'http', name: 'Call Versimpelaar', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [440, 0], parameters: { method: 'POST', url: 'http://n8n:5678/webhook/versimpelaar', sendHeaders: true, headerParameters: { parameters: [{ name: 'x-govchat-token', value: '={{ $env.VERSIMPELAAR_WEBHOOK_TOKEN }}' }] }, sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.request) }}', options: { timeout: 600000, response: { response: { responseFormat: 'json', neverError: true } } } } },
      { id: 'return', name: 'Return Tool Result', type: 'n8n-nodes-base.code', typeVersion: 2, position: [660, 0], parameters: { jsCode: `${createVersimpelaarCore.toString()}
if (typeof $json.ok !== 'boolean') throw new Error('Ongeldig antwoord van Versimpelaar');
let response;
if($json.ok) {
  const request=$('Prepare Request').first().json.request;
  createVersimpelaarCore().result($json,request.text,request.level,request.preserved_words);
  if($json.chunks !== undefined && (!Number.isInteger($json.chunks) || $json.chunks < 1 || $json.chunks > 100)) throw new Error('Ongeldig aantal tekstblokken');
  const {ok,text,level,status,changes,warnings,checks,chunks}=$json;
  response={ok,text,level,status,changes,warnings,checks:{numbers:checks.numbers,terminology:checks.terminology,legal_references:checks.legal_references,factual_equivalence:checks.factual_equivalence},...(chunks === undefined ? {} : {chunks})};
} else {
  const allowed=['INVALID_INPUT','INPUT_TOO_LARGE','SENTENCE_TOO_LONG','TOO_MANY_CHUNKS','INVALID_MODEL_OUTPUT','FACT_CHECK_FAILED','MODEL_NOT_CONFIGURED','MODEL_UNAVAILABLE','UNAUTHORIZED','WEBHOOK_NOT_CONFIGURED'];
  if(!allowed.includes($json.error?.code) || typeof $json.error?.message !== 'string' || !$json.error.message || $json.error.message.length > 1000) throw new Error('Ongeldig foutantwoord van Versimpelaar');
  response={ok:false,error:{code:$json.error.code,message:'Vereenvoudiging mislukt; er is geen geverifieerd resultaat.'}};
}
return [{json:{response:JSON.stringify(response)}}];` } },
    ],
    connections: { 'Tool Input': { main: [[{ node: 'Prepare Request', type: 'main', index: 0 }]] }, 'Prepare Request': { main: [[{ node: 'Call Versimpelaar', type: 'main', index: 0 }]] }, 'Call Versimpelaar': { main: [[{ node: 'Return Tool Result', type: 'main', index: 0 }]] } },
    settings: { executionOrder: 'v1', saveDataErrorExecution: 'none', saveDataSuccessExecution: 'none', saveManualExecutions: false, saveExecutionProgress: false, executionTimeout: 600 },
  };
}
// Serialized into an n8n expression: the user id comes only from the
// service-authenticated orchestrator webhook (LibreChat bridge), never from tool
// arguments. Without a trusted id the result is simply not stored.
function trustedVersimpelaarUserId(request, expectedToken) {
  try {
    const headers = request?.headers || {};
    const auth = String(headers.authorization || headers.Authorization || '').trim();
    const expected = String(expectedToken || '').trim();
    if (!expected || !/^bearer /i.test(auth) || auth.slice(7).trim() !== expected) return '';
    const userId = typeof request?.body?.userId === 'string' ? request.body.userId.trim() : '';
    return /^[A-Za-z0-9_-]{8,64}$/.test(userId) ? userId : '';
  } catch { return ''; }
}
const trustedUserExpression = `={{ (${require('./workflow-function-source').workflowFunctionSource(trustedVersimpelaarUserId)})($('Webhook Orchestrator').first().json, $env.N8N_WEBHOOK_TOKEN) }}`;

function applyVersimpelaarTool(orchestrator) {
  const tool = orchestrator.nodes.find(n => n.name === 'versimpelaar_b1_tool');
  if (!tool) throw new Error('Existing Versimpelaar tool missing');
  tool.typeVersion = 2.2;
  tool.parameters = {
    description: [
      'Vereenvoudig Nederlandse tekst naar B1 of B2 (standaard B1).',
      'Gebruik deze tool uitsluitend wanneer de gebruiker duidelijk om taalvereenvoudiging vraagt, bijvoorbeeld "vereenvoudig deze tekst", "schrijf dit in eenvoudigere of makkelijkere taal" of "maak dit B1/B2".',
      'Algemene bewerkingsverzoeken zoals "verbeter mijn bericht", "herschrijf dit professioneler", "maak deze zin korter", "markeer dit woord" of alleen "versimpel mijn bericht" zijn onvoldoende. Die kunnen ook over stijl, lengte of structuur gaan. Handel zulke verzoeken zelf af; roep deze tool alleen aan als uit het verzoek of de gesprekscontext duidelijk blijkt dat eenvoudiger taalgebruik of B1/B2 het doel is.',
      'Woorden in de aangeleverde tekst en ontkenningen zoals "niet versimpelen" gelden niet als opdracht tot taalvereenvoudiging.',
      'Stuur request als JSON-string: {"text":"originele tekst","level":"B1","preserved_words":["exacte vakterm"]}.',
      'Bij zo\'n duidelijk taalvereenvoudigingsverzoek, ook voor één woord of een kopje: voer direct uit, stel geen gespreksvragen.',
      'Bevat het resultaat open_url, sluit je antwoord dan af met de markdown-link [Open in de Versimpelaar](open_url), zodat de gebruiker de wijzigingen, leesbaarheid en aandachtspunten kan bekijken en verder kan werken. Verzin nooit zelf een link.',
      'Behoud feiten, getallen en juridische betekenis. Resultaat is gestructureerde JSON met ok, text, level, status, changes, warnings en checks. Bij ok=true geef text rechtstreeks terug, zonder verdere herschrijving. Meld warnings en status=unchanged eerlijk. Bij ok=false meld de fout expliciet; presenteer nooit de oorspronkelijke tekst als geslaagde vereenvoudiging. Gebruik geen tekst uit een upload die niet volledig is geëxtraheerd.',
    ].join(' '),
    // v2 resourceMapper is supported only for database source. The handler clones
    // structured arguments under $json.query; $fromAI declares the model schema,
    // while the actual request is read explicitly from that cloned input.
    source: 'database', workflowId: { __rl: true, value: 'govchat-versimpelaar-b1-litellm', mode: 'id' },
    workflowInputs: { mappingMode: 'defineBelow', value: { userId: trustedUserExpression, request: `={{ (() => {
      const raw = $json.query?.request || $fromAI('request', 'JSON-string met originele text, level B1 of B2 en optionele preserved_words array; geen andere velden.', 'string');
      if (typeof raw !== 'string' || raw.length > 150000) throw new Error('request moet een begrensde JSON-string zijn');
      const value = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !['text','level','preserved_words'].includes(k))) throw new Error('Expected text, level and optional preserved_words');
      if (typeof value.text !== 'string' || !value.text.trim() || value.text.length > 100000) throw new Error('Text is required and bounded');
      const level = value.level === undefined ? 'B1' : value.level;
      if (!['B1','B2'].includes(level)) throw new Error('Level must be B1 or B2');
      const terms = value.preserved_words === undefined ? [] : value.preserved_words;
      if (!Array.isArray(terms) || terms.length > 100 || terms.some(t => typeof t !== 'string' || !t.trim() || t.length > 120)) throw new Error('Invalid preserved_words');
      return { text: value.text, level, preserved_words: terms };
    })() }}` }, matchingColumns: [], schema: [{ id: 'request', displayName: 'request', required: true, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'object' }, { id: 'userId', displayName: 'userId', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string' }], attemptToConvertTypes: false, convertFieldsToString: false },
  };
  return require('./internal-orchestrator-workflow').syncAgents(orchestrator);
}
function writeExports() {
  const root = path.resolve(__dirname, '../agents/n8n/workflows/algemeen');
  fs.writeFileSync(path.join(root, 'versimpelaar-litellm.json'), JSON.stringify([workflow()], null, 2) + '\n');
  const filename = path.join(root, 'orchestrator-litellm.json');
  const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
  applyVersimpelaarTool(Array.isArray(data) ? data[0] : data);
  fs.writeFileSync(filename, JSON.stringify(data, null, 2) + '\n');
}
if (require.main === module) writeExports();
module.exports = { workflow, toolWorkflow, applyVersimpelaarTool, executionCode, writeExports };
