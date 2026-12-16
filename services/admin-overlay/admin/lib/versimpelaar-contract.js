// The Versimpelaar contract: the actions this app offers to language models
// and agents, each with a description, an input schema and a structured
// answer. The same contract is served as MCP tools (versimpelaar-mcp.js) and
// can be called by the orchestrator. See docs/versimpelaar-mcp.md.
//
// Every action runs for one user, who is always taken from a verified token
// or header, never from the arguments.
const { ApiError } = require('./versimpelaar-service');

const LEVEL = { type: 'string', enum: ['B1', 'B2'], description: 'Taalniveau van het resultaat. Standaard B1.' };
const WORDS = { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 120 }, description: 'Namen en vaktermen die letterlijk moeten blijven staan.' };
const JOB_ID = { type: 'string', pattern: '^[0-9a-f-]{36}$', description: 'Het job_id uit een eerder antwoord van de Versimpelaar.' };
const JOB_OUTPUT = {
  type: 'object',
  properties: {
    job_id: { type: 'string' }, title: { type: 'string' },
    status: { type: 'string', enum: ['queued', 'running', 'completed', 'failed', 'cancelled'] },
    level: { type: 'string' }, percent: { type: 'integer' }, open_url: { type: 'string' },
    text: { type: 'string' }, warnings: { type: 'array', items: { type: 'string' } },
    needs_review: { type: 'boolean' }, error: { type: 'string' }, next_step: { type: 'string' },
  },
  required: ['job_id', 'status', 'open_url'],
};

function definitions(maxChars) {
  const TEXT = { type: 'string', minLength: 1, maxLength: maxChars, description: `De tekst, hooguit ${maxChars} tekens.` };
  return [
    {
      name: 'versimpelaar_vereenvoudigen',
      title: 'Tekst vereenvoudigen',
      description: 'Herschrijft een Nederlandse tekst naar begrijpelijke taal op B1- of B2-niveau. Feiten, getallen, datums en beschermde woorden blijven gelijk en worden gecontroleerd. Gebruik dit als de gebruiker een tekst eenvoudiger, duidelijker of op B1 wil hebben. Niet voor vertalen of samenvatten. Geef text of document_id. Lange teksten lopen door na het antwoord: vraag dan later de status op met versimpelaar_status, of geef de gebruiker de link open_url.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: {
          text: TEXT,
          document_id: { type: 'string', pattern: '^[0-9a-f-]{36}$', description: 'Een document dat de gebruiker in de Versimpelaar heeft geüpload (zie versimpelaar_documenten).' },
          level: LEVEL, preserved_words: WORDS,
          title: { type: 'string', minLength: 1, maxLength: 160, description: 'Naam in de geschiedenis van de gebruiker.' },
          wait_seconds: { type: 'integer', minimum: 0, maximum: 55, description: 'Hoe lang op het resultaat wachten. Standaard 40.' },
        },
      },
      outputSchema: JOB_OUTPUT,
    },
    {
      name: 'versimpelaar_status',
      title: 'Status van een vereenvoudiging',
      description: 'Geeft de stand van een eerdere vereenvoudiging, en de tekst als die klaar is.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['job_id'], properties: { job_id: JOB_ID, wait_seconds: { type: 'integer', minimum: 0, maximum: 55, description: 'Hoe lang op het resultaat wachten. Standaard 0.' } } },
      outputSchema: JOB_OUTPUT,
    },
    {
      name: 'versimpelaar_herschrijven',
      title: 'Resultaat herschrijven',
      description: 'Past een eerder vereenvoudigd resultaat aan met een instructie van de gebruiker, zoals "korter", "spreek de lezer aan met je" of "leg het woord bezwaar uit". De oorspronkelijke tekst blijft de bron voor de feiten. Het nieuwe resultaat komt als nieuw item in de geschiedenis. Werkt tot 16.000 tekens.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['job_id', 'instruction'], properties: { job_id: JOB_ID, instruction: { type: 'string', minLength: 1, maxLength: 1000, description: 'Wat er anders moet, in de woorden van de gebruiker.' } } },
      outputSchema: JOB_OUTPUT,
    },
    {
      name: 'versimpelaar_analyseren',
      title: 'Leesbaarheid analyseren',
      description: 'Meet zonder taalmodel hoe leesbaar een tekst is: zinslengte, lange zinnen, ambtelijke woorden met een eenvoudiger alternatief, moeilijke woorden en een geschat niveau. Gebruik dit als de gebruiker wil weten of een tekst B1 is, of wat er moeilijk aan is. Het is een indicatie, geen officiële niveaubepaling.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: TEXT, level: LEVEL, preserved_words: WORDS } },
      outputSchema: {
        type: 'object',
        properties: {
          target_level: { type: 'string' }, meets_target: { type: 'boolean' }, readability: { type: ['object', 'null'] },
          long_sentences: { type: 'array', items: { type: 'string' } }, long_sentence_count: { type: 'integer' },
          official_words: { type: 'array', items: { type: 'object' } }, hard_words: { type: 'array', items: { type: 'string' } },
          advice: { type: 'array', items: { type: 'string' } }, note: { type: 'string' },
        },
        required: ['target_level', 'meets_target'],
      },
    },
    {
      name: 'versimpelaar_woordsuggesties',
      title: 'Woorden om te beschermen',
      description: 'Stelt namen, afkortingen en vaktermen uit een tekst voor die bij het vereenvoudigen letterlijk moeten blijven staan, zoals de naam van een regeling of een afdeling. Geeft ook de standaardlijst van de organisatie.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: TEXT, existing: WORDS, limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Hoeveel suggesties. Standaard 8.' } } },
      outputSchema: { type: 'object', properties: { suggestions: { type: 'array', items: { type: 'string' } }, default_preserved_words: { type: 'array', items: { type: 'string' } } }, required: ['suggestions'] },
    },
    {
      name: 'versimpelaar_documenten',
      title: 'Geüploade documenten',
      description: 'Toont de documenten die de gebruiker de afgelopen 24 uur in de Versimpelaar heeft geüpload. Gebruik het document_id om een document te vereenvoudigen. Uploaden zelf gaat in de app.',
      inputSchema: { type: 'object', additionalProperties: false, properties: {} },
      outputSchema: { type: 'object', properties: { documents: { type: 'array', items: { type: 'object' } }, upload_url: { type: 'string' } }, required: ['documents'] },
    },
  ];
}

// Checks arguments against the small schema subset used above.
function validate(schema, value, at = 'invoer') {
  const fail = message => { throw new ApiError(400, 'INVALID_INPUT', `${at}: ${message}`); };
  const types = [].concat(schema.type || []);
  const kind = Array.isArray(value) ? 'array' : value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value;
  if (types.length && !types.includes(kind) && !(kind === 'integer' && types.includes('number'))) fail(`verwacht ${types.join(' of ')}`);
  if (schema.enum && !schema.enum.includes(value)) fail(`kies uit ${schema.enum.join(', ')}`);
  if (kind === 'string') {
    if (schema.minLength && value.trim().length < schema.minLength) fail('mag niet leeg zijn');
    if (schema.maxLength && value.length > schema.maxLength) fail(`hooguit ${schema.maxLength} tekens`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail('ongeldige waarde');
  }
  if (kind === 'integer') {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`minimaal ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`hooguit ${schema.maximum}`);
  }
  if (kind === 'array') {
    if (schema.maxItems && value.length > schema.maxItems) fail(`hooguit ${schema.maxItems} items`);
    value.forEach((item, i) => validate(schema.items || {}, item, `${at}[${i}]`));
  }
  if (kind === 'object' && schema.properties) {
    for (const key of schema.required || []) if (value[key] === undefined) fail(`${key} ontbreekt`);
    for (const [key, item] of Object.entries(value)) {
      if (!schema.properties[key]) { if (schema.additionalProperties === false) fail(`onbekend veld ${key}`); continue; }
      validate(schema.properties[key], item, key);
    }
  }
  return value;
}

function createVersimpelaarContract({ service, publicBaseUrl = '', sleep = ms => new Promise(r => setTimeout(r, ms)), now = Date.now }) {
  const core = service.core;
  const tools = definitions(service.config.maxChars);
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  let base = '';
  try { base = publicBaseUrl ? new URL(publicBaseUrl).origin : ''; } catch { base = ''; }
  const link = id => `${base}/versimpelaar/#open=${id}`;

  function job(record) {
    const out = { job_id: record.id, title: record.title, status: record.status, level: record.input?.level || 'B1', percent: record.progress?.percent || 0, open_url: link(record.id) };
    if (record.status === 'completed' && record.result) {
      out.text = record.result.text;
      out.warnings = record.result.warnings || [];
      out.needs_review = record.result.checks?.factual_equivalence === false || record.result.status !== 'completed';
      out.next_step = 'Toon de tekst en geef de link open_url, zodat de gebruiker het resultaat in de Versimpelaar kan bekijken en aanpassen.';
    } else if (['queued', 'running'].includes(record.status)) {
      out.next_step = 'Nog bezig. Geef de gebruiker de link open_url, of vraag later de status op met versimpelaar_status.';
    } else if (record.error) out.error = record.error.message;
    return out;
  }
  async function wait(user, id, seconds) {
    const deadline = now() + seconds * 1000;
    let record = service.getJob(user, id);
    while (['queued', 'running'].includes(record.status) && now() < deadline) {
      await sleep(Math.min(1000, Math.max(0, deadline - now())));
      record = service.getJob(user, id);
    }
    return record;
  }

  const handlers = {
    async versimpelaar_vereenvoudigen(user, args) {
      if ((args.text === undefined) === (args.document_id === undefined)) throw new ApiError(400, 'INVALID_INPUT', 'Geef text of document_id, niet allebei');
      const body = { level: args.level, preserved_words: args.preserved_words, title: args.title };
      if (args.text !== undefined) body.text = args.text; else body.uploadId = args.document_id;
      for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
      const created = service.createJob(user, body);
      return job(await wait(user, created.id, args.wait_seconds ?? 40));
    },
    async versimpelaar_status(user, args) {
      return job(await wait(user, args.job_id, args.wait_seconds ?? 0));
    },
    async versimpelaar_herschrijven(user, args) {
      return job(await service.revise(user, args.job_id, args.instruction));
    },
    async versimpelaar_analyseren(user, args) {
      const { ok, action, ...analysis } = core.analyze({ text: args.text, level: args.level, preserved_words: args.preserved_words }, service.config.maxChars);
      return analysis;
    },
    async versimpelaar_woordsuggesties(user, args) {
      const existing = [...(args.existing || []), ...service.config.defaultPreservedWords];
      return { suggestions: core.suggestTerms(args.text, existing, args.limit ?? 8), default_preserved_words: service.config.defaultPreservedWords };
    },
    async versimpelaar_documenten(user) {
      return {
        documents: service.uploads(user).map(u => ({ document_id: u.id, filename: u.filename, characters: u.characters, expires_at: new Date(u.expiresAt).toISOString() })),
        upload_url: `${base}/versimpelaar/`,
      };
    },
  };

  async function call(user, name, args = {}) {
    const tool = byName.get(name);
    if (!tool) throw Object.assign(new Error(`Onbekende tool: ${name}`), { code: 'UNKNOWN_TOOL' });
    if (!service.config.enabled) throw new ApiError(404, 'DISABLED', 'De Versimpelaar staat uit');
    validate(tool.inputSchema, args ?? {}, 'invoer');
    try { return await handlers[name](user, args ?? {}); }
    catch (e) {
      // Input problems found by the core are the caller's to fix.
      const input = { INVALID_INPUT: 'De invoer is ongeldig.', INPUT_TOO_LARGE: `De tekst is te lang (hooguit ${service.config.maxChars} tekens).`, TOO_MANY_CHUNKS: 'De tekst heeft te veel delen. Gebruik de app.', SENTENCE_TOO_LONG: 'De tekst bevat een zin die te lang is om te verwerken.' };
      if (!(e instanceof ApiError) && input[e.code]) throw new ApiError(400, e.code, input[e.code]);
      throw e;
    }
  }
  return { tools, call };
}

module.exports = { createVersimpelaarContract, validate };
