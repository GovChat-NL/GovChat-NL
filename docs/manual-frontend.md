# User manual frontend

The chat, start page and policy-guide entrypoints share the authenticated manual modal in [help.js](../overlay/src/shared/help.js). Native entrypoints require the [optional native build](../overlay/native/README.md); the native disclaimer and legal links remain upstream-controlled.

## Navigation and layout

- Chapter/topic navigation remains local to the modal. It does not change chat routing, reset the draft or send a chat message.
- Repeated topic selection preserves overview/header nodes, collapse state and surrounding scroll geometry. The article pane resets its own scroll for a selected topic. Unchanged authorization rechecks preserve existing nodes instead of blanking the DOM.
- Concurrent authentication refreshes are coalesced; ordinary local navigation does not trigger repeated authentication requests.
- Tools and Information retrieval use one collapsible plain list of permitted entries, without health badges or nested category collapses.
- Desktop resizing uses eight anchored borders/corners and keyboard controls. Fullscreen and narrow mobile layouts hide resize handles. Focus and close behavior remain accessible.
- Lookup, search and print use the same permission-filtered browser content. Internal error articles never appear in these surfaces.

## Ask the chatbot

[manual-handoff.js](../overlay/src/shared/manual-handoff.js) requests the primary native composer adapter. [useManualComposer.ts](../overlay/native/useManualComposer.ts) verifies the current account, manual revision, composer scope/epoch, live draft and blocked state before delegating one explicit question to native submission.

One click sends the manual question without overwriting or consuming the draft, staged files, quotes or skills. The submission/autosave integration preserves native draft ownership and current edits across run transitions. A refused or unknown outcome is not automatically retried; stale snapshots cannot produce duplicate sends. Ordinary native composer submissions retain their existing behavior.

Missing adapters, changed context, logout, disabled manual or a running/blocked composer fail closed. The UI does not simulate a send by clicking native controls or clearing/restoring the textarea. Tests for overlay-only browser fixtures intentionally isolate the adapter and therefore do not prove native end-to-end sending.

See [developer checks and coverage](manual-development.md).
