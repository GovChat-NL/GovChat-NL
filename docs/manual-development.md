# Manual development and verification

## Content and backend checks

[manual-content.json](manual-content.json) is the editable source for reviewed Dutch user-facing chapters. [build-manual-content.py](../scripts/build-manual-content.py) combines it with the separate internal error inventory and generates matching overlay/admin defaults. Edit the source, not either generated copy, then run the builder. Its check mode is read-only. [manual-error-inventory.py](../scripts/manual-error-inventory.py) verifies catalogue coverage against the pinned snapshot; supply an upstream tree for a fresh source comparison.

```sh
python scripts/build-manual-content.py --check
python scripts/manual-error-inventory.py
node --test tests/manual/*.test.js
git diff --check
```

The Node suite needs the dependencies declared by the admin service, including Express and the HTML parser. Use an isolated dependency image with the repository mounted read-only and NODE_PATH pointing to its installed dependencies when they are not installed locally. Some upstream-native tests are optional and skip unless their source/toolchain fixtures are supplied; report skips rather than counting them as passes.

Changed source fingerprints require an explicit review of reachable error codes,
safe recovery guidance, internal-only diagnostics and effective capabilities
before running `python scripts/manual-error-inventory.py --update`, followed by
`python scripts/build-manual-content.py` and both read-only checks above. Do not
refresh digests just to silence CI. The source-by-source library review and its
conservative allowlist decisions are recorded in
[document-library-error-review.md](document-library-error-review.md).

## Native replay

The native backend contracts can run against the pinned runtime without starting LibreChat or publishing ports. [native-context.test.js](../tests/manual/native-context.test.js) checks the actual configuration middleware and request-only header propagation; [native-runtime-lifecycle.test.js](../tests/manual/native-runtime-lifecycle.test.js) exercises actual in-memory owned jobs, subscriber disconnect, abort and terminal finalization. Use a disposable container with networking disabled, a read-only repository mount, and a writable container-only working directory for upstream logging. These are backend contracts, not live authentication or model end-to-end tests.

[native-lifecycle.test.js](../tests/manual/native-lifecycle.test.js) additionally covers the launcher guard, acknowledgement lifetime, exact generation ownership, expiry, capacity, single binding, read limits and asynchronous revocation races. [bootstrap-runtime.test.js](../tests/manual/bootstrap-runtime.test.js) checks deployment-time common-prompt migration, both authenticated branches, idempotence, stream markers and readonly dependency mounts. [n8n-manual-integration.test.js](../tests/orchestrator/n8n-manual-integration.test.js) requires the pinned n8n runtime and invokes its actual builtin HTTP tool/schema with a synthetic captured request; no external server or runner credentials are used.

Extract only native source files from the digest-pinned public image in [manual-native.Dockerfile](../scripts/manual-native.Dockerfile) into a disposable source tree. A stopped container is sufficient; do not launch the application or extract environment files, credentials or runtime fixtures. The replay checker copies allowlisted sources into a temporary tree, applies entrypoints first and the combined composer patch second, and checks unchanged chat-functions semantics.

```sh
python tests/manual/native-source-check.py --source-root ./native-source
MANUAL_NATIVE_SOURCE_ROOT=./native-source node --test tests/manual/native-patch.test.js
```

For the opt-in v0.8.9 route, extract from the v0.8.9 stage and select the release in both checks (`--release v0.8.9` or `MANUAL_NATIVE_RELEASE=v0.8.9`). Release-specific submit and autosave harnesses live in [tests/manual/v0.8.9](../tests/manual/v0.8.9); the composer harness is shared. The prepared `v0.9.0-rc1` contract (no image yet) is checked the same way against a checkout of the upstream release branch, with its submit harness in [tests/manual/v0.9.0-rc1](../tests/manual/v0.9.0-rc1) and the v0.8.9 autosave harness.

[native-source-check.py](../tests/manual/native-source-check.py) requires TypeScript for syntax and mocked native harnesses. An optional command-line dependency image runs only Node with networking disabled and the repository mounted read-only. The source-root and image can also be selected through MANUAL_NATIVE_SOURCE_ROOT and MANUAL_TEST_NODE_IMAGE. No local image/container name is assumed.

[native-patch.test.js](../tests/manual/native-patch.test.js) checks the exact allowlist, malformed counts/offsets/context, drift, before-write validation, idempotence and rollback after injected write failures. Its pinned integration test requires the unpatched source root; metadata tests can run without it. No runtime account or token is needed.

## Build and typecheck boundaries

```sh
docker build -f scripts/manual-native.Dockerfile -t manual-native:test .
docker build -f scripts/manual-native.Dockerfile --build-arg LIBRECHAT_NATIVE_RELEASE=v0.8.9 -t manual-native:v0.8.9-test .
```

The recipe uses the public release's lockfile to restore dev dependencies, builds the Vite client and prunes development packages. Its Dockerfile-specific context permits only the recipe, two patch helpers, combined patch and composer hook. Environment files, Git metadata, runtime snapshots, private preparation files and unrelated sources are excluded. A full image build may require registry/package-network access; source replay alone does not prove that build has completed.

Vite builds and TypeScript transpilation are not full typechecks. The entrypoint baseline has a known AccountSettings line 62 TS2345 diagnostic; this composer change does not modify that component or its role logic. Compare baseline and patched diagnostics using identical dependency/toolchain inputs. A pruned release image may also lack upstream test, benchmark or developer-tool typings. Do not suppress unrelated errors or describe the complete native typecheck as green. Production-root checking should state explicitly if upstream tests/benchmarks are excluded.

## Browser fixture

[browser-ux.py](../tests/manual/browser-ux.py) requires Playwright, an installed Chromium browser and an explicit disposable test-shell origin. Set TEST_EMAIL and TEST_PASSWORD outside the repository. No account file is read and credentials/responses are never printed. Loopback is required unless remote testing is explicitly authorized by the CLI. Requests to other origins and chat-send routes are blocked.

```sh
python tests/manual/browser-ux.py --base-url http://127.0.0.1:3099
```

Manual APIs are synthetic overrides. The fixture blocks native adapter discovery to test missing-hook draft preservation and exercises resize, local navigation, plain tools and mobile geometry. It does not test a live authentication provider, model response, permission backend or native end-to-end question send. Native contract harnesses cover detached-send retention and no-retry behavior separately. Do not run against production or use real customer content.
