# Nightly sync observability upgrade and rollback

This is an operator migration checklist, not authorization to deploy or run
ingest. Public synthetic tests do not establish real-source completeness,
production performance, credential correctness, or permission to process data.

## Prerequisites and ownership

Before activation, obtain approval for a separate native/runtime validation and
then a bounded live validation with authorized data. Retain the current image
digests, workflow exports, effective settings, credential bindings, scheduler
activation state, and consistent database backups under the existing secure
operations policy. Do not put these assets in the public repository or attach
raw execution data to public reports.

Pause dispatch schedules and wait for in-flight child executions and workers to
settle before backing up or replacing components. Never copy a running SQLite
database without a consistent backup procedure that accounts for its journal.
Keep controller jobs and worker checkpoint backups associated with the same
quiescent boundary. Preserve existing file ownership and service-user write
access; do not resolve migration failures with world-writable permissions.

Credentials and effective settings remain operator-owned. Preserve child
workflow IDs, credential IDs, existing workflow settings and execution order,
source selection, collection identity, embedding identity and dimensions,
attachment enablement, source filters and resource budgets. Template generation
does not supply real credentials or authorize replacing operator settings.
Do not import an untouched public template over a configured workflow.

The controller write credential and history read credential must remain
separate. Keep the existing authenticated fixed-target history proxy; never
expose a write token, arbitrary destination, database path or raw journal to the
browser. The history credential does not authorize claims, observations or
finishes. Preserve the existing secret-delivery mechanism without exporting its
contents into workflows, logs, documentation or tests.

## Database and evidence migration

The [controller](../services/openbesluitvorming-nightly/controller.py) owns the
dispatcher ledger. Startup creates its ledger if necessary, adds the nullable
observation reference to older jobs, and invokes the
[TOPdesk journal migration](../services/openbesluitvorming-nightly/topdesk_journal.py).
Journal migration creates session, deduplicated-event and logical-attempt tables
and the attempt-task index. Older aggregates receive missing counter defaults
on read; this does not reconstruct task attempts or historical writes.

The [worker observation layer](../services/openbesluitvorming-ingest/observation.py)
owns session outcomes in the worker checkpoint database. Its additive migration
creates session/outcome/claim tables and adds bounded stage/reason fields to old
outcomes. New evidence uses schema version 2; compatible version 1 evidence
remains readable. A database table migration is not an evidence backfill.

Verify both migrations on disposable copies first: old tables, terminal rows,
running rows, interrupted work, restart, duplicate observations, conflicting
events, owner mismatch and incomplete attempts. Do not manufacture historical
successes, end times or zero measurements. A recovered running job is not proof
that external work stopped at the recovery timestamp.

The [history sanitizer](../services/openbesluitvorming-nightly/history.py) and
[admin adapter](../services/admin-overlay/admin/lib/ingest-history.js) retain only
bounded numeric fields and allowlisted enums. Legacy evidence stays unknown.
TOPdesk acknowledgement totals are not new/updated/deleted totals, and inventory
observations are not writes or corpus totals. Article and attachment coverage
are separate; disabled attachments are outside scope. Stage failures, failed
attempts, retries and unfinished attempts are distinct counters. Evidence
delivery retries must not become processing retries.

For the worker, success/incomplete/completed-with-failures/error describe the
measured session; dispatcher status and checkpoint queues are separate evidence.
Retained missing entries are not confirmed source deletions. Confirmed writes
may survive later failure. A budget-limited scan is not a complete scan, and a
completed session alone is not independent corpus verification.

## Component and workflow order

1. Prepare and validate the updated worker image, then the nightly image derived
   from that exact worker candidate. The nightly
   [image recipe](../services/openbesluitvorming-nightly/Dockerfile) must package
   controller, history and journal modules together. Keep activation paused.
2. Validate the controller against disposable migration copies, then validate
   the history API and updated viewer with the distinct read-only credential.
   Install compatible backend and viewer components before enabling new data
   producers. Missing measurements must render as unknown, not zero.
3. Apply the [TOPdesk helper](../scripts/topdesk-ingest-observability.js) only to
   an approved candidate export, preserving configured bindings and settings.
   Validate the candidate child workflow before importing the generated
   [dispatcher wrappers](../services/openbesluitvorming-nightly/build_workflows.py).
4. Configure the wrapper's child workflow reference and controller credential.
   The sequence is claim, owner-bound start, child execution with the exact day
   and owner, then owner-bound finish. A failed start must not run the child;
   observation delivery failure must fail closed. Keep terminal error branches.
   Do not mix new wrappers with an older controller lacking this contract.
5. Validate pagination, item pairing, partial acknowledgements, extraction and
   embedding failures, conflict/retry behavior and restart in the pinned native
   runtime using synthetic services. Then perform separately approved bounded
   live validation and inspect permissions, queues and actual acknowledgements.
   Activate schedules only after those prerequisites succeed.

See the [controller contract](topdesk-controller-contract.md),
[TOPdesk evidence guide](topdesk-ingest-observability.md),
[worker observation guide](openbesluitvorming-ingest-observation.md), and
[history interpretation guide](ingest-history-insights.md).

## Optional decoder candidate

The decoder is a separate image candidate, not an automatic parser replacement.
Follow the [decoder build and validation instructions](../services/tika-decoder/README.md)
using the explicit baseline and decoder build targets in its
[image recipe](../services/tika-decoder/Dockerfile). Use the existing shared
parser build context; do not change the upload parser or OCR policy implicitly.
Install the pinned [test dependencies](../services/tika-decoder/requirements-test.txt)
in a disposable environment, run its unit tests, then use the
[image validator](../services/tika-decoder/validate_image.py) with both candidate
image names. It sends a synthetic image-only document to isolated containers.

Require a matching policy hash, decoder artifact checksum, inherited launcher
and runtime user, HTTP success plus the OCR marker, and a negative baseline
without that marker but with the expected missing-decoder diagnostic. HTTP 200
alone is insufficient. Review artifact license obligations before distributing
the candidate. Real document quality and workload validation require separate
approval; do not weaken parser limits or authentication to obtain a pass.

## Rollback limits

Pause schedules and settle executions before rollback. Restore compatible
worker/controller/viewer images and child/wrapper exports as a coordinated set,
including the preserved credential bindings and activation state. Old wrappers
must not silently omit evidence while the new viewer reports it as measured.

Additive migrations have no automatic downgrade. An older binary might ignore
new tables but is not thereby proven compatible with newly written rows or
statuses. Test any in-place downgrade on disposable copies; otherwise restore
the matched quiescent database backups. Do not drop observation or journal
tables as an improvised fix.

Restoring a database or workflow does not undo external writes, deletions,
embeddings or child executions. Events acknowledged after the backup may be
lost from history while external effects remain. Reconcile checkpoint and
external state under the approved runbook before any retry. TOPdesk does not
provide a historical new/update/delete ledger or independent corpus snapshot
through these measurements, so exact external rollback cannot be inferred.
Rolling back the decoder restores the earlier decoding limitation; it does not
undo already indexed extraction output.
