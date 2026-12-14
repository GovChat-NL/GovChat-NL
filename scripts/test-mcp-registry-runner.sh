#!/bin/sh
set -eu
# Actual pinned JS runner VM, synthetic inputs, no network or production changes.
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
image=${GOVCHAT_MCP_TEST_RUNNER_IMAGE:-n8nio/runners:2.25.7}
docker image inspect "$image" >/dev/null
docker run --rm --pull never --network none --cap-drop ALL --security-opt no-new-privileges:true \
  -v "$root:/workspace:ro" -w /workspace --entrypoint node "$image" \
  --disallow-code-generation-from-strings --disable-proto=delete \
  --test tests/mcp-registry-runner.test.cjs
