'use strict';

/**
 * Beleidskompas step 4 ("Governance-inrichting"): which substeps it has.
 *
 * This is what the admin starts with (see template.js). The workflows read
 * the steps from the template the admin published.
 */

const STEP = {
  id: 'stap4',
  nr: 4,
  title: 'Governance-inrichting',
  substeps: [
    { id: 'sub_79tvogur', title: 'Good governance-principes' },
    { id: 'sub_ychd11mr', title: 'Organisatorische governance' },
    { id: 'sub_t1723lbi', title: 'Governance-richtlijnen' },
  ],
};

module.exports = { STEP };
