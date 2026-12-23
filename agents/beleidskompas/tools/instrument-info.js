'use strict';

/**
 * The tool with which an agent reads the stored information of one policy
 * instrument. The admin answers from the live instrumentenkoffer; the
 * model fills in the name of the instrument.
 */

module.exports = {
  name: 'Instrumentinfo',

  description: [
    'Geeft de opgeslagen informatie (de beschrijving) van één beleidsinstrument uit de Instrumentenkoffer van de provincie, op naam.',
    'Gebruik deze tool als de gebruiker of je opdracht naar een bepaald instrument vraagt.',
    'Vul de naam van het instrument in. Alleen de precieze naam geeft de informatie.',
    'Is found false, dan staan in names de namen die erop lijken, of anders alle namen. Roep de tool dan opnieuw aan met de precieze naam die je bedoelt.',
    'De informatie is geen document. Noem haar dus niet als bron met een nummer.',
  ].join(' '),

  address: '/instruments/info',

  // The step and the substep tell the admin whether this step may use the tool.
  body: ({ step, substepId }) => ({
    step_id: JSON.stringify(step.id),
    substep_id: substepId,
    name: "$fromAI('instrument', 'De naam van het instrument, zoals de gebruiker of de opdracht die noemt', 'string')",
  }),
};
