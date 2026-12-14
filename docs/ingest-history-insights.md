# Truthful read-only ingest history

Scope: the isolated nightly-sync observability worktree. No worker, controller,
TOPdesk workflow/template, decoder, authentication, login, navigation, origin, or
development-default changes. No inventory regeneration, live state access,
deployment, secrets, private checkout access, commit, or push.

## Boundaries and interpretation

- [Python history](../services/openbesluitvorming-nightly/history.py) and the
  [admin proxy](../services/admin-overlay/admin/lib/ingest-history.js) independently
  reconstruct fixed schemas. Neither copies arbitrary keys, IDs, URLs, titles,
  owner/event hashes, exceptions, or record content. They do not import each
  other's enums or rely on upstream validation.
- Counters accept integers only, not booleans, strings, fractions, negative values,
  nonfinite values, or magnitudes above one trillion. Signed snapshot deltas are
  explicitly separate. Times/rates accept finite nonnegative bounded numbers.
  Timestamps require timezone-aware ISO form; invalid calendar days are rejected.
  Failure groups accept only fixed stage/reason pairs and bounded integer counts;
  arrays over 512 entries are discarded, not silently truncated.
- OBV adds schema version, observation status, stage/reason, claims/attempts,
  cumulative finalized dead letters, failure groups, scan flag, actual observation
  end, and monotonic elapsed time. Processed is committed task outcomes including
  failures, not successful writes or corpus size. New/updated/deleted remain unique
  committed document outcomes. Retries measure document claims, not HTTP retries.
- A finalized observation end takes precedence over a later ledger publication
  end. An unfinished observation, running row, or interrupted row never invents
  an actual end/duration. Recovery time remains separate. Old measured OBV sessions
  retain the historical ledger-end fallback when no observation end/status exists;
  new fields missing from older summaries remain unknown.
- TOPdesk keeps its distinct event-evidence schema: separate article/attachment
  acknowledged writes, failed-stage/reason evidence, inventory observations and
  scoped coverage. Version 2 also preserves logical attempts, failed attempts/tasks, retries,
  completed attempts and unfinished attempts. Legacy attempt metrics, mutation
  classifications, snapshot deltas and performance remain unknown. Disabled attachments are excluded
  scope, never proof of full-source coverage. Corpus fields are always null.
- Legacy TOPdesk evidence remains unknown even when a historical status is success.
  It cannot imply clocks, writes, inventory counts or coverage. Known evidence
  belonging to the other source is discarded rather than relabelled.
- The existing controller exports TOPdesk through its own fixed
  [journal summary](../services/openbesluitvorming-nightly/topdesk_journal.py:223),
  not the Python history sanitizer. This integration deliberately does not change
  that controller path. The API regression checks its exact exported keys against
  the independent history schema; the admin proxy sanitizes that response again.
- The [viewer](../services/admin-overlay/admin/views/ingest-history.html) separates
  ledger status from measured status, scan/inventory from processing, queue/dead
  letters from session outcomes, and corpus checkpoints from actual source coverage.
  Unknown stays unknown; zero means no committed evidence. All rendering uses text
  nodes and relative navigation/API URLs, preserving existing stripped-proxy fixes.
  Fetch/parse failures show fixed local messages, never arbitrary exception text.

## Offline validation

The [history Python tests](../tests/agents/test_ingest_history.py),
[Node history tests](../tests/manual/ingest-history.test.js), and
[synthetic rows](../tests/manual/ingest-history-fixture.json) cover nested injection,
type coercion, numeric/time/enum/array bounds, legacy unknowns, interruption and
unfinished clocks, scoped coverage, partial inventory, and claims versus outcomes.
The real controller HTTP regression checks read-token isolation and pagination
bounds without source requests.

Run from this worktree:

```sh
PYTHONDONTWRITEBYTECODE=1 \
PYTHONPATH=services/openbesluitvorming-ingest:services/openbesluitvorming-nightly:tests/agents \
python3 -m unittest test_ingest_history test_openbesluitvorming_nightly \
  test_topdesk_controller test_openbesluitvorming_observation

docker run --rm --network none --read-only --tmpfs /tmp:rw,nosuid,nodev \
  --mount type=bind,src="$PWD",dst=/work,readonly -w /work \
  -e NODE_PATH=/app/node_modules --entrypoint node \
  govchat-overlay-admin:dev-c086e3c --test \
  tests/manual/ingest-history.test.js tests/manual/admin-navigation.test.js \
  tests/manual/admin-navigation-route.test.js tests/manual/admin-session.test.js \
  tests/manual/editor-route.test.js
```

The [browser test](../tests/manual/ingest-history-browser.cjs) uses the real admin
server and [synthetic fixture](../tests/manual/admin-navigation-fixture.cjs), with
temporary fixture-only passwords/tokens/state. It checks five history rows, visible
labels, failure detail, injection absence, refresh, login failure/success, session
cookie flags, every existing admin navigation route, trailing-slash normalization,
logout, and zero escaped/external requests at direct, management-prefix and nested
admin-prefix origins. A deliberately malformed API response also verifies that
JSON parse exceptions cannot render upstream content.

Browser environment: disposable `mcr.microsoft.com/playwright:v1.58.2-noble`
container; dependency installation in a disposable Docker volume, using the admin
package manifest plus Playwright 1.58.2, browser downloads and lifecycle scripts
disabled. Installation uses registry networking only. Browser execution uses
network none, read-only root/worktree/dependencies, private shared memory, and a
temporary writable directory. No live data/state/jobs volumes or Docker socket are
mounted. The dependency volume is removed on exit. Dependency semver ranges in the
admin manifest are not a locked/pinned production build.

Verified offline results on 2026-12-03:

- Python: 82 passed (history 6, nightly 30, TOPdesk controller 24, observation 22).
  The final focused history rerun also passed all 6 tests.
- Node: 16 passed (history 8, navigation 4, admin-session 3, editor route/origin 1),
  using the specified admin image and its dependencies with networking disabled.
- Chromium: all three origin/base cases passed after the final UI/clock changes;
  five synthetic rows rendered in each case, no page errors or external/escaped
  requests. Dependencies and fixture containers/volume were removed afterward.
- Host Node syntax checks and scoped tracked-file whitespace checks passed.
- Existing Python regression tests emitted an unclosed-database ResourceWarning;
  no failures resulted. No live-source coverage or production execution was
  attempted or inferred from these synthetic results.

No manual test inventory was regenerated. Explicit inventory and packaging/deployment
reviews remain separate from this history/UI change.

## TOPdesk attempt reliability follow-up

The [versioned reliability contract](topdesk-controller-contract.md:1) adds committed
logical starts, failed/succeeded terminals, unique failed tasks and logical retries.
Both history allowlists preserve these version-2 numeric fields and safe reason
enums while keeping legacy attempt counts unknown. Delivery retries do not count
as processing retries. Internal client and infrastructure retry totals remain unknown.

Focused acceptance: 66 Python tests passed (controller 30, history 6, nightly 30)
and 27 JavaScript tests passed (producer 18, admin history 8, native harness 1).
The [pinned native harness](../tests/agents/topdesk-ingest-native.test.cjs:1) covers
ten synthetic scenarios, including repeated-page rejection, interleaved multi-parent pagination and mixed
successful/failed writes. Actual emitted envelopes are replayed twice through the
real SQL journal without count inflation. Syntax and whitespace checks passed;
the existing nightly database ResourceWarning remains non-failing. This is not
live-source, production packaging or deployment evidence.
