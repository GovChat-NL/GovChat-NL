'use strict';

/**
 * Beleidskompas step 2 ("Rolbepaling provincie"): which substeps it has.
 *
 * This is what the admin starts with (see template.js). The workflows read
 * the steps from the template the admin published.
 */

const STEP = {
  id: 'stap2',
  nr: 2,
  title: 'Rolbepaling provincie',
  substeps: [{ id: 'sub_maats7cr', title: 'Rolbepaling' }],
};

module.exports = { STEP };
