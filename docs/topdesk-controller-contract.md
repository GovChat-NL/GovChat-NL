# TOPdesk durable journal contract

## Integration boundary

The [journal](../services/openbesluitvorming-nightly/topdesk_journal.py:1) shares the
existing jobs transaction and owner-bound controller endpoints. The
[producer](../scripts/topdesk-ingest-observability.js:1) uses the same internal start
credential reference; history uses the separate read credential. No credential
contents are read by the template builder. Image packaging must include the journal
module before deployment. The [nightly image recipe](../services/openbesluitvorming-nightly/Dockerfile)
must be reviewed separately; source validation is not image validation.

Claim, start, observe and finish remain owner-bound. Day is the claimed calendar
day; controller clocks supply timestamps. Wrong owners, unstarted/terminal sessions,
late events, extra fields, malformed bodies and conflicts are rejected with generic
errors. Start and matching finish requests are idempotent. A success finish request
is downgraded to error on committed failures and to incomplete on missing coverage
or unfinished logical attempts. Duplicate finish compares the original request,
not its derived status. No TOPdesk recovery or claim-replay mechanism is introduced.

The HTTP envelope remains bounded to 2048 bytes. Evidence is capped at one million
committed events per session; existing identical delivery retries remain accepted
at capacity. Event, attempt and aggregate mutations commit together. Conflicting
terminal outcomes roll back. History does not scan the event journal.

## Compatible event versions

Version 1 retains existing unique inventory, failed-stage and acknowledged-write
outcomes. Failed events may additionally carry an allowlisted reason. Missing
legacy reasons mean stage_failed, an evidence category rather than a root cause.
Existing historical aggregates are read additively without inventing attempt counts.

Version 2 contains exactly version, stage, outcome, event_key, task_key, attempt_key;
failed terminals additionally require reason. The task stage is one of collection,
article_inventory, attachment_inventory, article_write, attachment_write. Outcomes
are started, succeeded or failed. Keys are lowercase SHA-256 hashes; event keys are
canonical hashes of the version namespace, attempt key and outcome. A terminal
requires a committed start with matching task/stage. Only one terminal is permitted.
Repeated delivery is idempotent, including after restart and concurrent requests.

The separate attempt table has one bounded row per committed start. A retry is a
new start for a previously started task in the same session, including retry after
an unfinished attempt. A failed task is a distinct task with at least one failed
attempt, even if a later attempt succeeds. It is not a final failed-document census.

Safe reason enum: stage_failed, transport, rate_limited, http_client, http_server,
invalid_response, missing_identity, pagination_bound, linkage_unknown,
collection_failed, inventory_failed, embedding_failed, download_failed,
extraction_failed, write_failed, write_unconfirmed. Transport is available as a
category but is not inferred from arbitrary error text. Stage fallbacks express
where processing failed, not a claimed underlying cause. New routed stage failure
keys include the attempt identity, so a later retry can record a different reason
without overwriting earlier evidence. Unique write keys remain source-stable.

## Public summary

Evidence is persisted_topdesk_events for started sessions, unknown for legacy
finish without start. Summary schema version is 2 when v2 starts exist, otherwise 1.
Both [history boundaries](../services/openbesluitvorming-nightly/history.py:1) and
[admin allowlists](../services/admin-overlay/admin/lib/ingest-history.js:1) accept
these versions and preserve unknown values. Raw owners, keys, identities, payloads,
URLs, content, filenames and arbitrary persisted fields are never exported.

| Field | Meaning |
|---|---|
| processed | Unique committed article_writes plus attachment_writes |
| article_writes, attachment_writes | Separate deduplicated acknowledged outcomes |
| failures, failure_counts | Unique committed failed-stage evidence, grouped by the nine existing stages |
| reason_counts | Same failed-stage evidence grouped by the fixed safe enum; not additional failures |
| attempts | Committed logical starts, including retries |
| failed_attempts | Committed failed logical terminals |
| retries | Starts beyond the first for a task in the session, never delivery retries |
| failed_tasks | Distinct logical tasks with at least one failed terminal |
| completed_attempts | Committed succeeded logical terminals, not unique writes |
| unfinished_attempts | Starts minus succeeded and failed terminals; never presumed failures |
| new, updated, deleted, snapshot_delta, performance | Always unknown |
| started_at, ended_at | Actual controller clocks; legacy clocks and running end are unknown |
| duration_seconds, task_seconds | Same session wall time, not summed stage duration |
| inventory | Separate article/attachment bounded inventory observations and supplied counts |
| coverage | Articles, attachments, scoped_complete and corpus_complete |
| events | Distinct committed evidence events, not processing attempts |

Attempt fields are unknown for legacy/schema-1 sessions, even if they contain
unique writes or failures. Schema-2 counts measure committed logical evidence only;
mixed old/new producers cannot establish a full invocation census. A started task
with no terminal remains unfinished across restart. No recovery backfill occurs.
Legacy no-start finish retains the historical requested status with unknown clocks,
metrics and coverage. A legacy success is not measured success.

Complete article scope requires one complete article inventory and matching unique
writes. Complete attachment scope additionally requires complete inventory evidence
for each visited article and matching unique attachment writes. Disabled attachments
are excluded scope, not complete attachment/corpus coverage. Running/error/incomplete
coverage is unknown except explicitly disabled scope. Scoped complete is true only
at measured successful finish; corpus fields always remain unknown.

## Acceptance evidence and limitations

The [controller tests](../tests/agents/test_topdesk_controller.py:1) cover durable
restart, transaction rollback, races, terminal conflicts, overflow, auth/owner binding,
legacy migration and separate unique-outcome/attempt counters. The
[producer tests](../tests/agents/topdesk-ingest-observability.test.cjs:1) cover actual
emitted code, safe enums, lineage fixtures, template compatibility and both allowlists.
The [native suite](../tests/agents/topdesk-ingest-native.test.cjs:1) exercises a pinned
public runtime with disposable synthetic services; its scope and residual limits
are described in the [reliability contract](topdesk-ingest-observability.md:1).

No event transaction is atomic with remote source, embedding, extraction or Qdrant
operations. Successful unique counts can undercount remote work after interruption
or unreturned batch results. Processing-node automatic retries are disabled, but
internal client/infrastructure retries remain unobservable; logical retry counts
must not be relabelled as total network retries. Production packaging, credentials,
tenant compatibility, deployment and manual inventory remain separate reviews.
