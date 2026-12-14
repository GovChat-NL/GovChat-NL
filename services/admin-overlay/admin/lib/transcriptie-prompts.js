'use strict';
// Prompts for working out a transcript. Every output is Markdown in Dutch
// and must stay faithful to the transcript: nothing invented, unclear parts
// marked as such.

const BASE_RULES = [
  'Je werkt voor een Nederlandse overheidsorganisatie en schrijft in helder, zakelijk Nederlands (B1/B2).',
  'Gebruik alleen informatie uit de transcriptie. Verzin geen namen, datums, bedragen of besluiten.',
  'Is iets onduidelijk of onverstaanbaar, schrijf dan "(onduidelijk in opname)".',
  'De transcriptie is automatisch gemaakt en kan spraakherkenningsfouten bevatten; corrigeer duidelijke verhaspelingen stilzwijgend.',
  'Antwoord alleen met het gevraagde resultaat in Markdown, zonder inleiding of afsluiting.',
].join('\n');

const KINDS = {
  samenvatting: {
    label: 'Samenvatting',
    instruction: [
      'Maak een samenvatting van het gesprek.',
      'Begin met één alinea van maximaal vijf zinnen over waar het gesprek over ging.',
      'Geef daarna onder "## Belangrijkste punten" 3 tot 10 bullets.',
    ].join('\n'),
  },
  notulen: {
    label: 'Notulen',
    instruction: [
      'Maak beknopte notulen (verslag op hoofdlijnen, geen woordelijk verslag). Gebruik deze opbouw:',
      '## Gegevens',
      '- Datum, onderwerp, aanwezigen en afwezigen voor zover bekend (gebruik de opgegeven aanwezigen; anders "Niet vastgesteld uit opname").',
      '## Samenvatting',
      'Eén korte alinea.',
      '## Agendapunten',
      'Per agendapunt (gebruik de opgegeven agenda als die er is) een ### kop met wat er besproken is en welke standpunten er waren.',
      '## Besluiten',
      'Genummerde lijst, of "Geen expliciete besluiten genomen."',
      '## Actiepunten',
      'Tabel met kolommen | Nr | Actie | Eigenaar | Deadline |. Onbekend: "—".',
      '## Open punten en risico\'s',
      '## Volgende vergadering',
      'Datum of afspraak als die genoemd is, anders "Niet besproken."',
    ].join('\n'),
  },
  kortverslag: {
    label: 'Kort verslag',
    instruction: [
      'Maak een kort verslag van maximaal een halve pagina:',
      'één alinea met de kern, daarna "## Afspraken" als bullets (wie doet wat, wanneer).',
    ].join('\n'),
  },
  eenopeen: {
    label: '1-op-1 / interview',
    instruction: [
      'Maak een verslag van een tweegesprek of interview:',
      '## Aanleiding', '## Besproken onderwerpen (per onderwerp vraag en antwoord in het kort)', '## Afspraken en vervolg',
      'Gebruik namen als die bekend zijn, anders "gesprekspartner 1/2".',
    ].join('\n'),
  },
  actielijst: {
    label: 'Actielijst',
    instruction: [
      'Maak een actielijst van alle concrete afspraken waarbij iemand iets gaat doen.',
      'Gebruik een Markdown-tabel met kolommen | Nr | Actie | Eigenaar | Termijn | Context |.',
      'Begin de actie met een werkwoord. Onbekende eigenaar of termijn: "—".',
      'Zijn er geen acties, schrijf dan alleen "Geen actiepunten gevonden."',
    ].join('\n'),
  },
  besluiten: {
    label: 'Besluiten',
    instruction: [
      'Maak een besluitenlijst: alleen wat expliciet besloten of afgesproken is.',
      'Genummerde lijst; per besluit één zin, met eventueel tussen haakjes wie het voorstelde.',
      'Geef daarna onder "## Open punten" de zaken waar nog geen besluit over is.',
      'Zijn er geen besluiten, schrijf dan "Geen expliciete besluiten genomen." en vermeld alleen de open punten.',
    ].join('\n'),
  },
  sprekers: {
    label: 'Sprekers (inschatting)',
    instruction: [
      'Herschrijf de transcriptie als dialoog met sprekerwissels.',
      'Whisper geeft geen sprekers: schat sprekerwissels in op basis van inhoud, aanspreekvormen en vraag-antwoord.',
      'Noem sprekers "Spreker 1", "Spreker 2" enz., of bij naam als iemand duidelijk bij naam wordt aangesproken of zich voorstelt.',
      'Formaat per beurt: **Spreker 1** [mm:ss]: tekst',
      'Begin met de regel: "_Let op: sprekers zijn automatisch ingeschat en kunnen onjuist zijn._"',
    ].join('\n'),
  },
  vraag: {
    label: 'Eigen vraag',
    instruction: 'Beantwoord de vraag van de gebruiker over het gesprek. Verwijs waar nuttig naar tijdstippen [mm:ss].',
  },
};

const TITLE_INSTRUCTION = 'Bedenk een korte, feitelijke titel (maximaal 8 woorden, geen aanhalingstekens, geen punt) voor dit gesprek.';

function formatTime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// Transcript as plain text with a timestamp per segment, for the model.
function transcriptForModel(segments) {
  return segments.map(s => `[${formatTime(s.start)}]${s.speaker ? ` ${s.speaker}:` : ''} ${s.text}`).join('\n');
}

// Splits a long transcript into parts of at most maxChars on line ends.
function splitForModel(text, maxChars) {
  if (text.length <= maxChars) return [text];
  const parts = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (current && current.length + line.length + 1 > maxChars) { parts.push(current); current = ''; }
    current += (current ? '\n' : '') + line;
  }
  if (current) parts.push(current);
  return parts;
}

// instruction: the (possibly user- or admin-adjusted) template text.
// Translations are outputs with the id vertaal_<source>_<language>.
const TRANSLATION_LANGUAGES = { en: 'Engels', de: 'Duits', fr: 'Frans', nl: 'Nederlands', es: 'Spaans', pl: 'Pools', ar: 'Arabisch', uk: 'Oekraïens', tr: 'Turks' };
const TRANSLATION_TARGET = { en: 'English', de: 'German (Deutsch)', fr: 'French (français)', nl: 'Dutch (Nederlands)', es: 'Spanish (español)', pl: 'Polish (polski)', ar: 'Arabic', uk: 'Ukrainian', tr: 'Turkish' };
function parseTranslationKind(id) {
  const m = /^vertaal_([a-z0-9-]{1,40})_([a-z]{2})$/.exec(String(id || ''));
  if (!m || !TRANSLATION_LANGUAGES[m[2]] || m[1] === 'vraag' || m[1].startsWith('vertaal')) return null;
  return { source: m[1], language: m[2] };
}
function translationInstruction(language) {
  return `Vertaal de tekst naar het ${TRANSLATION_LANGUAGES[language]}.`;
}
function translationMessages(language, text, vocabulary) {
  return [
    { role: 'system', content: `Translate the user's text into ${TRANSLATION_TARGET[language]}. Translate everything, completely and faithfully: add nothing, leave nothing out, do not summarize. Keep the Markdown structure, tables, timestamps such as [12:34] and speaker labels exactly as they are. Keep names of people, places and organisations as they are.${vocabulary ? ` Spelling of names and terms: ${vocabulary}.` : ''} Output only the translation.` },
    { role: 'user', content: text },
  ];
}

const MARKER_LABELS = { besluit: 'Besluit', actie: 'Actiepunt', belangrijk: 'Belangrijk' };
function markerLines(markers) {
  return (markers || []).slice(0, 200).map(m => `[${formatTime(m.atMs)}] ${MARKER_LABELS[m.kind] || 'Belangrijk'}${m.note ? `: ${m.note}` : ''}`).join('\n');
}

function messagesFor(instruction, transcript, { title, question, context, attendees, agenda, vocabulary, date, history, markers } = {}) {
  const system = `${BASE_RULES}\n\n${instruction}`;
  const header = [
    title ? `Titel: ${title}` : '',
    date ? `Datum: ${date}` : '',
    attendees ? `Aanwezigen (opgegeven door gebruiker): ${attendees}` : '',
    agenda ? `Agenda (opgegeven door gebruiker):\n${agenda}` : '',
    vocabulary ? `Juiste schrijfwijze van namen en begrippen: ${vocabulary}` : '',
    context ? `Achtergrond van de gebruiker: ${context}` : '',
    markers && markers.length ? `Momenten die de gebruiker tijdens de vergadering markeerde (neem deze zeker mee, op de juiste plek; het tijdstip is ongeveer het moment van markeren, kijk ook naar wat net daarvoor gezegd werd):\n${markerLines(markers)}` : '',
    history ? `Eerdere vragen en antwoorden in dit gesprek:\n${history}` : '',
    question ? `Vraag: ${question}` : '',
  ].filter(Boolean).join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: `${header ? header + '\n\n' : ''}Transcriptie:\n"""\n${transcript}\n"""` },
  ];
}

// For long meetings: first condense each part, then work out the condensed
// notes as if they were the transcript.
function partialMessages(part, index, total) {
  return [
    { role: 'system', content: `${BASE_RULES}\n\nDit is deel ${index + 1} van ${total} van een lange vergadering. Maak gedetailleerde aantekeningen van dit deel: onderwerpen, standpunten, besluiten, actiepunten (met eigenaar en termijn als die genoemd worden) en belangrijke cijfers. Behoud tijdstippen [mm:ss] bij elk punt.` },
    { role: 'user', content: `Transcriptie deel ${index + 1}:\n"""\n${part}\n"""` },
  ];
}

module.exports = { KINDS, TITLE_INSTRUCTION, BASE_RULES, formatTime, transcriptForModel, splitForModel, messagesFor, partialMessages, TRANSLATION_LANGUAGES, parseTranslationKind, translationInstruction, translationMessages, markerLines };
