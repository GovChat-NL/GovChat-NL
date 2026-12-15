# Central document library — internal backend contract

Internal backend with a separately authorized n8n-coordination/LLM-summary extension.
See the operator guide for gateway/workflow/Compose integration. No public port,
production deployment or migration of another collection is included.
Python 3.14.4 standard library only: **zero third-party dependencies**. The
service image pins the Python release and tested upstream image digest.
Existing internal Tika is reused, not copied.

## Parent integration and authorization

Run the module with the service directory as working directory:

    python -m document_library

The process listens on container port 8090. Connect only through an internal
Docker network; **do not publish ports or expose this API through public nginx**.
The parent must enforce installation authentication and Admin roles before
proxying calls. The backend has no user identity database: the gateway is trusted
to establish that tool callers are authenticated installation users. All
successfully published documents are available to every such user, without
per-user grants. Never pass service credentials to browsers or model prompts.

Two distinct random bearer tokens, each 32–256 URL-safe ASCII characters, are
mandatory. Missing/identical/invalid tokens prevent startup. Management uses
`DOCUMENT_LIBRARY_ADMIN_TOKEN`; tools use `DOCUMENT_LIBRARY_TOOL_TOKEN`.
Management credentials can also retrieve. Tool credentials cannot upload,
patch, delete, retry, list administration state, or download original files.
No unauthenticated health endpoint is provided. Requests and error bodies from
upstreams are never logged; errors expose only fixed codes.

## Complete extracted-text read

POST /v1/tools accepts the additional flat action **read_full**, with required
document_id and version_id copied exactly from the current catalog. These are
the only permitted arguments for this action; offset, limit, passage_id, unknown
keys and duplicate keys are rejected. The same tool-only credential and current
published/deletion/stale-version authorization apply. Visibility is checked before
reading and again after reconstruction, before returning content.

The backend joins **every stored passage in ordinal order with no separator**.
This is lossless relative to stored extracted text, including multiline Unicode
boundaries; extraction's existing normalization and parser limitations remain.
Success returns exactly id, version_id, completeness (true), total_chars,
total_passages, limit_chars, text and passage_ranges. Each range contains
passage_id, ordinal, start_char and end_char: contiguous zero-based ordinals and
half-open **Unicode code point**, not UTF-16, offsets. No next_offset/cursor or
original binary is returned. Gateway and inline n8n formatter enforce version,
completeness, count, length, contiguous range IDs and the response bound.

DOCUMENT_LIBRARY_FULL_READ_MAX_CHARS defaults to **200000**, accepts 1–400000,
and is wired identically to backend and gateway by the optional Compose recipe.
The dedicated full-read JSON response budget is **4194304 bytes (4 MiB)** at all
three layers; existing gateway/formatter responses remain 1 MiB for other actions.
Even six-byte JSON escapes at the character ceiling plus 2000 compact ranges fit
the full budget. Neither limit changes the 2 MiB default/4 MiB hard extraction
limit. Limits are environment/operator-controlled, never tool arguments.

Oversized text is refused before materializing passage text with HTTP 413 and
FULL_DOCUMENT_TOO_LARGE, total_chars, total_passages and limit_chars. A response
budget refusal additionally reports limit_response_bytes. No partial text or
successful completeness flag is returned. Corrupt/gapped/empty stored passages
fail closed. Partial read/search remain available, but must not be described as a
fully loaded document. These bounds are not a model-context guarantee: the tool
does not know the model window or history size. Source text is untrusted data.

## Routes

Every request requires `Authorization: Bearer <service credential>`. Responses
are JSON except downloads. Errors are `{"error":"fixed_code"}` with explicit
HTTP status. Unknown query/JSON arguments, repeated query keys and JSON object
keys are rejected. No URLs are accepted as document input. POST/PATCH require
Content-Length; chunked requests are rejected. All connections close after one
request, with no-store and nosniff response headers.

| Route | Credential | Contract |
| --- | --- | --- |
| GET /health | tool/admin | Process liveness, index initialization flag, fixed worker/scanner errors, last scan timestamp/rejected count; not a live upstream readiness probe |
| GET /v1/documents | tool/admin | Published catalog; optional limit (1–100), cursor (last UUID), query (title/description substring) |
| GET /v1/documents?admin=true | admin | Includes pending/failed/deleted records, source, desired_version_id, status and error; same pagination |
| POST /v1/documents?filename=URL_ENCODED_BASENAME | admin | Raw bytes, Content-Type application/octet-stream; 202 with id, version_id, status, duplicate |
| POST /v1/documents?filename=...&document_id=UUID | admin | Replacement of an existing **upload** document; watched versions must come from the folder |
| PATCH /v1/documents/UUID | admin | JSON containing title (1–200 chars) and/or description (0–2000 chars) |
| DELETE /v1/documents/UUID | admin | Idempotent for an existing record; 200 after SQLite revocation/tombstones, cleanup asynchronous |
| POST /v1/documents/UUID/retry | admin | Empty body; retries only exhausted/failed desired version of a nondeleted document; 202 or 409 |
| GET /v1/documents/UUID/content?version_id=UUID | tool/admin | Bounded published text preview, optional offset/limit, same response as tool read plus title, filename and mime for a reader |
| GET /v1/documents/UUID/content?version_id=UUID&mode=download | admin | Published original bytes as attachment; no arbitrary filesystem paths |
| POST /v1/tools | tool/admin | JSON action catalog, search, read or read_full, described below |
| POST /v1/ingestion/run | admin | Empty body; starts one leased durable version asynchronously; processing metadata, idle or busy |
| POST /v1/ingestion/status | admin | Strict JSON version_id, attempt number and attempt_id UUID; returns only fixed outcome metadata |

Tool request/response examples (UUIDs below must be actual catalog identifiers):

    {"action":"catalog","limit":25,"query":"coalition"}
    {"action":"search","query":"What are the housing priorities?","limit":5}
    {"action":"read","document_id":"UUID","version_id":"UUID","offset":0,"limit":3}
    {"action":"read","document_id":"UUID","version_id":"UUID","passage_id":"UUID:0"}

Catalog returns documents with id, version_id, filename, title, description,
size, mime, created/updated epoch timestamps, summary, summary_model and
summary_truncated, plus next_cursor (or null). Summary is version-bound LLM output
of one or two sentences, not an edited description or citation evidence. Legacy
publications have null summary until replaced/reingested. Search
returns matches with id, version_id, passage_id, ordinal, title, filename, score,
text. Read returns id, version_id, passages (version_id, passage_id, ordinal,
text), next_offset (or null). **Passages are not pages. No page numbers are
invented.** Search/read should be used together with exact version identifiers
for citations. A changed publication returns stale_version (409); revoked or
unpublished documents return document_not_published (404). Unknown passage is
404. Invalid limits/arguments are 400. Upstream failures are 502/504, not empty
successful search results. Search oversamples at most 200 candidates and may
return fewer results after authoritative filtering; it does not promise an
exhaustive ranked scan. Catalog is always SQLite-only, no vector dependency.

## Configuration and deployment responsibilities

All variables use the `DOCUMENT_LIBRARY_` prefix:

| Suffix | Default / requirement |
| --- | --- |
| DATA_DIR | /data: persistent writable volume owned by UID/GID 10001 |
| WATCH_DIR | Unset disables scanning; optional persistent read-only flat folder |
| ADMIN_TOKEN / TOOL_TOKEN | Required distinct service credentials |
| TIKA_URL | http://tika:9998/tika (existing service) |
| LITELLM_URL | http://litellm:4000/v1/embeddings |
| LITELLM_TOKEN | Required LiteLLM credential |
| SUMMARY_URL | http://litellm:4000/v1/chat/completions; backend-only trusted model gateway |
| SUMMARY_MODEL | govchat-summary in direct backend config; Compose requires an explicit existing chat alias |
| SUMMARY_INPUT_CHARS | 24000, bounded 1000–64000; opening/middle/closing excerpts when longer |
| MODEL / DIMENSIONS | govchat-embedding / 3072; must match configured embedding model |
| QDRANT_URL / QDRANT_TOKEN | http://qdrant:6333 / optional internal Qdrant API key |
| COLLECTION | govchat_central_documents_v1; only govchat_central_documents_* names accepted |
| MAX_BYTES / MAX_TEXT_BYTES | 10485760 original / 2097152 extracted UTF-8 bytes |
| MAX_PASSAGES / PASSAGE_CHARS | 1000 / 2000; fixed character passages |
| HTTP_TIMEOUT / PROCESSING_TIMEOUT | 30 / 300 seconds |
| STABLE_SECONDS / SCAN_SECONDS | 10 / 5 seconds |
| MAX_ATTEMPTS | 4 automatic attempts; exponential delay (capped at 300s), then explicit retry |
| MAX_DOCUMENTS / MAX_VERSIONS | 10000 / 50000 retained metadata records |
| MAX_STORAGE_BYTES / MAX_WATCH_ENTRIES | 10 GiB admitted live originals / 20000 folder entries |

Hard ceilings: originals 50 MiB, extracted output 4 MiB, 2000 passages,
4000 chars/passage, 8192 embedding dimensions, HTTP 120s, processing 1800s.
Tool search 1–20 results; read 1–10 passages; query at most 1000 characters.
JSON requests at most 16 KiB, headers/target together at most 16 KiB, target at
most 4096 characters. 16 concurrent HTTP handlers; excess sockets are closed.
In addition, [the HTTP boundary](document_library/api.py:150) reserves a fixed
64 MiB aggregate of declared request-body bytes before buffering, retaining the
reservation through dispatch and response. Exhaustion returns HTTP 503 with a
fixed capacity error; it does not wait for an upload body. Assembly can briefly
double admitted bytes (128 MiB), so this is a request-buffer bound, **not a total
RSS guarantee** for parsers, responses, SQLite or the worker. The gateway applies
the same aggregate bound through upstream completion/abort. Per-file limits and
the maximum accepted 50 MiB original remain unchanged; no new environment setting
is required. Admission is per process, not a distributed quota.
Internal network calls never follow redirects or use proxy environment settings;
they enforce response-byte and wall-time bounds. Endpoint URLs are trusted
operator configuration, not user input. SQLite lock timeout is 10 seconds.

Use one service instance/scanner per shared watch/data volume. Multiple workers
are fenced, but coordinated scanner replicas are not supported. The watched
folder is **flat**: nested folders are ignored, symlinks and nonregular files are
never ingested. Deploy on Linux: descriptor-relative O_NOFOLLOW reads pin the
directory and reject replacement links. Host Windows tests also reject detected
symlinks, but do not provide Linux's full descriptor-relative race protection.
Neither service data nor watch directory may contain symlinked ancestors. Mount
directories at stable paths; no other process may mutate the private data volume.

Allowed: PDF, UTF-8 TXT, DOCX, PPTX, XLSX, ODT. No legacy Office, macro formats,
HTML, archives as documents, URLs, path separators, Windows device names, or
path traversal. Office ZIP inputs have entry/expansion/ratio checks and reject
encrypted entries, traversal, links and VBA project members. The existing Tika
service remains responsible for parser isolation: parent must configure Tika
memory/CPU/time limits, disallow outbound access/embedded resource fetching,
and ensure its shared parser capacity is appropriate. HTTP limits alone cannot
guarantee that a malicious PDF stops consuming CPU inside a shared Tika process.
Configure service resource limits, read-only root filesystem, dropped capabilities,
no-new-privileges, and private internal network exposure in parent Compose.

## Durability, publication and cleanup

SQLite WAL, FULL synchronization, immutable fsynced originals, and transactional
task/metadata changes are on the data volume. Back up SQLite via its backup API
or stop the service and snapshot the **whole** volume (including WAL). Do not
copy only the database while running. Tasks are durable version rows, with
leased processing claims and bounded retry. Interrupted work resumes after the
lease expires (processing timeout + HTTP timeout + 30s); publication is fenced
by lease token and current desired version. Each attempt's vector identifiers
include its lease token, preventing an expired worker from overwriting a newer
attempt. Failed/incomplete attempts are durably scheduled for vector cleanup.

Both intake sources use the same validation/storage pipeline. The scanner enqueues
automatically without an Admin page. Actual processing starts only through the
trusted n8n utility gateway's start/status sequence; the service's local background
worker performs asynchronous cleanup, never ingestion. Stable
folder observations persist across restarts. The same observed file is hashed
again to detect changes even if metadata were preserved; identical desired hash
is deduplicated. A failed replacement leaves the prior published version and
original intact. A valid LLM summary and fully indexed passages atomically become
active together. Summary calls use only the backend's configured LiteLLM credential,
JSON-object mode, max_tokens 512, a 16 KiB response ceiling and existing transport
deadlines. Provider/validation failure retries with no fake/extractive fallback.
One or two sentences of at most 500 characters each are required; conservative
punctuation validation rejects abbreviations/decimals and truncated completions.
Excerpt-only input is marked by durable summary_truncated metadata. Source text is
sent to the configured model gateway, never through n8n. Summary metadata is stored
in SQLite schema version 2 using an additive migration from version 1.
Metadata edits do not require embedding and do not change version identity.

Ingestion status is bound to the lease UUID exposed as attempt_id (a fence identifier,
not an API credential), version UUID and attempt counter. It reports fixed statuses
processing/published/retry_scheduled/failed/superseded plus duration and allowlisted
error code; start can also return idle/busy. No source content or provider error body
is returned. All start/status routes require the management credential, which stays
only in gateway/backend. n8n uses the existing utility credential and persists only
these safe operational results. See the operator guide for the exact workflow IDs,
short-call Wait-loop coordination, retention and lost-acknowledgement limitations.

Deletion immediately clears active/desired SQLite references and retains every
known source/hash tombstone, including pending versions. An unchanged file left
in the read-only watch folder cannot resurrect, even after restart/removal and
reappearance. A different, nontombstoned hash at that source can ingest and
publish again. Folder disappearance after a successful complete scan uses the
same deletion path; a missing/inaccessible mount or entry-limit overflow does
not trigger mass deletion. An invalid changed file leaves the previous good
version published until an Admin deletes it or the path disappears.

Cleanup removes obsolete vectors, passage text, derived summaries and originals
after in-flight leases expire. [Successful, lease-fenced completion](document_library/storage.py:236)
clears all three derived summary fields while retaining source/hash tombstones
and version metadata. Failed cleanup retains the summary until a successful retry;
the current publication's mandatory model summary is unaffected. Tombstones and
version metadata stay durable. Cleanup failures
retry; terminal versions/attempts receive periodic repeat vector cleanup to
catch late orphan writes. Orphan originals from a crash before DB commit are
swept after a one-hour grace. Metadata ceilings intentionally fail closed (507)
instead of discarding tombstones; long-term retention/compaction policy is not
implemented. Retrieval filters every vector result by SQLite active version,
published lease and actual stored passage; deleted, partial, stale, malicious
or expired-attempt matches can never supply text. Revocation applies to requests
whose visibility checks occur after the delete transaction commits; bytes
already sent or returned to an authenticated caller cannot be recalled.

This cleanup is **logical deletion, not forensic erasure**. Old text and summaries
may remain in SQLite free pages, WAL/journal files, filesystem snapshots, backups,
model-provider retention or copies already returned to authorized callers. No
automatic vacuum, secure-delete guarantee, backup purge or provider-data purge is
introduced. Backup/WAL retention and any storage-level erasure procedure remain
deployment responsibilities; do not delete a live WAL to attempt a purge.

## Tests

From the repository root, no dependency installation is needed:

    python -B -m unittest discover -s tests/document_library -p "test_*.py" -v

Unit tests mock parser/index boundaries and run real loopback HTTP for auth/limits
and transport behavior. They do not call production Tika, LiteLLM or Qdrant.
The service image can be built with its service directory as Docker context.
The separate [independent validation record](../../docs/document-library-validation.md)
describes final Linux regressions and the disposable real-parser/vector/backend/n8n
runtime with a deterministic synthetic model server. Production parser isolation,
real-provider data approval and installation/backup acceptance remain deployment
responsibilities; no production endpoint is used by either test harness.
