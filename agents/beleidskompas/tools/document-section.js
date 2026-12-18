'use strict';

/**
 * The tool with which an agent reads the text around a passage it found
 * with the search: the passages of the same section of the document, the
 * part below one heading.
 *
 * The step and the case are filled in by the workflow, like for the search,
 * so an agent can only read the documents it may search. The model writes
 * the id of the passage.
 */

module.exports = {
  name: 'Tekst rond een passage lezen',

  description: [
    'Geeft de tekst rond een passage die je met "Zoeken in documenten" hebt gevonden: de passages onder hetzelfde kopje van het document, in de volgorde van het document.',
    'Gebruik dit als een gevonden passage de tekst eromheen nodig heeft om haar goed te begrijpen.',
    'Elke passage die je terugkrijgt heeft een eigen id, en je verwijst ernaar op dezelfde manier als naar een passage uit de zoekresultaten.',
  ].join(' '),

  address: '/section',

  body: ({ step, substepId, caseId }) => ({
    step_id: JSON.stringify(step.id),
    substep_id: substepId,
    case_id: caseId,
    chunk_id: "$fromAI('passage_id', 'Het id van de passage uit Zoeken in documenten', 'string')",
  }),
};
