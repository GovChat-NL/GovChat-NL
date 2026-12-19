# GEGENEREERD door scripts/helm-chart.py uit docker-compose.yml. Niet met de hand wijzigen.
#
# De bestanden uit deze repository die Docker Compose als bind mount in de
# containers legt. In Kubernetes kopieert een init-container ze uit dit image
# naar een leeg volume, en mounten de containers ze op dezelfde plek als in Compose.
FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2

COPY --chmod=a+rX VERSION /bestanden/VERSION
COPY --chmod=a+rX agents /bestanden/agents/
COPY --chmod=a+rX bridge/models.json /bestanden/bridge/models.json
COPY --chmod=a+rX functionaliteiten /bestanden/functionaliteiten/
COPY --chmod=a+rX librechat.yaml /bestanden/librechat.yaml
COPY --chmod=a+rX litellm/config.yaml /bestanden/litellm/config.yaml
COPY --chmod=a+rX litellm/govchat_uitwijkmodel.py /bestanden/litellm/govchat_uitwijkmodel.py
COPY --chmod=a+rX n8n/bootstrap.js /bestanden/n8n/bootstrap.js
COPY --chmod=a+rX n8n/task-runners.json /bestanden/n8n/task-runners.json
COPY --chmod=a+rX nginx/librechat-overlay.conf /bestanden/nginx/librechat-overlay.conf
COPY --chmod=a+rX nginx/trusted-proxies.conf /bestanden/nginx/trusted-proxies.conf
COPY --chmod=a+rX nginx/trusted-proxies.geo /bestanden/nginx/trusted-proxies.geo
COPY --chmod=a+rX overlay/defaults /bestanden/overlay/defaults/
COPY --chmod=a+rX overlay/minimal.css /bestanden/overlay/minimal.css
COPY --chmod=a+rX overlay/src /bestanden/overlay/src/
COPY --chmod=a+rX scripts/bridge-manual-context-preload.js /bestanden/scripts/bridge-manual-context-preload.js
COPY --chmod=a+rX scripts/bridge-project-context-preload.js /bestanden/scripts/bridge-project-context-preload.js
COPY --chmod=a+rX scripts/govchat-heartbeat.js /bestanden/scripts/govchat-heartbeat.js
COPY --chmod=a+rX scripts/govchat-retention-policy.js /bestanden/scripts/govchat-retention-policy.js
COPY --chmod=a+rX scripts/govchat-retention-worker.js /bestanden/scripts/govchat-retention-worker.js
COPY --chmod=a+rX scripts/govchat-user-data.js /bestanden/scripts/govchat-user-data.js
COPY --chmod=a+rX scripts/internal-orchestrator-workflow.js /bestanden/scripts/internal-orchestrator-workflow.js
COPY --chmod=a+rX scripts/librechat-link-preview-preload.js /bestanden/scripts/librechat-link-preview-preload.js
COPY --chmod=a+rX scripts/librechat-link-preview.js /bestanden/scripts/librechat-link-preview.js
COPY --chmod=a+rX scripts/librechat-manual-context-preload.js /bestanden/scripts/librechat-manual-context-preload.js
COPY --chmod=a+rX scripts/librechat-manual-lifecycle.js /bestanden/scripts/librechat-manual-lifecycle.js
COPY --chmod=a+rX scripts/librechat-orchestrator-name-preload.js /bestanden/scripts/librechat-orchestrator-name-preload.js
COPY --chmod=a+rX scripts/librechat-orchestrator-name.js /bestanden/scripts/librechat-orchestrator-name.js
COPY --chmod=a+rX scripts/librechat-project-context-preload.js /bestanden/scripts/librechat-project-context-preload.js
COPY --chmod=a+rX scripts/librechat-project-context.js /bestanden/scripts/librechat-project-context.js
COPY --chmod=a+rX scripts/librechat-speech-language-preload.js /bestanden/scripts/librechat-speech-language-preload.js
COPY --chmod=a+rX scripts/librechat-speech-language.js /bestanden/scripts/librechat-speech-language.js
COPY --chmod=a+rX scripts/librechat-tika-upload-preload.js /bestanden/scripts/librechat-tika-upload-preload.js
COPY --chmod=a+rX scripts/librechat-tool-event-overlay.js /bestanden/scripts/librechat-tool-event-overlay.js
COPY --chmod=a+rX scripts/librechat-tool-event-preload.js /bestanden/scripts/librechat-tool-event-preload.js
COPY --chmod=a+rX scripts/librechat-tool-event-protocol.js /bestanden/scripts/librechat-tool-event-protocol.js
COPY --chmod=a+rX scripts/librechat-tool-labels.js /bestanden/scripts/librechat-tool-labels.js
COPY --chmod=a+rX scripts/manual-request-authority.js /bestanden/scripts/manual-request-authority.js
COPY --chmod=a+rX scripts/mcp-local-registry.js /bestanden/scripts/mcp-local-registry.js
COPY --chmod=a+rX scripts/mcp-schema-policy.js /bestanden/scripts/mcp-schema-policy.js
COPY --chmod=a+rX scripts/n8n-bridge-tool-events.js /bestanden/scripts/n8n-bridge-tool-events.js
COPY --chmod=a+rX scripts/n8n-createAgentSequence.patched.js /bestanden/scripts/n8n-createAgentSequence.patched.js
COPY --chmod=a+rX scripts/n8n-orchestrator-tool-policy.js /bestanden/scripts/n8n-orchestrator-tool-policy.js
COPY --chmod=a+rX scripts/n8n-processEventStream.patched.js /bestanden/scripts/n8n-processEventStream.patched.js
COPY --chmod=a+rX scripts/n8n-project-context.js /bestanden/scripts/n8n-project-context.js
COPY --chmod=a+rX scripts/n8n-toolCalculator.patched.js /bestanden/scripts/n8n-toolCalculator.patched.js
COPY --chmod=a+rX scripts/orchestrator-answer-rules-workflow.js /bestanden/scripts/orchestrator-answer-rules-workflow.js
COPY --chmod=a+rX scripts/orchestrator-chain-workflow.js /bestanden/scripts/orchestrator-chain-workflow.js
COPY --chmod=a+rX scripts/orchestrator-common-prompt.js /bestanden/scripts/orchestrator-common-prompt.js
COPY --chmod=a+rX scripts/orchestrator-document-library-workflow.js /bestanden/scripts/orchestrator-document-library-workflow.js
COPY --chmod=a+rX scripts/orchestrator-manual-workflow.js /bestanden/scripts/orchestrator-manual-workflow.js
COPY --chmod=a+rX scripts/orchestrator-project-workflow.js /bestanden/scripts/orchestrator-project-workflow.js
COPY --chmod=a+rX scripts/render-proxy-config.sh /bestanden/scripts/render-proxy-config.sh
COPY --chmod=a+rX scripts/topdesk-workflow-security.js /bestanden/scripts/topdesk-workflow-security.js
COPY --chmod=a+rX scripts/workflow-function-source.js /bestanden/scripts/workflow-function-source.js
COPY --chmod=a+rX services/admin-overlay/admin/fonts /bestanden/services/admin-overlay/admin/fonts/
COPY --chmod=a+rX services/admin-overlay/admin/lib/document-library.js /bestanden/services/admin-overlay/admin/lib/document-library.js
COPY --chmod=a+rX services/admin-overlay/admin/lib/functionaliteiten.js /bestanden/services/admin-overlay/admin/lib/functionaliteiten.js
COPY --chmod=a+rX services/admin-overlay/admin/lib/link-preview.js /bestanden/services/admin-overlay/admin/lib/link-preview.js
COPY --chmod=a+rX services/admin-overlay/admin/lib/manual-context.js /bestanden/services/admin-overlay/admin/lib/manual-context.js
COPY --chmod=a+rX services/admin-overlay/admin/lib/manual-features.js /bestanden/services/admin-overlay/admin/lib/manual-features.js
COPY --chmod=a+rX services/admin-overlay/admin/lib/manual-tools.js /bestanden/services/admin-overlay/admin/lib/manual-tools.js
COPY --chmod=a+rX services/admin-overlay/admin/lib/orchestrator-models.js /bestanden/services/admin-overlay/admin/lib/orchestrator-models.js
COPY --chmod=a+rX services/admin-overlay/admin/lib/orchestrator-name.js /bestanden/services/admin-overlay/admin/lib/orchestrator-name.js
COPY --chmod=a+rX services/admin-overlay/admin/lib/speech-language.js /bestanden/services/admin-overlay/admin/lib/speech-language.js
COPY --chmod=a+rX services/document-extractor/routes.json /bestanden/services/document-extractor/routes.json

USER 65534:65534
CMD ["ls", "/bestanden"]
