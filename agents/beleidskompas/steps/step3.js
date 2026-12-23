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
  // The tools of this step besides document_search, by their name in TOOLS of generate-workflow.js. They go into the default template.
  tools: ['instrument_score', 'instrument_info'],
  substeps: [
    { id: 'sub_ye4ug2sn', title: 'Sturingsbepaling' },
    { id: 'sub_jqwhro6k', title: 'Instrumentarium' },
    { id: 'sub_eo3y9ffj', title: 'Afwegingskader' },
    { id: 'sub_f9he28ll', title: 'Gevolgenanalyse' },
  ],
};

module.exports = { STEP };
