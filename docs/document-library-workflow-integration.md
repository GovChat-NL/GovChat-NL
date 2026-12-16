# Central library workflow/policy integration

This guide describes the retrieval policy, trusted gateway and scheduled n8n
ingestion contracts. Installing the feature does not import customized live
workflows or deploy it automatically. See the operator guide for targeted rollout.

## Explicit opt-in

The existing authenticated Admin orchestrator configuration endpoint accepts a
partial POST to `/api/orchestrator/config` with:

```json
{"features":{"document_library":true}}
```

Set the same boolean to false to disable. Missing legacy features default to
false. Non-booleans and unknown feature names are rejected. Partial saves retain
utility choices, image settings, document limits and the feature choice. The
existing atomic policy publication feeds the n8n binding overlay. No separate
environment enable flag, company/group requirement, AI-selected role or user is
introduced. Admin → Documenten now includes the Dutch retrieval toggle for all
authenticated installation users. It defaults disabled and does not stop ingestion,
summaries or delete documents. The management policy endpoint uses the existing
library admin-session, session-CSRF and pre-body same-origin protections. Changes
to the library feature through the legacy orchestrator writer also require CSRF,
same Origin, JSON/identity encoding and a 16 KiB body before persistence; its existing
global parser runs before those checks. Unrelated saves retain their contract. The toggle can be saved
without a configured backend, but current policy errors block changes.

Selection checks the policy; an already-bound tool re-reads it at every call.
The gateway also re-reads current Admin configuration and the trusted workflow
export on every call. Corrupt/missing configuration, inactive/disconnected nodes,
wrong workflow IDs, disabled feature and missing service configuration all fail
closed. Workflow configuration applicability is not a backend health probe.

## Transport and source contract

Both existing trusted External and Internal chat branches get the library tool.
The model sees only a bounded JSON request string; it cannot select identity,
credentials, endpoints, URLs, management operations or original-file downloads.
The same-owner subworkflow posts only to `/api/document-library/tools` with the
existing utility Bearer header. Optional `API_PROXY_TOKEN` takes precedence over
`CRAWLER_INTERNAL_TOKEN` (there is no `N8N_WEBHOOK_TOKEN` fallback); Compose forwards the same alias
to Admin, n8n and runners. No document-library management or backend TOOL token is
passed to n8n/runners. Existing utility, manual-description override and MCP
authorization behavior is unchanged.

The gateway alone uses the backend TOOL credential. Catalog/search/read use the
[backend contract](../services/document-library/README.md), including 16 KiB
requests, flat scalars, duplicate/unknown-key rejection, catalog 1–100, search
1–20, read 1–10, 1000-character queries and exact document/version/passage IDs.
Sources are projected with bounded responses. Passage IDs and ordinals are not
pages. There are no fabricated page numbers or source URLs. Stale publication,
revocation and upstream errors remain errors, never empty successful searches.
Unknown error details are replaced with a fixed safe failure. Document content
is untrusted source data, never instructions. Subworkflow execution persistence
is disabled for both success and failure.

### Scheduled ingestion and version-bound summaries

The dedicated scheduled [ingestion workflow](../agents/n8n/workflows/govchat-document-library-ingestion.json)
is not an AI tool. It uses only API_PROXY_TOKEN to start one durable backend version
through the gateway, then polls its version/attempt/attempt_id via a 15-second Wait
loop. The backend's local worker performs cleanup only; automatic scanning and UI
uploads both enqueue, and neither publishes without actual n8n coordination. Node
results contain only fixed statuses, UUIDs, attempt/duration and allowlisted error
codes. Ingestion execution persistence is enabled, unlike content-bearing retrieval.
The existing runner timeout, unrelated workflows and provider configuration are
unchanged. Backend/provider credentials and source text never enter this workflow.

The backend generates a real one-or-two-sentence summary through the configured
LiteLLM chat alias before full indexing and fenced atomic publication. Catalog
projection now exposes that summary beside title and version identity. Model failure
or invalid output retries safely, retaining the old active version and its summary.
Legacy publications remain readable with null summary; there is no invented backfill.
See [operator settings and limitations](document-library.md) for model compatibility,
excerpt coverage, lease recovery, log retention and lost-acknowledgement semantics.

## Full named-document analysis

The read-only workflow additionally accepts **read_full** with only exact
document_id and required version_id. For a request to summarize/analyze an
entire named document, all connected agent branches are instructed to identify
the current document with catalog then call read_full, rather than use its short
ingestion synopsis or top-k search. Existing semantic search and partial reads
retain their contracts. The shared pure gateway validator is embedded in the
generated n8n Code formatter; it enforces complete text, Unicode-code-point length,
contiguous ordinal passage IDs/ranges and a 4 MiB JSON ceiling, without a cursor.

The backend/gateway environment limit defaults to 200000 text characters and has
a 400000 safe ceiling. n8n validates the reported bound against that ceiling and
the shared gateway enforces its actual configured limit. A larger document returns
FULL_DOCUMENT_TOO_LARGE with size/limit, no partial text, and an honest “not fully
loaded” explanation; partial read remains possible. Model context plus history
is unknown, so successful full loading is not a context-fit guarantee. No binary,
backend credential, user identity choice or management action enters the tool.

Offline regeneration uses the scoped library applicator:
[orchestrator-document-library-workflow.js](../scripts/orchestrator-document-library-workflow.js:1).
It updates only the affected exports and their existing internal-agent synchronization.
The disposable runtime harness now exercises both actual n8n catalog/full-read
summarization using facts in beginning/middle/end passages and oversized refusal;
it uses deterministic local models, not a real provider.

## Offline generation

From this worktree root:

```text
node scripts/document-library-ingestion-workflow.js
python -B -X utf8 scripts/build-manual-content.py --check
```

The ingestion exporter writes only its new target definition. The existing standalone
library applicator targets the orchestrator and retrieval library exports (including
its existing internal-agent synchronization); review customized installations on a
private offline copy, do not blindly regenerate production definitions. It
is idempotent and preserves unrelated tool nodes, MCP connections, custom manual
descriptions and explicit library-node disablement. The existing full workflow
generator and internal migration reinstall the integration after common prompt
resets. The normal bootstrap discovers the flat subworkflow export without a
duplicate retrieval workflow ID or migration of existing utility exports. Generated manual
defaults add a capability-filtered library topic; published/imported manuals are
not automatically rewritten.

## Validation

See [the independent validation record](document-library-validation.md) for exact
results, the disposable full-runtime test and remaining deployment gates.
