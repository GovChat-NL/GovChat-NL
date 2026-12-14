# Company authorization and TOPdesk retrieval security

See [internal company deployment and scoped migration](internal-company-deployment.md)
for the complete operator-reviewed configuration and migration procedure.

There is **no default permitted company**. Internal/External classification and
MCP require explicit internal-policy enablement and an exact configured company.
The [service settings](../security/topdesk/company-service.cjs:37) accept the
explicit legacy company alias only when canonical configuration is absent or
identical, and reject conflicts. The historical Graph-enable flag does not enable
internal policy. Missing configuration must never silently select an organization.

## Separate authorization boundaries

- The [native bridge](../security/topdesk/bridge-preload.cjs:70) verifies delegated
  identity before issuing an internal handle and its legacy TOPdesk alias.
  User/model claims, admin status and groups cannot manufacture a handle.
- The [classification workflow](../scripts/internal-orchestrator-workflow.js:82)
  always runs structurally, including when TOPdesk search is disabled. Failure or
  service unavailability selects External without internal tools. Classification
  does not require MCP groups or TOPdesk availability.
- MCP requires a **fresh**, tenant/object-ID-bound company check before registry
  access/tool execution, then each server's verified identity/group policy and
  exact schema/credential mapping. It no longer bypasses company policy based on
  a legacy JEMS group. Groups authorize capabilities, not Internal classification.
- TOPdesk availability/retrieval require TOPdesk enablement in addition to company
  permission. TOPdesk is attached only to the Internal agent by final rendering.
  The [independent retrieval guard](../scripts/topdesk-workflow-security.js:47)
  runs before embeddings and Qdrant. Denial makes zero retrieval calls.
- Each check performs a fresh OBO exchange and Graph lookup of object ID and
  company name. No positive authorization cache, header/claim fallback or admin
  bypass is supported. Directory replication is not transactional with retrieval;
  an already started operation is not retroactively revoked.

Use the confidential API resource matching the verified audience for OBO and
configure delegated Graph User.Read consent. Preserve login settings intentionally.
Keep the OBO secret in the private read-only bridge mount only; canonical and legacy
secret-file aliases may be identical but conflicting paths reject direct service
startup. Reuse the distinct existing private webhook transport credential, **not**
the public bridge bearer credential. Tokens/secrets never belong in workflow,
registry, model or tool payloads. Disable request/execution debug logging.

Private port 3334 exposes only boolean permission checks and requires private
transport authentication plus a server-issued short-lived handle. MCP additionally
requires expected tenant/object-ID binding. Never publish this port to host/proxy
or management ingress. Response completion, token expiry, bounded lifetime and
bridge restart invalidate handles. The service does not accept custom Graph URLs
or issue handles on demand.

This company policy is not a personal TOPdesk ACL. Only index content suitable for
all permitted users, and separately restrict upstream service-account access.
Ingest and its schedule remain opt-in. An unavailable policy service denies internal
tools while normal External chat remains available.

The [scoped bootstrap migration](../n8n/bootstrap.js) changes only the three internal
workflows and the existing search guard when its new marker is absent. It preserves
existing owners/credentials and unrelated workflows. Do not force all workflow
imports or treat workflow import as credential rotation. Validation is offline;
real Entra/Graph acceptance and a live rollout require separate authorization.
