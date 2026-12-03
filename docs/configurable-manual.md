# Configurable user manual

## Enable and configure

The manual is disabled by default. Automatic opening is independent and defaults to never. It does not enable chat, tools or other LibreChat product permissions.

1. Configure the manual in the authenticated administration editor. Save a draft, preview it and publish it explicitly. Imported deployment content starts as a draft; restarting does not replace the live publication with bundled defaults.
2. Keep the hard-disable flag false if activation is permitted. Setting [GOVCHAT_MANUAL_HARD_DISABLED](../services/admin-overlay/admin/server.js) to true overrides a published enabled model.
3. Keep [GOVCHAT_MANUAL_USER_CONTEXT](../services/admin-overlay/admin/server.js) enabled for request-bound native user/agent rights. Do not replace it with browser-supplied roles or account IDs.
4. An optional [GOVCHAT_MANUAL_CONFIG_FILE](../services/admin-overlay/admin/server.js) imports deployment defaults from a private mounted file. Store manual state outside public assets. Keep secrets and deployment-specific organization data outside the repository and native build context.
5. Recreate affected containers after changing environment variables or mounts; a restart retains their previous environment. Rebuild images after changing image-bundled code. Publish editor changes to update the live revision.
6. Use the optional [native build recipe](../scripts/manual-native.Dockerfile) for native footer/menu/mobile entrypoints and one-click question submission. See [native integration](../overlay/native/README.md).

## Native request authority and agent transport

[librechat-manual-context-preload.js](../scripts/librechat-manual-context-preload.js) installs authority only in the native API process, not npm or cross-env launchers. [librechat-manual-lifecycle.js](../scripts/librechat-manual-lifecycle.js) keeps a resumable POST acknowledgement separate from its owned generation: startup failure, incoming abort, last-subscriber disconnect, provider abort and the exact owned terminal claim revoke proof. The three-minute deadline is never renewed. Single bridge binding, capacity/read bounds and fresh identity/role checks remain mandatory; missing or revoked user proof cannot fall back to common context. Only the original bounded User-Agent is forwarded; no browser identity is fabricated.

[docker-compose.yml](../docker-compose.yml) mounts the lifecycle and all context dependencies read-only before Node startup, plus fixed public tool/app metadata and the configured orchestrator workflow. Native and admin feature readers use the same image-tool and TOPdesk flags. Port 3091 stays internal; do not publish it to the host. The bridge destination remains the fixed generic service, not a request-selected URL.

[orchestrator-manual-workflow.js](../scripts/orchestrator-manual-workflow.js) preserves the existing manual tool ID/name and both agent connections while using the builtin HTTP tool with explicit JSON content. Only the request string comes from the model. The backend URL, server-environment Bearer credential and three original webhook proof headers are hidden fixed expressions; no external Code runner receives credentials. Strict schema, size, action, forgery and rights validation remains in the internal backend. Responses must cite the exact received title/href as a Markdown source link; errors produce safe unavailability guidance to Problems, not internal diagnostics.

The retained [reader export](../agents/n8n/workflows/govchat-manual-read.json) keeps its workflow/node IDs for compatible private callers but now uses builtin Set/HTTP/Set nodes, explicit JSON content and same-owner caller policy. Missing proof remains empty and is rejected by user-context backend verification. [Deployment migration](../scripts/internal-orchestrator-workflow.js) restores manual prompt/tool integration after the shared common-prompt reset. Existing seeded installations must explicitly reimport the updated exports using the supported [bootstrap force setting](../n8n/bootstrap.js:473); existing seed markers alone do not prove that new templates were installed.

## Assistant guidance and lookup fallback

On desktop, the **Handleiding** button is next to the footer text below the chat
input, not a question-mark icon. Mobile has a separate manual button at the bottom
right; the account menu's Help & FAQ can also open the enabled manual. These are
fixed UI entrypoints, not passage citations. The assistant must describe visibility
conditionally when the current user's enabled state is unknown.

The deployed environment masterprompt may still contain the exact obsolete phrase
“handleiding via het vraagteken rechtsonder”. The authenticated
[runtime prompt route](../services/admin-overlay/admin/lib/orchestrator-prompt-routes.js)
replaces only that phrase in its model-facing copy with the manual button below the
chat input; the shared technical prompt supplies the full desktop/mobile detail.
This applies to environment and admin overrides, preserves the remaining policy
and length bound, and never writes private configuration. Admin reads and stored
bytes remain exact. Administrators should also review that old sentence in their
own masterprompt; unrelated references to other applications are not rewritten.

The shared manual prompt and tool description distinguish an empty search result,
a stale publication revision and chatbot-tool unavailability. An empty result does
not make the whole manual unavailable. A stale revision requires a fresh table of
contents or search before using newly returned IDs, revisions and links. A missing,
disabled or unreachable tool does not prove the browser manual is unavailable:
suggest the manual button conditionally, and Problems only if the manual opens.
Keep source restrictions, current-user authorization and safe error handling intact.

Both orchestrator routes receive these instructions from the
[manual workflow builder](../scripts/orchestrator-manual-workflow.js). Its migration
replaces previous prompt literals in place and is repeat-safe; the checked-in
workflow export must be updated too. Existing installations need an explicit
workflow reimport after review (see the bootstrap instructions above); a PR does
not change a running n8n workflow or an administrator's stored organization masterprompt.
The runtime compatibility fix also requires deployment of the updated admin backend.

## Model and publication

[manual-model.js](../services/admin-overlay/admin/lib/manual-model.js) validates and compiles one model for browser, internal agent and administrator audiences. [manual-store.js](../services/admin-overlay/admin/lib/manual-store.js) manages draft/live revisions, revision conflicts, explicit reset, history and fail-closed private storage. Admin overrides take precedence over deployment defaults and the selected profile. Explicit empty strings and false values are preserved.

The model includes schema version, enabled/agent-enabled flags, automatic-opening policy, profile, organization placeholders, ordered chapters/topics, visibility maps and the internal error catalogue. IDs and aliases remain stable; hidden destinations are removed from links. The generic profile has no organization contacts or operational guarantees. Deployment-specific branding and contact information must be reviewed and configured privately.

### Application name and optional contacts

The manual service receives the same application-title environment setting as the chat interface through [docker-compose.yml](../docker-compose.yml:1132). When configured, it is authoritative for the application-name placeholder in browser reads, agent reads, previews, imports and rollbacks, including previously saved publications. The editor displays the name as read-only and identifies its environment source. Without that setting, the existing manual/profile name and explicit empty-value semantics remain unchanged. Literal technical error codes are not renamed.

Standalone contact or policy-link paragraphs with an unset organization value are omitted rather than rendered with empty labels or links. The default content always explains the fallback: use the organization’s helpdesk, intranet or incident procedure. Legacy paragraphs combining several contacts display “Niet ingesteld” for a missing link without removing configured contacts.

### Updating existing content

The reviewed chapter source is [manual-content.json](manual-content.json). Regenerate both bundled defaults with [build-manual-content.py](../scripts/build-manual-content.py). An image rebuild or restart does **not** replace an existing draft or live manual. To adopt the improved wording, export/back up current content, reset the chapter field to inherited defaults in the editor, compare the preview, reapply any local chapter customization and publish explicitly. Existing deployment-file chapter overrides remain inherited until that private file is also updated. Application-name interpolation and empty-link handling apply on reads without silently publishing new chapter content.

Content is allowlist-sanitized. Scripts, event handlers, active embeds and arbitrary attributes are rejected. Organization placeholders are escaped as text. Links cannot contain credentials or executable schemes. User-visible capabilities and prompt use/create/edit/share/public-share guidance require current authenticated native configuration and rights; unknown evidence does not grant access. Configured tools do not attest provider health or source-document permissions.

## Current content and audiences

Generic guidance covers AI basics, practical questions, FAQ, prompt workflows and authorized tools. It links to public LibreChat documentation where appropriate. The browser receives permitted chapters/topics only: the 694-article error catalogue is internal agent/admin reference material and is excluded from browser document, lookup, search and print output. Existing catalogue IDs and source inventory counts are preserved.

Tools and Information retrieval form one plain overview with a single collapse control. Nine permitted tools can be shown; denied, disabled, unknown or hidden entries are filtered. No connection-health badges are rendered. Health projection defaults to false; its isolated backend module and tests do not change the current UI contract.

Optional source statistics are bounded, omit diagnostics and cannot determine rights or tool health. OpenBesluitvorming statistics use one fixed operator-configured origin implemented in [manual-source-status.js](../services/admin-overlay/admin/lib/manual-source-status.js). Only private deployment environment configuration supplies that origin; model/browser inputs cannot choose it. URL credentials, paths, queries and fragments are rejected. Missing configuration or evidence leaves optional counts absent.

See [frontend behavior](manual-frontend.md), [integration boundaries](manual-completion.md) and [developer checks](manual-development.md).
## Central library documentation

The existing capability-filtered central-library topic is grounded in the
[manual source](../scripts/build-manual-content.py:118). See the
[user guide](document-library-user-guide.md) and [operator guide](document-library.md).
Library activation does not silently rewrite imported/published manual content;
review the draft and explicitly publish using the existing manual lifecycle.
