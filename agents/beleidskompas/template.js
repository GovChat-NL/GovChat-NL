'use strict';

/**
 * The default Beleidskompas template in the admin's flow shape, built from
 * steps/*.js, without prompts: those are in the database (migration 0013
 * of the admin). generate-workflow.js writes it to
 * services/admin-overlay/admin/lib/beleidskompas/default-template.json, the
 * template the admin starts with. The workflows read the template the admin
 * published, never this one.
 */

const { DISCLAIMER } = require('./shared');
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

// Every step can search documents and read the text around a passage it found. The other tools of a step are the ones its file in steps/ lists.
const TOOLS_OF_EVERY_STEP = ['document_search', 'document_section'];

// The explanation behind the info button of a step on the page, by id, in
// markdown. services/admin-overlay/admin/db/migrations/0013-step-info.sql
// holds the same texts.
const INFO = {
  stap1: `## Waar gaat deze stap over?
Toets of het vraagstuk publiek relevant is, binnen provinciale wettelijke taken valt en expliciet past binnen coalitieakkoord en beleidskaders.

## Checkvragen
- Welk concreet maatschappelijk probleem wil je oplossen?
- Wie ondervindt nadeel als de provincie niet handelt?
- Welke wettelijke of bestuurlijke grondslag legitimeert provinciaal handelen?

## Diepere vragen
- Welke groepen hebben conflicterende belangen en waarom?
- Welke juridische, financiële en organisatorische randvoorwaarden begrenzen het handelen?`,
  stap2: `## Waar gaat deze stap over?
Onderbouw waarom een rol passend is bij doel, bevoegdheid, bestuurlijke context en uitvoerbaarheid. Combineer rollen alleen als dit uitlegbaar en bestuurbaar is.

## Checkvragen
- Welke rol heeft de hoogste effectiviteit gegeven urgentie en mandaat?
- Welke rol biedt de beste balans tussen impact, kosten en bestuurlijke haalbaarheid?
- Is een rolcombinatie nodig of ontstaat dan juist complexiteit?

## Diepere vragen
- Welke governance-risico’s ontstaan bij deze rolkeuze?
- Welke afhankelijkheden met ketenpartners zijn kritiek?`,
  stap3: `## Waar gaat deze stap over?
Gebruik de Provinciale Instrumentenkoffer en beoordeel instrumenten op effectiviteit, uitvoerbaarheid, juridische robuustheid, betaalbaarheid en maatschappelijke impact.

## Checkvragen
- Welke instrumenten zijn realistisch beschikbaar binnen planning en capaciteit?
- Wat is het voorkeursinstrument en waarom?
- Welke twee alternatieven zijn serieus en bestuurlijk verdedigbaar?

## Diepere vragen
- Welke risico’s, neveneffecten en mitigerende maatregelen horen per optie?
- Welke bron onderbouwt elke score of aanname?`,
  stap4: `## Waar gaat deze stap over?
Sluit aan op hoofdstuk 10 van SiS 4.0 en het uitvoeringskader: wie stuurt, wie houdt toezicht, welke KPI’s gelden en hoe wordt verantwoord.

## Checkvragen
- Welke governance-structuur past bij het gekozen instrument?
- Hoe richt je besluitvorming, escalatie en verantwoordingslijnen in?
- Welke monitoring/KPI’s zijn nodig voor bestuurlijke bijsturing?

## Diepere vragen
- Welke governance-implicaties gelden voor alternatieve instrumenten?
- Welke kwaliteitspoorten en validatiestappen voorkómen ongecontroleerde AI-output?`,
};

/** A STEP object from steps/ in the admin's step shape. */
function templateStep(step) {
  return {
    id: step.id,
    nr: step.nr,
    title: step.title,
    description: DESCRIPTIONS[step.id] || '',
    info: INFO[step.id] || '',
    doc_tags: [],
    tools: [...TOOLS_OF_EVERY_STEP, ...(step.tools || [])],
    substeps: step.substeps.map((substep) => ({ id: substep.id, title: substep.title })),
  };
}

const DEFAULT_TEMPLATE = {
  title: 'Beleidskompas',
  disclaimer: 'Deze toepassing is een ondersteunend hulpmiddel en vervangt geen menselijke besluitvorming.',
  // Where the assistant refers a user who needs help (see REFERRAL_TOOL in
  // orchestrator.js). An administrator can change it; an empty field means
  // this address.
  specialist_contact: 'kennisteam@provincie.example',
  report_disclaimer: DISCLAIMER,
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
    tools: step.tools,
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
      // Without its own choice a substep has the tools of its step.
      ...(Array.isArray(substep.tools) && { tools: substep.tools }),
      search_level: Number(substep.search_level) || 2,
    })),
  };
}

module.exports = { DEFAULT_TEMPLATE, stepFromTemplate };
