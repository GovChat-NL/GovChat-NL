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

module.exports = {
  name: 'Passende instrumenten berekenen',

  description: [
    'Berekent welke beleidsinstrumenten van de provincie het best bij de casus passen.',
    'Roep deze tool alleen aan als je opdracht of de gebruiker daar uitdrukkelijk om vraagt.',
    'Je geeft vijf antwoorden over de casus. Elk instrument krijgt daarmee een score van 0 tot 100.',
    'Haal de antwoorden uit de bevindingen tot nu toe en uit het gesprek. Staat een antwoord daar niet in, laat het dan leeg en verzin het niet.',
    'Geeft de tien best passende instrumenten terug, de beste eerst. Bij elk instrument staan de score en de punten per antwoord, van 0 tot 100: hoe goed het instrument bij dat ene antwoord past.',
    'instrument_count is het totale aantal instrumenten waaruit gekozen is.',
    'weights zegt hoe zwaar de punten van elk antwoord meetellen in de score, in procenten.',
    'Gebruik voor elk antwoord alleen de waarden die erbij genoemd staan, precies zo geschreven.',
    'Staat er in het resultaat "Unknown value", dan bestaat een waarde niet. In die melding staan de waarden die wel kunnen.',
    'De score is een indicatie en geen besluit.',
  ].join(' '),

  address: '/instruments/score',

  // What the tool returned is shown in the chat, as a turn of its own of
  // this kind. The page draws the instruments from it.
  shownInChatAs: 'instrumenten',

  body: () => ({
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
