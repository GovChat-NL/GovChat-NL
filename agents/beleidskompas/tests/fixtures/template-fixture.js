'use strict';

// The default template with short prompts for the tests; the real prompts are in the admin's database.
const { DEFAULT_TEMPLATE } = require('../../template');

const TEST_TEMPLATE = {
  ...DEFAULT_TEMPLATE,
  rules: 'Gebruik alleen informatie uit het gesprek.\nVerzin niets.',
  report_prompt: '{{role}}\n\n{{substeps}}\n\nAlgemene regels:\n{{rules}}\n\n### Samenvatting casus\nkort\n\n{{substep_format}}\n\n### Redenering\nstap voor stap\n\n### Aannames en ontbrekende informatie\n- aannames',
  conversation_prompt: '{{role}}\n\n{{substeps}}\n\nAlgemene regels:\n{{rules}}',
  orchestrator_prompt: 'Roep de agent van de stap aan:\n{{steps}}',
  steps: DEFAULT_TEMPLATE.steps.map((step) => ({
    ...step,
    prompt: `Je werkt aan ${step.title}.`,
    substeps: step.substeps.map((substep) => ({ ...substep, prompt: `Werk ${substep.title} uit.`, answer_format: `### ${substep.title}\ntekst` })),
  })),
};

module.exports = { TEST_TEMPLATE };
