'use strict';

/**
 * Begrijpelijke statusregels voor toolkaarten in de chat.
 *
 * LibreChat toont bij een toolaanroep standaard de technische toolnaam
 * ("topdesk_knowledge_search_tool uitvoeren"). Sinds v0.8.8 gebruikt de
 * toolkaart een `intent` als statusregel wanneer dat het eerste veld van de
 * argumenten is. Deze module zet daar een gewone Nederlandse zin neer:
 * tijdens het werk "Zoeken in TOPdesk naar …", na afloop "Gezocht in TOPdesk
 * naar …". Dezelfde zin komt in `name`, omdat LibreChat de toolnaam gebruikt in
 * de samenvattingsregel boven een groep aanroepen ("2 acties uitgevoerd · …").
 * De tool zelf draait al in n8n; naam en argumenten zijn hier alleen weergave,
 * en de orkestrator leest uit eerdere berichten alleen de tekst.
 *
 * Alle tekst uit argumenten is modeluitvoer en wordt als platte tekst
 * behandeld: één regel, ingekort, zonder controletekens.
 */

const MAX_SUBJECT_CHARS = 80;
const MAX_LABEL_CHARS = 200;
const MAX_TRACKED_CALLS = 200;

function plain(value, max = MAX_SUBJECT_CHARS) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function quoted(value) {
  const text = plain(value);
  return text ? `“${text}”` : '';
}

/** Argumenten als object; een JSON-string wordt geparsed, anders leeg. */
function parseArgs(args) {
  if (args && typeof args === 'object' && !Array.isArray(args)) return args;
  if (typeof args === 'string' && args.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(args);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      /* onvolledige of ongeldige JSON: geen details tonen */
    }
  }
  return {};
}

/** Veel GovChat-tools krijgen één veld `request` met een JSON-string. */
function requestOf(args) {
  return parseArgs(args.request);
}

/** Zin met optioneel onderwerp: "Zoeken in TOPdesk" + " naar “printer”". */
function phrase(base, subject, joiner = ' naar ') {
  return subject ? `${base}${joiner}${subject}` : base;
}

function pair(running, done) {
  return { running, done };
}

function search(where, subject) {
  return pair(phrase(`Zoeken in ${where}`, subject), phrase(`Gezocht in ${where}`, subject));
}

function make(thing, subject) {
  const suffix = subject ? `: ${subject}` : '';
  return pair(`${thing} maken${suffix}`, `${thing} gemaakt${suffix}`);
}

function officeLabel(args, thing, plural) {
  const request = requestOf(args);
  if (request.action === 'templates') {
    return pair(`Sjablonen voor ${plural} opzoeken`, `Sjablonen voor ${plural} opgezocht`);
  }
  return make(thing, quoted(request.title || request.titel));
}

function newsLabel(args, source) {
  const request = requestOf(args);
  if (request.action === 'categories') {
    return pair(`Nieuwsrubrieken van ${source} opzoeken`, `Nieuwsrubrieken van ${source} opgezocht`);
  }
  const subject = quoted(request.query);
  return pair(
    phrase(`Nieuws ophalen bij ${source}`, subject, ' over '),
    phrase(`Nieuws opgehaald bij ${source}`, subject, ' over '),
  );
}

const LABELS = {
  topdesk_knowledge_search_tool: args => search('TOPdesk', quoted(args.question)),
  openbesluitvorming_search_tool: args => search('OpenBesluitvorming', quoted(args.query)),
  openbesluitvorming_statistics_tool: () =>
    pair('Cijfers opvragen uit OpenBesluitvorming', 'Cijfers opgevraagd uit OpenBesluitvorming'),
  govchat_document_library_tool: args => {
    const request = requestOf(args);
    if (request.action === 'search') return search('de documentbibliotheek', quoted(request.query));
    if (request.action === 'read' || request.action === 'read_full') {
      return pair('Document uit de documentbibliotheek lezen', 'Document uit de documentbibliotheek gelezen');
    }
    const subject = quoted(request.query);
    return pair(
      phrase('Documentbibliotheek doorbladeren', subject, ' op '),
      phrase('Documentbibliotheek doorgebladerd', subject, ' op '),
    );
  },
  govchat_manual_tool: args => {
    const request = requestOf(args);
    if (request.action === 'search') return search('de handleiding', quoted(request.query));
    if (request.action === 'get') return pair('Onderdeel van de handleiding lezen', 'Onderdeel van de handleiding gelezen');
    return pair('Inhoudsopgave van de handleiding bekijken', 'Inhoudsopgave van de handleiding bekeken');
  },
  govchat_calculator_tool: args => {
    const sum = plain(typeof args.input === 'string' ? args.input : '');
    return sum ? pair(`Berekenen: ${sum}`, `Berekend: ${sum}`) : pair('Berekening maken', 'Berekening gemaakt');
  },
  govchat_time_tool: () => pair('Datum en tijd opzoeken', 'Datum en tijd opgezocht'),
  govchat_holidays_tool: () => pair('Feestdagen opzoeken', 'Feestdagen opgezocht'),
  govchat_nos_news_tool: args => newsLabel(args, 'de NOS'),
  govchat_l1_news_tool: args => newsLabel(args, 'L1'),
  govchat_word_document_tool: args => officeLabel(args, 'Word-document', 'Word-documenten'),
  govchat_powerpoint_tool: args => officeLabel(args, 'Presentatie', 'presentaties'),
  govchat_excel_tool: args => officeLabel(args, 'Excel-bestand', 'Excel-bestanden'),
  govchat_chart_tool: args => make('Grafiek', quoted(requestOf(args).titel || requestOf(args).title)),
  govchat_diagram_tool: args => make('Procesdiagram', quoted(requestOf(args).titel || requestOf(args).title)),
  govchat_wetten_tool: () => pair('Wettekst opzoeken', 'Wettekst opgezocht'),
  govchat_lokale_regelgeving_tool: args => {
    const action = requestOf(args).action;
    if (action === 'artikel' || action === 'doorzoeken') return pair('Lokale regeling lezen', 'Lokale regeling gelezen');
    return pair('Lokale regelgeving zoeken', 'Lokale regelgeving gezocht');
  },
  govchat_overheidsorganisaties_tool: args => search('het Register van Overheidsorganisaties', quoted(requestOf(args).query)),
  govchat_algoritmeregister_tool: args => {
    const request = requestOf(args);
    if (request.action === 'details') return pair('Registratie lezen in het Algoritmeregister', 'Registratie gelezen in het Algoritmeregister');
    return search('het Algoritmeregister', quoted(request.query));
  },
  // Het kenteken staat bewust niet in de statusregel.
  govchat_rdw_tool: () => pair('Voertuiggegevens opzoeken bij de RDW', 'Voertuiggegevens opgezocht bij de RDW'),
  govchat_cbs_statline_tool: args => {
    const request = requestOf(args);
    if (request.action === 'zoeken') return search('CBS StatLine', quoted(request.vraag));
    if (request.action === 'cijfers') return pair('Cijfers ophalen bij CBS StatLine', 'Cijfers opgehaald bij CBS StatLine');
    return pair('Tabel bekijken in CBS StatLine', 'Tabel bekeken in CBS StatLine');
  },
  govchat_rechtspraak_tool: args => requestOf(args).action === 'uitspraak'
    ? pair('Uitspraak lezen bij de Rechtspraak', 'Uitspraak gelezen bij de Rechtspraak')
    : pair('Uitspraken zoeken bij de Rechtspraak', 'Uitspraken gezocht bij de Rechtspraak'),
  govchat_kvk_tool: args => requestOf(args).action === 'zoeken'
    ? pair('Zoeken in het Handelsregister', 'Gezocht in het Handelsregister')
    : pair('Bedrijf opzoeken in het Handelsregister', 'Bedrijf opgezocht in het Handelsregister'),
  govchat_ruimtelijke_plannen_tool: () => pair('Bestemmingsplan opzoeken', 'Bestemmingsplan opgezocht'),
  govchat_knmi_tool: args => {
    const action = requestOf(args).action;
    if (action === 'metingen') return pair('Weergegevens ophalen bij het KNMI', 'Weergegevens opgehaald bij het KNMI');
    return pair('KNMI-stations opzoeken', 'KNMI-stations opgezocht');
  },
  govchat_erfgoed_tool: () => pair('Monumenten opzoeken', 'Monumenten opgezocht'),
  govchat_ted_tool: args => search('Europese aanbestedingen', quoted(requestOf(args).zoekterm)),
  govchat_bekendmakingen_tool: args => {
    const action = requestOf(args).action;
    if (action === 'tellen') return pair('Officiële bekendmakingen tellen', 'Officiële bekendmakingen geteld');
    if (action === 'lezen') return pair('Officiële bekendmaking lezen', 'Officiële bekendmaking gelezen');
    return pair('Officiële bekendmakingen doorzoeken', 'Officiële bekendmakingen doorzocht');
  },
  image_generation_tool: args =>
    args.operation === 'edit' ? pair('Afbeelding bewerken', 'Afbeelding bewerkt') : make('Afbeelding'),
  versimpelaar_b1_tool: args => {
    const level = requestOf(args).level === 'B2' ? 'B2' : 'B1';
    return pair(`Tekst herschrijven op taalniveau ${level}`, `Tekst herschreven op taalniveau ${level}`);
  },
  mcp_hub: args => {
    const server = plain(args.server_name, 40);
    return server
      ? pair(`Gegevens ophalen via ${server}`, `Gegevens opgehaald via ${server}`)
      : pair('Gegevens ophalen', 'Gegevens opgehaald');
  },
};

/** Onbekende tools (bijvoorbeeld zelf toegevoegd) krijgen een neutrale zin. */
const FALLBACK = pair('Hulpmiddel gebruiken', 'Hulpmiddel gebruikt');

/**
 * Statusregel voor een toolaanroep.
 * @param {string} name toolnaam uit n8n
 * @param {unknown} args argumenten (object of JSON-string)
 * @param {'running'|'done'} phase
 */
function describeToolCall(name, args, phase = 'running') {
  const build = Object.hasOwn(LABELS, name) ? LABELS[name] : null;
  let labels = FALLBACK;
  if (build) {
    try {
      labels = build(parseArgs(args)) || FALLBACK;
    } catch {
      labels = FALLBACK;
    }
  }
  return plain(phase === 'done' ? labels.done : labels.running, MAX_LABEL_CHARS);
}

/**
 * Dezelfde herkenning als LibreChat v0.8.8 (`isError` in de toolkaart). Alleen
 * dan toont LibreChat "Mislukt: …" en houden we de lopende vorm aan; anders
 * toont LibreChat de aanroep als voltooid en past de voltooide vorm.
 */
function isErrorOutput(output) {
  return typeof output === 'string' && (
    /^Error:\s*(?:\[[^\]]*\]\s*)*tool call failed:\s*/i.test(output) ||
    output.startsWith('Error processing tool') ||
    /^Error:[\s\S]*\n Please fix your mistakes\.$/i.test(output)
  );
}

/**
 * Zet `intent` vooraan in de argumenten, in hetzelfde type (object of string).
 * Met `tool` blijft de technische toolnaam bewaard in `govchat_tool`, want
 * `name` wordt de leesbare zin; beheerders en de end-to-end tests lezen hem daar.
 */
function withIntent(args, intent, tool) {
  let parsed = {};
  if (typeof args === 'string') {
    if (args.trim() !== '') {
      try {
        parsed = JSON.parse(args);
      } catch {
        return args; // onvolledige of ongeldige JSON-string: niet aanpassen
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return args;
    }
  } else if (args && typeof args === 'object' && !Array.isArray(args)) {
    parsed = args;
  } else if (args != null) {
    return args;
  }
  const { intent: _previous, govchat_tool: _tool, ...rest } = parsed;
  const next = { intent, ...(tool ? { govchat_tool: tool } : {}), ...rest };
  return typeof args === 'string' ? JSON.stringify(next) : next;
}

/**
 * Houdt per gesprek bij welke aanroepen lopen, zodat de afronding ook een
 * zin krijgt als de afrondingsgebeurtenis geen naam of argumenten meestuurt.
 */
function createToolLabeler() {
  const calls = new Map();

  function remember(call) {
    if (!call?.id) return;
    if (calls.size >= MAX_TRACKED_CALLS) calls.delete(calls.keys().next().value);
    calls.set(call.id, { name: call.name, args: call.args });
  }

  function labelStart(call) {
    if (!call || typeof call !== 'object' || typeof call.name !== 'string' || !call.name) return call;
    remember(call);
    const label = describeToolCall(call.name, call.args, 'running');
    return { ...call, name: label, args: withIntent(call.args ?? {}, label, call.name) };
  }

  function labelDone(call) {
    if (!call || typeof call !== 'object') return call;
    const known = calls.get(call.id) || {};
    const name = typeof call.name === 'string' && call.name ? call.name : known.name;
    if (typeof name !== 'string' || !name) return call;
    const args = call.args ?? known.args ?? {};
    const phase = isErrorOutput(call.output) ? 'running' : 'done';
    calls.delete(call.id);
    const label = describeToolCall(name, args, phase);
    return { ...call, name: label, args: withIntent(args, label, name) };
  }

  return function labelToolEvent(eventName, data) {
    try {
      if (eventName === 'on_run_step' && data?.stepDetails?.type === 'tool_calls' &&
          Array.isArray(data.stepDetails.tool_calls)) {
        return {
          ...data,
          stepDetails: { ...data.stepDetails, tool_calls: data.stepDetails.tool_calls.map(labelStart) },
        };
      }
      if (eventName === 'on_run_step_completed' && data?.result?.tool_call) {
        return { ...data, result: { ...data.result, tool_call: labelDone(data.result.tool_call) } };
      }
    } catch {
      /* Weergave mag een toolaanroep nooit breken. */
    }
    return data;
  };
}

module.exports = { describeToolCall, createToolLabeler, withIntent };
