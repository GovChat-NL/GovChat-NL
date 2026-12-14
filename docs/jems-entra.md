# JEMS as an optional local MCP example

JEMS is an **optional operator-configured server**, not a built-in registry entry,
populated default, automatic discovery target or deployment prerequisite. This
repository contains no default JEMS endpoint or group allowlist. No actual endpoint
or remote tool snapshot is prescribed here.

Follow [generic internal company deployment](internal-company-deployment.md) for
Entra verification, exact-company policy, local registry configuration, credential
profiles and scoped migration. Preserve the existing login/API configuration and
intentionally migrate old private tenant, group, endpoint and tool values yourself;
do not replace private settings with the neutral example.

If an operator chooses JEMS:

1. Define a reviewed local registry server record with explicit tenant, required
   groups, endpoint, transport and approved tools. Use actual approved metadata from
   an independently authorized review; no remote discovery is performed by bootstrap
   or the registry workflow. Future upstream tools are not enabled automatically.
2. Require both fresh company authorization and server-specific verified delegated
   tenant/object-ID/token/group checks. Group-overage or missing group claims grant
   no capabilities. A group alone does not bypass company policy or grant project
   rights in the upstream service account.
3. Provision a least-privilege encrypted native multiple-header credential. For
   legacy compatibility only, [bootstrap](../n8n/bootstrap.js:299) accepts all three
   optional JEMS secret settings and uses credential ID ending in 777, distinct from
   TOPdesk 222 and private bridge auth 444. The header names are retained by the
   [legacy credential builder](../n8n/bootstrap.js:299), never registry metadata.
   Existing credentials are preserved; name/type collisions fail instead of replacing
   another credential. Generic profiles may reference other operator-provisioned IDs.
4. Empty registry configuration advertises no capabilities. An unavailable service,
   expired/swapped handle, changed company, disallowed tool/schema or MCP error fails
   closed without disclosing raw credential or identity metadata.

The [native executor](../scripts/internal-orchestrator-workflow.js:131) uses only the
server-owned endpoint, transport and credential route. The model supplies registered
server/tool names and schema-valid arguments, not identity, endpoint or credentials.
The External agent never receives MCP/TOPdesk tools; the Internal agent sees only
approved metadata for its authenticated user. Neither workflow performs scheduled
remote synchronization. The historical registry-sync workflow ID now names a local
callable registry workflow.

[Offline checks](../scripts/test-internal-workflows.sh) validate contracts and native
behavior with synthetic data and networking disabled. They do not establish actual
JEMS project permissions, production privacy behavior, Entra consent or upstream
availability. No real JEMS call, live credential import or deployment is authorized
or performed by these repository checks.
