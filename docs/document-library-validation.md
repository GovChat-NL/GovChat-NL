# Central document library — independent validation

Scope: the central document library, scheduled n8n ingestion and mandatory
version-bound LLM summaries. The results below record validation performed before
the final integration onto the latest dev. No production deployment, installation
workflow import or modification of pre-existing running containers was performed.

The independent review used base 55e58d1b0ccc3d6d1e626028fcf799e0934440cd.
Post-rebase validation is recorded separately; these historical counts must not
be interpreted as tests of a different revision.

## Reviewed fixes

- Successful lease-fenced cleanup removes obsolete passage and summary fields,
  originals and vectors; current summaries remain mandatory. A stale cleanup
  completion cannot remove a newer owner's passages. Tombstones and noncontent
  version metadata remain durable. SQLite free pages/WAL, backups and provider or
  caller copies are **not** forensically erased.
- Backend and library gateway each reserve against a **64 MiB aggregate raw-body
  budget before buffering**, independently of the 50 MiB per-file ceiling. The
  reservation remains held through dispatch/upstream completion and is released
  after errors, truncation, abort or completion. This bounds body buffers, not
  total process RSS or distributed capacity.
- Library-feature changes through the legacy policy writer require session-bound
  CSRF, same Origin, JSON/identity encoding and a 16 KiB body before persistence.
  Its existing global parser runs first. Unrelated/unchanged-feature saves retain
  their contract; prefer the dedicated pre-body-protected policy endpoint.
- Actual n8n-selected library tools receive an idempotent outer invocation guard,
  preserving SDK schema/prototype and the n8n logging proxy. Current policy is
  checked before invocation; the gateway independently enforces it.

Entry points: [backend boundary](../services/document-library/document_library/api.py:150),
[cleanup](../services/document-library/document_library/storage.py:236),
[gateway admission/policy](../services/admin-overlay/admin/lib/document-library-routes.js:15),
[transport](../services/admin-overlay/admin/lib/document-library.js), and
[tool binding policy](../scripts/n8n-orchestrator-tool-policy.js).

Before fixes, five backend regressions failed/errored and three Node regressions
failed. These reproduced retained summaries, stale-lease passage deletion,
missing aggregate rejection, legacy policy bypass and missing invocation guarding.

## Exact Linux results

Counts are per invocation, **not a deduplicated coverage total**.
The focused Linux suite was independently rerun after operator/backend documentation
updates with no nonzero suite/setup/cleanup results and no test skips.

| Check | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Expanded backend, independently repeated on Python 3.14.4 | 90 | 0 | 0 |
| Five-file Admin/routes/server/UI/retrieval/ingestion integration | 59 | 0 | 0 |
| Additional invocation-guard regression | 1 | 0 | 0 |
| Installed n8n SDK/logging-proxy/production-binding library guard | 1 | 0 | 0 |
| Pinned n8n 2.25.7 manual/utility/image/OBV/TOPdesk/Code compatibility | 24 | 0 | 0 |
| MCP external-runner sandbox | 6 | 0 | 0 |
| Native MCP expressions, correct pinned image | 4 | 0 | 0 |
| Compose/config/docs with synthetic environment | 19 | 0 | 0 |
| Related configuration, Linux Git/Compose helper | 22 | 0 | 0 |
| Expanded broad Admin/manual/orchestrator/workflow selection | 389 | 20 | 11 |

The installed SDK/logging-proxy/binding guard also passed in its prior targeted
ten-test invocation. Generated manual consistency passed: 13 chapters, 65 topics,
741 catalog articles. Structural validation passed all 27 workflow exports.

The broad suite is **not green**. Its 20 failures comprised:

- One unchanged image-workflow generation CRLF/LF mismatch in
  [image workflow tests](../tests/image-edit-workflow.test.js:153).
- Two native LibreChat fixture/dependency failures: a fixture writing logs into
  read-only source and a linked API package unavailable in the dependency copy,
  in [native context](../tests/manual/native-context.test.js:4) and
  [native runtime lifecycle](../tests/manual/native-runtime-lifecycle.test.js:7).
- Sixteen native bridge fixture failures in
  [bridge runtime](../tests/topdesk-bridge-runtime.test.cjs:15) and
  [company graph](../tests/topdesk-company-graph.test.cjs:143).
- One MCP expression file initially run in the wrong general image. Its separate
  proper-image rerun passed 4/4; the original failure is not relabeled a pass.

Eleven broad checks skipped live Qdrant/Tika, optional Compose rendering, or
unpatched/source-dependent native components. No live endpoints were used to
satisfy these skips. Broad native fixture acceptance remains open.

## Disposable full runtime

**Final full-runtime driver passed**, completed on 2026-12-02 in disposable
project **dl-validation-b6900d16cd**. All nine assertions below passed together
against the latest feature implementation. The combined scheduled-ingestion,
external-runner and real-backend/parser/vector retrieval gate is closed for this
synthetic isolated topology; overall production/PR acceptance is not closed.

Exact runtime results:

- Three scheduled workflow executions, IDs 1, 6 and 11, all successful with mode
  trigger; backend terminal outcomes were published, failed summary, published.
  Coordination made three start calls and five version/attempt-bound status polls.
- Three actual agent catalog/search/read chains and one disabled-tool agent run;
  thirteen synthetic agent-model chat calls, five embedding calls and three
  summary calls (two valid summaries, one deliberately failed provider response).
- Ten gateway tool requests during the retrieval phase: nine agent invocations
  and one explicit policy-denied request. The post-overload recovery catalog adds
  one more request. No synthetic-model assertion errors occurred.
- New/old content, exact document/version/passage identities and summaries matched;
  failed replacement retained the old publication; retry published while retrieval
  was disabled; stale/revoked reads failed and unchanged watched bytes stayed tombstoned.
- Actual Qdrant count reached zero. Live SQLite passages and obsolete summary
  fields and original blobs were removed; both version-hash tombstones remained.
  Saved scheduled execution data contained no source text, provider bodies or credentials.
- Backend peak cgroup memory: **59,518,976 bytes** under **536,870,912 bytes**.
  Gateway peak: **144,396,288 bytes** under **402,653,184 bytes**. Both probes support
  cgroup v1/v2 and verify the measured cgroup's limit matches its container budget.
  All six containers had configured CPU/memory/PID limits, read-only roots, no
  published ports, only the project internal network and no OOM flag.
- The final driver asserted no backend credential environment variables in n8n
  or runners, internal-network status, then removed every owned container, volume
  and network. All pre-existing container IDs were still running afterwards.

Earlier harness attempts failed on local log rotation settings, read-only Qdrant
snapshot/n8n asset-cache paths, a disabled-scenario model fixture mismatch and an
initial cgroup-v2-only telemetry assumption. They are not counted as successes.
Their synthetic logs remain outside the checkout. The final full driver reran
with the corrected fixtures/instrumentation and no application design reversal.

The [full-runtime driver](../tests/document-library-runtime/run.py:1) creates a
random Compose project with one internal-only network, **no published ports**,
fresh named volumes and no inherited application environment. Source is mounted
read-only; any private environment file is masked. Generated credentials,
database, synthetic PDFs and model responses exist only in disposable storage.
All service roots are read-only with dropped capabilities, no-new-privileges,
one CPU, bounded memory/swap/PIDs and bounded temporary filesystems. A transient
initializer receives only ownership capabilities for the fresh volumes.

Components: Python 3.14.4 running the latest backend modules, Apache Tika
3.2.3.0-full parsing generated PDFs, Qdrant 1.16.2, production gateway route/client
code with synthetic authentication fixtures, n8n 2.25.7 and a separate matching
external task-runner container using the checked-in runner configuration and
production binding overlay. The model server supplies deterministic synthetic
OpenAI-compatible embeddings and chat responses; **no paid provider or real
secret is used**. This is protocol/integration validation, not model-quality
acceptance. The test n8n uses a fresh SQLite database, not production PostgreSQL
or queue-mode topology.

The one-minute scheduled ingestion export and retrieval export are imported from
the checked-in files, not reimplemented by the test. Only the smoke agent/webhook,
model credential and synthetic policy are generated. The controller checks:

1. A stable watched PDF queues without UI and cannot publish before n8n starts.
2. Actual scheduled ingestion, external runner, real parsing/indexing and mandatory
   summary publication, followed by actual agent catalog → search → exact-version
   read with matching content, summary, document/version/passage identifiers.
3. A real HTTP summary-provider failure retains the earlier active version.
4. Scheduled retry publishes the replacement while retrieval is disabled; the
   actual agent hides the disabled tool and the gateway denies direct invocation.
5. Reenabled agent retrieves the new content/summary/version; stale reads fail.
6. Deletion revokes immediately, unchanged watched bytes cannot resurrect, real
   vector cleanup completes, and originals/passages/obsolete summaries disappear
   from live durable state while both hash tombstones remain.
7. Actual n8n SQLite executions originate from the schedule and traverse Wait/status;
   saved ingestion outcomes contain no source content, provider bodies or credentials.
8. Real backend/gateway overload at the 50 MiB declared limit: one partially buffered
   32 MiB upload, second-body prebuffer rejection, abort release and API recovery.
   This is a targeted overload probe, not exhaustive maximum-concurrency stress.
9. Container limits/no ports/internal network/no OOM, no backend credentials in
   n8n/runner environments, and removal of every owned container/volume/network.

## Reproduction and artifact hygiene

Run from the feature worktree using an explicit local Docker context with the
required images already available:

- [Full runtime: python -B tests/document-library-runtime/run.py](../tests/document-library-runtime/run.py:1)
- [Focused Linux suites: python -B tests/document-library-runtime/run-linux-suites.py --focused](../tests/document-library-runtime/run-linux-suites.py:1)
- [Broad Linux suites: python -B tests/document-library-runtime/run-linux-suites.py](../tests/document-library-runtime/run-linux-suites.py:1)

The Linux runner writes exact commands, image digests, suite selections and logs
into a uniquely named directory in the host temporary directory, **outside Git**.
The broad invocation intentionally retains/report failures rather than masking
fixture problems. Temporary Docker resources are removed even on failure.
Do not attach raw content-bearing execution databases to a PR.

Unstaged-file inspection found no temporary logs/databases/credentials/documents
or private-key/provider-secret pattern matches. Synthetic documents are generated
in test volumes; only their generator code belongs in Git. Whitespace checks
passed with ordinary line-ending warnings. Secret-pattern checks are a heuristic,
not proof that an arbitrary secret cannot be present.

## Gates not closed by this review

- Production shared-Tika isolation, outbound/embedded-resource restrictions,
  cancellation behavior and capacity must be established before intake. Disposable
  network isolation and budgets do not configure or attest the existing shared parser.
- Installation SSO session/user revocation and browser visual/accessibility
  acceptance are not covered by the synthetic gateway authentication/DOM fixtures.
- Approve the real provider's handling of source excerpts, actual model aliases,
  dimensions and credentials; synthetic protocol compatibility is not that approval.
- Rehearse whole-volume backup/restore with deletion reconciliation and retention
  of WAL, snapshots, backups and provider copies. Monitor queue age, scheduled
  workflow availability and summary failures; backend liveness is insufficient.
- Resolve or reproduce the broad native fixture/dependency/line-ending failures
  in their proper environments. Final PR acceptance is not fully closed.

See the [workflow integration guide](document-library-workflow-integration.md)
for the deployed contracts and [operator guide](document-library.md) for rollout.
