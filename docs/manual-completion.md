# Manual integration and security boundaries

## Components

- [manual-model.js](../services/admin-overlay/admin/lib/manual-model.js): validated model, sanitizer and audience-specific compilation.
- [manual-store.js](../services/admin-overlay/admin/lib/manual-store.js): private draft/live state, optimistic revisions, explicit publishing/reset and fail-closed recovery.
- [manual-context.js](../services/admin-overlay/admin/lib/manual-context.js): current authenticated native configuration and permission resolution.
- [manual-routes.js](../services/admin-overlay/admin/lib/manual-routes.js): authenticated browser reads, private administration and bounded internal-agent reads.
- [manual-tools.js](../services/admin-overlay/admin/lib/manual-tools.js): tool applicability and visibility, independent of connection health.
- [manual-source-status.js](../services/admin-overlay/admin/lib/manual-source-status.js): optional bounded statistics from the fixed service origin; no upstream diagnostics in the projected result.
- [native source integration](../overlay/native/README.md): entrypoints, detached question submission and autosave retention over the pinned public release.

## Security contract

Public activation metadata contains flags and revision information, not the content catalogue. Browser reads validate current authentication and derive capabilities/rights server-side. Client-selected roles, identities and forwarded proofs are not authorization. Internal agent reads require service authentication and request-bound native user context. Service credentials remain private deployment configuration.

Unknown or revoked identity/configuration fails closed. Hidden chapters/topics and their references cannot be restored by a more permissive child flag. The internal error catalogue is excluded from every browser/print/search projection. Failed storage writes and stale revisions cannot silently publish old or partially updated content.

Content editing does not authorize the underlying tools, source documents, prompt sharing or operational policy. No model, retention, privacy, provider-health or availability guarantee is inferred from manual text. Organization data belongs to reviewed deployment configuration.

## Verification scope

The repository includes unit/API fixtures, native source replay and mocked composer/submission/autosave tests. They test contracts without an actual account or live model run. Synthetic browser fixtures exercise geometry/navigation and fail-closed missing-hook behavior; they are not end-to-end native acceptance. [Developer checks](manual-development.md) describe reproduction and the typecheck baseline limitation. Adding a build recipe does not deploy or recreate a service.
