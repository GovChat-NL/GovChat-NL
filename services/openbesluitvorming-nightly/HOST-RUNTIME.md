# OBV host admission and dispatch failure accounting

Proposed PR title: **OBV: fail-closed host admission and dispatch failure accounting**

## Cause, scope and production impact

The supplied independent diagnosis establishes broker restart disarm and a
subsequent host admission rejection before claim creation. This source patch
**does not fix that restart cause or restore nightly production ingestion**.
Earlier transport failure details and individual missed-night outcomes are not
reconstructed here. Inventory progress is not evidence of document updates or
corpus completion.

The adapter is optional, no-authorization hardening on the existing global gate,
not an OBV-only authorization interface. That global gate also affects TOPdesk.
A root observer/client credential is not a scoped grant. Broker restart disarm
remains unchanged. Production recovery remains technically and permission
blocked: no safe scoped authorization contract exists, and this patch does not
build one. Historical identity/mount/environment mismatches are not relaxed.

**Production impact: none.** No production deployment, installer invocation,
activation, runtime mutation, reset, reclaim, replay, rebuild, broad boot,
auth/SSO/egress change or resource-budget bypass is performed. TOPdesk is separate.
The scoped changes are submitted for independent PR review; publication of the
source patch does not authorize installation or production activation.

## Fail-closed installation; current integration blocked

[The image](Dockerfile) only packages [the adapter](host_runtime.py).
The standalone entrypoint is unchanged. Installation remains an explicit,
separately reviewed host bootstrap step, not automatic production integration.

[Pre-install validation](host_runtime.py:68) checks the actual executable
argument shape before changing any handler, ledger, worker or main wrapper,
and before any gate/capacity call or claim. Both admission and bounded-work hooks
must be explicit keyword-capable parameters and the complete intended call must
bind. All exposed Python forwarding wrappers are checked. Unknown callable
objects, generic keyword forwarding, missing hooks, extra required arguments,
wrapper cycles and incompatible underlying workers are rejected. Marker flags
and advertised signatures are not trusted. This is conservative interface
validation, not proof that an arbitrary compatible implementation honors hooks.

The current protected production worker lacks these hooks. Its argument shape
was extracted locally into an isolated, body-free harness with constant values
removed. Installation was rejected before wrapper mutation or dependency calls;
no protected function body was executed and no private constants were added to
the repository. **Integration is blocked for that production variant.**

The modified [source worker](controller.py:178) is not a generic replacement for
the protected controller. Source startup recovery, automatic catalog publication
and refresh behavior differ from the protected variant. Existing protected
read-only bootstrap, guarded storage, transport and capacity boundaries must not
be replaced or bypassed. Signature acceptance alone cannot approve integration.
There is no production install/activation recipe in this patch and no new
permission request while the technical contract is absent.

## Adapter behavior and minimal observability

* Authenticated OBV dispatch and OBV claims recheck the existing global admission
  path; TOPdesk routes/claims and unauthenticated handling retain their wrappers.
* Gate and existing non-mutation capacity checks occur before claim, under the
  existing worker lock before construction, and before refresh and execution.
  Positive results are never cached. The existing empty global scope is retained.
* Host bounds remain at most one inventory page, 100 records, one document and
  one worker. Invalid settings fail closed. Standalone defaults are unchanged.
* Process-start and first-denial events have fixed schemas. Denial counters have
  fixed keys and saturate; at most one denial event per boundary is emitted per
  process. Sink failure cannot change admission decisions. No request/owner ID,
  cursor, URL, document data, credential or upstream exception text is emitted.
  These are local denial diagnostics, not durable progress or grant evidence.

The adapter propagates upstream denial; it does not verify grants, identity pins,
revocation, pacing or broker send outcomes. HTTP denial is not ingest success.
The checks are not atomic with broker/ledger mutation. Existing transport guards
and durable unknown/no-replay/after-denial handling are unchanged and are not
claimed as authenticated grant, permit-race or pacing test coverage.

## Separate source dispatch status fix

The previous source dispatcher returned HTTP 503 on thread construction/start
failure but left its newly acquired claim running. This is a concrete source
accounting defect, **not the proven cause of the missed production nights**.

[The dispatch barrier](controller.py:271) serializes worker entry with failure
handling. On construction/start exception, either worker entry already occurred
and its claim is untouched, or entry is cancelled before worker execution. A late
OS thread then returns without invoking the worker. A start exception alone is
never treated as proof of non-start. Worker execution occurs outside the barrier.

Only after exclusion of worker entry, [conditional ledger accounting](controller.py:142)
updates this newly claimed OBV source/day/owner row from running to error, with
an end timestamp and the fixed privacy-safe dispatch-not-started error code.
The row must remain unobserved. Other owners, TOPdesk, observed or terminal rows
are untouched. The existing source/day uniqueness and duplicate-claim behavior
remain intact; no same-day retry, reclaim or historical reconciliation is added.
A failed accounting write conservatively leaves the claim unchanged. The failure
response stays HTTP 503 even if worker entry occurred or accounting failed.

This does not change standalone worker budgets or success semantics. The new
terminal error records a failed dispatch, not completed work or authorization.

## Offline verification and evidence limits

[The host suite](../../tests/agents/test_openbesluitvorming_host_runtime.py)
uses the actual source handler, SQLite ledger, dispatch target and worker wrapper.
Adapter dependencies are mocked and sockets are blocked in adapter tests.
Real worker tests use fake HTTP/encoder dependencies and temporary SQLite state.
They prove bounded local inventory/processing, not live provider behavior.

Compatibility tests exercise executable signatures, deceptive markers/signatures,
forwarding wrappers and rejection without partial installation. Dispatch tests
cover construction/start failure, cancelled late entry, started/finished workers,
owner/observation/status guards, failed accounting, duplicate claims, SQLite
concurrency and released locks. Two local tests use real OS threads with injected
start exceptions; upstream admission and failure injection remain synthetic.
Generic upstream exception tests prove denial propagation only. No authentic
grant/expiry/revocation/pin verification, broker pacing, durable send/no-replay
race, production runtime or provider integration is claimed.

Reproducible local commands (run from the worktree, with bytecode writes and
container tests disabled):

* [Host suite: python3 -m unittest discover -s tests/agents -p test_openbesluitvorming_host_runtime.py -v](../../tests/agents/test_openbesluitvorming_host_runtime.py)
* [Nightly suite: python3 -m unittest discover -s tests/agents -p test_openbesluitvorming_nightly.py -q](../../tests/agents/test_openbesluitvorming_nightly.py)
* [Ingest suite: python3 -m unittest discover -s tests/agents -p test_openbesluitvorming_ingest.py -q](../../tests/agents/test_openbesluitvorming_ingest.py)
* [Refresh suite: python3 -m unittest discover -s tests/agents -p test_openbesluitvorming_refresh.py -q](../../tests/agents/test_openbesluitvorming_refresh.py)
* [Observation suite: python3 -m unittest discover -s tests/agents -p test_openbesluitvorming_observation.py -q](../../tests/agents/test_openbesluitvorming_observation.py)
* [Runner unit suite: python3 -m unittest discover -s tests -p test_regression_runner.py -q](../../tests/test_regression_runner.py)
* [Full offline runner: python3 scripts/run_regressions.py --offline](../../scripts/run_regressions.py)
* [Inventory check: python3 scripts/manual-error-inventory.py](../../scripts/manual-error-inventory.py)

The full runner includes the five OBV suites. Its offline mode uses an isolated
source snapshot and excludes image builds/pulls, native providers and deployment.
[Inventory fingerprints](../../docs/manual-error-inventory.json) cover only the
changed source controller and new adapter; they are not runtime pins or seals.

### Local review result

Focused suites: host adapter/dispatch 35, nightly 31, ingest 59, refresh 18 and
observation 24 tests: **167 OBV tests**, plus **24 runner unit tests**.
Inventory coverage passed: 808 articles, 1062 source references and 289 artifacts.
Six changed Python sources parsed; whitespace and scoped added-content
sensitive-data checks passed. The sensitive-data scan is heuristic, not a
universal secret guarantee. The exact ten-file scope was checked.
The final full offline runner passed the same 167 OBV tests and the separate
97-test document-library suite. It is **not green**: root discovery ran 109 tests
with four preexisting document-library Compose assertion failures and 13 skips.
The prior clean-base comparison confirmed these same failures in the two affected
test methods. No unrelated repair or skip is introduced. Final command results
are reported separately from mocked behavior and production integration evidence.
