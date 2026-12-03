# Bounded, resumable PDF extraction

Pagewise extraction is an explicit opt-in. The configured parser must first pass
the decoder and OCR-policy validation. Enabling pagewise extraction does not
install a codec, change a source filter or prove semantic OCR accuracy.

The source attachment is downloaded within the existing byte/URL limits. An
isolated, resource-bounded splitter validates the complete PDF and produces an
ordered manifest. Network access is disabled in that splitter. Embedded active
content and unsupported forms are rejected; passive page annotations/actions
are excluded from the independent extraction PDFs rather than executed.

Each page is processed independently within its own deadline. Committed page
text, hashes and provenance remain in a private checkpoint under the ingest
state directory. The cache identity includes the original bytes and extraction
policy. Changed attachments or policies invalidate previous page evidence.
Interrupted deliveries reuse committed pages; they do not return a partial
document or consume a document-failure retry. Page attempts are bounded
independently. Cache reuse does not count as a new extraction call.

The document is assembled in original page order only after exact manifest
cardinality, page hashes, text hashes and all required page outcomes are verified.
Character and byte budgets apply to the entire assembled document and all
attachments, not just individual pages. An empty OCR result is not assumed to
be a blank page. Only a page whose content stream is structurally absent/empty
may be recorded as blank; an entirely empty document is rejected.

The page cache is not an index acknowledgement. Existing embedding, Qdrant
acknowledgement and transactional checkpoint/outcome rules still decide whether
a document is indexed. Budget stops remain incomplete and resume later. Old
history is never backfilled with invented page outcomes.

Pagewise counters distinguish newly completed pages, cache reuse, page attempts
and interrupted deliveries. Observed document page counts are not multiplied by
resumptions and are not corpus totals. The existing Tika stage timer covers each
attachment-level extraction delivery, including cache validation; page counters
describe the finer-grained work rather than implying that the stage call count
equals the number of remote page requests.

## Operator controls

Enable `OBV_PDF_PAGEWISE=1` only with explicit `OBV_PDF_POLICY_ID` and
`OBV_PDF_DECODER_READY_POLICY` identities for the validated parser configuration.
The bounded controls include attachment/document bytes, page count, splitter
memory/CPU/deadline, per-page deadline/attempts and pages per delivery. Setting a
large delivery budget is not a substitute for resource testing.

Back up the checkpoint and page-cache databases consistently, including their
WALs, while the worker lock is held. Keep private directory/file permissions and
the existing service-user ownership. Do not publish cached text, document IDs,
source URLs or parser output. Rolling back the binary cannot undo index writes;
do not drop caches or observation tables as an improvised rollback.
