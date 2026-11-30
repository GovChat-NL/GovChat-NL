# Configurable user manual

## Enable and configure

The manual is disabled by default. Automatic opening is independent and defaults to never. It does not enable chat, tools or other LibreChat product permissions.

1. Configure the manual in the authenticated administration editor. Save a draft, preview it and publish it explicitly. Imported deployment content starts as a draft; restarting does not replace the live publication with bundled defaults.
2. Keep the hard-disable flag false if activation is permitted. Setting [GOVCHAT_MANUAL_HARD_DISABLED](../services/admin-overlay/admin/server.js) to true overrides a published enabled model.
3. Keep [GOVCHAT_MANUAL_USER_CONTEXT](../services/admin-overlay/admin/server.js) enabled for request-bound native user/agent rights. Do not replace it with browser-supplied roles or account IDs.
4. An optional [GOVCHAT_MANUAL_CONFIG_FILE](../services/admin-overlay/admin/server.js) imports deployment defaults from a private mounted file. Store manual state outside public assets. Keep secrets and deployment-specific organization data outside the repository and native build context.
5. Recreate affected containers after changing environment variables or mounts; a restart retains their previous environment. Rebuild images after changing image-bundled code. Publish editor changes to update the live revision.
6. Use the optional [native build recipe](../scripts/manual-native.Dockerfile) for native footer/menu/mobile entrypoints and one-click question submission. See [native integration](../overlay/native/README.md).

## Model and publication

[manual-model.js](../services/admin-overlay/admin/lib/manual-model.js) validates and compiles one model for browser, internal agent and administrator audiences. [manual-store.js](../services/admin-overlay/admin/lib/manual-store.js) manages draft/live revisions, revision conflicts, explicit reset, history and fail-closed private storage. Admin overrides take precedence over deployment defaults and the selected profile. Explicit empty strings and false values are preserved.

The model includes schema version, enabled/agent-enabled flags, automatic-opening policy, profile, organization placeholders, ordered chapters/topics, visibility maps and the internal error catalogue. IDs and aliases remain stable; hidden destinations are removed from links. The generic profile has no organization contacts or operational guarantees. Deployment-specific branding and contact information must be reviewed and configured privately.

Content is allowlist-sanitized. Scripts, event handlers, active embeds and arbitrary attributes are rejected. Organization placeholders are escaped as text. Links cannot contain credentials or executable schemes. User-visible capabilities and prompt use/create/edit/share/public-share guidance require current authenticated native configuration and rights; unknown evidence does not grant access. Configured tools do not attest provider health or source-document permissions.

## Current content and audiences

Generic guidance covers AI basics, practical questions, FAQ, prompt workflows and authorized tools. It links to public LibreChat documentation where appropriate. The browser receives permitted chapters/topics only: the 694-article error catalogue is internal agent/admin reference material and is excluded from browser document, lookup, search and print output. Existing catalogue IDs and source inventory counts are preserved.

Tools and Information retrieval form one plain overview with a single collapse control. Nine permitted tools can be shown; denied, disabled, unknown or hidden entries are filtered. No connection-health badges are rendered. Health projection defaults to false; its isolated backend module and tests do not change the current UI contract.

Optional source statistics are bounded, omit diagnostics and cannot determine rights or tool health. OpenBesluitvorming statistics use one fixed operator-configured origin implemented in [manual-source-status.js](../services/admin-overlay/admin/lib/manual-source-status.js). Only private deployment environment configuration supplies that origin; model/browser inputs cannot choose it. URL credentials, paths, queries and fragments are rejected. Missing configuration or evidence leaves optional counts absent.

See [frontend behavior](manual-frontend.md), [integration boundaries](manual-completion.md) and [developer checks](manual-development.md).
