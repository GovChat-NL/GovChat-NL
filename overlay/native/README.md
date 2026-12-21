# Native manual source integration

The optional [Dockerfile](../../scripts/manual-native.Dockerfile) rebuilds the client over a digest-pinned public LibreChat image. No previous custom image or preinstalled composer hook is required.

The build argument `LIBRECHAT_NATIVE_RELEASE` selects the release: `v0.8.8` (default) or the opt-in `v0.8.9`. Each release has its own source fingerprints in both patch helpers and its own composer patch ([v0.8.8](ChatForm.manual-composer.patch), [v0.8.9](ChatForm.manual-composer.v0.8.9.patch)); the composer hook is shared. An unknown release fails before any write.

```sh
LIBRECHAT_NATIVE_RELEASE=v0.8.9 docker compose -f docker-compose.yml -f docker-compose.manual-native-build.yml build librechat
```

This builds `govchat-manual-native:v0.8.9`. Use it for the opt-in route with `LIBRECHAT_V089_IMAGE=govchat-manual-native:v0.8.9`.

## Prepared for v0.9.0

LibreChat v0.9.0 is not released yet. Both patch helpers already carry a source contract for the upstream release branch `v0.9.0-rc1` (`preparedByRelease`), with its own [composer patch](ChatForm.manual-composer.v0.9.0-rc1.patch). It follows v0.8.9 except that the failed-turn card moved to `@librechat/chat`, so the marker now wraps the re-export in the client. There is no image for that branch, so the Dockerfile has no stage for it and it cannot be built yet. The contract is replayed against a source checkout only; see [the look-ahead](../../docs/librechat-vooruitblik.md). When the release is published, record its fingerprints as a new release and add the digest-pinned stage.

## Patch sequence

1. [patch-manual-native.js](../../scripts/patch-manual-native.js) validates exact upstream sources and installs footer/menu/mobile entrypoints and failed-turn markers.
2. [patch-manual-composer.js](../../scripts/patch-manual-composer.js) applies the [combined composer patch](ChatForm.manual-composer.patch) to the entrypoint-patched baseline and installs [useManualComposer.ts](useManualComposer.ts).
3. The release lockfile restores development tools; the native client is built and development dependencies are pruned. Native backend, legal links, disclaimer and ordinary submission remain upstream-controlled.

The combined patch covers exactly ChatForm, useSubmitMessage and useAutoSave. Chat-functions is unchanged and supplies the existing explicit override contract. The patch contains both initial hook integration and final detached-send/autosave retention changes, not an incremental patch against a custom composer build.

## Validation and writes

The composer helper allowlists three source paths and checks before/after SHA-256 fingerprints, hook fingerprint, complete unified-diff sections, counts, offsets and exact context before any writes. Drift, malformed/partial installation and unsafe symlink paths are rejected. Exact completed installations are byte-idempotent.

Files are staged beside their destination and replaced by rename. A later replacement failure triggers rollback of earlier replacements; an incomplete rollback is reported explicitly. This is per-file atomic replacement with best-effort rollback, not a filesystem-wide atomic transaction or protection against a concurrent hostile writer. Build into an isolated source tree.

## Composer contract

The primary form exposes an authenticated adapter only while the manual and composer are eligible. It checks account, revision, scope/epoch and the exact live draft. Direct question submission consumes a snapshot once, delegates one explicit native request, leaves draft/files/quotes/skills untouched and does not retry unknown outcomes. The autosave integration carries current retained draft context through run-start/run-end transitions without replacing concurrent edits or violating tab ownership. Missing or stale adapters fail closed. Normal native submissions preserve their existing reset/consume behavior.

See [frontend behavior](../../docs/manual-frontend.md), [configuration](../../docs/configurable-manual.md) and [source replay/tests/build boundaries](../../docs/manual-development.md). Syntax and mocked harness checks are not a full native typecheck or a deployed browser/model acceptance test.
