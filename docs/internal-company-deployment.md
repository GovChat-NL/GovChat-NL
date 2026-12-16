# Internal company policy and local MCP deployment

## Default posture and interfaces

The [example configuration](../.env.example) supplies no company, MCP server,
endpoint, tenant, group or tool defaults. Internal policy is off and the
[local registry](../scripts/mcp-local-registry.js:40) is empty when neither source
is configured. This is not a preconfigured JEMS deployment.

The [workflow renderer](../n8n/bootstrap.js:424) always installs fresh company
classification before document/image processing and selects exactly one of the
Internal and External agents. Classification is structural even with TOPdesk off.
A missing handle, unavailable policy service, timeout, malformed result or refusal
selects External; normal chat does not wait for MCP registry access on that branch.
After successful company classification, an invalid, failed or empty registry read
disables MCP capabilities but keeps the Internal agent. Missing MCP groups likewise
never change classification. Connector availability is independent of company policy.
Internal-only tools are never bound to the External model. Shared ordinary tools,
model settings, organization prompt, document/image handling and safety rules
remain common to both agents.

The [private company service](../security/topdesk/company-service.cjs:37) requires
[INTERNAL_COMPANY_POLICY_ENABLED](../.env.example:220) to be true and an explicit
[INTERNAL_ALLOWED_COMPANY_NAME](../.env.example:222). The company comparison is
exact: no case, whitespace or Unicode normalization and no organization default.
The explicit [legacy company alias](../security/topdesk/company-service.cjs:30)
is accepted only when canonical configuration is absent or identical; conflicting
aliases, including an explicit empty canonical value beside a populated legacy
value, reject startup/rendering. The legacy Graph-enable flag is **not** a policy
activation alias.

With policy enabled but company or required internal configuration absent, the
[service](../security/topdesk/company-service.cjs:45) grants no handles or checks
and the bridge continues ordinary External chat. An absent company never reads
the OBO secret. A missing or unreadable OBO file likewise makes internal policy
unavailable; the preload opens no private listener in this state. An empty company
setting is also unavailable. Malformed or conflicting settings still reject startup, as do unsupported native
verifier revisions and disabled native verification. This fallback does not bypass
the native bridge's required Entra settings or public/private transport credentials;
those prerequisites must still be valid for ordinary chat. Invalid or absent user
identity continues External chat whenever native verification is enabled, including
when company policy is disabled. Native trust checks still govern internal access.

[Classification and MCP purposes](../security/topdesk/company-service.cjs:25)
use the private company-check route independently of TOPdesk. MCP also requires
expected tenant and object-ID binding to the server-owned handle before OBO/Graph.
Availability and retrieval remain TOPdesk-only and require the TOPdesk switch.
The legacy TOPdesk-check route remains available for those guards. Every allowed
check performs a fresh OBO exchange and Graph company/object-ID lookup: there is
no positive authorization cache or claim/admin/group fallback.

The [native bridge preload](../security/topdesk/bridge-preload.cjs:70) attaches the
new internal handle and the legacy TOPdesk handle to the same verified identity.
A model, body flag or user header cannot mint either handle. Tokens and OBO secrets
stay in server memory; tools receive only bound, short-lived handles and identity
metadata from the original authenticated webhook. Keep request/execution debug
logging off. Handles expire on token expiry, request completion, bounded lifetime
or bridge restart. Do not expose private port 3334 via host ports or ingress.

## Operator-reviewed configuration

1. Preserve existing login, roles, redirect URIs, token refresh behavior and API
   permissions. Use a compatible native Entra verifier with exact tenant, issuer,
   API audience, delegated scope and calling-client checks. The confidential API
   resource used as token audience supplies the OBO secret; it is not necessarily
   the LibreChat login application. Grant delegated Graph User.Read with tenant
   consent. Application tokens and ID tokens do not authorize internal tools.
2. Include [the private policy overlay](../docker-compose.topdesk-company-graph.yml)
   and explicitly enable internal policy. Set the exact approved company yourself.
   This overlay's historical TOPdesk filename does not make TOPdesk mandatory.
   With TOPdesk search off, classification and MCP continue to work.
3. Retain [the existing explicit OBO host path](../.env.example:225).
   Both canonical and legacy container secret-file aliases point to the
   same read-only mount. Direct service configuration accepts either secret-file
   alias but refuses different values. The file must already exist, be private,
   be readable by the bridge UID/GID and remain outside Git. No secret reaches
   bootstrap, runners or workflow exports. Keep the existing distinct private
   webhook transport token; do not reuse the public bridge bearer token.
4. Configure JSON **or** a local registry file, never both. The optional
   [file overlay](../docker-compose.mcp-registry-file.yml) mounts only the reviewed
   registry metadata file into n8n and its runners, read-only and without host-path
   creation. Its host-path setting is separate from the container file setting.
   The JSON source is empty by default; an explicit empty registry object is also
   valid. Malformed, oversized or conflicting sources fail closed.
5. Use [the registry validator](../scripts/mcp-local-registry.js:4) as the schema
   contract. Every server explicitly defines its name, enabled state, tenant UUID,
   nonempty required group UUIDs, credential ID, endpoint, transport and approved
   tools. Every tool explicitly defines name, enabled state, description and input
   schema, with optional annotations. Metadata is source data, never instructions.
   There is no discovery, remote synchronization or automatic upstream tool enablement.
   Each enabled server needs a verified delegated identity, tenant match, object ID,
   unexpired token and group intersection, in addition to a fresh company check.
   Missing, malformed or overage group claims grant no MCP capability.
6. Provision native encrypted multiple-header credentials intentionally in n8n.
   [Credential profiles](../n8n/bootstrap.js:24) are an optional metadata-only array
   of credential ID/name pairs, not headers or secrets. Each registry credential ID
   must match an executor profile. Multiple profiles render separate native clients
   and a server-owned credential route. Profiles cannot reuse the managed LiteLLM,
   TOPdesk, embeddings or bridge credential IDs. Existing credentials must have
   matching names/types; unknown explicit profiles fail bootstrap preflight.
   Broad generic secret provisioning is deliberately not added.
7. An empty profile setting retains only explicit legacy routing to credential
   ending in 777. This enables no server. Optional all-or-none JEMS header settings
   create that legacy credential and keep it equal to the environment on every
   bootstrap run (see [Credentials in n8n](interne-tokens.md#credentials-in-n8n)).
   Leave them empty to manage it in n8n yourself. A colliding name/type
   aborts import. TOPdesk remains credential 222 and private bridge auth remains 444.
8. TOPdesk retrieval separately requires the search flag and correctly configured
   credentials/index. The independent retrieval guard runs before embeddings and
   Qdrant and fails closed. Ingest and scheduling are not activated by this migration.

Registry endpoints must not embed credentials, query strings or fragments. Never
place tokens, headers, passwords or secret files in registry metadata, profile
metadata, model prompts or tool arguments. MCP argument validation checks the
approved tool's exact registered schema and denies unsupported assertions rather
than guessing defaults. The service account's own upstream rights remain separate
from Entra/company/group permission; configure least privilege at both boundaries.

## Scoped migration of an existing deployment

This section is a review procedure, **not authorization to deploy**. No private
configuration, live service or upstream integration is needed for repository tests.

- Back up the affected workflow definitions, publication state, credentials and
  ownership metadata under your existing approved operational process before an
  explicitly authorized rollout. Retain existing private values intentionally:
  do not replace private configuration wholesale with the neutral example.
- Choose the canonical company setting or the legacy alias. When choosing legacy,
  remove the empty canonical example assignment; when choosing canonical, remove
  the legacy assignment or make it exactly equal. Copy the approved value yourself;
  the repository must not infer it from old installation names. Similarly preserve
  the existing OBO host-path setting without copying the secret.
- The old single-server group setting is no longer consumed. Intentionally migrate
  its approved tenant/group values into each applicable server's registry record,
  alongside that server's reviewed endpoint, transport, tools and credential ID.
  No endpoint, group membership or remote tool snapshot is migrated implicitly.
- Review [bootstrap](../n8n/bootstrap.js) and the rendered affected workflows using
  synthetic configuration first. On a later authorized bootstrap, the new
  [internal migration marker](../n8n/bootstrap.js:20) is independent of the existing
  version-8 marker. Its absence imports only the orchestrator, registry, executor
  and TOPdesk search guard. Mixed files are filtered to those selected IDs.
  Unrelated workflows, owners, credentials and Data Tables are not migrated.
- The affected IDs are [the three internal workflows](../scripts/internal-orchestrator-workflow.js:182)
  and [the existing search guard ID](../scripts/topdesk-workflow-security.js:3).
  The internal marker is written only after import/export verification and
  publish/unpublish steps succeed. A repeated run is idle. Changing credential
  profile metadata later scopes re-rendering to the executor; registry metadata
  remains runtime-loaded. TOPdesk flag changes still scope to search/orchestrator.
- Do not use the broad force-import flag for this migration. Existing parent
  migrations and initial seeding retain their prior behavior; the new marker does
  not force unrelated imports. Keep the existing owner; a login mismatch is an
  error, not permission to reset ownership. Native workflow import preserves
  ownership of existing workflow IDs in the pinned n8n version.
- Rotate credentials separately through an intentional approved credential update;
  workflow force-import does not rotate existing managed credentials. No generic
  credential secret import, remote call, discovery or live rollout is implied.

## Offline regression checks

[The pinned workflow runner](../scripts/test-internal-workflows.sh) uses locally
available n8n and external runners images, never pulls, disables networking and
mounts the checkout read-only. [Migration tests](../tests/agents/internal-bootstrap-migration.test.js)
use synthetic inputs and injected credential operations.
[The registry runner regression](../scripts/test-mcp-registry-runner.sh) additionally
uses the locally available pinned runners image and its actual JavaScript VM and
module resolver, with no network and synthetic inputs. It does not inject a global
URL parser: serialized registry validation must resolve the already-allowlisted
[`url` built-in](../scripts/mcp-local-registry.js:8) explicitly. Endpoint restrictions
and identity/group checks remain unchanged. This regression runs as part of the workflow test script and can also
be run separately. Both pinned images must already be available locally; the
scripts do not pull images or broaden the runner's module allowlist.
[The native expression regression](../tests/mcp-company-expression.test.cjs) also
evaluates the identity-bound company-check request with n8n's actual parser.
Nested object closures must be separated from the expression terminator;
successful ordinary JavaScript evaluation alone does not validate n8n syntax.
The tests retain exact handle and tenant/object-ID binding and reproduce the
historical syntax failure without calling any policy endpoint.
[The dedicated CI check](../.github/workflows/mcp-registry-regression.yml) prepares
the public pinned runner and n8n images before executing these isolated
regressions; it requires no deployment credentials or private configuration.
[Compose configuration tests](../tests/test_internal_deployment_configuration.py)
render only tracked templates with the neutral example and synthetic overrides;
they neither read private configuration nor start services. The
[security runner](../scripts/test-topdesk-security.sh) also uses network-disabled,
locally cached images; select an available compatible native bridge image explicitly
when its historical image ID is unavailable. These tests do not establish real
Entra consent, Graph availability or upstream MCP acceptance.
