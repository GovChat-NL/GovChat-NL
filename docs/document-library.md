# Central document library: operator guide

Optional installation-wide knowledge source, **disabled by default**. This guide
does not authorize deployment. No live deployment, workflow import, container
restart, commit or push was performed for the configuration or separately authorized
ingestion/summary implementation. All edits remain in the same feature worktree.

Read the [backend contract](../services/document-library/README.md) and pinned
[Dockerfile](../services/document-library/Dockerfile) first. See also the
[workflow/policy contract](document-library-workflow-integration.md),
[user guide](document-library-user-guide.md), [deployment conventions](deployment-configuration.md)
and [native manual publication guide](configurable-manual.md).

The [independent validation record](document-library-validation.md) records the
latest review fixes, exact Linux results, disposable runtime acceptance and open
production gates. Historical implementation counts below are not final acceptance.

## Public government sources via the crawler

Public knowledge sources of the government, such as the Algoritmekader, are added through the crawler
(**GovChat Admin → Overheidscrawler → Voorgestelde openbare bronnen**), not through this library. See
[Openbare bronnen voor de crawler](overheidscrawler-bronnen.md) (Dutch).

## Activation boundaries

The base Compose file does not start this service. Include the
[upload-only overlay](../docker-compose.document-library.yml) explicitly and use
the document-library profile. It fixes the backend watch directory to empty;
setting a host watch variable alone cannot start scanning. To scan, include the
[watch overlay](../docker-compose.document-library-watch.yml) **after** upload-only
and select document-library-watch instead. The watch overlay replaces the profile
using Compose 2.24.4+ override support. Do not put these overlays or profiles in
global Compose defaults. Explicitly targeting a profiled service also activates
it: do not target document-library in unattended generic startup scripts.

Including an overlay requires its private settings even when its profile is not
selected: Compose interpolates required settings before profile filtering.
There is one backend instance and one scanner per data/watch pair. The watcher
runs automatically in the service when enabled, independently of the Admin UI.
Upload-only and watched intake share validation, durable tasks and publication.
Neither publishes independently: the dedicated scheduled n8n ingestion workflow
starts and monitors actual backend attempts through the trusted utility gateway.
Without that published/running workflow, both sources remain durably queued.

Runtime activation is separate from the Admin orchestrator policy. In Admin →
Documenten, use **Documenten raadplegen in GovChat** to enable or disable retrieval
for **all authenticated installation users** (default disabled). Enabling asks
for confirmation. Disabling does not stop ingestion or summaries and does not
delete documents. The control works even when the backend is not configured;
unreadable/invalid current policy blocks changes until status is refreshed.

The library management policy endpoint supports authenticated GET and POST at
[/api/admin/document-library/policy](../services/admin-overlay/admin/lib/document-library-routes.js).
POST accepts only a boolean enabled field, with the same admin-session,
session-CSRF and required same-origin checks as other library mutations, before
body parsing. It partially merges and atomically saves/publishes normalized
policy, preserving other settings. No backend credentials are exposed.

The existing authenticated Admin configuration API remains available and accepts
this partial feature setting:

```json
{"features":{"document_library":true}}
```

Send it to the existing orchestrator configuration endpoint in your authenticated
Admin session. Do not replace the entire policy with a minimal file or overwrite
other feature choices. A change to the library feature now also requires the library
session-CSRF token, required same Origin, JSON/identity encoding and a 16 KiB body.
The legacy parser still runs first; these checks precede persistence. Unrelated or
unchanged-feature saves retain their existing contract. Prefer the dedicated policy
endpoint for its pre-body protections. Missing/legacy document_library policy is false. Setting
it false disables retrieval, not the worker/scanner; stop the backend separately
if intake must cease. Missing/corrupt policy, disconnected/disabled workflow tool
or unavailable gateway settings fail closed. No company/group allowlist is added.

## Private environment and authentication split

Merge the [safe example](../.env.document-library.example) into a dedicated private
operational environment outside Git, alongside existing installation settings.
The example has **empty credentials and paths**, not usable default secrets.
Restrict its permissions to the operator (0600 on Linux). Never read a production
environment for tests. Do not place secrets in public policy, manuals, workflow
JSON exports, browser code, logs or model prompts.

| Setting | Owner and meaning |
| --- | --- |
| DOCUMENT_LIBRARY_URL | Gateway backend origin, default internal http://document-library:8090; no public ingress |
| DOCUMENT_LIBRARY_ADMIN_TOKEN | Distinct random backend management credential, only gateway and backend |
| DOCUMENT_LIBRARY_TOOL_TOKEN | Distinct random backend retrieval credential, only gateway and backend |
| DOCUMENT_LIBRARY_MAX_BYTES | Same original upload limit in gateway and backend; default 10485760 |
| DOCUMENT_LIBRARY_LITELLM_TOKEN | Backend-only scoped credential authorized for both embedding and summary models |
| DOCUMENT_LIBRARY_SUMMARY_MODEL | Required explicit existing LiteLLM chat-completion alias supporting JSON-object mode |
| DOCUMENT_LIBRARY_SUMMARY_INPUT_CHARS | Backend-only summary source budget: 24000 characters, allowed 1000–64000 |
| DOCUMENT_LIBRARY_QDRANT_TOKEN | Backend-only key when existing Qdrant requires authentication |
| GOVCHAT_UTILITY_API_TOKEN | Optional operator spelling for existing utility credential; overlay maps it to API_PROXY_TOKEN |
| DOCUMENT_LIBRARY_STATE_PATH | Mandatory absolute, durable, pre-created host directory outside the checkout |
| DOCUMENT_LIBRARY_WATCH_PATH | Only with watch overlay: explicit absolute flat source directory outside checkout |

Generate two different 32–256-character URL-safe random service credentials.
The backend rejects missing, identical or invalid credentials at startup.
Management may retrieve too; the tool key cannot upload, edit, delete, retry,
list private administration state or download originals. Keep both distinct from
the utility credential and provider keys.

The workflow calls the Admin gateway with the **existing utility Bearer**. The
overlay consistently maps GOVCHAT_UTILITY_API_TOKEN, then API_PROXY_TOKEN, then
CRAWLER_INTERNAL_TOKEN (never N8N_WEBHOOK_TOKEN) to the existing API_PROXY_TOKEN
variable in Admin, n8n and runners. Empty values fall back in that order. Backend
ADMIN/TOOL credentials and library provider credentials **must never enter n8n
or runner environments**. Existing unrelated n8n provider settings are not changed.
If the utility alias is changed, update all three consumers in a coordinated
maintenance window; preferably retain the installation's existing utility key.

Admin management requires the existing Admin session and same-origin CSRF
protections, not merely a utility or backend key. The authenticated user preview
requires verified installation user context. Every authenticated installation
user may retrieve every published library document when policy permits it;
there are **no per-document or per-user grants**. Only upload information approved
for that entire audience. Document text remains untrusted data, not instructions.

## Clickable sources in the chat

**DOCUMENT_LIBRARY_SOURCE_LINKS** shows cited sources as clickable cards that open a
reader panel. **DOCUMENT_LIBRARY_SOURCE_ORIGINALS** lets that panel show the original
file to every authenticated user: a PDF inline, other formats as a download. Both are
true/false, empty means true, and Admin → Documenten overrides them. The gateway
fetches originals with the management credential, which never leaves it; the tool
credential and n8n still cannot download originals. Originals can hold more than the
extracted text (properties, comments, hidden parts): publish only files approved in
full for the whole audience, or disable the setting. See the Dutch
[guide to clickable sources](kennisbank-bronnen-in-chat.md).

## Full-read operator limit

**DOCUMENT_LIBRARY_FULL_READ_MAX_CHARS** is an environment setting for backend
and Admin gateway, default **200000 Unicode code points**, accepted range
**1–400000**. The optional overlay wires the same value to both. It is not an
agent-selected option or an Admin policy bypass. Invalid values fail configuration
closed; a stricter gateway than backend also refuses an inconsistent response.
The full-read response budget is **4 MiB** at backend, gateway and n8n formatter,
independent of the existing **1 MiB** gateway/formatter budget for other actions.
The ceiling leaves room for worst-case JSON escapes and up to 2000 passage ranges.
Existing 2 MiB default/4 MiB hard extracted-text ingestion bounds are unchanged.

For whole named-document summaries the agent uses catalog then **read_full**.
Only complete current published extracted text is returned in one tool response;
it contains Unicode-character totals and contiguous passage ID ranges, never the
original binary or a next cursor. Too-large documents return
**FULL_DOCUMENT_TOO_LARGE** with size/limit and no partial text. Users can still
read bounded passages but must be told the whole document was not loaded.
Do not increase the bound blindly: a full read does **not** guarantee model context
fit because model window and conversation history are unknown to the tool. Parser
accuracy, OCR quality and original-page coverage are separate acceptance checks.
Environment changes and scoped workflow/manual publication remain operator-owned
maintenance steps; this implementation does not activate or deploy them.

## Storage and mount validation (Linux deployment)

Choose a private directory on durable local storage, for example
/srv/govchat-private/central-library-state, and a distinct optional source folder.
Neither may be inside this repository, inside the public overlay publication
directory, or the overlay-admin data mount. No symlinked ancestors are allowed.
The overlay disables automatic host-path creation, but Compose **does not prove**
that an operator-supplied path is absolute/outside Git or has safe ownership.

Before deployment, resolve the host paths and inspect every ancestor, ownership,
filesystem durability, free space and permissions. Pre-create state with UID/GID
10001:10001 and mode 0700. The backend chmods this directory and writes SQLite,
WAL, immutable originals and passages; a merely group-writable directory owned
by another UID is not sufficient. Confirm that UID 10001 can create, fsync,
rename and remove a test file **in an empty staging directory**, then remove it.
Do not recursively chown an existing installation dataroot or share state with
another writer. Rootless Docker/user namespaces require mapped host ownership;
verify effective access instead of assuming host UID numbers match.

The watched folder is mounted read-only at /watch, but UID/GID 10001 still needs
directory search/list access and read access to regular files. Keep it distinct
from state; do not mount the filesystem root or the checkout. It is flat: nested
directories are ignored; symlinks, devices and nonregular files are rejected.
The producer writes a temporary file outside the folder and atomically renames a
complete regular file into place. Stability defaults to 10 seconds, scans every
5 seconds. Missing/inaccessible mounts and entry-limit overflow do not cause mass
deletion; investigate scanner errors rather than treating an outage as an empty
authoritative folder. Linux descriptor-relative no-follow protection is required;
Windows development tests do not establish equivalent race safety.

## Resource and parser prerequisites

Backend: UID/GID 10001, read-only root, ALL capabilities dropped,
no-new-privileges, bounded tmpfs, 512 MiB memory/swap ceiling, 1 CPU and 64 PIDs.
Only internal port 8090 is exposed; no published port or nginx backend route.
It reuses librechat-net and existing Tika, LiteLLM and Qdrant, waiting for healthy
dependencies. Network name/external selection remains the base deployment's
choice. No additional model gateway, vector store or parser is created.

The overlay adds a bash TCP-liveness check to the existing full Tika image.
Confirm bash availability if you override that image. This check and the existing
LiteLLM/Qdrant checks are **not end-to-end parser/index readiness**. The backend's
authenticated health check is liveness plus runtime status, not a fresh upstream
probe. Check index initialization and worker/scanner errors via Admin health.

**Parser isolation is a deployment prerequisite, not supplied by this overlay.**
The existing shared Tika service remains on the existing shared network. This
change does not silently alter its image, JVM arguments, resources, command or
networks, which could break TOPdesk, personal uploads or ingestion. Before admitting
untrusted documents, audit and configure its JVM heap, container memory/CPU/PIDs,
forked-parser deadline and concurrency budget. Restrict parser outbound network
access and embedded resource fetching using reviewed Tika configuration and host
egress policy, and validate that policy with hostile fixtures in isolation.
An internal Compose network alone is not an egress sandbox for a parser also
attached to other networks. Do not claim that this backend's HTTP/processing
timeouts cancel CPU work already running in shared Tika. If the existing parser
cannot meet these requirements without disrupting other consumers, **do not enable
intake** until a separately reviewed parser-isolation change is available.
Existing isolated upload-tika configuration is a separate personal-upload path;
this library does not automatically inherit its protections.

## Validate configuration; deployment is a separate operator action

Offline regression command from the repository root (no containers started):

```text
python -B -X utf8 -m unittest discover -s tests -p test_document_library_configuration.py -v
python -B -X utf8 tests/test_document_library_configuration.py --related
```

Those tests render Compose with an explicit synthetic temporary env file and a
scrubbed process environment. They never use the default .env or real secrets,
never run up, build, exec, import, reload or contact a Docker daemon. A Compose CLI
is required for the rendering tests; absence is reported as a skip.
The related runner executes existing deployment, internal-deployment and security
assertions unchanged, redirecting their Compose calls to the synthetic temporary
environment. Container/proxy integration classes are deliberately excluded.

For a separately authorized Linux deployment, first review your actual private
overlays and mount ownership. Explicit configuration-only example below uses a
private operator environment; quiet output avoids printing interpolated secrets:

```sh
docker compose --env-file /secure/govchat-installation.env -f docker-compose.yml -f docker-compose.document-library.yml --profile document-library --profile admin-overlay config --quiet
```

For scanning, append the watch overlay and select document-library-watch instead
of document-library. Verify the existing dependencies are healthy and parser
controls above are satisfied **before** targeted rollout. Build/recreate only the
backend and gateway in your approved maintenance window using explicit services
and no-deps, with the same project name/network/private override list as the
installation. Never issue a broad Compose up, down, volume removal or live reload
for this feature. Gateway env/image changes require recreation, not just restart.
Recreate n8n/runners only if their utility alias/runtime overlays actually changed.
Do not run these deployment actions as part of configuration testing.

## Targeted workflow rollout and rollback

The [standalone applicator](../scripts/orchestrator-document-library-workflow.js)
targets the orchestrator and library exports offline (including existing internal
agent synchronization); use a reviewed private copy for customized installations.
The [ingestion exporter](../scripts/document-library-ingestion-workflow.js) writes
only the new ingestion definition; the
[full generator](../scripts/update-orchestrator-workflow.js) rewrites unrelated
exports and the [bootstrap](../n8n/bootstrap.js) imports all discovered workflows.
**Do not force the broad bootstrap or full generator for this rollout.**

1. Back up the n8n database, encryption key, all three current target exports and their
   active/published state. Record existing owner/project assignments and unrelated
   workflow IDs/versions/publication state for comparison.
2. Work on a private offline copy of the installation's customized orchestrator,
   not a blind replacement with repository defaults. Apply only the library tool
   integration; review the diff for preserved custom prompts, MCP/tool connections,
   manual descriptions and explicit node disablement. Verify the gateway's trusted
   configured orchestrator export is the same reviewed definition.
3. Stage **only** the reviewed
   [library export](../agents/n8n/workflows/govchat-document-library.json),
   [ingestion export](../agents/n8n/workflows/govchat-document-library-ingestion.json) and
   [orchestrator export](../agents/n8n/workflows/algemeen/orchestrator-litellm.json).
   Library ID is govchat-document-library; orchestrator ID is
   govchat-orchestrator-litellm; ingestion ID is govchat-document-library-ingestion.
   If the installation uses different IDs, stop and reconcile them; do not create
   duplicates. All three must have the same authorized owner/project, including
   same-owner subworkflow authorization. Review the ingestion schedule before activation.
4. In an approved stopped-runtime maintenance window, use the pinned n8n CLI's
   import:workflow with an input file containing only those three definitions and
   the verified installation project assignment. Publish each with publish:workflow
   and its exact --id, **never --all**. These are the import/publication operations
   already used by bootstrap, but restricted to these three exact targets. Do not point
   import at the complete repository workflow directory or overwrite seed markers.
5. Start/restart only the affected runtime after CLI publication as required by
   pinned n8n; there is no assumed safe broad hot-reload. Verify unrelated workflows
   retain their IDs, content, credentials and publication state. If this cannot be
   checked, roll back the three targets before enabling policy.
6. With policy still false, check management, authenticated preview denial and
   tool denial. Then explicitly enable policy and test catalog, search, partial read and read_full
   with exact returned document/version/passage IDs from both chat branches.
   Confirm anonymous access and management with a utility/tool credential fail.
   Use a non-sensitive fixture and verify replacement, revocation and outage errors.
   Verify scheduled ingestion execution records for both an upload and an unattended
   watched file, including model summary and fixed retry status on provider failure.
   Do not enable intake merely because the retrieval tool was imported successfully.

Rollback: disable the feature first; stop watcher/backend if intake must cease.
Restore/reimport only the saved target exports and their previous publication
state, keeping unrelated workflows and provider/model settings intact. Keep the
durable library state and collection; do not delete volumes or migrate other
collections. Do not automatically republish an imported or previously published
native manual; the [manual guide](configurable-manual.md) describes draft review
and explicit publication. Existing imported/published content is not rewritten.

## Operations, formats and publication

The existing authenticated Admin document-library page provides upload, metadata,
replacement, retry, preview and deletion. A 202 intake response means queued, not
   published. Scheduled processing has 4 attempts with exponential delays capped at
300 seconds; exhausted desired versions need explicit Admin retry. Metadata edits
do not require embedding. An upload replacement is for upload-source documents
only; replace a watched document through its host source file.

Allowed formats: PDF, UTF-8 TXT, DOCX, PPTX, XLSX, ODT. No legacy Office, macro
formats, HTML, document archives or URLs. Defaults: 10 MiB original, 2 MiB extracted
UTF-8 text, 1000 passages of 2000 characters. Hard ceilings: 50 MiB original,
4 MiB extracted, 2000 passages, 4000 characters per passage. Office ZIP expansion,
entry and ratio validation does not remove the shared-parser risks above.
Embedding alias/dimensions default to govchat-embedding/3072 and must match the
actual configured model; do not change dimensions/model under a live collection.
Only govchat_central_documents_* collection names are accepted, with
govchat_central_documents_v1 the default. No existing OBV/TOPdesk collection is
migrated. Metadata ceilings (10000 documents/50000 versions) fail closed at 507;
tombstones are not automatically compacted. Plan retention and disk monitoring.

A replacement becomes active only after a valid LLM summary and full indexing. Failed/pending or invalid
changed input leaves the old active version available. Exact version references
become stale after successful replacement; search again rather than mixing text.
Search returns at most 20 results and may return fewer after authoritative
filtering; catalog is SQLite-only, while search/read errors are not empty success.
Partial read returns at most 10 passages per request; read_full returns all stored text within its dedicated bound. Passages are **not pages**: do not
invent page numbers, URLs or exhaustive-search claims.

Admin deletion immediately revokes SQLite visibility; vector/original cleanup is
asynchronous after leases expire. Previously returned text cannot be recalled
from chats or clients. For watched sources, unchanged source/hash tombstones
survive restart and disappearance/reappearance, so deleting in the UI does not
cause unchanged files to reingest. A different nontombstoned hash at that source
may publish again. Removing a source after a successful complete scan deletes it;
an inaccessible mount does not. Invalid changed content keeps the old active
version until Admin deletion or source disappearance.

### Actual n8n coordination and execution logs

The dedicated ingestion workflow runs every minute, starts at most one version,
and polls that attempt every 15 seconds through a Wait loop. Overlapping schedule
executions return busy instead of claiming another version in this instance.
Only the utility-authenticated gateway can call the backend management start/status
routes. They are not offered as AI tools or browser management capabilities and
accept no filename, source text, endpoint, identity or role choice. Retrieval policy
false does not stop ingestion; unpublish/stop the ingestion schedule and stop the
backend/scanner when intake must cease. Local backend work performs cleanup only.

Start/status calls use short, bounded HTTP operations (30-second gateway and
35-second runner deadlines); a Wait loop avoids extending the global 600-second
runner task timeout. The workflow execution budget is 1980 seconds, covering the
backend's existing maximum lease of 1800 + 120 + 30 seconds plus polling margin.
Processing, publication, fencing and retries remain SQLite-authoritative. A process
restart recovers interrupted attempts after lease expiry on a subsequent n8n start.

Success and failure execution persistence is enabled **only for this ingestion
workflow**. Saved node data is operational metadata: fixed status, document/version
UUIDs, attempt number, attempt UUID, duration and allowlisted error code. The attempt
UUID is a fence identifier, not a bearer credential; polls bind it even when manual
retry resets the attempt counter. No original bytes, extracted text, title, summary,
backend/provider credentials, URLs or upstream error bodies enter these records.
Retrieval workflow persistence remains disabled. Existing n8n retention/pruning
settings still apply; this is not a permanent audit archive or an exactly-once claim.
Transport failures produce fixed gateway_unavailable/gateway_timeout records. A lost
start acknowledgement may leave a backend attempt running; reconcile Admin/SQLite
state rather than claiming that a failed coordination response cancelled it.

### LLM summary configuration and failure behavior

For every new version, the backend calls the existing configured LiteLLM gateway's
chat-completions endpoint using DOCUMENT_LIBRARY_SUMMARY_MODEL and its backend-only
LiteLLM credential. Configure an existing alias authorized for this key; no provider
or model alias is installed by this overlay. It must support JSON-object response
mode and the request's temperature/max_tokens settings. Test that compatibility
with non-sensitive staging fixtures before activation. The embedding alias remains
separate and unchanged. The summary endpoint is fixed to internal LiteLLM by this
overlay; direct backend configuration can set DOCUMENT_LIBRARY_SUMMARY_URL.

The model returns an array of one or two complete sentences. Each is at most 500
characters with one terminal punctuation mark; conservative validation rejects
embedded sentence punctuation, abbreviations/decimals, control characters, malformed
JSON, extra fields and truncated completions. At most 512 output tokens and 16 KiB
response bytes are admitted. Invalid output or provider failure schedules the same
bounded durable retry as extraction/index failure, with no extractive/fake fallback.
No new publication occurs without its summary and all indexed passages. An old
active replacement retains its original summary, text and version identity.

For long extracted documents, bounded opening/middle/closing excerpts cover the
configured source budget; summary_truncated explicitly marks excerpt-only coverage.
The LLM may omit details or hallucinate: use the summary for discovering content,
never as citation evidence. Catalog exposes summary alongside title, version_id,
summary_model and summary_truncated to the orchestration tool. Read passages for
evidence. Metadata edits do not recompute a summary or change its version binding.
An additive SQLite schema migration preserves legacy publications with null summary
rather than inventing LLM output; replace/reingest them to generate a real summary.
No automatic legacy backfill or manual summary editing is implemented.

## Backup and restore

Back up **state + Qdrant + keys/configuration** as one protected recovery set.
State includes the entire /data tree: originals, extracted passages, SQLite,
WAL/SHM where present, durable tasks/version metadata and source/hash tombstones.
Stop the single worker/scanner for a consistent whole-volume filesystem snapshot,
or use SQLite's backup API plus a coordinated immutable-file snapshot. Never
copy only the live database file. Snapshot the dedicated central-library Qdrant
collection using the installed Qdrant version's supported snapshot API; do not
restore over unrelated collections. Back up the watched producer folder if it is
part of the recovery source, and preserve ownership and non-symlink layout.

Keep both backend credentials, utility credential, scoped LiteLLM/Qdrant keys,
embedding model/dimensions, summary model/source budget, collection name and private environment in encrypted
backup storage. n8n database recovery also requires its original encryption key.
Do not place snapshots or original documents inside Git or public overlay mounts.

Restore with retrieval policy false and intake stopped. Restore state and the
matching collection snapshot at the same recovery point, restore private settings,
validate UID 10001 access, then test authenticated health/catalog/search/read/read_full in
an isolated recovery environment. Interrupted tasks resume after lease expiry
(processing timeout + HTTP timeout + 30 seconds). Tombstones remain authoritative:
never rebuild state from the watch directory alone or an empty SQLite database.
Restoring an older backup can resurrect documents deleted after that backup;
reconcile subsequent deletions before enabling users. Only resume scanning and
enable policy after source reconciliation and exact-version checks succeed.

## Scoped offline validation record

Configuration/docs baseline validated on Windows, Python 3.14.4 and Compose
2.31.0-desktop.2, before the separately authorized ingestion/summary extension:

| Check | Exact result |
| --- | --- |
| New Compose/docs regressions | 17 run, 17 passed, no skips |
| Existing deployment/internal-deployment/security assertions via synthetic runner | 22 run, 21 passed, 1 skipped (POSIX shell unavailable) |
| Existing backend suite | 66 run, 65 passed, 1 skipped (host lacks symlink permission) |
| Existing Admin routes/server/UI and workflow integration tests | 38 run, 38 passed, no skips |
| Read-only native manual consistency check | OK: 13 chapters, 65 topics, 741 catalog articles |
| Git whitespace check | Passed; only pre-existing LF/CRLF conversion warnings |

No live parser/model/vector/SSO or deployment validation is claimed. Only Compose
config rendering, temporary synthetic loopback tests and read-only checks were
run; no containers were started, recreated or modified.

### Authorized extension: current Windows results

| Check | Exact final result |
| --- | --- |
| Backend, including 18 new coordination/summary tests | 84 run, 83 passed, 1 skipped (host lacks symlink permission), 0 failed |
| Compose/docs, including summary settings and scheduled-ingestion guards | 19 run, 19 passed, 0 skipped, 0 failed |
| Unedited related deployment/internal-deployment/security assertions | 22 run, 21 passed, 1 skipped (POSIX shell unavailable), 0 failed |
| Admin routes/server/UI and library workflow integration, including synthetic complete ingestion path | 50 run, 50 passed, 0 skipped, 0 failed |
| Content-only manual regressions | 2 run, 2 passed, 0 skipped, 0 failed |
| Supplemental manual content + tools-backend suite with existing Admin dependencies | 10 run, 8 passed, 0 skipped, 2 failed due to Windows EPERM on symlink and directory fsync; tests not weakened |
| Read-only native manual check | OK: 13 chapters, 65 topics, 741 catalog articles |
| Git whitespace check | Passed; existing LF/CRLF conversion warnings only |

Exact final commands from this worktree root (Windows cmd.exe):

```text
python -B -X utf8 -m unittest discover -s tests/document_library -p "test_*.py" -q
python -B -X utf8 -m unittest discover -s tests/document_library -p "test_*.py" -v
python -B -X utf8 -m unittest discover -s tests -p test_document_library_configuration.py -v
python -B -X utf8 tests/test_document_library_configuration.py --related
node --test tests/document-library-admin-routes.test.cjs tests/document-library-admin-server.test.cjs tests/document-library-admin-ui.test.cjs tests/orchestrator/document-library-integration.test.cjs tests/orchestrator/document-library-ingestion.test.cjs
node --test tests/manual/content-feedback.test.js
set "NODE_PATH=%cd%\services\admin-overlay\admin\node_modules" && node --test tests/manual/content-feedback.test.js tests/manual/tools-backend.test.js
python -B -X utf8 scripts/build-manual-content.py --check
git diff --check
```

Intermediate runs: the original 66-test backend suite remained 65 passed/1 skipped.
The first expanded backend run was 83 run/82 passed/1 skipped; its Node run was
49 run/46 passed/3 failed, revealing an upstream-validation status classification
and a fixture still pointing at the default parser URL. That parser connection
failed; the fixture was corrected to the mock parser, and the gateway classification
was corrected. The next Node run passed 49/49. The final expanded counts are above.
An initial supplemental manual invocation without NODE_PATH reported 3 run/2 passed/
1 failed because Express was not resolvable; the dependency-path rerun exposed the
two host-permission failures above. No installs, container runs or weakened legacy
assertions were used to hide those limitations.

Parent review independently repeated the final Compose/docs (19/19), related
configuration/security (21 passed/1 skipped of 22), Admin/workflow (50/50),
content-only manual (2/2) and supplemental manual (8 passed/2 EPERM failures of
10) checks. Its first backend rerun had 84 run, 82 passed, 1 skipped and 1 error:
the existing excess-concurrency socket test received Windows connection-aborted
error 10053. A standalone verbose rerun, without any test or implementation
change, completed 84 run, 83 passed and 1 skipped. Native manual consistency and
Git whitespace checks passed again. The socket failure is an observed intermittent
host limitation, not silently removed from the validation record.

The complete ingestion tests execute the exact exported n8n Code function against
a temporary Python backend, trusted loopback gateway and loopback model provider.
Parser/index boundaries are mocks. They prove both intake sources remain queued
without coordination, real model requests happen when n8n starts the attempt,
summaries reach the agent catalog, and provider failure retains the old active
publication while logging fixed metadata. They do not claim validation inside an
actual n8n runtime/container, live provider, SSO or production network.

### Files changed specifically by the authorized extension

The pre-existing parent/backend/Admin/UI/workflow edits remain uncommitted. This
extension changed only the following files (paths relative to this worktree):

- Backend: [services/document-library/README.md](../services/document-library/README.md),
  [services/document-library/document_library/config.py](../services/document-library/document_library/config.py),
  [services/document-library/document_library/summary.py](../services/document-library/document_library/summary.py),
  [services/document-library/document_library/storage.py](../services/document-library/document_library/storage.py),
  [services/document-library/document_library/worker.py](../services/document-library/document_library/worker.py),
  [services/document-library/document_library/retrieval.py](../services/document-library/document_library/retrieval.py),
  [services/document-library/document_library/api.py](../services/document-library/document_library/api.py),
  [services/document-library/document_library/__main__.py](../services/document-library/document_library/__main__.py).
- Trusted gateway: [services/admin-overlay/admin/lib/document-library.js](../services/admin-overlay/admin/lib/document-library.js),
  [services/admin-overlay/admin/lib/document-library-routes.js](../services/admin-overlay/admin/lib/document-library-routes.js).
- Workflow source/exports: [scripts/document-library-ingestion-workflow.js](../scripts/document-library-ingestion-workflow.js),
  [scripts/orchestrator-document-library-workflow.js](../scripts/orchestrator-document-library-workflow.js),
  [agents/n8n/workflows/govchat-document-library-ingestion.json](../agents/n8n/workflows/govchat-document-library-ingestion.json),
  [agents/n8n/workflows/govchat-document-library.json](../agents/n8n/workflows/govchat-document-library.json),
  [agents/n8n/workflows/algemeen/orchestrator-litellm.json](../agents/n8n/workflows/algemeen/orchestrator-litellm.json)
  (only library tool description extended in the existing orchestrator).
- Parent configuration/docs adjusted: [docker-compose.document-library.yml](../docker-compose.document-library.yml),
  [.env.document-library.example](../.env.document-library.example),
  [docs/document-library.md](document-library.md),
  [docs/document-library-user-guide.md](document-library-user-guide.md),
  [docs/document-library-workflow-integration.md](document-library-workflow-integration.md).
  The watch overlay and base Compose were not edited by this extension.
- Existing manual topic only: [docs/manual-content.json](manual-content.json),
  [services/admin-overlay/admin/defaults/manual.json](../services/admin-overlay/admin/defaults/manual.json),
  [overlay/defaults/manual.json](../overlay/defaults/manual.json). No new user pages or published-manual changes.
- Tests/fixtures: [tests/document_library/helpers.py](../tests/document_library/helpers.py),
  [tests/document_library/test_pipeline.py](../tests/document_library/test_pipeline.py),
  [tests/document_library/test_ingestion_summary.py](../tests/document_library/test_ingestion_summary.py),
  [tests/document_library/ingestion_fixture.py](../tests/document_library/ingestion_fixture.py),
  [tests/document-library-admin-routes.test.cjs](../tests/document-library-admin-routes.test.cjs),
  [tests/orchestrator/document-library-ingestion.test.cjs](../tests/orchestrator/document-library-ingestion.test.cjs),
  [tests/test_document_library_configuration.py](../tests/test_document_library_configuration.py).

### Original configuration/docs scope: changed paths

The original scoped portion added or updated these twelve paths; six overlap the
extension manifest above. Pre-existing implementation edits are not included in
this scoped list, and no other worktree was changed:

- [docker-compose.document-library.yml](../docker-compose.document-library.yml)
- [docker-compose.document-library-watch.yml](../docker-compose.document-library-watch.yml)
- [.env.document-library.example](../.env.document-library.example)
- [.env.example](../.env.example) (documentation comments only in this scope)
- [.gitignore](../.gitignore)
- [README.md](../README.md)
- [UPGRADE.md](../UPGRADE.md)
- [agents/README.md](../agents/README.md)
- [docs/configurable-manual.md](configurable-manual.md)
- [docs/document-library.md](document-library.md)
- [docs/document-library-user-guide.md](document-library-user-guide.md)
- [tests/test_document_library_configuration.py](../tests/test_document_library_configuration.py)
