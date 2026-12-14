# Central document library — independent validation

Scope: the central document library, scheduled n8n ingestion and mandatory
version-bound LLM summaries. Final and historical results are distinguished below.
No production deployment, installation workflow import or modification of
pre-existing running containers was performed.

The independent review used base 55e58d1b0ccc3d6d1e626028fcf799e0934440cd.
Post-rebase validation is recorded separately; these historical counts must not
be interpreted as tests of a different revision.

## Full-document read extension — 2026-12-02

Worktree: **GovChat-NL-document-library**, branch **feat/central-document-library**,
published HEAD **7663fea216091832d12a0bdbb1606d444054b23c**. Initial status was clean.
All extension edits remain uncommitted; original index and HEAD are unchanged.
No other worktree was edited, no commit/push/deployment was performed, and the
parent owns the PR update. Read-only PR checks at 20:06 UTC showed all four checks
successful for that published HEAD, **not** for this uncommitted extension.

### Contract and tradeoffs

- [Backend full read](../services/document-library/document_library/retrieval.py:107)
  returns every ordered stored non-overlapping passage joined with **no separator**,
  preserving multiline Unicode text losslessly. Exact current publication and
  deletion/stale-version checks run before and after reconstruction. It never
  opens original binaries. No storage migration or reingestion is required.
- Flat **read_full** requires exact document_id and version_id only. Unknown,
  duplicate and action-inappropriate request fields are rejected at backend,
  gateway and n8n preparation. Existing semantic search and partial read remain.
- **completeness:true**, document/version, total_chars/total_passages, text and
  contiguous passage ID ranges are returned without a next cursor. Offsets/counts
  are Unicode code points, not JavaScript UTF-16 code units. The
  [shared gateway/embedded formatter validator](../services/admin-overlay/admin/lib/document-library.js:98)
  validates exact keys, version, completeness, length, ordinal IDs/count/ranges and
  budget before a successful full result. Gateway policy is rechecked after I/O.
- Environment **DOCUMENT_LIBRARY_FULL_READ_MAX_CHARS** defaults to **200000**,
  with safe ceiling **400000**, wired identically to backend and gateway. Dedicated
  raw full-result JSON budget is **4 MiB** at backend/gateway/n8n formatter; other
  gateway/formatter actions retain **1 MiB**. The ceiling accommodates worst-case
  six-byte JSON escapes plus up to 2000 ranges without duplicating text.
- Larger documents return **FULL_DOCUMENT_TOO_LARGE**, HTTP 413, safe numeric
  size/limit and no partial text. Partial reads remain available, but must be
  described as **not fully loaded**. Agent prompts and manuals require catalog
  identification then full read for whole named-document analysis, never the short
  ingestion synopsis or top-k search as a substitute.
- Completeness covers authoritative **stored extracted text**, not OCR/parser
  accuracy, original-page/image/table/attachment coverage or tamper-proof storage.
  The existing 2 MiB default/4 MiB hard extraction limit is unchanged. Model context
  plus history size is unknown: a successful bounded full read is **not a context-fit
  guarantee**. Real-provider/model-quality and production acceptance remain open.

### Complete public CI-equivalent run

The existing isolated toolchain recipe was reused under a task-owned image tag:
**Python 3.12.16, Node 22.23.5, Docker CLI 27 / Compose 2.33.0**. Only the public
runner's sanitized snapshot was seeded into a new disposable Linux volume; outer
text was LF-normalized and tracked executable modes restored. No original Git
metadata was mounted. A disposable index/tree supplies tracked discovery and the
public override fixture **without a commit**. The existing shared daemon-visible
temporary bind was retained; runner isolation and proxy tests were not weakened.

Final literal [public entrypoint](../scripts/run_regressions.py:1):

```sh
docker run --rm --pull never \
  --mount type=volume,source=dl-full-ci-fc195838a2a8,target=/var/lib/docker/volumes/dl-full-ci-fc195838a2a8/_data \
  --name dl-full-ci-fc195838a2a8-public-final \
  --mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock \
  --mount type=bind,source=/tmp,target=/tmp \
  --env TMPDIR=/var/lib/docker/volumes/dl-full-ci-fc195838a2a8/_data/tmp \
  --workdir /var/lib/docker/volumes/dl-full-ci-fc195838a2a8/_data/source \
  govchat-dl-full-ci-toolchain:temporary python3 scripts/run_regressions.py
```

**Exit 0**, with all groups executed:

| Public group | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Python nightly history | 28 | 0 | 0 |
| Python library backend, including seven new full-read tests | 97 | 0 | 0 |
| LibreChat public source | 332 | 0 | 4 |
| Bridge contracts | 5 | 0 | 0 |
| Admin/manual/utility/versimpelaar | 241 | 0 | 8 |
| Library Admin/UI/invocation/retrieval/ingestion | 66 | 0 | 0 |
| Native LibreChat manual | 15 | 0 | 0 |
| Actual n8n versimpelaar | 5 | 0 | 0 |
| Actual n8n tool/native binding | 27 | 0 | 0 |
| Root Python/configuration/docs, including all 13 proxy contracts | 105 | 0 | 0 |
| **Total** | **921** | **0** | **12** |

**933 reported tests: 703 Node, 230 Python**, not deduplicated coverage across
invocations. The 12 existing optional skips are not passes; no library feature
test skipped. Translation fixtures/image loader, the existing 13-check document
smoke and six image-edit scenarios also exited 0, separately from the test total.

The first public attempt exited 1 after **97/97 backend** and source **331 passed,
1 failed, 4 skipped**. The bootstrap generator fixture omitted the newly shared
gateway validator dependency. It now copies the actual library module alongside
its existing shared core; all original assertions remain. The focused bootstrap
rerun passed **4/4**, and the complete entrypoint rerun above passed. This is a
fixture dependency correction, not suppression of a generator failure.

Host evidence: initial backend discovery ran 96 tests with five new fixture-key
errors and one Windows-only skip; the fixture key was corrected. The later new
safe-ceiling test initially failed because its synthetic worker retained the old
extraction configuration; only that fixture configuration was corrected. Final
focused host full-read **7/7**, gateway/n8n integration **22/22**, and manual-content
security **11/11** passed with no skips. Host results are not substituted for the
CI-equivalent Linux run.

### Actual isolated n8n full-read runtime

[Runtime harness](../tests/document-library-runtime/run.py:1) returned **exit 0**
in project **dl-validation-68e0029704**, using real Tika PDF extraction, Qdrant,
current backend/gateway, pinned n8n 2.25.7 and matching external runners. Local
deterministic models were used; there were **no real providers**.

- A real catalog/read_full tool sequence summarized **budget 7 / review 11 /
  target 13** from beginning/middle/end in **three distinct passage IDs**. Those
  facts were absent from the short ingestion synopsis. Complete text was compared
  exactly against reconstruction from **all** existing partial reads.
- With a test-only 8000-character backend/gateway bound, the longer replacement
  produced an actual n8n **FULL_DOCUMENT_TOO_LARGE** response with size/limit and
  no partial text; the deterministic model explicitly reported not fully loaded.
- Existing partial/search chains, failed-summary replacement retention, disabled
  retrieval with continuing scheduled ingestion, stale/deleted full-read denial,
  tombstones, vector/original/passage/obsolete-summary cleanup and actual
  overload/abort/recovery all passed.
- Runtime counts: **3 summaries, 5 embeddings, 19 chats, 14 retrieval gateway
  requests, 3 starts, 5 polls, 3 partial/search chains, 1 full summary and 1 full
  refusal**. Scheduled trigger/Wait/outcome executions **1, 9, 14** succeeded.
- Peak backend **63,139,840 / 536,870,912 bytes**; gateway **144,801,792 /
  402,653,184 bytes**. All six containers had bounded resources/read-only roots,
  no OOM, no published ports and only the internal project network. n8n/runners
  had no backend credential environment. All owned runtime resources were removed
  and every pre-existing container ID remained running.

### Reviewed manual generation and artifacts

The [source review](document-library-error-review.md) preceded the prescribed
inventory update, manual build, read-only build check and inventory check. All
returned exit 0: **788 articles, 1038 source references, 278 artifacts**; both
generated manual defaults are identical. The pinned upstream snapshot is retained;
no fresh upstream verification is claimed. Scoped retrieval export regeneration
and final whitespace checks passed. Only the library tool and two connected agent
prompt nodes changed in the orchestrator; unrelated nodes stayed byte-equivalent.

Logs/outer command JSON/exit records are retained outside Git in temporary
artifact directory **dl-full-ci-hs1o3p69**. Initial/final public records are
`public.log` / `public-final.log`, with matching command JSON and exit files;
the runtime log is retained as `dl-full-runtime.log` in the host temporary directory.
The seven-test source is explicitly allowed into the public snapshot before the
parent's first commit; arbitrary untracked files remain excluded. The only changes
after the final full-run snapshot were operator/backend documentation clarifications
and this validation report, followed by read-only content/inventory/whitespace gates.

## PR #100 public CI gate review and complete regression — 2026-12-02

This continuation reviewed **a999039** on dev **c086e3c** and changed only this
document-library worktree. The original HEAD and index were left unchanged;
no commit, push, deployment or real document-library Docker runtime was performed.
The source-by-source decisions, Dutch recovery guidance, internal diagnostic
classification and conservative allowlist reachability are recorded in
[document-library-error-review.md](document-library-error-review.md).

The review fixed missing literal `LibraryError`/projection-allowlist coverage,
added the capability-gated central-library error category, and corrected shared
tool/configuration and service-authentication explanations. Both generated manual
defaults are byte-identical. **786 articles, 1,033 source references and 278
artifacts** pass the source fingerprint/coverage gate. The pinned upstream snapshot
is retained; no fresh upstream-source verification is claimed.

### Exact generation and validation commands

From the original document-library repository root, after explicit review:

```sh
python scripts/manual-error-inventory.py --update
python scripts/build-manual-content.py
python scripts/build-manual-content.py --check
python scripts/manual-error-inventory.py
node scripts/document-library-ingestion-workflow.js
git diff --check
```

All returned exit 0. The final inventory update/build was repeated after the
service-authentication explanation review; both read-only gates still passed.
The targeted ingestion export command canonicalizes embedded function text only,
not unrelated workflows or installed definitions.

The full public CLI was executed in a disposable Linux toolchain with **Python
3.12.16 / Node 22.23.5**, Docker CLI 27.5.1 and Compose 2.33.0. The host Python
3.14/Node 24 and WSL Node 18 were not used as CI-equivalent test toolchains.
The toolchain was built in an external temporary context from Python 3.12 slim,
Node 22 bookworm slim and the installed Docker 27 CLI image, installing only Git
and the Node system library. Public test images/dependencies are those selected
and built by the unchanged full-suite machinery.

Only the runner's sanitized public snapshot was seeded into the disposable Linux
volume. Outer text files were normalized to LF and tracked executable modes
restored to match a Linux checkout. No original Git metadata was mounted: a
disposable index/tree supplies tracked-file discovery and the public override
fixture, without creating a commit. The shared daemon-visible temporary bind is
needed because the runner deliberately drops inherited TMPDIR for child commands.
It is an outer harness constraint, not a change to runner isolation or proxy tests.

Exact final outer command (Linux shell form):

```sh
docker run --rm --pull never \
  --mount type=volume,source=dl-ci-review-65ccc21b6c34,target=/var/lib/docker/volumes/dl-ci-review-65ccc21b6c34/_data \
  --name dl-ci-review-65ccc21b6c34-complete \
  --mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock \
  --mount type=bind,source=/tmp,target=/tmp \
  --env TMPDIR=/var/lib/docker/volumes/dl-ci-review-65ccc21b6c34/_data/tmp \
  --workdir /var/lib/docker/volumes/dl-ci-review-65ccc21b6c34/_data/source-complete \
  govchat-dl-ci-review-toolchain:temporary python3 scripts/run_regressions.py
```

**Complete public CLI: exit 0.** The full run includes all existing public groups
plus the newly selected synthetic library suites, without suppressing failures:

| Full public group | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Python nightly history | 28 | 0 | 0 |
| Python library backend | 90 | 0 | 0 |
| LibreChat public source group | 332 | 0 | 4 |
| Public bridge contracts | 5 | 0 | 0 |
| Admin/manual/utility/versimpelaar group | 241 | 0 | 8 |
| Library Admin/UI/invocation/retrieval/ingestion | 62 | 0 | 0 |
| LibreChat native manual group | 15 | 0 | 0 |
| Actual n8n versimpelaar contracts | 5 | 0 | 0 |
| Actual n8n tool/native binding contracts | 27 | 0 | 0 |
| Root Python discovery, including all 13 proxy contracts and library configuration/docs | 105 | 0 | 0 |
| **Reported test total** | **910** | **0** | **12** |

The total is **922 reported tests** (699 Node, 223 Python), not deduplicated
coverage across historical invocations. Translation fixtures and installed image
loader both exited 0 separately; the existing document smoke reported 13 successful
checks and image-edit smoke six successful routing scenarios. These script checks
are not added to the reported unit-test total. The 12 skips remain explicit optional
source/runtime fixtures; they are not passes. Some n8n cases skipped in the Admin
dependency group are replayed in the proper n8n group, but those original skips
are still counted. No library feature test skipped.

Additional focused commands in the same final Linux toolchain:

```sh
python3 -m unittest discover -s tests -p test_manual_content_security.py -v
python3 -m unittest discover -s tests -p test_regression_runner.py -v
```

Results: **11/11 and 22/22 passed**, exit 0, no skips. These are additional
invocations, not extra coverage added to the full-run total.

### Failed-before results retained, not masked

- Initial host content checks: 11 run with two Windows default-encoding errors;
  the UTF-8 host rerun passed 11/11. Host runner tests also exposed Windows path,
  permission and symlink limitations plus the initial three-build test-contract
  mismatch; Linux final checks pass without weakening those contracts.
- First sanitized-source full-suite entrypoint attempt: exit 1, source group
  **318 passed / 12 failed / 4 skipped** across 334 reported tests. Windows CRLF
  outer source bytes caused Linux fixture/generator/Compose mismatches. This was
  not a CI-equivalent checkout; the disposable source alone was corrected to LF.
- LF full-suite entrypoint rerun: exit 1, library group **42 passed / 2 failed**.
  The ingestion export embedded CRLF function text while the Linux generator
  emitted LF; the retrieval suite also required an absolute checkout-local Express
  path. Both were corrected, with a new ingestion LF/CRLF regression and normal
  Admin dependency resolution. Final library group is **62/62**.
- First literal CLI run after those fixes: exit 1, root Python discovery **92
  tests, two documentation-link subtest failures and one proxy setUpClass error**.
  Missing public deployment/validation docs were added to the snapshot allowlist.
  The proxy failure was the nested harness's non-shared `/tmp` file mount, fixed
  only by the final outer shared temporary bind. Proxy tests and renderer were
  neither skipped nor changed; all 13 proxy contracts passed in the final CLI run.
- Historical baseline renderer/export and broad-fixture failures below remain
  historical evidence. No renderer failure occurred in the final matching-LF
  public run; no unrelated OBV export, renderer, baseline assertion or live-Qdrant
  opt-in was modified to manufacture a pass.

Exact per-group commands, complete stdout/stderr, outer command JSON and exit
files are preserved outside Git in temporary artifact directory
**dl-ci-review-_lx25ivy**. The final artifacts are named
`full-public-complete.log`, `full-public-complete.commands.txt`,
`full-public-complete.command.json`, `full-public-complete.exit` and
`focused-python-complete.log`; earlier failed-run logs are retained separately.
Only the owned temporary toolchain/volume are removed after validation. Parent
maintainer still owns commit, push and the next GitHub CI run; this local result is
not a deployment or production acceptance claim.

## Historical final focused validation — 2026-12-02

After rebasing onto dev **c086e3c**, the retrieval workflow generator was fixed to
normalize embedded function source to LF. A new regression evaluates the generator
from both LF and CRLF source and requires identical exported Code nodes. This fixes
the feature export comparison failure described in the historical run below; it
does not change the retrieval contract or any unrelated OBV/native fixture.

The complete focused Linux command returned **exit 0**, including all setup and
cleanup, with no failed or skipped tests:

| Final focused suite | Passed |
| --- | ---: |
| Backend | 90 |
| Admin/UI/retrieval/ingestion, including LF/CRLF regression | 60 |
| Invocation guard | 1 |
| Pinned native n8n binding and OBV parameter compatibility | 25 |
| MCP runner sandbox / native expressions | 6 / 4 |
| Compose/config/docs / related configuration | 19 / 22 |

Command: [focused Linux driver](../tests/document-library-runtime/run-linux-suites.py:1),
with the `--focused` option. Exact commands and logs are outside Git in temporary
artifact directory **dl-final-76df992ea488-results**. The post-rebase full-runtime
success below remains the end-to-end evidence; the final change only canonicalizes
generated source line endings and adds its regression. Broad baseline failures
and production acceptance gates remain explicitly open.

## Historical post-rebase validation — 2026-12-02

Validated feature **aa7166258f6a2fbabc1ce54783cb56d0472103fe** on fetched dev base
**c086e3c94d894db475a3d8cce5071f75ac545608**. Only this feature worktree was used;
no deployment, commit, push or replacement of the latest-dev generated workflow
was performed. Both ingest-history and library imports/route registrations survive
in [the Admin server](../services/admin-overlay/admin/server.js:21). The OBV search
export, input helper and history module have no feature delta from dev; the
orchestrator's complete OBV tool node is identical to dev, retaining nightly-dataset
parameters and exact-document-reference integration.

Counts below are per invocation, not deduplicated coverage. The checked-in
[focused command: python -B tests/document-library-runtime/run-linux-suites.py --focused](../tests/document-library-runtime/run-linux-suites.py:1)
returned **exit 1**, not green; every setup/cleanup and every other focused suite
returned exit 0, with no skips. Supplemental invocations reused its offline,
read-only Linux container constraints and existing images, with exact commands/logs
outside Git (artifact directory tokens listed below).

| Post-rebase check | Exit | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Python 3.14.4 library backend | 0 | 90 | 0 | 0 |
| Five feature files | 1 | 58 | 1 | 0 |
| Invocation guard / installed native library guard, separate invocations | 0 / 0 | 1 / 1 | 0 / 0 | 0 / 0 |
| Pinned n8n 2.25.7 native binding, including updated OBV parameters | 0 | 25 | 0 | 0 |
| MCP runner sandbox / native expressions, separate invocations | 0 / 0 | 6 / 4 | 0 / 0 | 0 / 0 |
| Compose/config/docs / related Linux Git configuration, separate invocations | 0 / 0 | 19 / 22 | 0 / 0 | 0 / 0 |
| Latest-dev bootstrap/OBV/history, eleven Node files | 1 | 83 | 1 | 3 |
| OBV nightly / statistics / ingest / refresh, separate Python invocations | 0 / 0 / 0 / 0 | 28 / 49 / 59 / 18 | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| Regression-runner Python tests | 0 | 21 | 0 | 0 |
| Broad current selection | 1 | 394 | 20 | 11 |
| Same broad selection on actual c086e3c dev archive | 1 | 394 | 20 | 11 |

Structural workflow validation returned exit 0: **27 exports, 27 unique IDs**.
The [bootstrap generator fixture](../tests/agents/pr13-bootstrap-integration.test.js:63)
passed two-run idempotence across every discovered export without writing this
checkout. [Manual command: python -B scripts/build-manual-content.py --check](../scripts/build-manual-content.py:203)
returned exit 0: **13 chapters, 65 topics, 742 catalog articles**. Python suites used
unittest discovery with the corresponding nightly/statistics/ingest/refresh filename
patterns; the regression-runner selection used discovery under the tests directory.

Remaining reproducibility blockers are not relabeled passes:

- The [library export comparison](../tests/orchestrator/document-library-integration.test.cjs:63)
  fails on embedded function CRLF/LF differences. An actual pre-rebase feature
  **5e48e19** archive rerun reproduced it: **exit 1, 16 passed, 1 failed, 0 skipped**.
- The [public-links renderer comparison](../tests/agents/openbesluitvorming-public-links.test.js:79)
  is the latest-dev selection's sole failure. Actual **c086e3c** baseline archive
  runs with LF and CRLF outer export lines each returned **exit 1, 9 passed,
  1 failed, 0 skipped**. This is pre-existing renderer/export drift, not evidence
  to replace latest-dev OBV code with an older generated base. The three related
  skips were two optional live-Qdrant checks and optional Compose rendering.
- The broad current run retains **20 failures and 11 skips**, including the
  historical image-generation, native LibreChat/bridge fixture/dependency failures
  and wrong-general-image MCP check. The proper-image MCP rerun passed 4/4, but
  does not erase that broad failure. The actual **c086e3c** archive rerun returned
  **exit 1, 394 passed, 20 failed, 11 skipped**, with the **same 20 failing test
  names**, establishing these as pre-existing in this image/fixture environment.
  Historical results below remain unchanged. No genuine rebase regression was
  identified, so no application/generator/test fix was made.

[Full command: python -B tests/document-library-runtime/run.py](../tests/document-library-runtime/run.py:1)
returned **exit 0** in disposable project **dl-validation-d5bb65ba4b**. Real Tika
PDF parsing, Qdrant, current backend/gateway, n8n 2.25.7 and matching external
runners passed all nine runtime assertions together. Scheduled execution IDs
**1, 6, 11** were successful trigger-mode executions; counts were **3 starts,
5 polls, 3 retrieval chains, 13 chat calls, 5 embeddings, 3 summaries, 10 retrieval
gateway requests** (plus the later recovery request). Failed-summary replacement
retained the old publication; policy disabling did not stop scheduled ingestion;
new exact-version reads, stale/revoked denial, tombstones, zero vectors and durable
original/passage/obsolete-summary cleanup passed. The actual overload/abort/recovery
probe passed. Backend peak was **60,948,480 / 536,870,912 bytes**; gateway peak was
**142,774,272 / 402,653,184 bytes**. All six containers had read-only roots, bounded
CPU/memory/PIDs, no OOM, no published ports and only the internal project network;
n8n/runners had no backend credential environment. Cleanup removed all owned
containers/volumes/networks and verified every pre-existing container ID still
running. Embedding/chat/summary models were **synthetic, not a real provider**;
production/model-quality and other acceptance gates below remain open.

Offline artifact directory tokens: **dl-final-0d4c6a2d8b3a-results** (focused),
**dl-final-378e050ed083-results** (supplemental/current broad and initial baseline
setup failures), **dl-final-0317ebcb648c-results** (OBV baseline), and
**dl-final-46fbb4202198-results** (archive baseline retry). Initial archive tests
stopped before execution with Docker exit 125 because an empty dependency mount
point was absent; the retry creates it only in disposable archives. A preliminary
diagnostic launcher also stopped before tests on a missing import; it created no
Docker resources. Neither setup failure counts as baseline test evidence.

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
