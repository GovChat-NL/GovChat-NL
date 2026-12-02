#!/bin/sh
set -eu

# Local, disposable pinned image only: never pull, contact external systems,
# modify the running n8n container, or write into the checkout.
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
image=${GOVCHAT_N8N_TEST_IMAGE:-docker.n8n.io/n8nio/n8n:2.25.7}
docker image inspect "$image" >/dev/null
docker run --rm --pull never --network none --user 0 -v "$root:/work:ro" -w /work --entrypoint /bin/sh "$image" -c '
set -eu
dist=$(find /usr/local/lib/node_modules/n8n/node_modules/.pnpm -path "*/@n8n/n8n-nodes-langchain/dist/nodes/tools/ToolCalculator/ToolCalculator.node.js" | head -1)
test -n "$dist"
dist=${dist%/nodes/tools/ToolCalculator/ToolCalculator.node.js}
mkdir -p /opt/govchat
cp /work/scripts/n8n-orchestrator-tool-policy.js /opt/govchat/
cp /work/scripts/n8n-toolCalculator.patched.js "$dist/nodes/tools/ToolCalculator/ToolCalculator.node.js"
cp /work/scripts/n8n-createAgentSequence.patched.js "$dist/nodes/agents/Agent/agents/ToolsAgent/V3/helpers/createAgentSequence.js"
node --test tests/agents/internal-orchestrator-workflow.test.js tests/agents/mcp-hub-minimal.test.js tests/agents/topdesk-orchestrator.test.js tests/agents/openbesluitvorming-statistics-workflow.test.js tests/agents/pr13-bootstrap-integration.test.js tests/agents/orchestrator-chronology.test.js tests/agents/workflow-function-source.test.js tests/orchestrator/prompt-management.test.js tests/orchestrator/n8n-utility-integration.test.js tests/document-context.test.js tests/image-edit-workflow.test.js tests/topdesk-n8n-runtime.test.cjs tests/mcp-company-expression.test.cjs
node tests/agents/validate-workflows.js
'

# Registry code must also execute in the actual external runner sandbox.
sh "$root/scripts/test-mcp-registry-runner.sh"
