'use strict';

/**
 * Beleidskompas step 3 ("Instrumentkeuze"): which substeps it has.
 *
 * This is what the admin starts with (see template.js). The workflows read
 * the steps from the template the admin published.
 */

const STEP = {
  id: 'stap3',
  nr: 3,
  title: 'Instrumentkeuze',
  // The extra tools of the agent of this step, by their name in TOOLS of generate-workflow.js.
  tools: ['instrument_score'],
  substeps: [
    { id: 'sub_ye4ug2sn', title: 'Sturingsbepaling' },
    { id: 'sub_jqwhro6k', title: 'Instrumentarium' },
    { id: 'sub_eo3y9ffj', title: 'Afwegingskader' },
    { id: 'sub_f9he28ll', title: 'Gevolgenanalyse' },
  ],
};

module.exports = { STEP };
