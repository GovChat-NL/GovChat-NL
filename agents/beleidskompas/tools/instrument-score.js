'use strict';

/**
 * The tool with which an agent asks which policy instruments fit the case.
 *
 * The model fills in the five answers about the case, as far as it knows
 * them. The scoring counts an answer that was left empty as not given.
 */

// In n8n, $fromAI is a value the model fills in when it calls the tool. The
// model sees `name` and reads in `description` what to fill in.

/** A text the model may leave empty. An empty text becomes undefined, and
 *  JSON.stringify leaves a field that is undefined out of what is sent. */
function optionalTextFromModel(name, description) {
  return `$fromAI('${name}', '${description}', 'string').trim() || undefined`;
}

/** A list of values. The model writes the list as one text with commas
 *  between the values. An empty text becomes an empty list. */
function listFromModel(name, description) {
  return `$fromAI('${name}', '${description}', 'string').split(',').map((value) => value.trim()).filter(Boolean)`;
}

/** What the tool returned, as the text the agents read back in the
 *  conversation. The text says what the card in the chat shows:
 *  - the answers the scores were calculated with, and for an answer that
 *    was not given, the answer the tool assumed in its place
 *  - how heavily each answer counts in a score, in percent
 *  - the best fitting instruments, each with its score and its points per
 *    answer
 *
 *  This function is copied into a Code node, so it uses nothing from the
 *  rest of this file. */
function scoresAsText(output) {
  // The five answers, by the name the address of the tool has for them.
  const answers = [
    { name: 'steering', label: 'sturing' },
    { name: 'role', label: 'rol' },
    { name: 'intervention_reasons', label: 'reden voor overheidsinterventie' },
    { name: 'legal_basis', label: 'wettelijke basis' },
    { name: 'stakeholders', label: 'belanghebbenden' },
  ];
  const perAnswer = (valueOf) => answers.map((answer) => `${answer.label} ${valueOf(answer)}`).join(', ');

  // An answer is one value or a list of values.
  const readable = (value) => [].concat(value ?? []).join(', ').replaceAll('_', ' ');
  const usedFor = (answer) => {
    const given = readable(output.answers[answer.name]);
    const assumed = readable(output.assumed_answers[answer.name]);
    if (given) return given;
    return assumed ? `niet ingevuld, gerekend met ${assumed}` : 'niet ingevuld';
  };
  const lines = [`Gerekend met: ${answers.map((answer) => `${answer.label} ${usedFor(answer)}`).join('; ')}.`];

  lines.push(`Zo zwaar telt elk antwoord mee in de score: ${perAnswer((answer) => `${output.weights[answer.name]}%`)}.`);

  // The agents read this text back with every turn of the conversation, so
  // the text names only the best fitting instruments. The card in the chat
  // has every instrument.
  const best = output.instruments.slice(0, 10);
  const others = output.instruments.length - best.length;

  // Two instruments can have the same name. Each of them then gets its
  // category behind the name.
  const nameOf = (instrument) => {
    const sharesName = output.instruments.some((other) => other !== instrument && other.instrument === instrument.instrument);
    return sharesName && instrument.category ? `${instrument.instrument} (${instrument.category})` : instrument.instrument;
  };

  lines.push('De instrumenten met de hoogste score, en tussen haakjes de punten per antwoord:');
  best.forEach((instrument, index) => {
    lines.push(`${index + 1}. ${nameOf(instrument)} ${instrument.score} (${perAnswer((answer) => instrument.points[answer.name])})`);
  });
  if (others) lines.push(`De gebruiker kan in de chat ook de andere ${others} instrumenten met hun score zien.`);

  return lines.join('\n');
}

module.exports = {
  name: 'Instrumentenkiezer',

  description: [
    'Berekent welke beleidsinstrumenten van de provincie het best bij de casus passen.',
    'Roep deze tool alleen aan als je opdracht of de gebruiker daar uitdrukkelijk om vraagt.',
    'Je geeft vijf antwoorden over de casus. Elk instrument krijgt daarmee een score van 0 tot 100.',
    'Haal de antwoorden uit de bevindingen tot nu toe en uit het gesprek. Staat een antwoord daar niet in, laat het dan leeg en verzin het niet.',
    'Geeft alle instrumenten terug, het best passende eerst. Bij elk instrument staan de plaats in die volgorde (rank), de score en de punten per antwoord, van 0 tot 100: hoe goed het instrument bij dat ene antwoord past.',
    'weights zegt hoe zwaar de punten van elk antwoord meetellen in de score, in procenten.',
    'De punten per antwoord zeggen hoe goed het instrument bij dat antwoord past, niet hoe sterk het instrument is.',
    'De punten komen uit vaste waarden per instrument, die je niet te zien krijgt.',
    'Gebruik voor elk antwoord alleen de waarden die erbij genoemd staan, precies zo geschreven.',
    'Staat er in het resultaat "Unknown value", dan bestaat een waarde niet. In die melding staan de waarden die wel kunnen.',
    'De score is een indicatie en geen besluit.',
  ].join(' '),

  address: '/instruments/score',

  // What the tool returned is shown in the chat, as a turn of its own of
  // this kind. The page draws the instruments from it.
  shownInChatAs: 'instrumenten',

  // What the user reads about the tool above its outcome in the chat, below
  // the name of the tool. Every text is a paragraph.
  explanation: [
    'De Instrumentenkiezer bepaalt op basis van de antwoorden uit de eerdere deelstappen welke instrumenten in aanmerking komen. De score geeft per instrument aan hoe goed het bij die antwoorden aansluit.',
    'De assistent beoordeelt vervolgens welke instrumenten daadwerkelijk bij de casus passen en doet een voorstel.',
  ],

  outputAsText: scoresAsText,

  // The step and the substep tell the admin whether this step may use the tool.
  body: ({ step, substepId }) => ({
    step_id: JSON.stringify(step.id),
    substep_id: substepId,
    intervention_reasons: listFromModel('redenen', 'Waarom de overheid moet ingrijpen. Een of meer van: marktfalen, publiek_goed_dienst, sociale_rechtvaardigheid, externe_effecten, bescherming_burgers. Meer dan een: met een komma ertussen. Leeg als je het niet weet.'),
    role: optionalTextFromModel('rol', 'De rol die de provincie kiest. Een van: faciliteren, stimuleren, regisseren, reguleren. Leeg als je het niet weet.'),
    steering: optionalTextFromModel(
      'sturing',
      [
        'Hoeveel sturing, binding en doorzettingsmacht nodig is om het doel te realiseren. Een van deze vijf waarden.',
        'zeer_passief: de provincie blijft op afstand, lichte afspraken of algemene kaders volstaan.',
        'passief: partners houden veel handelingsruimte, de provincie stuurt vooral indirect.',
        'neutraal: balans tussen provinciale invloed en ruimte voor partners.',
        'actief: duidelijke afspraken, binding en bijsturing zijn nodig.',
        'zeer_actief: directe invloed en doorzettingsmacht zijn nodig.',
        'Leeg als je het niet weet.',
      ].join(' '),
    ),
    legal_basis: optionalTextFromModel('wettelijke_basis', 'Een van: wettelijk (een wettelijke taak van de provincie), bovenwettelijk (eigen beleid van de provincie), beide. Leeg als je het niet weet.'),
    stakeholders: listFromModel('belanghebbenden', 'Voor wie het bedoeld is. Een of meer van: inwoners, bedrijven_instellingen, gemeenten_overheden. Meer dan een: met een komma ertussen. Leeg als je het niet weet.'),
  }),
};
