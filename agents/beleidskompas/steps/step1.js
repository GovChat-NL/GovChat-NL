'use strict';

/**
 * Beleidskompas step 1 ("Publiek en provinciaal belang"): which substeps it has.
 *
 * This is what the admin starts with (see template.js). The workflows read
 * the steps from the template the admin published.
 */

const STEP = {
  id: 'stap1',
  nr: 1,
  title: 'Publiek en provinciaal belang',
  substeps: [
    { id: 'sub_qklcsmmg', title: 'Probleemdefinitie' },
    { id: 'sub_44xmfrqq', title: 'Overheidsinterventie' },
    { id: 'sub_rno733xd', title: 'Stakeholderanalyse' },
    { id: 'sub_5awqht5w', title: 'Provinciaal doel' },
    { id: 'sub_ipcjfnt7', title: 'Integrale afweging' },
  ],
};

module.exports = { STEP };
