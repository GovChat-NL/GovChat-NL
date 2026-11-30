#!/bin/sh
# Builds and runs only disposable test containers; no production workflow imports.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.."
image=govchat-versimpelaar-tests:local
docker build -t "$image" services/admin-overlay/admin
docker run --rm --network none --user 0 --entrypoint node \
  -e NODE_PATH=/app/node_modules -e VERSIMPELAAR_TEST_SERVER_RUNTIME=true \
  -v "$(pwd):/work:ro" -w /work "$image" --test tests/versimpelaar/*.test.js
docker run --rm --network none --user 0 --entrypoint node \
  -v "$(pwd):/work:ro" -w /work docker.n8n.io/n8nio/n8n:2.25.7 \
  --test tests/versimpelaar/n8n-runtime.test.js
