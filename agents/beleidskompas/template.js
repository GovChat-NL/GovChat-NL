'use strict';

/**
 * The default Beleidskompas template in the admin's flow shape, built from
 * steps/*.js and prompts/**. generate-workflow.js writes it to
 * services/admin-overlay/admin/lib/beleidskompas/default-template.json, the
 * template the admin starts with. The workflows read the template the admin
 * published, never this one.
 */

const {
  REPORT_PROMPT_TEMPLATE,
  CONVERSATION_PROMPT_TEMPLATE,
  ORCHESTRATOR_PROMPT_TEMPLATE,
  COMMON_RULES,
  DISCLAIMER,
} = require('./shared');
const { STEP: step1 } = require('./steps/step1');
const { STEP: step2 } = require('./steps/step2');
const { STEP: step3 } = require('./steps/step3');
const { STEP: step4 } = require('./steps/step4');

// The step descriptions the admin and the page show, by id.
const DESCRIPTIONS = {
  stap1: 'Bepaal probleem, publiek belang en provinciale legitimiteit op basis van wettelijke taken en beleidskaders.',
  stap2: 'Kies passende provinciale rol(len): regulerend, regisserend, stimulerend of faciliterend.',
  stap3: 'Vergelijk beleids- en uitvoeringsinstrumenten, inclusief argumentatie, risicobeoordeling en alternatieven.',
  stap4: 'Adviseer inrichting voor sturing, toezicht, beheersing en verantwoording, inclusief KPI’s.',
};

/** A STEP object from steps/ in the admin's step shape. */
function templateStep(step) {
  return {
    id: step.id,
    nr: step.nr,
    title: step.title,
    description: DESCRIPTIONS[step.id] || '',
    prompt: step.role,
    doc_tags: [],
    substeps: step.substeps.map((substep) => ({
      id: substep.id,
      title: substep.title,
      prompt: substep.instruction,
      answer_format: substep.format,
    })),
  };
}

const DEFAULT_TEMPLATE = {
  title: 'Beleidskompas',
  disclaimer: 'Deze toepassing is een ondersteunend hulpmiddel en vervangt geen menselijke besluitvorming.',
  // Where the assistant refers a user who needs help (see REFERRAL_TOOL in
  // orchestrator.js). An administrator can change it; an empty field means
  // this address.
  specialist_contact: 'kennisteam@provincie.example',
  // The chapter about Beleidskompas in the manual of the page. A line that
  // starts with "### " starts a section. The first paragraph of the first
  // section also shows in the card of the word "casus" in a start message.
  help: [
    '### Wat is een casus?',
    'Een casus is het beleidsvraagstuk dat je met Beleidskompas wilt uitwerken. Beschrijf in een paar zinnen het probleem of de opgave, de aanleiding, wat de provincie wil bereiken en wat je al weet.',
    '',
    'Een goede beschrijving noemt:',
    '- het probleem of de opgave, en wie er last van heeft;',
    '- de aanleiding: waarom dit nu speelt;',
    '- wat de provincie wil bereiken;',
    '- wat je al weet, zoals betrokken partijen, budget en planning.',
    '',
    'Je kunt je casus later aanvullen. Beleidskompas vraagt door waar informatie ontbreekt.',
  ].join('\n'),
  report_disclaimer: DISCLAIMER,
  rules: COMMON_RULES.join('\n'),
  report_prompt: REPORT_PROMPT_TEMPLATE,
  conversation_prompt: CONVERSATION_PROMPT_TEMPLATE,
  orchestrator_prompt: ORCHESTRATOR_PROMPT_TEMPLATE,
  sources: [
    'SiS 4.0 Strategisch kader',
    'SiS 4.0 Uitvoeringskader',
    'Provinciale Instrumentenkoffer',
    'Coalitieakkoord en beleidskaders',
    'Overzicht wettelijke taken Provincie',
  ],
  steps: [step1, step2, step3, step4].map(templateStep),
};

/** The step of a template in the shape the agent of a step works with,
 *  or null. */
function stepFromTemplate(template, stepId) {
  const steps = template && Array.isArray(template.steps) ? template.steps : [];
  const index = steps.findIndex((step) => step && step.id === stepId);
  if (index === -1) return null;
  const step = steps[index];
  const nr = Number(step.nr) || index + 1;
  return {
    id: step.id,
    nr,
    title: String(step.title || ''),
    role: String(step.prompt || ''),
    // The label is the number a person sees: the step number and the place in the step.
    // The id stays the same when a substep moves, so the stored reports keep their substep.
    // Same rule in overlay/src/apps/beleidskompas/config.js and the admin Flow builder
    // (services/admin-overlay/admin/views/beleidskompas-admin/pages/flow.js): change all three.
    substeps: (Array.isArray(step.substeps) ? step.substeps : []).map((substep, position) => ({
      id: substep.id,
      label: `${nr}.${position + 1}`,
      title: String(substep.title || ''),
      instruction: String(substep.prompt || ''),
      format: String(substep.answer_format || ''),
    })),
  };
}

module.exports = { DEFAULT_TEMPLATE, stepFromTemplate };
