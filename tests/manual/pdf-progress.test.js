const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeJob } = require('../../services/admin-overlay/admin/lib/ingest-history');

test('pagewise metrics retain only measured numeric evidence and no content', () => {
  const session = { evidence: 'persisted_session_outcomes', schema_version: 2,
    claim_evidence: 'persisted_session_claims', pdf_progress: { pdf_pages_total: 257,
      pdf_pages_completed: 10, pdf_pages_reused: 20, pdf_page_attempts: 10,
      pdf_page_failures: 'PRIVATE_SENTINEL', text: 'PRIVATE_SENTINEL', source_id: 'PRIVATE_SENTINEL' } };
  const job = sanitizeJob({ source: 'openbesluitvorming', session });
  assert.equal(job.session.pdf_progress.pdf_pages_total, 257);
  assert.equal(job.session.pdf_progress.pdf_pages_completed, 10);
  assert.equal(job.session.pdf_progress.pdf_page_failures, null);
  assert(!JSON.stringify(job).includes('PRIVATE_SENTINEL'));
  session.schema_version = 1;
  assert.equal(sanitizeJob({ source: 'openbesluitvorming', session }).session.pdf_progress, null);
});
