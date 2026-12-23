'use strict';

/**
 * The tool with which an agent searches the documents the admin linked to
 * its step and the documents the user added in the chat.
 *
 * The step and the case are filled in by the workflow, so an agent can only
 * search the documents of its own step and of the chat it works for. The
 * model writes the question.
 */

module.exports = {
  name: 'Zoeken in documenten',

  description: [
    'Zoekt in de documenten die de beheerder aan deze stap heeft gekoppeld en in de documenten die de gebruiker in dit gesprek heeft toegevoegd.',
    'De documenten van de stap bevatten het beleid, de kaders en de criteria. De documenten van de gebruiker bevatten de feiten van de casus.',
    'Bepaal vóór je zoekt wat je voor elk onderdeel van de deelstap moet weten, en zoek voor elk onderdeel apart.',
    'Geeft de casus over een onderdeel weinig informatie, zoek dan in het beleid wat daarover staat.',
    'Stel een zoekvraag in de woorden van het beleid: kort, met het onderwerp van het onderdeel. Begin breed en zoek daarna gerichter op wat je terugkrijgt.',
    'Geeft de passages terug die het best bij de zoekvraag passen, de beste eerst, elk met een id, het document, het kopje en de pagina.',
    'Heb je bij een passage de tekst eromheen nodig, gebruik dan "Tekst rond een passage lezen" met het id van de passage.',
    'Is document_count 0, dan zijn er geen documenten om in te zoeken.',
  ].join(' '),

  address: '/search',

  body: ({ step, substepId, caseId }) => ({
    step_id: JSON.stringify(step.id),
    // Empty for a question about the whole step: then every document of the step is searched.
    substep_id: substepId,
    case_id: caseId,
    question: "$fromAI('zoekvraag', 'Waar je naar zoekt, als vraag of als een paar trefwoorden', 'string')",
  }),
};
