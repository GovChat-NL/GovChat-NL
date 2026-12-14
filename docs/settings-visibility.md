# Settings visibility and enforced defaults

## Visibility is not authorization or data deletion

The opt-in LibreChat v0.8.9 route has its own catalog; see
[settings-visibility-v0.8.9.md](settings-visibility-v0.8.9.md).

The complete native settings registry is inventoried for LibreChat v0.8.8, commit
e8f3be08623663d4ad7f7241e693c94469b63bb0. There are 73 native entries in seven tabs,
plus 62 separately configurable nested preference/form/detail targets. All settings,
including unavailable, conditional and role-dependent entries, have their own
visibility variable. The source inventory also describes supporting workflow
controls: options, dynamic records, verification steps, cancel/close/navigation
and status presentations are not new persistent application preferences.

The runtime patch filters the native React registry before mounting, including
search results. It does not match translated labels, observe the DOM, or use CSS
to hide already-rendered controls. Empty sections/tabs disappear. A selected tab
that becomes unavailable falls back to the first available tab, including when
General is hidden. When all tabs are hidden, the close/search shell remains usable.
The policy works without the proxy overlay and independently of minimal UI mode.
Original upstream role/configuration predicates remain authoritative: showing a
setting cannot grant access to a feature.

## Defaults and native values

| Setting | Default visibility | Value/execution enforcement |
| --- | --- | --- |
| atCommand | Hidden | Existing native store slot is a constant-false writable Recoil selector. |
| modularChat | Hidden | Existing native store slot is a constant-false writable Recoil selector. |
| referenceSavedMemories | Hidden | Native memory.disabled: true in the deployment YAML. |
| Langfuse, all Account settings | Hidden | No value change; no generic Langfuse-backend disablement. |
| Revoke all provider keys, delete TTS cache, delete all chats | Hidden | No mutation/deletion; API authorization remains unchanged. |
| Other settings | Visible | Native values and original defaults/preferences remain unchanged. |

Upstream has **no native server configuration for atCommand or modularChat**.
Changing their local-storage defaults is insufficient: old saved true values win.
The minimal compatibility code therefore replaces exactly these two native store
slots, before first render. Reads always return false and setters cannot enable
them, while previously stored values are neither read nor overwritten. There are
**no new parallel enable/disable environment switches**. Making the controls
visible does not enable the functions; the visible switches remain false.

Memory uses upstream's existing server execution guard, not a second preference
flag. The supplied YAML explicitly disables memory, overriding old personalization
preferences and configured extraction agents. Existing memories are retained.
Administrators deliberately re-enabling memory must use native memory.disabled:
false (in their own YAML), and separately expose the preference if desired. An
alternate CONFIG_PATH is authoritative and must carry the same native memory
policy; the visibility patch never overwrites mounted YAML or user documents.

Hiding build-detail rows is not redaction of the diagnostics-copy payload. Hide
the diagnostics-copy target too if the copy action should not expose those
details. Hiding Langfuse status does not stop native connection tests when an
administrator explicitly exposes/mounts the connection form. Shared provider-key
forms use the same field visibility wherever their native dialog is opened.

## Deployment and configuration

Use the complete public [.env.settings-visibility.example](../.env.settings-visibility.example)
and [generated catalog](settings-visibility-catalog.md). Merge only desired values
into the deployment environment; do not replace an existing deployment environment
with the sample. The Compose override explicitly forwards **every** catalog variable
to LibreChat. Setting a host variable without this override does not configure the
container. Kubernetes/other deployments must mount the three runtime files and
invoke the settings script before the backend starts, just like the branding wrapper.

Variable structure:

- GOVCHAT_SETTINGS_TAB_…_VISIBLE: whole tab.
- GOVCHAT_SETTINGS_SECTION_…_VISIBLE: tab-qualified section.
- GOVCHAT_SETTINGS_ITEM_…_VISIBLE: individual native entry or nested target.

Identifiers are language-independent; camelCase becomes UPPER_SNAKE_CASE and
dotted IDs become underscores. Only exact true/false values are accepted. Unset
or empty means the documented default. Invalid values and unknown variable names
fail startup with the variable name, never secret values. Parent visibility wins:
an individually visible item cannot revive its hidden section or tab.

Examples (environment assignments, all visibility-only):

    GOVCHAT_SETTINGS_ITEM_THEME_VISIBLE=false
    GOVCHAT_SETTINGS_ITEM_FORK_SETTINGS_SPLIT_AT_TARGET_VISIBLE=false
    GOVCHAT_SETTINGS_SECTION_CHAT_PROMPTS_VISIBLE=false
    GOVCHAT_SETTINGS_TAB_SPEECH_VISIBLE=false
    GOVCHAT_SETTINGS_ITEM_AVATAR_VISIBLE=true
    GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_VISIBLE=true

Exposing one Account setting makes the tab reappear only if its native predicate
permits it. Exposing Langfuse cannot grant Langfuse connection access. Normal and
minimal mode may have different native permissions/features; the visibility policy
is identical in both and never activates features hidden by minimal mode.

After changing configuration, recreate the LibreChat container using the existing
deployment's normal procedure. A proxy-only reload is not enough. No database
migration or preference-reset job is required. On restart, immutable private
original-chunk backups are used, so policies are reapplied rather than patched on
top of themselves. Backups are container-local, not repository/user-data files.

## Upgrade compatibility and cache behavior

The patch uses Acorn already present in the pinned image; no runtime downloads or
frontend rebuild are needed. It validates all 73 entry IDs/order, structural leaf
matches, native selector/context/tab-fallback contracts and service-worker support.
An unsupported image fails startup instead of silently exposing hidden settings.

Updated JavaScript has consistent gzip/Brotli variants. A policy-derived revision
is applied to the module URL graph, HTML entry, and Workbox precache URLs, so old
hashed upstream filenames do not return stale unpatched code. Existing open pages
must be refreshed after deployment; this is not an authorization boundary for
already-open clients or deliberate direct API access.

Before updating the LibreChat pin:

1. Inspect the entire upstream registry **and composite controls**, not just translations.
2. Regenerate the catalog using the maintainer generator with a clean matching upstream checkout.
3. Review additions/defaults/conditions and update structural fingerprints deliberately.
4. Run the pinned-image tests, startup/compression/cache tests and Chromium smoke.
5. Review native memory execution and preference paths again. If upstream gains
   native enforced settings, replace the two targeted compatibility selectors with
   those native controls rather than adding parallel switches.

## Validation and limitations

The test suite covers every variable's boolean/invalid/empty/default behavior,
unique identifiers, complete native registry matching, independent entry/leaf
hiding, parent cascading, role-predicate preservation, conditional/empty tabs,
and old saved preferences plus attempted writes. Real-image tests verify memory
disablement, startup in both modes, idempotence and compressed/cache assets.

The real Chromium smoke serves the native upstream application over loopback with
fixture API responses. It exercises Dutch/English, USER/ADMIN, normal/minimal
native interface fixtures, old saved true preferences, search, focus trapping,
hidden controls, independent Theme/fork leaves and hidden-General fallback.
It is **not** a production-backend, SSO, live Langfuse, mobile-device or full
end-to-end deployment test. Stateful-code settings are absent in the browser
fixture; their catalog and structural leaves are tested against the real image.
The many provider/security workflow variants are inventoried and structurally
tested, not exhaustively clicked in a live browser.

Relevant regression: a same-offset bundle insertion once attached registry
filtering to the subsequent tab assignment. Real browser smoke caught it; an AST
attachment regression now checks that filtering belongs to the registry initializer.

Exact final test results are recorded in the pull request; do not infer success
from the presence of a test or this document alone.
