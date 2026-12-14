# TOPdesk ingest reliability evidence

## Scope

The [inactive template](../agents/n8n/workflows/topdesk-knowledge-items-ingest.json)
and [offline builder](../scripts/topdesk-ingest-observability.js:1) journal bounded
logical processing tasks and unique acknowledged writes. Existing workflow/node
IDs, credentials, defaults and workflow settings are preserved. Processing-node
automatic retries are disabled; only idempotent evidence delivery retries remain.
This is public source code, not deployment or a live execution report.

## Measured logical tasks

A logical task is collection setup, article inventory, one parent's attachment
inventory, one article's prepare/embed/write pipeline, or one attachment's
download/extract/embed/write pipeline. Pagination requests are pages within an
inventory task, not retries. Embedding and write calls within a record task are
stages, not additional logical attempts.

Each task entry emits a version 2 start with hashed task and attempt identifiers.
A sequential owner-bound delivery gate requires durable acknowledgement **before**
starting that task. Task keys are stable for the same stage and source identity;
attempt keys distinguish execution, task, node run and input index. Repeated delivery
of the same evidence is not a new attempt. A later execution of the same logical
task in the same session is a retry. No retry is scheduled by this journal.

Terminal evidence records success after completed inventory/collection processing,
a Qdrant completed write, or failure on a routed stage error. Terminal evidence
requires a matching start and is immutable. Unique write acknowledgements remain
separate version 1 outcomes, so retries do not inflate successful unique processing.
Stage failure outcomes and logical failed attempts/tasks are separate counters;
adding them together would double count the same failure.

Manual/weekly execution without owner context skips journal delivery, retaining
local validation. Such execution has no persisted controller attempt metrics.
Nightly context must include both claimed day and owner. Failure of journal delivery
stops processing and must not be classified as a processing retry.

## Safe failure reasons

Numeric HTTP metadata distinguishes rate limiting, client errors and server errors.
Malformed inventory responses, missing identities, pagination exhaustion, unresolved
lineage and unconfirmed writes have separate enum codes. Errors without trustworthy
HTTP evidence use a stage-specific fallback, not an asserted root cause. Raw errors,
response bodies, URLs, record text, identities and filenames never enter evidence.
The [controller contract](topdesk-controller-contract.md:1) lists the exact enums.

## Pagination and native lineage

Full response envelopes retain each page instead of splitting its array into records.
Inventory requests use page size at most 500 and at most 100 pages. A short terminal
page is required by the existing template model; reaching the limit on full pages
is unknown/failed coverage. The [raw-identity guard](../scripts/topdesk-ingest-observability.js:40)
rejects repeated identities before visibility filtering or deduplication, including
duplicates within a page, repeated full pages, reordered/shorter subsets and partial
overlap. Invalid inventory groups admit zero records, even if a later page is empty.
Repetition uses the existing invalid-response reason, distinct from page-bound
exhaustion. Attachment identity tracking is independent per native-linked parent.
Unsupported shapes, repeated identities, missing parents,
HTTP failures and empty extraction fail closed. Empty visited attachment lists are
valid scoped evidence; empty article input does not prove corpus coverage.

This guard is a candidate safety improvement, not a verified endpoint adapter.
Neither a short/empty page nor repeated results independently establishes the
vendor's continuation or exhaustion contract. Preserve the existing request names,
filters and serialization; do not deploy an altered child until the deployed-release
vendor operation confirms pagination semantics and authoritative termination.

The inventory evidence branch precedes record processing under the preserved
execution order. Success output branches are processed before routed error branches
so returned partial write acknowledgements are retained before fail-fast rejection. Start gates themselves are sequential and do not rely on sibling
branch scheduling. Qdrant acknowledgement requires wait-for-completion and a
completed result, not merely transport success or accepted work.

## Validation and residual limits

The [producer suite](../tests/agents/topdesk-ingest-observability.test.cjs:1) executes
emitted code and checks redaction, bounds, hashing, gates, compatibility and settings.
The [controller suite](../tests/agents/test_topdesk_controller.py:1) checks real
SQLite transactions, restart, races, owner/auth separation and version compatibility.
The [native synthetic suite](../tests/agents/topdesk-ingest-native.test.cjs:1) uses a
public n8n 2.25.7 image pinned by digest, read-only filesystem, memory-backed disposable
storage, disabled networking and standard-input fixtures. No host socket, data,
state, jobs or secret mounts are used. Its synthetic services run only on loopback.

Committed metrics are lower bounds, not a remote-operation census. A crash after
start acknowledgement but before execution leaves an unfinished attempt; a crash
after remote completion but before terminal commit leaves success unknown. A
batched native node or interruption can leave earlier remote operations
without returned/committed acknowledgements. Unvisited tasks are unknown. Internal
HTTP-client, SDK, proxy, infrastructure and remote-service retries cannot be measured
by these logical events; they must not be reported as zero network retries. No raw
payload retention, speculative backfill or live replay is introduced.

Native synthetic validation does not establish tenant-specific API pagination,
authentication, media support, infrastructure retry behavior, durability across
remote services, production image packaging or deployment readiness. Corpus totals,
mutation classification and snapshot changes remain unknown. Manual error inventory
regeneration is a separate review step.

Native acceptance: ten scenarios cover full success, later-page rate limiting,
full-page budget exhaustion, ignored offsets, repeated short pages, reordered
subsets, repetition hidden by visibility filters, attachment download failure, mixed attachment
download success/failure, and mixed article upsert success/failure. Returned
partial writes survive the later failures. The successful fixture commits eight
logical starts, eight terminals and four unique writes despite a retried delivery.
Inventory-failure fixtures admit zero sink writes, embedding or extraction calls.
The successful synthetic fixture uses distinct inventory identities followed by
an empty terminal page under its explicit mock contract, never a repeated subset.
Native requests for different parents may interleave; assertions group pages by
parent rather than imposing serial request order. Native execution exposed and
corrected the query-string pagination parameter type.
