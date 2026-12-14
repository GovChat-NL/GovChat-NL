# Local internal MCP hub

This hub contains two callable native n8n subworkflows with stable IDs:
[local registry](workflows/mcp-registry-sync.workflow.json) and
[internal executor](workflows/mcp-executor-hub.workflow.json). The historical
registry-sync ID remains stable but performs **no remote discovery or scheduled
synchronization**. The [orchestrator](../n8n/workflows/algemeen/orchestrator-litellm.json)
classifies Internal/External freshly and exposes MCP only on the Internal branch.

Read [deployment, security and scoped migration](../../docs/internal-company-deployment.md).
[JEMS](../../docs/jems-entra.md) is an optional local example, not a populated default.

## Configuration contract

[The local registry loader](../../scripts/mcp-local-registry.js:40) reads the JSON
or file setting, rejects simultaneous/malformed/oversized sources, and defaults to
an empty server list. Per-server records require explicit endpoint, transport,
credential ID, tenant UUID, nonempty required group UUIDs and approved tool schemas.
No company, endpoint, groups or tools are inferred. Metadata is not secret storage.
The [file overlay](../../docker-compose.mcp-registry-file.yml) supplies a read-only
metadata-only mount to n8n and runners when chosen intentionally.

[The executor](../../scripts/internal-orchestrator-workflow.js:131) requires a fresh
company check bound to the original verified tenant/object ID, then server-specific
delegated identity/group/expiry checks and exact registered argument validation.
Classification/MCP do not require TOPdesk enablement; TOPdesk availability/retrieval
do. Unavailable policy selects External or denies execution; it never fails open.

[Generic credential profiles](../../n8n/bootstrap.js:24) reference existing encrypted
native multiple-header credentials by ID/name; there is no generic secret provisioning.
Multiple profiles render separate native clients and server-owned routing. Empty
profile configuration retains explicit legacy credential777 compatibility only,
enabling no server. Optional legacy JEMS secrets are all-or-none and bootstrap-only.
Existing compatible credentials remain untouched, collisions abort, and secrets
never enter registry metadata, workflow exports, prompts or Code-runner environment.

## Migration and testing

[Bootstrap](../../n8n/bootstrap.js) invokes the mutating idempotent
[internal helper](../../scripts/internal-orchestrator-workflow.js:182) **after** existing
TOPdesk/local-enable rendering. A new independent internal marker scopes migration
to orchestrator, registry, executor and the existing TOPdesk search guard. Mixed
files import selected IDs only. Owners, credentials, unrelated workflows and Data
Tables are retained. Repeat bootstrap is idle; credential-profile metadata changes
scope only to executor. Never use broad force-import for this migration.

[Migration regression tests](../../tests/agents/internal-bootstrap-migration.test.js)
cover scoped imports, idempotency, neutral defaults and credential collisions.
[The pinned workflow runner](../../scripts/test-internal-workflows.sh) uses only a
locally available image with networking disabled and a read-only checkout.
[Configuration tests](../../tests/test_internal_deployment_configuration.py) render
tracked Compose files using neutral/synthetic inputs without starting services or
reading private configuration. No real MCP/Graph call or live deployment is implied.
