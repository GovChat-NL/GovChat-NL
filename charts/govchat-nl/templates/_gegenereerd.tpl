{{- /*
GEGENEREERD door scripts/helm-chart.py uit docker-compose.yml. Niet met de hand wijzigen:
pas docker-compose.yml aan en draai `python3 scripts/helm-chart.py`.
*/ -}}
{{- /* librechat: service librechat in docker-compose.yml */ -}}
{{- define "govchat.env.librechat" -}}
- name: GOVCHAT_GEHEIM_MONGO_ROOT_PASS
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MONGO_ROOT_PASS
      optional: false
- name: GOVCHAT_GEHEIM_MONGO_ROOT_USER
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MONGO_ROOT_USER
      optional: false
- name: APP_TITLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_TITLE" "op" ":-" "default" "GovChat-NL")) | quote }}
- name: APP_DESCRIPTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_DESCRIPTION" "op" ":-" "default" "")) | quote }}
- name: APP_IMAGE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_IMAGE_URL" "op" ":-" "default" "")) | quote }}
- name: APP_PREVIEW_IMAGE
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_PREVIEW_IMAGE" "op" ":-" "default" "")) | quote }}
- name: APP_PREVIEW_COLOR
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_PREVIEW_COLOR" "op" ":-" "default" "")) | quote }}
- name: PUBLIC_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "")) | quote }}
- name: CUSTOM_FOOTER
  value: {{ (include "govchat.var" (dict "root" $ "name" "CUSTOM_FOOTER" "op" "-" "default" (print (include "govchat.var" (dict "root" $ "name" "APP_TITLE" "op" ":-" "default" "GovChat-NL")) " kan fouten maken. Controleer belangrijke informatie."))) | quote }}
- name: HOST
  value: {{ "0.0.0.0" | quote }}
- name: PORT
  value: {{ "3080" | quote }}
- name: NODE_ENV
  value: {{ "production" | quote }}
- name: NODE_OPTIONS
  value: {{ "--require=/app/govchat-overlay/librechat-tool-event-preload.js --require=/app/govchat-overlay/librechat-orchestrator-name-preload.js --require=/app/govchat-overlay/librechat-speech-language-preload.js --require=/app/govchat-overlay/librechat-link-preview-preload.js --require=/app/govchat-overlay/librechat-tika-upload-preload.js --require=/app/govchat-overlay/librechat-manual-context-preload.js --require=/app/govchat-overlay/librechat-project-context-preload.js" | quote }}
- name: GOVCHAT_MANUAL_USER_CONTEXT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MANUAL_USER_CONTEXT" "op" ":-" "default" "true")) | quote }}
- name: GOVCHAT_MANUAL_HARD_DISABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MANUAL_HARD_DISABLED" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_MINIMAL_UI
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MINIMAL_UI" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_ORCHESTRATOR_WORKFLOW_FILE
  value: {{ "/app/configured-orchestrator.json" | quote }}
- name: N8N_ENABLE_IMAGE_TOOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_IMAGE_TOOL" "op" ":-" "default" "false")) | quote }}
- name: N8N_ENABLE_TOPDESK_SEARCH
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_TOPDESK_SEARCH" "op" ":-" "default" "false")) | quote }}
- name: CRAWLER_INTERNAL_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
- name: N8N_ORCHESTRATOR_DISPLAY_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_DISPLAY_NAME" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_STT_DEFAULT_LANGUAGE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_STT_DEFAULT_LANGUAGE" "op" ":-" "default" "")) | quote }}
- name: TEMP_CHAT_RETENTION_HOURS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_CHAT_RETENTION_HOURS" "op" ":-" "default" "720")) | quote }}
- name: ENDPOINTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENDPOINTS" "op" ":-" "default" "custom,agents")) | quote }}
- name: DOMAIN_CLIENT
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "http://localhost:3080")) | quote }}
- name: DOMAIN_SERVER
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "http://localhost:3080")) | quote }}
- name: TRUST_PROXY
  value: {{ "1" | quote }}
- name: MONGO_URI
  value: {{ (print "mongodb://" "$(GOVCHAT_GEHEIM_MONGO_ROOT_USER)" ":" "$(GOVCHAT_GEHEIM_MONGO_ROOT_PASS)" "@mongodb:27017/LibreChat?authSource=admin") | quote }}
- name: USE_REDIS
  value: {{ "true" | quote }}
- name: REDIS_URI
  value: {{ "redis://redis:6379" | quote }}
- name: JWT_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: JWT_SECRET
      optional: false
- name: JWT_REFRESH_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: JWT_REFRESH_SECRET
      optional: false
- name: CREDS_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CREDS_KEY
      optional: false
- name: CREDS_IV
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CREDS_IV
      optional: false
- name: SESSION_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: SESSION_SECRET
      optional: true
- name: ALLOW_REGISTRATION
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALLOW_REGISTRATION" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "DEV_SEED_ADMIN_ENABLED" "op" ":-" "default" "false")))) | quote }}
- name: ALLOW_EMAIL_LOGIN
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALLOW_EMAIL_LOGIN" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "DEV_SEED_ADMIN_ENABLED" "op" ":-" "default" "false")))) | quote }}
- name: ALLOW_SOCIAL_LOGIN
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALLOW_SOCIAL_LOGIN" "op" ":-" "default" "true")) | quote }}
- name: ALLOW_SOCIAL_REGISTRATION
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALLOW_SOCIAL_REGISTRATION" "op" ":-" "default" "true")) | quote }}
- name: ALLOW_PASSWORD_RESET
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALLOW_PASSWORD_RESET" "op" ":-" "default" "true")) | quote }}
- name: ALLOW_UNVERIFIED_EMAIL_LOGIN
  value: {{ "false" | quote }}
- name: OPENID_CLIENT_ID
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_CLIENT_ID" "op" ":-" "default" "")) | quote }}
- name: OPENID_CLIENT_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OPENID_CLIENT_SECRET
      optional: true
- name: OPENID_ISSUER
  value: {{ (print "https://login.microsoftonline.com/" (include "govchat.var" (dict "root" $ "name" "ENTRA_TENANT_ID" "op" ":-" "default" "")) "/v2.0/") | quote }}
- name: OPENID_SESSION_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OPENID_SESSION_SECRET
      optional: true
- name: OPENID_SCOPE
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_SCOPE" "op" ":-" "default" "openid profile email offline_access")) | quote }}
- name: OPENID_CALLBACK_URL
  value: {{ "/oauth/openid/callback" | quote }}
- name: OPENID_BUTTON_LABEL
  value: {{ "Inloggen met Microsoft" | quote }}
- name: OPENID_USE_END_SESSION_ENDPOINT
  value: {{ "true" | quote }}
- name: DEBUG_OPENID_REQUESTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "DEBUG_OPENID_REQUESTS" "op" ":-" "default" "false")) | quote }}
- name: OPENID_GENERATE_NONCE
  value: {{ "true" | quote }}
- name: OPENID_NAME_CLAIM
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_NAME_CLAIM" "op" ":-" "default" "")) | quote }}
- name: OPENID_REUSE_TOKENS
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_REUSE_TOKENS" "op" ":-" "default" "true")) | quote }}
- name: OPENID_REQUIRED_ROLE_TOKEN_KIND
  value: {{ "id" | quote }}
- name: OPENID_REQUIRED_ROLE_PARAMETER_PATH
  value: {{ "roles" | quote }}
- name: OPENID_REQUIRED_ROLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_REQUIRED_ROLE" "op" ":-" "default" "LibreChat.Access")) | quote }}
- name: OPENID_ADMIN_ROLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_ADMIN_ROLE" "op" ":-" "default" "")) | quote }}
- name: OPENID_ADMIN_ROLE_TOKEN_KIND
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_ADMIN_ROLE_TOKEN_KIND" "op" ":-" "default" "id")) | quote }}
- name: OPENID_ADMIN_ROLE_PARAMETER_PATH
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_ADMIN_ROLE_PARAMETER_PATH" "op" ":-" "default" "roles")) | quote }}
- name: OPENID_JWKS_URL_CACHE_ENABLED
  value: {{ "true" | quote }}
- name: OPENID_JWKS_URL_CACHE_TIME
  value: {{ "600000" | quote }}
- name: OPENID_ON_BEHALF_FLOW_FOR_USERINFO_REQUIRED
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_ON_BEHALF_FLOW_FOR_USERINFO_REQUIRED" "op" ":-" "default" "true")) | quote }}
- name: OPENID_ON_BEHALF_FLOW_USERINFO_SCOPE
  value: {{ "user.read" | quote }}
- name: USE_ENTRA_ID_FOR_PEOPLE_SEARCH
  value: {{ (include "govchat.var" (dict "root" $ "name" "USE_ENTRA_ID_FOR_PEOPLE_SEARCH" "op" ":-" "default" "true")) | quote }}
- name: ENTRA_ID_INCLUDE_OWNERS_AS_MEMBERS
  value: {{ "true" | quote }}
- name: OPENID_GRAPH_SCOPES
  value: {{ (include "govchat.var" (dict "root" $ "name" "OPENID_GRAPH_SCOPES" "op" "-" "default" "User.Read,GroupMember.Read.All,People.Read,User.ReadBasic.All offline_access")) | quote }}
- name: SEARCH
  value: {{ "true" | quote }}
- name: MEILI_HOST
  value: {{ "http://meilisearch:7700" | quote }}
- name: MEILI_MASTER_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MEILI_MASTER_KEY
      optional: false
- name: RAG_API_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "RAG_API_URL" "op" ":-" "default" "")) | quote }}
- name: LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
- name: LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")) | quote }}
- name: N8N_OPENAI_BRIDGE_BEARER_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_OPENAI_BRIDGE_BEARER_TOKEN
      optional: false
- name: ADMIN_PANEL_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "ADMIN_PANEL_PUBLIC_URL" "op" ":-" "default" "http://localhost:3100")) | quote }}
- name: DEBUG_LOGGING
  value: {{ (include "govchat.var" (dict "root" $ "name" "DEBUG_LOGGING" "op" ":-" "default" "false")) | quote }}
- name: DEBUG_CONSOLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "DEBUG_CONSOLE" "op" ":-" "default" "false")) | quote }}
- name: EMAIL_SERVICE
  value: {{ "" | quote }}
{{- end }}

{{- define "govchat.mounts.librechat" -}}
- name: bestanden
  mountPath: /app/librechat.yaml
  subPath: librechat.yaml
  readOnly: true
- name: gedeeld
  mountPath: /app/uploads
  subPath: uploads
- name: gedeeld
  mountPath: /app/api/logs
  subPath: logs
- name: gedeeld
  mountPath: /app/client/public/images
  subPath: images
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-tool-event-overlay.js
  subPath: scripts/librechat-tool-event-overlay.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-tool-event-protocol.js
  subPath: scripts/librechat-tool-event-protocol.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-tool-labels.js
  subPath: scripts/librechat-tool-labels.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-tool-event-preload.js
  subPath: scripts/librechat-tool-event-preload.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-tika-upload-preload.js
  subPath: scripts/librechat-tika-upload-preload.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/document-extractor-routes.json
  subPath: services/document-extractor/routes.json
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-orchestrator-name.js
  subPath: scripts/librechat-orchestrator-name.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-orchestrator-name-preload.js
  subPath: scripts/librechat-orchestrator-name-preload.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-speech-language.js
  subPath: scripts/librechat-speech-language.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-speech-language-preload.js
  subPath: scripts/librechat-speech-language-preload.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-link-preview.js
  subPath: scripts/librechat-link-preview.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-link-preview-preload.js
  subPath: scripts/librechat-link-preview-preload.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/link-preview.js
  subPath: services/admin-overlay/admin/lib/link-preview.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/fonts
  subPath: services/admin-overlay/admin/fonts
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-manual-context-preload.js
  subPath: scripts/librechat-manual-context-preload.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-manual-lifecycle.js
  subPath: scripts/librechat-manual-lifecycle.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/manual-request-authority.js
  subPath: scripts/manual-request-authority.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/manual-context.js
  subPath: services/admin-overlay/admin/lib/manual-context.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/manual-tools.js
  subPath: services/admin-overlay/admin/lib/manual-tools.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/manual-features.js
  subPath: services/admin-overlay/admin/lib/manual-features.js
  readOnly: true
- name: bestanden
  mountPath: /app/configured-orchestrator.json
  subPath: agents/n8n/workflows/algemeen/orchestrator-litellm.json
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/orchestrator-name.js
  subPath: services/admin-overlay/admin/lib/orchestrator-name.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/orchestrator-models.js
  subPath: services/admin-overlay/admin/lib/orchestrator-models.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/speech-language.js
  subPath: services/admin-overlay/admin/lib/speech-language.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-project-context.js
  subPath: scripts/librechat-project-context.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/librechat-project-context-preload.js
  subPath: scripts/librechat-project-context-preload.js
  readOnly: true
- name: gedeeld
  mountPath: /app/govchat-public
  subPath: overlay/publish
  readOnly: true
{{- end }}

{{- define "govchat.tmpVolumes.librechat" -}}
{{- end }}

{{- define "govchat.command.librechat" -}}
{{- end }}

{{- define "govchat.args.librechat" -}}
{{- end }}

{{- define "govchat.imageDefault.librechat" -}}
{{ "registry.librechat.ai/librechat-ai/librechat:v0.8.8" }}
{{- end }}

{{- /* retention: service govchat-retention in docker-compose.yml */ -}}
{{- define "govchat.env.retention" -}}
- name: GOVCHAT_GEHEIM_MONGO_ROOT_PASS
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MONGO_ROOT_PASS
      optional: false
- name: GOVCHAT_GEHEIM_MONGO_ROOT_USER
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MONGO_ROOT_USER
      optional: false
- name: NODE_ENV
  value: {{ "production" | quote }}
- name: CI
  value: {{ "true" | quote }}
- name: DOMAIN_CLIENT
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "http://localhost:3080")) | quote }}
- name: DOMAIN_SERVER
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "http://localhost:3080")) | quote }}
- name: TZ
  value: {{ (include "govchat.var" (dict "root" $ "name" "TZ" "op" ":-" "default" "Europe/Amsterdam")) | quote }}
- name: MONGO_URI
  value: {{ (print "mongodb://" "$(GOVCHAT_GEHEIM_MONGO_ROOT_USER)" ":" "$(GOVCHAT_GEHEIM_MONGO_ROOT_PASS)" "@mongodb:27017/LibreChat?authSource=admin") | quote }}
- name: CREDS_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CREDS_KEY
      optional: false
- name: CREDS_IV
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CREDS_IV
      optional: false
- name: GOVCHAT_CHAT_RETENTION_HOURS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_CHAT_RETENTION_HOURS" "op" ":-" "default" "720")) | quote }}
- name: GOVCHAT_UPLOAD_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_UPLOAD_RETENTION_DAYS" "op" ":-" "default" "30")) | quote }}
- name: GOVCHAT_PROMPT_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_PROMPT_RETENTION_DAYS" "op" ":-" "default" "730")) | quote }}
- name: GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS" "op" ":-" "default" "30")) | quote }}
- name: GOVCHAT_GENERATED_IMAGES_DIR
  value: {{ "/app/client/public/images" | quote }}
- name: GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES" "op" ":-" "default" "60")) | quote }}
- name: GOVCHAT_PRIVACY_DIR
  value: {{ "/app/govchat-privacy" | quote }}
- name: GOVCHAT_ARCHIEF_DIR
  value: {{ "/app/govchat-archief" | quote }}
- name: GOVCHAT_UPLOADS_DIR
  value: {{ "/app/uploads" | quote }}
{{- end }}

{{- define "govchat.mounts.retention" -}}
- name: bestanden
  mountPath: /app/librechat.yaml
  subPath: librechat.yaml
  readOnly: true
- name: gedeeld
  mountPath: /app/uploads
  subPath: uploads
- name: gedeeld
  mountPath: /app/client/public/images
  subPath: images
- name: bestanden
  mountPath: /app/govchat-overlay/govchat-retention-policy.js
  subPath: scripts/govchat-retention-policy.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/govchat-retention-worker.js
  subPath: scripts/govchat-retention-worker.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/govchat-user-data.js
  subPath: scripts/govchat-user-data.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/govchat-heartbeat.js
  subPath: scripts/govchat-heartbeat.js
  readOnly: true
- name: gedeeld
  mountPath: /app/govchat-privacy
  subPath: privacy
- name: gedeeld
  mountPath: /app/govchat-archief
  subPath: archief
{{- end }}

{{- define "govchat.tmpVolumes.retention" -}}
{{- end }}

{{- define "govchat.command.retention" -}}
{{- end }}

{{- define "govchat.args.retention" -}}
- {{ "node" | quote }}
- {{ "/app/govchat-overlay/govchat-retention-worker.js" | quote }}
{{- end }}

{{- define "govchat.imageDefault.retention" -}}
{{ "registry.librechat.ai/librechat-ai/librechat:v0.8.8" }}
{{- end }}

{{- /* proxy: service librechat-proxy in docker-compose.yml */ -}}
{{- define "govchat.env.proxy" -}}
- name: PUBLIC_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "http://localhost:3080")) | quote }}
- name: GOVCHAT_SERVER_NAMES
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SERVER_NAMES" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_BLOCK_PASSWORD_AUTH
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_BLOCK_PASSWORD_AUTH" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_MINIMAL_UI
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MINIMAL_UI" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_VISIT_LOG_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_VISIT_LOG_ENABLED" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_VISIT_LOG_TARGET
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_VISIT_LOG_TARGET" "op" ":-" "default" "govchat-overlay-admin:5514")) | quote }}
- name: GOVCHAT_PROXY_CONFIG
  value: {{ "librechat" | quote }}
{{- end }}

{{- define "govchat.mounts.proxy" -}}
- name: bestanden
  mountPath: /opt/govchat/minimal.css
  subPath: overlay/minimal.css
  readOnly: true
- name: bestanden
  mountPath: /opt/govchat/nginx/librechat-overlay.conf
  subPath: nginx/librechat-overlay.conf
  readOnly: true
- name: bestanden
  mountPath: /docker-entrypoint.d/40-govchat-config.sh
  subPath: scripts/render-proxy-config.sh
  readOnly: true
- name: bestanden
  mountPath: /etc/nginx/trusted-proxies.conf
  subPath: nginx/trusted-proxies.conf
  readOnly: true
- name: bestanden
  mountPath: /etc/nginx/trusted-proxies.geo
  subPath: nginx/trusted-proxies.geo
  readOnly: true
- name: gedeeld
  mountPath: /opt/librechat/overlay/publish
  subPath: overlay/publish
  readOnly: true
- name: bestanden
  mountPath: /opt/librechat/overlay/src
  subPath: overlay/src
  readOnly: true
- name: tmp-0
  mountPath: /var/cache/nginx
- name: tmp-1
  mountPath: /var/run
- name: tmp-2
  mountPath: /etc/nginx/conf.d
{{- end }}

{{- define "govchat.tmpVolumes.proxy" -}}
- name: tmp-0
  emptyDir: {}
- name: tmp-1
  emptyDir: {}
- name: tmp-2
  emptyDir: {}
{{- end }}

{{- define "govchat.command.proxy" -}}
{{- end }}

{{- define "govchat.args.proxy" -}}
{{- end }}

{{- define "govchat.imageDefault.proxy" -}}
{{ (include "govchat.var" (dict "root" $ "name" "NGINX_IMAGE" "op" ":-" "default" "nginx:1.28-alpine")) }}
{{- end }}

{{- /* mongodb: service mongodb in docker-compose.yml */ -}}
{{- define "govchat.env.mongodb" -}}
- name: MONGO_INITDB_ROOT_USERNAME
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MONGO_ROOT_USER
      optional: false
- name: MONGO_INITDB_ROOT_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MONGO_ROOT_PASS
      optional: false
- name: MONGO_INITDB_DATABASE
  value: {{ "LibreChat" | quote }}
{{- end }}

{{- define "govchat.mounts.mongodb" -}}
- name: data
  mountPath: /data/db
{{- end }}

{{- define "govchat.tmpVolumes.mongodb" -}}
{{- end }}

{{- define "govchat.command.mongodb" -}}
{{- end }}

{{- define "govchat.args.mongodb" -}}
- {{ "mongod" | quote }}
- {{ "--quiet" | quote }}
{{- end }}

{{- define "govchat.imageDefault.mongodb" -}}
{{ (include "govchat.var" (dict "root" $ "name" "MONGO_IMAGE" "op" ":-" "default" "mongo:8.0.20")) }}
{{- end }}

{{- /* redis: service redis in docker-compose.yml */ -}}
{{- define "govchat.env.redis" -}}
{{- end }}

{{- define "govchat.mounts.redis" -}}
- name: data
  mountPath: /data
{{- end }}

{{- define "govchat.tmpVolumes.redis" -}}
{{- end }}

{{- define "govchat.command.redis" -}}
{{- end }}

{{- define "govchat.args.redis" -}}
- {{ "redis-server" | quote }}
- {{ "--save" | quote }}
- {{ "60" | quote }}
- {{ "1" | quote }}
- {{ "--loglevel" | quote }}
- {{ "warning" | quote }}
{{- end }}

{{- define "govchat.imageDefault.redis" -}}
{{ "redis:7-alpine" }}
{{- end }}

{{- /* meilisearch: service meilisearch in docker-compose.yml */ -}}
{{- define "govchat.env.meilisearch" -}}
- name: MEILI_MASTER_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MEILI_MASTER_KEY
      optional: false
- name: MEILI_NO_ANALYTICS
  value: {{ "true" | quote }}
- name: MEILI_ENV
  value: {{ "production" | quote }}
{{- end }}

{{- define "govchat.mounts.meilisearch" -}}
- name: data
  mountPath: /meili_data
{{- end }}

{{- define "govchat.tmpVolumes.meilisearch" -}}
{{- end }}

{{- define "govchat.command.meilisearch" -}}
{{- end }}

{{- define "govchat.args.meilisearch" -}}
{{- end }}

{{- define "govchat.imageDefault.meilisearch" -}}
{{ "getmeili/meilisearch:v1.35.1" }}
{{- end }}

{{- /* litellmPostgres: service litellm-postgres in docker-compose.yml */ -}}
{{- define "govchat.env.litellmPostgres" -}}
- name: POSTGRES_DB
  value: {{ "litellm" | quote }}
- name: POSTGRES_USER
  value: {{ "litellm" | quote }}
- name: POSTGRES_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_POSTGRES_PASSWORD
      optional: false
{{- end }}

{{- define "govchat.mounts.litellmPostgres" -}}
- name: data
  mountPath: /var/lib/postgresql/data
{{- end }}

{{- define "govchat.tmpVolumes.litellmPostgres" -}}
{{- end }}

{{- define "govchat.command.litellmPostgres" -}}
{{- end }}

{{- define "govchat.args.litellmPostgres" -}}
{{- end }}

{{- define "govchat.imageDefault.litellmPostgres" -}}
{{ "postgres:16-alpine" }}
{{- end }}

{{- /* litellm: service litellm in docker-compose.yml */ -}}
{{- define "govchat.env.litellm" -}}
- name: GOVCHAT_GEHEIM_LITELLM_POSTGRES_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_POSTGRES_PASSWORD
      optional: false
- name: DATABASE_URL
  value: {{ (print "postgresql://litellm:" "$(GOVCHAT_GEHEIM_LITELLM_POSTGRES_PASSWORD)" "@litellm-postgres:5432/litellm") | quote }}
- name: DATABASE_CONNECTION_POOL_LIMIT
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_DB_POOL_LIMIT" "op" ":-" "default" "10")) | quote }}
- name: DATABASE_CONNECTION_TIMEOUT
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_DB_TIMEOUT" "op" ":-" "default" "30")) | quote }}
- name: STORE_MODEL_IN_DB
  value: {{ "True" | quote }}
- name: AZURE_OPENAI_API_BASE
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_API_BASE" "op" ":-" "default" "")) | quote }}
- name: AZURE_OPENAI_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_API_VERSION" "op" ":-" "default" "2023-05-15")) | quote }}
- name: AZURE_OPENAI_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: AZURE_OPENAI_API_KEY
      optional: true
- name: LITELLM_MODEL_TERRA
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_MODEL_TERRA" "op" ":-" "default" "azure/gpt-5.4")) | quote }}
- name: LITELLM_MODEL_SOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_MODEL_SOL" "op" ":-" "default" "azure/gpt-5.4")) | quote }}
- name: AZURE_OPENAI_STT_API_BASE
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_STT_API_BASE" "op" ":-" "default" "")) | quote }}
- name: AZURE_OPENAI_STT_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_STT_API_VERSION" "op" ":-" "default" "2024-02-15-preview")) | quote }}
- name: AZURE_OPENAI_STT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: AZURE_OPENAI_STT_API_KEY
      optional: true
- name: AZURE_OPENAI_REALTIME_API_BASE
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_REALTIME_API_BASE" "op" ":-" "default" "")) | quote }}
- name: AZURE_OPENAI_REALTIME_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_REALTIME_API_VERSION" "op" ":-" "default" "")) | quote }}
- name: AZURE_OPENAI_REALTIME_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: AZURE_OPENAI_REALTIME_API_KEY
      optional: true
- name: LITELLM_STT_NEXT_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_STT_NEXT_MODEL" "op" ":-" "default" "")) | quote }}
- name: LITELLM_STT_NEXT_API_BASE
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_STT_NEXT_API_BASE" "op" ":-" "default" "")) | quote }}
- name: LITELLM_STT_NEXT_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_STT_NEXT_API_VERSION" "op" ":-" "default" "")) | quote }}
- name: LITELLM_STT_NEXT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_STT_NEXT_API_KEY
      optional: true
- name: LITELLM_MASTER_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_MASTER_KEY
      optional: false
- name: LITELLM_SALT_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_SALT_KEY
      optional: false
- name: UI_USERNAME
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_UI_USERNAME
      optional: true
- name: UI_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_UI_PASSWORD
      optional: true
- name: LITELLM_LOG
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_LOG_LEVEL" "op" ":-" "default" "WARNING")) | quote }}
- name: LITELLM_FALLBACKS
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_FALLBACKS" "op" ":-" "default" "")) | quote }}
- name: LITELLM_FALLBACK_RETRIES
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_FALLBACK_RETRIES" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_UITWIJKMODEL_DIR
  value: {{ "/govchat-uitwijkmodel" | quote }}
- name: LITELLM_UITWIJK_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_UITWIJK_MODEL" "op" ":-" "default" "")) | quote }}
- name: LITELLM_UITWIJK_API_BASE
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_UITWIJK_API_BASE" "op" ":-" "default" "")) | quote }}
- name: LITELLM_UITWIJK_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_UITWIJK_API_VERSION" "op" ":-" "default" "")) | quote }}
- name: LITELLM_UITWIJK_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_UITWIJK_API_KEY
      optional: true
{{- end }}

{{- define "govchat.mounts.litellm" -}}
- name: bestanden
  mountPath: /app/config.yaml
  subPath: litellm/config.yaml
  readOnly: true
- name: bestanden
  mountPath: /app/govchat_uitwijkmodel.py
  subPath: litellm/govchat_uitwijkmodel.py
  readOnly: true
- name: gedeeld
  mountPath: /govchat-uitwijkmodel/instellingen
  subPath: overlay/uitwijkmodel/instellingen
  readOnly: true
- name: gedeeld
  mountPath: /govchat-uitwijkmodel/gebruik
  subPath: overlay/uitwijkmodel/gebruik
{{- end }}

{{- define "govchat.tmpVolumes.litellm" -}}
{{- end }}

{{- define "govchat.command.litellm" -}}
{{- end }}

{{- define "govchat.args.litellm" -}}
- {{ "--port" | quote }}
- {{ "4000" | quote }}
- {{ "--num_workers" | quote }}
- {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_NUM_WORKERS" "op" ":-" "default" "1")) | quote }}
- {{ "--config" | quote }}
- {{ "/app/config.yaml" | quote }}
- {{ "--drop_params" | quote }}
{{- end }}

{{- define "govchat.imageDefault.litellm" -}}
{{ "ghcr.io/berriai/litellm-database:1.110.4@sha256:d8cd8c5b8bde7e3959b22f5adbd5492d5a12be143173ebb1c7a4f30d07028005" }}
{{- end }}

{{- /* n8nPostgres: service n8n-postgres in docker-compose.yml */ -}}
{{- define "govchat.env.n8nPostgres" -}}
- name: POSTGRES_DB
  value: {{ "n8n" | quote }}
- name: POSTGRES_USER
  value: {{ "n8n" | quote }}
- name: POSTGRES_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_POSTGRES_PASSWORD
      optional: false
{{- end }}

{{- define "govchat.mounts.n8nPostgres" -}}
- name: data
  mountPath: /var/lib/postgresql/data
{{- end }}

{{- define "govchat.tmpVolumes.n8nPostgres" -}}
{{- end }}

{{- define "govchat.command.n8nPostgres" -}}
{{- end }}

{{- define "govchat.args.n8nPostgres" -}}
{{- end }}

{{- define "govchat.imageDefault.n8nPostgres" -}}
{{ "postgres:16-alpine" }}
{{- end }}

{{- /* n8n: service n8n in docker-compose.yml */ -}}
{{- define "govchat.env.n8n" -}}
- name: ENTRA_TENANT_ID
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENTRA_TENANT_ID" "op" ":-" "default" "")) | quote }}
- name: INTERNAL_COMPANY_POLICY_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "INTERNAL_COMPANY_POLICY_ENABLED" "op" ":-" "default" "false")) | quote }}
- name: INTERNAL_ALLOWED_COMPANY_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "INTERNAL_ALLOWED_COMPANY_NAME" "op" "-" "default" (include "govchat.var" (dict "root" $ "name" "TOPDESK_ALLOWED_COMPANY_NAME" "op" "-" "default" "")))) | quote }}
- name: TOPDESK_ALLOWED_COMPANY_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "TOPDESK_ALLOWED_COMPANY_NAME" "op" "-" "default" (include "govchat.var" (dict "root" $ "name" "INTERNAL_ALLOWED_COMPANY_NAME" "op" "-" "default" "")))) | quote }}
- name: N8N_ENABLE_TOPDESK_SEARCH
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_TOPDESK_SEARCH" "op" ":-" "default" "false")) | quote }}
- name: MCP_HUB_REGISTRY_JSON
  value: {{ (include "govchat.var" (dict "root" $ "name" "MCP_HUB_REGISTRY_JSON" "op" ":-" "default" "")) | quote }}
- name: MCP_HUB_REGISTRY_FILE
  value: {{ (include "govchat.var" (dict "root" $ "name" "MCP_HUB_REGISTRY_FILE" "op" ":-" "default" "")) | quote }}
- name: DB_TYPE
  value: {{ "postgresdb" | quote }}
- name: DB_POSTGRESDB_HOST
  value: {{ "n8n-postgres" | quote }}
- name: DB_POSTGRESDB_PORT
  value: {{ "5432" | quote }}
- name: DB_POSTGRESDB_DATABASE
  value: {{ "n8n" | quote }}
- name: DB_POSTGRESDB_USER
  value: {{ "n8n" | quote }}
- name: DB_POSTGRESDB_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_POSTGRES_PASSWORD
      optional: false
- name: N8N_ENCRYPTION_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_ENCRYPTION_KEY
      optional: false
- name: N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS
  value: {{ "true" | quote }}
- name: N8N_DIAGNOSTICS_ENABLED
  value: {{ "false" | quote }}
- name: N8N_METRICS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_METRICS" "op" ":-" "default" "false")) | quote }}
- name: N8N_PERSONALIZATION_ENABLED
  value: {{ "false" | quote }}
- name: N8N_VERSION_NOTIFICATIONS_ENABLED
  value: {{ "false" | quote }}
- name: N8N_TEMPLATES_ENABLED
  value: {{ "false" | quote }}
- name: N8N_BASIC_AUTH_ACTIVE
  value: {{ "true" | quote }}
- name: N8N_BASIC_AUTH_USER
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_BASIC_AUTH_USER
      optional: true
- name: N8N_BASIC_AUTH_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_BASIC_AUTH_PASSWORD
      optional: true
- name: N8N_PORT
  value: {{ "5678" | quote }}
- name: N8N_PROTOCOL
  value: {{ "http" | quote }}
- name: N8N_HOST
  value: {{ "localhost" | quote }}
- name: N8N_PATH
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_PATH" "op" ":-" "default" "/")) | quote }}
- name: N8N_EDITOR_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_EDITOR_BASE_URL" "op" ":-" "default" "http://localhost:5678")) | quote }}
- name: WEBHOOK_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_WEBHOOK_URL" "op" ":-" "default" "http://localhost:5678")) | quote }}
- name: N8N_PROXY_HOPS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_PROXY_HOPS" "op" ":-" "default" "0")) | quote }}
- name: N8N_SECURE_COOKIE
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_SECURE_COOKIE" "op" ":-" "default" "true")) | quote }}
- name: GENERIC_TIMEZONE
  value: {{ (include "govchat.var" (dict "root" $ "name" "TZ" "op" ":-" "default" "Europe/Amsterdam")) | quote }}
- name: TZ
  value: {{ (include "govchat.var" (dict "root" $ "name" "TZ" "op" ":-" "default" "Europe/Amsterdam")) | quote }}
- name: N8N_LOG_LEVEL
  value: {{ "error" | quote }}
- name: N8N_LOG_OUTPUT
  value: {{ "file" | quote }}
- name: N8N_LOG_FILE_LOCATION
  value: {{ "/var/log/n8n/n8n.log" | quote }}
- name: N8N_LOG_FILE_SIZE_MAX
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LOG_FILE_SIZE_MAX" "op" ":-" "default" "10485760")) | quote }}
- name: N8N_LOG_FILE_COUNT_MAX
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LOG_FILE_COUNT_MAX" "op" ":-" "default" "1000")) | quote }}
- name: EXECUTIONS_DATA_SAVE_ON_ERROR
  value: {{ "all" | quote }}
- name: EXECUTIONS_DATA_SAVE_ON_SUCCESS
  value: {{ "none" | quote }}
- name: EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS
  value: {{ "false" | quote }}
- name: EXECUTIONS_DATA_PRUNE
  value: {{ "true" | quote }}
- name: EXECUTIONS_DATA_MAX_AGE
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_EXECUTION_RETENTION_HOURS" "op" ":-" "default" "718")) | quote }}
- name: EXECUTIONS_DATA_PRUNE_MAX_COUNT
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_EXECUTION_PRUNE_MAX_COUNT" "op" ":-" "default" "10000")) | quote }}
- name: EXECUTIONS_DATA_HARD_DELETE_BUFFER
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_EXECUTION_HARD_DELETE_BUFFER_HOURS" "op" ":-" "default" "0")) | quote }}
- name: EXECUTIONS_DATA_PRUNE_HARD_DELETE_INTERVAL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_EXECUTION_HARD_DELETE_INTERVAL_MINUTES" "op" ":-" "default" "15")) | quote }}
- name: EXECUTIONS_DATA_PRUNE_SOFT_DELETE_INTERVAL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_EXECUTION_SOFT_DELETE_INTERVAL_MINUTES" "op" ":-" "default" "60")) | quote }}
- name: N8N_PUBLIC_API_DISABLED
  value: {{ "true" | quote }}
- name: N8N_BLOCK_FILE_ACCESS_TO_N8N_FILES
  value: {{ "true" | quote }}
- name: N8N_BLOCK_ENV_ACCESS_IN_NODE
  value: {{ "false" | quote }}
- name: NODE_FUNCTION_ALLOW_BUILTIN
  value: {{ "fs,path,crypto,http,https,url" | quote }}
- name: N8N_RUNNERS_MODE
  value: {{ "external" | quote }}
- name: N8N_RUNNERS_TASK_REQUEST_TIMEOUT
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_RUNNERS_TASK_REQUEST_TIMEOUT" "op" ":-" "default" "300")) | quote }}
- name: N8N_RUNNERS_GRANT_TOKEN_TTL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_RUNNERS_GRANT_TOKEN_TTL" "op" ":-" "default" "120")) | quote }}
- name: N8N_RUNNERS_BROKER_LISTEN_ADDRESS
  value: {{ "0.0.0.0" | quote }}
- name: N8N_RUNNERS_AUTH_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_RUNNERS_AUTH_TOKEN
      optional: false
- name: LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")) | quote }}
- name: LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
- name: AZURE_OPENAI_STT_API_BASE
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_STT_API_BASE" "op" ":-" "default" "")) | quote }}
- name: AZURE_OPENAI_STT_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_STT_API_VERSION" "op" ":-" "default" "2024-02-15-preview")) | quote }}
- name: AZURE_OPENAI_STT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: AZURE_OPENAI_STT_API_KEY
      optional: true
- name: N8N_ENABLE_IMAGE_TOOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_IMAGE_TOOL" "op" ":-" "default" "false")) | quote }}
- name: N8N_LITELLM_IMAGE_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LITELLM_IMAGE_BASE_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")))) | quote }}
{{- if has "N8N_LITELLM_IMAGE_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: N8N_LITELLM_IMAGE_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_LITELLM_IMAGE_API_KEY
      optional: true
{{- else }}
- name: N8N_LITELLM_IMAGE_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
{{- end }}
- name: N8N_LITELLM_IMAGE_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LITELLM_IMAGE_MODEL" "op" ":-" "default" "gpt-image-1")) | quote }}
- name: N8N_LITELLM_IMAGE_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LITELLM_IMAGE_API_VERSION" "op" ":-" "default" "2024-02-01")) | quote }}
- name: N8N_ORCHESTRATOR_VISION_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_VISION_MODEL" "op" ":-" "default" "gpt-5.4")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_LUNA
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_LUNA" "op" ":-" "default" "gpt-5.4")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_TERRA
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_TERRA" "op" ":-" "default" "govchat-terra")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_SOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_SOL" "op" ":-" "default" "govchat-sol")) | quote }}
- name: N8N_ORCHESTRATOR_IMAGE_DATA_URL_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_IMAGE_DATA_URL_MAX_CHARS" "op" ":-" "default" "450000")) | quote }}
- name: N8N_ORCHESTRATOR_IMAGE_MAX_RESOLUTION_PX
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_IMAGE_MAX_RESOLUTION_PX" "op" ":-" "default" "1568")) | quote }}
- name: N8N_ORCHESTRATOR_MAX_STEPS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MAX_STEPS" "op" ":-" "default" "12")) | quote }}
- name: N8N_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_WEBHOOK_TOKEN
      optional: false
- name: OBV_STATS_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OBV_STATS_TOKEN
      optional: true
- name: VERSIMPELAAR_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: VERSIMPELAAR_WEBHOOK_TOKEN
      optional: true
- name: IMAGE_JOBS_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: IMAGE_JOBS_WEBHOOK_TOKEN
      optional: true
- name: CRAWLER_N8N_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_N8N_WEBHOOK_TOKEN
      optional: true
- name: VERSIMPELAAR_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_MODEL" "op" ":-" "default" "govchat-versimpelaar")) | quote }}
- name: VERSIMPELAAR_UNVERIFIED_POLICY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_UNVERIFIED_POLICY" "op" ":-" "default" "review")) | quote }}
- name: VERSIMPELAAR_CHUNK_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_CHUNK_CONCURRENCY" "op" ":-" "default" "4")) | quote }}
- name: OBV_CANONICAL_DATE_FIELD
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_CANONICAL_DATE_FIELD" "op" ":-" "default" "")) | quote }}
- name: OBV_SEARCH_COLLECTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_STATS_COLLECTION" "op" ":-" "default" "limburg_full_20261111")) | quote }}
- name: OBV_SEARCH_SOURCE_KEY
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_STATS_SOURCE_KEY" "op" ":-" "default" "provincie_limburg")) | quote }}
- name: OBV_QDRANT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OBV_QDRANT_API_KEY
      optional: true
- name: OBV_PREVIEW_ADAPTER
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_PREVIEW_ADAPTER" "op" ":-" "default" "none")) | quote }}
- name: OBV_PREVIEW_SOURCE_KEY
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_PREVIEW_SOURCE_KEY" "op" ":-" "default" "")) | quote }}
- name: OBV_PREVIEW_PORTAL_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_PREVIEW_PORTAL_URL" "op" ":-" "default" "")) | quote }}
- name: OBV_CANONICAL_TYPE_FIELD
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_CANONICAL_TYPE_FIELD" "op" ":-" "default" "")) | quote }}
- name: OBV_RERANKER_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_RERANKER_MODEL" "op" ":-" "default" "")) | quote }}
- name: PUBLIC_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "http://localhost:3080")) | quote }}
- name: CRAWLER_ADMIN_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "CRAWLER_ADMIN_BASE_URL" "op" ":-" "default" "http://govchat-overlay-admin:3002")) | quote }}
- name: CRAWLER_INTERNAL_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
{{- if has "API_PROXY_TOKEN" ($.Values.secret.optionalKeys | default list) }}
- name: API_PROXY_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: API_PROXY_TOKEN
      optional: true
{{- else }}
- name: API_PROXY_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
{{- end }}
- name: N8N_ORCHESTRATOR_POLICY_FILE
  value: {{ "/govchat-config/orchestrator-config.json" | quote }}
- name: N8N_MANUAL_POLICY_FILE
  value: {{ "/govchat-config/manual-config.json" | quote }}
- name: N8N_OFFICE_POLICY_FILE
  value: {{ "/govchat-config/office-config.json" | quote }}
- name: N8N_DATASET_POLICY_FILE
  value: {{ "/govchat-config/dataset-config.json" | quote }}
- name: N8N_TOPDESK_TOOL_DESCRIPTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_TOPDESK_TOOL_DESCRIPTION" "op" ":-" "default" "")) | quote }}
- name: N8N_MANUAL_TOOL_DESCRIPTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_MANUAL_TOOL_DESCRIPTION" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MANUAL_USER_CONTEXT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MANUAL_USER_CONTEXT" "op" ":-" "default" "true")) | quote }}
- name: N8N_DOCUMENT_TIKA_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_TIKA_URL" "op" ":-" "default" "http://tika:9998/tika")) | quote }}
- name: N8N_DOCUMENT_MAX_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_BYTES" "op" ":-" "default" "10485760")) | quote }}
- name: N8N_DOCUMENT_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_CHARS" "op" ":-" "default" "1000000")) | quote }}
- name: N8N_DOCUMENT_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_TIMEOUT_MS" "op" ":-" "default" "60000")) | quote }}
- name: N8N_DOCUMENT_MAX_COUNT
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_COUNT" "op" ":-" "default" "10")) | quote }}
{{- end }}

{{- define "govchat.mounts.n8n" -}}
- name: gedeeld
  mountPath: /home/node/.n8n
  subPath: n8n-data
- name: gedeeld
  mountPath: /var/log/n8n
  subPath: logs/n8n
- name: gedeeld
  mountPath: /shared-images
  subPath: images
- name: gedeeld
  mountPath: /govchat-config
  subPath: overlay/publish
  readOnly: true
- name: bestanden
  mountPath: /opt/govchat/n8n-orchestrator-tool-policy.js
  subPath: scripts/n8n-orchestrator-tool-policy.js
  readOnly: true
- name: bestanden
  mountPath: /usr/local/lib/node_modules/n8n/node_modules/.pnpm/@n8n+n8n-nodes-langchain@file+packages+@n8n+nodes-langchain_8bf81e0cdf1fe65cc684d3daaa3ca5c1/node_modules/@n8n/n8n-nodes-langchain/dist/nodes/tools/ToolCalculator/ToolCalculator.node.js
  subPath: scripts/n8n-toolCalculator.patched.js
  readOnly: true
- name: bestanden
  mountPath: /usr/local/lib/node_modules/n8n/node_modules/.pnpm/@n8n+n8n-nodes-langchain@file+packages+@n8n+nodes-langchain_8bf81e0cdf1fe65cc684d3daaa3ca5c1/node_modules/@n8n/n8n-nodes-langchain/dist/nodes/agents/Agent/agents/ToolsAgent/V3/helpers/createAgentSequence.js
  subPath: scripts/n8n-createAgentSequence.patched.js
  readOnly: true
- name: bestanden
  mountPath: /usr/local/lib/node_modules/n8n/node_modules/.pnpm/@n8n+n8n-nodes-langchain@file+packages+@n8n+nodes-langchain_8bf81e0cdf1fe65cc684d3daaa3ca5c1/node_modules/@n8n/n8n-nodes-langchain/dist/utils/agent-execution/processEventStream.js
  subPath: scripts/n8n-processEventStream.patched.js
  readOnly: true
{{- end }}

{{- define "govchat.tmpVolumes.n8n" -}}
{{- end }}

{{- define "govchat.command.n8n" -}}
{{- end }}

{{- define "govchat.args.n8n" -}}
{{- end }}

{{- define "govchat.imageDefault.n8n" -}}
{{ (print "docker.n8n.io/n8nio/n8n:" (include "govchat.var" (dict "root" $ "name" "N8N_VERSION" "op" ":-" "default" "2.25.7"))) }}
{{- end }}

{{- /* n8nRunners: service n8n-runners in docker-compose.yml */ -}}
{{- define "govchat.env.n8nRunners" -}}
- name: ENTRA_TENANT_ID
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENTRA_TENANT_ID" "op" ":-" "default" "")) | quote }}
- name: INTERNAL_COMPANY_POLICY_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "INTERNAL_COMPANY_POLICY_ENABLED" "op" ":-" "default" "false")) | quote }}
- name: INTERNAL_ALLOWED_COMPANY_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "INTERNAL_ALLOWED_COMPANY_NAME" "op" "-" "default" (include "govchat.var" (dict "root" $ "name" "TOPDESK_ALLOWED_COMPANY_NAME" "op" "-" "default" "")))) | quote }}
- name: TOPDESK_ALLOWED_COMPANY_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "TOPDESK_ALLOWED_COMPANY_NAME" "op" "-" "default" (include "govchat.var" (dict "root" $ "name" "INTERNAL_ALLOWED_COMPANY_NAME" "op" "-" "default" "")))) | quote }}
- name: N8N_ENABLE_TOPDESK_SEARCH
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_TOPDESK_SEARCH" "op" ":-" "default" "false")) | quote }}
- name: MCP_HUB_REGISTRY_JSON
  value: {{ (include "govchat.var" (dict "root" $ "name" "MCP_HUB_REGISTRY_JSON" "op" ":-" "default" "")) | quote }}
- name: MCP_HUB_REGISTRY_FILE
  value: {{ (include "govchat.var" (dict "root" $ "name" "MCP_HUB_REGISTRY_FILE" "op" ":-" "default" "")) | quote }}
- name: N8N_RUNNERS_TASK_BROKER_URI
  value: {{ "http://n8n:5679" | quote }}
- name: N8N_RUNNERS_AUTH_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_RUNNERS_AUTH_TOKEN
      optional: false
- name: N8N_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_WEBHOOK_TOKEN
      optional: false
- name: VERSIMPELAAR_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_MODEL" "op" ":-" "default" "govchat-versimpelaar")) | quote }}
- name: VERSIMPELAAR_UNVERIFIED_POLICY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_UNVERIFIED_POLICY" "op" ":-" "default" "review")) | quote }}
- name: VERSIMPELAAR_CHUNK_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_CHUNK_CONCURRENCY" "op" ":-" "default" "4")) | quote }}
- name: OBV_STATS_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OBV_STATS_TOKEN
      optional: true
- name: VERSIMPELAAR_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: VERSIMPELAAR_WEBHOOK_TOKEN
      optional: true
- name: IMAGE_JOBS_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: IMAGE_JOBS_WEBHOOK_TOKEN
      optional: true
- name: CRAWLER_N8N_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_N8N_WEBHOOK_TOKEN
      optional: true
- name: OBV_CANONICAL_DATE_FIELD
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_CANONICAL_DATE_FIELD" "op" ":-" "default" "")) | quote }}
- name: OBV_SEARCH_COLLECTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_STATS_COLLECTION" "op" ":-" "default" "limburg_full_20261111")) | quote }}
- name: OBV_SEARCH_SOURCE_KEY
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_STATS_SOURCE_KEY" "op" ":-" "default" "provincie_limburg")) | quote }}
- name: OBV_QDRANT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OBV_QDRANT_API_KEY
      optional: true
- name: OBV_PREVIEW_ADAPTER
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_PREVIEW_ADAPTER" "op" ":-" "default" "none")) | quote }}
- name: OBV_PREVIEW_SOURCE_KEY
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_PREVIEW_SOURCE_KEY" "op" ":-" "default" "")) | quote }}
- name: OBV_PREVIEW_PORTAL_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_PREVIEW_PORTAL_URL" "op" ":-" "default" "")) | quote }}
- name: OBV_CANONICAL_TYPE_FIELD
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_CANONICAL_TYPE_FIELD" "op" ":-" "default" "")) | quote }}
- name: OBV_RERANKER_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "OBV_RERANKER_MODEL" "op" ":-" "default" "")) | quote }}
- name: N8N_BLOCK_ENV_ACCESS_IN_NODE
  value: {{ "false" | quote }}
- name: CRAWLER_ADMIN_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "CRAWLER_ADMIN_BASE_URL" "op" ":-" "default" "http://govchat-overlay-admin:3002")) | quote }}
- name: CRAWLER_INTERNAL_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
{{- if has "API_PROXY_TOKEN" ($.Values.secret.optionalKeys | default list) }}
- name: API_PROXY_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: API_PROXY_TOKEN
      optional: true
{{- else }}
- name: API_PROXY_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
{{- end }}
- name: NODE_FUNCTION_ALLOW_BUILTIN
  value: {{ "fs,path,crypto,http,https,url" | quote }}
- name: N8N_DOCUMENT_TIKA_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_TIKA_URL" "op" ":-" "default" "http://tika:9998/tika")) | quote }}
- name: N8N_DOCUMENT_MAX_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_BYTES" "op" ":-" "default" "10485760")) | quote }}
- name: N8N_DOCUMENT_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_CHARS" "op" ":-" "default" "1000000")) | quote }}
- name: N8N_DOCUMENT_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_TIMEOUT_MS" "op" ":-" "default" "60000")) | quote }}
- name: N8N_DOCUMENT_MAX_COUNT
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_COUNT" "op" ":-" "default" "10")) | quote }}
- name: N8N_ORCHESTRATOR_POLICY_FILE
  value: {{ "/govchat-config/orchestrator-config.json" | quote }}
- name: N8N_MANUAL_POLICY_FILE
  value: {{ "/govchat-config/manual-config.json" | quote }}
- name: N8N_OFFICE_POLICY_FILE
  value: {{ "/govchat-config/office-config.json" | quote }}
- name: N8N_DATASET_POLICY_FILE
  value: {{ "/govchat-config/dataset-config.json" | quote }}
- name: GOVCHAT_MANUAL_USER_CONTEXT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MANUAL_USER_CONTEXT" "op" ":-" "default" "true")) | quote }}
- name: LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")) | quote }}
- name: LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
- name: AZURE_OPENAI_STT_API_BASE
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_STT_API_BASE" "op" ":-" "default" "")) | quote }}
- name: AZURE_OPENAI_STT_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "AZURE_OPENAI_STT_API_VERSION" "op" ":-" "default" "2024-02-15-preview")) | quote }}
- name: AZURE_OPENAI_STT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: AZURE_OPENAI_STT_API_KEY
      optional: true
- name: N8N_ENABLE_IMAGE_TOOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_IMAGE_TOOL" "op" ":-" "default" "false")) | quote }}
- name: N8N_LITELLM_IMAGE_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LITELLM_IMAGE_BASE_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")))) | quote }}
{{- if has "N8N_LITELLM_IMAGE_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: N8N_LITELLM_IMAGE_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_LITELLM_IMAGE_API_KEY
      optional: true
{{- else }}
- name: N8N_LITELLM_IMAGE_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
{{- end }}
- name: N8N_LITELLM_IMAGE_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LITELLM_IMAGE_MODEL" "op" ":-" "default" "gpt-image-1")) | quote }}
- name: N8N_LITELLM_IMAGE_API_VERSION
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LITELLM_IMAGE_API_VERSION" "op" ":-" "default" "2024-02-01")) | quote }}
- name: N8N_ORCHESTRATOR_VISION_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_VISION_MODEL" "op" ":-" "default" "gpt-5.4")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_LUNA
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_LUNA" "op" ":-" "default" "gpt-5.4")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_TERRA
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_TERRA" "op" ":-" "default" "govchat-terra")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_SOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_SOL" "op" ":-" "default" "govchat-sol")) | quote }}
- name: N8N_ORCHESTRATOR_IMAGE_DATA_URL_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_IMAGE_DATA_URL_MAX_CHARS" "op" ":-" "default" "450000")) | quote }}
- name: N8N_ORCHESTRATOR_IMAGE_MAX_RESOLUTION_PX
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_IMAGE_MAX_RESOLUTION_PX" "op" ":-" "default" "1568")) | quote }}
- name: N8N_ORCHESTRATOR_MAX_STEPS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MAX_STEPS" "op" ":-" "default" "12")) | quote }}
- name: PUBLIC_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "http://localhost:3080")) | quote }}
- name: N8N_RUNNERS_AUTO_SHUTDOWN_TIMEOUT
  value: {{ "30" | quote }}
- name: N8N_RUNNERS_TASK_TIMEOUT
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_RUNNERS_TASK_TIMEOUT" "op" ":-" "default" "600")) | quote }}
- name: N8N_RUNNERS_LAUNCHER_LOG_LEVEL
  value: {{ "warn" | quote }}
{{- end }}

{{- define "govchat.mounts.n8nRunners" -}}
- name: gedeeld
  mountPath: /shared-images
  subPath: images
- name: bestanden
  mountPath: /etc/n8n-task-runners.json
  subPath: n8n/task-runners.json
  readOnly: true
- name: bestanden
  mountPath: /opt/govchat/internal-orchestrator-workflow.js
  subPath: scripts/internal-orchestrator-workflow.js
  readOnly: true
- name: bestanden
  mountPath: /opt/govchat/orchestrator-common-prompt.js
  subPath: scripts/orchestrator-common-prompt.js
  readOnly: true
- name: bestanden
  mountPath: /opt/govchat/mcp-local-registry.js
  subPath: scripts/mcp-local-registry.js
  readOnly: true
- name: bestanden
  mountPath: /opt/govchat/mcp-schema-policy.js
  subPath: scripts/mcp-schema-policy.js
  readOnly: true
- name: bestanden
  mountPath: /opt/govchat/workflow-function-source.js
  subPath: scripts/workflow-function-source.js
  readOnly: true
{{- end }}

{{- define "govchat.tmpVolumes.n8nRunners" -}}
{{- end }}

{{- define "govchat.command.n8nRunners" -}}
{{- end }}

{{- define "govchat.args.n8nRunners" -}}
{{- end }}

{{- define "govchat.imageDefault.n8nRunners" -}}
{{ (print "n8nio/runners:" (include "govchat.var" (dict "root" $ "name" "N8N_VERSION" "op" ":-" "default" "2.25.7"))) }}
{{- end }}

{{- /* n8nBootstrap: service n8n-bootstrap in docker-compose.yml */ -}}
{{- define "govchat.env.n8nBootstrap" -}}
- name: N8N_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_WEBHOOK_TOKEN
      optional: false
- name: INTERNAL_COMPANY_POLICY_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "INTERNAL_COMPANY_POLICY_ENABLED" "op" ":-" "default" "false")) | quote }}
- name: INTERNAL_ALLOWED_COMPANY_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "INTERNAL_ALLOWED_COMPANY_NAME" "op" "-" "default" (include "govchat.var" (dict "root" $ "name" "TOPDESK_ALLOWED_COMPANY_NAME" "op" "-" "default" "")))) | quote }}
- name: TOPDESK_ALLOWED_COMPANY_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "TOPDESK_ALLOWED_COMPANY_NAME" "op" "-" "default" (include "govchat.var" (dict "root" $ "name" "INTERNAL_ALLOWED_COMPANY_NAME" "op" "-" "default" "")))) | quote }}
- name: MCP_HUB_CREDENTIAL_PROFILES_JSON
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: MCP_HUB_CREDENTIAL_PROFILES_JSON
      optional: true
- name: JEMS_MCP_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: JEMS_MCP_API_KEY
      optional: true
- name: JEMS_MCP_USERNAME
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: JEMS_MCP_USERNAME
      optional: true
- name: JEMS_MCP_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: JEMS_MCP_PASSWORD
      optional: true
- name: DB_TYPE
  value: {{ "postgresdb" | quote }}
- name: DB_POSTGRESDB_HOST
  value: {{ "n8n-postgres" | quote }}
- name: DB_POSTGRESDB_PORT
  value: {{ "5432" | quote }}
- name: DB_POSTGRESDB_DATABASE
  value: {{ "n8n" | quote }}
- name: DB_POSTGRESDB_USER
  value: {{ "n8n" | quote }}
- name: DB_POSTGRESDB_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_POSTGRES_PASSWORD
      optional: false
- name: N8N_ENCRYPTION_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_ENCRYPTION_KEY
      optional: false
- name: N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS
  value: {{ "true" | quote }}
- name: N8N_OWNER_EMAIL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OWNER_EMAIL" "op" ":-" "default" "")) | quote }}
- name: N8N_OWNER_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_OWNER_PASSWORD
      optional: true
- name: N8N_OWNER_FIRST_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OWNER_FIRST_NAME" "op" ":-" "default" "GovChat")) | quote }}
- name: N8N_OWNER_LAST_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OWNER_LAST_NAME" "op" ":-" "default" "Admin")) | quote }}
- name: N8N_OWNER_ENFORCE
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OWNER_ENFORCE" "op" ":-" "default" "true")) | quote }}
- name: LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")) | quote }}
- name: LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
- name: TOPDESK_TENANT
  value: {{ (include "govchat.var" (dict "root" $ "name" "TOPDESK_TENANT" "op" ":-" "default" "")) | quote }}
- name: TOPDESK_BASE_DOMAIN
  value: {{ (include "govchat.var" (dict "root" $ "name" "TOPDESK_BASE_DOMAIN" "op" ":-" "default" "topdesk.net")) | quote }}
- name: TOPDESK_PUBLIC_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "TOPDESK_PUBLIC_BASE_URL" "op" ":-" "default" "")) | quote }}
- name: TOPDESK_API_USERNAME
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: TOPDESK_API_USERNAME
      optional: true
- name: TOPDESK_API_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: TOPDESK_API_PASSWORD
      optional: true
- name: N8N_ENABLE_TOPDESK_SEARCH
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_TOPDESK_SEARCH" "op" ":-" "default" "false")) | quote }}
- name: AGENTS_LOCAL_WORKFLOWS_DIR
  value: {{ "/workspace/agents/n8n/workflows" | quote }}
- name: AGENTS_BOOTSTRAP_FORCE
  value: {{ (include "govchat.var" (dict "root" $ "name" "AGENTS_BOOTSTRAP_FORCE" "op" ":-" "default" "false")) | quote }}
- name: AGENTS_IMPORT_FILES
  value: {{ (include "govchat.var" (dict "root" $ "name" "AGENTS_IMPORT_FILES" "op" ":-" "default" "")) | quote }}
- name: N8N_DISABLED_WORKFLOWS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DISABLED_WORKFLOWS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_FUNCTIONALITEITEN
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_FUNCTIONALITEITEN" "op" "-" "default" "alle")) | quote }}
- name: CRAWLER_ADMIN_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "CRAWLER_ADMIN_BASE_URL" "op" ":-" "default" "http://govchat-overlay-admin:3002")) | quote }}
- name: CRAWLER_INTERNAL_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
{{- end }}

{{- define "govchat.mounts.n8nBootstrap" -}}
- name: gedeeld
  mountPath: /home/node/.n8n
  subPath: n8n-data
- name: bestanden
  mountPath: /workspace/agents
  subPath: agents
  readOnly: true
- name: bestanden
  mountPath: /bootstrap/bootstrap.js
  subPath: n8n/bootstrap.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/topdesk-workflow-security.js
  subPath: scripts/topdesk-workflow-security.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/internal-orchestrator-workflow.js
  subPath: scripts/internal-orchestrator-workflow.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/orchestrator-common-prompt.js
  subPath: scripts/orchestrator-common-prompt.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/mcp-local-registry.js
  subPath: scripts/mcp-local-registry.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/mcp-schema-policy.js
  subPath: scripts/mcp-schema-policy.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/workflow-function-source.js
  subPath: scripts/workflow-function-source.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/orchestrator-manual-workflow.js
  subPath: scripts/orchestrator-manual-workflow.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/orchestrator-document-library-workflow.js
  subPath: scripts/orchestrator-document-library-workflow.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/orchestrator-answer-rules-workflow.js
  subPath: scripts/orchestrator-answer-rules-workflow.js
  readOnly: true
- name: bestanden
  mountPath: /services/admin-overlay/admin/lib/document-library.js
  subPath: services/admin-overlay/admin/lib/document-library.js
  readOnly: true
- name: bestanden
  mountPath: /services/admin-overlay/admin/lib/functionaliteiten.js
  subPath: services/admin-overlay/admin/lib/functionaliteiten.js
  readOnly: true
- name: bestanden
  mountPath: /workspace/functionaliteiten
  subPath: functionaliteiten
  readOnly: true
- name: bestanden
  mountPath: /scripts/orchestrator-project-workflow.js
  subPath: scripts/orchestrator-project-workflow.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/orchestrator-chain-workflow.js
  subPath: scripts/orchestrator-chain-workflow.js
  readOnly: true
- name: bestanden
  mountPath: /scripts/n8n-project-context.js
  subPath: scripts/n8n-project-context.js
  readOnly: true
{{- end }}

{{- define "govchat.tmpVolumes.n8nBootstrap" -}}
{{- end }}

{{- define "govchat.command.n8nBootstrap" -}}
- {{ "node" | quote }}
- {{ "/bootstrap/bootstrap.js" | quote }}
{{- end }}

{{- define "govchat.args.n8nBootstrap" -}}
{{- end }}

{{- define "govchat.imageDefault.n8nBootstrap" -}}
{{ (print "docker.n8n.io/n8nio/n8n:" (include "govchat.var" (dict "root" $ "name" "N8N_VERSION" "op" ":-" "default" "2.25.7"))) }}
{{- end }}

{{- /* n8nLogPruner: service n8n-log-pruner in docker-compose.yml */ -}}
{{- define "govchat.env.n8nLogPruner" -}}
- name: N8N_LOG_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LOG_RETENTION_DAYS" "op" ":-" "default" "30")) | quote }}
- name: N8N_LOG_PRUNE_INTERVAL_SECONDS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LOG_PRUNE_INTERVAL_SECONDS" "op" ":-" "default" "3600")) | quote }}
{{- end }}

{{- define "govchat.mounts.n8nLogPruner" -}}
- name: gedeeld
  mountPath: /var/log/n8n
  subPath: logs/n8n
{{- end }}

{{- define "govchat.tmpVolumes.n8nLogPruner" -}}
{{- end }}

{{- define "govchat.command.n8nLogPruner" -}}
{{- end }}

{{- define "govchat.args.n8nLogPruner" -}}
{{- end }}

{{- /* bridge: service n8n-openai-bridge in docker-compose.yml */ -}}
{{- define "govchat.env.bridge" -}}
- name: ENTRA_JWT_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENTRA_JWT_ENABLED" "op" ":-" "default" "false")) | quote }}
- name: ENTRA_TENANT_ID
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENTRA_TENANT_ID" "op" ":-" "default" "")) | quote }}
- name: ENTRA_EXPECTED_AUDIENCE
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENTRA_EXPECTED_AUDIENCE" "op" ":-" "default" "")) | quote }}
- name: ENTRA_EXPECTED_ISSUER
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENTRA_EXPECTED_ISSUER" "op" ":-" "default" "")) | quote }}
- name: ENTRA_REQUIRED_SCOPE
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENTRA_REQUIRED_SCOPE" "op" ":-" "default" "")) | quote }}
- name: ENTRA_ALLOWED_CLIENT_ID
  value: {{ (include "govchat.var" (dict "root" $ "name" "ENTRA_ALLOWED_CLIENT_ID" "op" ":-" "default" "")) | quote }}
- name: ENTRA_ACCESS_TOKEN_HEADER
  value: {{ "X-Entra-Access-Token" | quote }}
- name: PORT
  value: {{ "3333" | quote }}
- name: BEARER_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_OPENAI_BRIDGE_BEARER_TOKEN
      optional: false
- name: N8N_WEBHOOK_BEARER_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: N8N_WEBHOOK_TOKEN
      optional: false
- name: MODEL_LOADER_TYPE
  value: {{ "file" | quote }}
- name: MODELS_CONFIG_FILE
  value: {{ "/app/models.json" | quote }}
- name: GOVCHAT_AUTHORITATIVE_TOOL_EVENTS
  value: {{ "true" | quote }}
- name: NODE_OPTIONS
  value: {{ "--require=/app/govchat-overlay/n8n-bridge-tool-events.js --require=/app/govchat-overlay/bridge-manual-context-preload.js --require=/app/govchat-overlay/bridge-project-context-preload.js" | quote }}
- name: GOVCHAT_MANUAL_USER_CONTEXT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MANUAL_USER_CONTEXT" "op" ":-" "default" "true")) | quote }}
- name: CRAWLER_INTERNAL_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
- name: LOG_REQUESTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OPENAI_BRIDGE_LOG_REQUESTS" "op" ":-" "default" "false")) | quote }}
- name: ENABLE_TASK_DETECTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OPENAI_BRIDGE_ENABLE_TASK_DETECTION" "op" ":-" "default" "false")) | quote }}
- name: SESSION_ID_HEADERS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OPENAI_BRIDGE_SESSION_ID_HEADERS" "op" ":-" "default" "X-Session-Id,X-Chat-Id,X-OpenWebUI-Chat-Id")) | quote }}
- name: USER_ID_HEADERS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OPENAI_BRIDGE_USER_ID_HEADERS" "op" ":-" "default" "X-User-Id,X-OpenWebUI-User-Id")) | quote }}
- name: USER_EMAIL_HEADERS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OPENAI_BRIDGE_USER_EMAIL_HEADERS" "op" ":-" "default" "X-User-Email,X-OpenWebUI-User-Email")) | quote }}
- name: USER_NAME_HEADERS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OPENAI_BRIDGE_USER_NAME_HEADERS" "op" ":-" "default" "X-User-Name,X-OpenWebUI-User-Name")) | quote }}
- name: USER_ROLE_HEADERS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_OPENAI_BRIDGE_USER_ROLE_HEADERS" "op" ":-" "default" "X-User-Role,X-OpenWebUI-User-Role")) | quote }}
{{- end }}

{{- define "govchat.mounts.bridge" -}}
- name: bestanden
  mountPath: /app/models.json
  subPath: bridge/models.json
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/n8n-bridge-tool-events.js
  subPath: scripts/n8n-bridge-tool-events.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/bridge-manual-context-preload.js
  subPath: scripts/bridge-manual-context-preload.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/manual-request-authority.js
  subPath: scripts/manual-request-authority.js
  readOnly: true
- name: bestanden
  mountPath: /app/govchat-overlay/bridge-project-context-preload.js
  subPath: scripts/bridge-project-context-preload.js
  readOnly: true
{{- end }}

{{- define "govchat.tmpVolumes.bridge" -}}
{{- end }}

{{- define "govchat.command.bridge" -}}
{{- end }}

{{- define "govchat.args.bridge" -}}
{{- end }}

{{- /* admin: service govchat-overlay-admin in docker-compose.yml */ -}}
{{- define "govchat.env.admin" -}}
- name: ADMIN_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: GOVCHAT_ADMIN_PASSWORD
      optional: true
- name: GOVCHAT_ADMIN_PASSWORD_LOGIN
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_PASSWORD_LOGIN" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_OIDC_ISSUER
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_OIDC_ISSUER" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_OIDC_CLIENT_ID
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_OIDC_CLIENT_ID" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_OIDC_CLIENT_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: GOVCHAT_ADMIN_OIDC_CLIENT_SECRET
      optional: true
- name: GOVCHAT_ADMIN_OIDC_REDIRECT_URI
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_OIDC_REDIRECT_URI" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_OIDC_SCOPE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_OIDC_SCOPE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_OIDC_GROUPS_CLAIM
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_OIDC_GROUPS_CLAIM" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_OIDC_NAME_CLAIM
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_OIDC_NAME_CLAIM" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_OIDC_BUTTON_LABEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_OIDC_BUTTON_LABEL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_GROUPS_BEHEER
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_GROUPS_BEHEER" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_GROUPS_TEKSTEN
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_GROUPS_TEKSTEN" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_GROUPS_APPS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_GROUPS_APPS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_GROUPS_LEZEN
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_GROUPS_LEZEN" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_SETUP_ACCEPTED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_SETUP_ACCEPTED" "op" ":-" "default" "")) | quote }}
- name: CORS_ORIGIN
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OVERLAY_CORS_ORIGIN" "op" ":-" "default" "")) | quote }}
- name: PUBLIC_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "PUBLIC_BASE_URL" "op" ":-" "default" "http://localhost:3080")) | quote }}
- name: DATA_DIR
  value: {{ "/data" | quote }}
- name: PUBLISH_DIR
  value: {{ "/publish" | quote }}
- name: GOVCHAT_PRIVACY_DIR
  value: {{ "/privacy" | quote }}
- name: GOVCHAT_ARCHIEF_DIR
  value: {{ "/archief" | quote }}
- name: GOVCHAT_CHAT_RETENTION_HOURS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_CHAT_RETENTION_HOURS" "op" ":-" "default" "720")) | quote }}
- name: GOVCHAT_UPLOAD_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_UPLOAD_RETENTION_DAYS" "op" ":-" "default" "30")) | quote }}
- name: GOVCHAT_PROMPT_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_PROMPT_RETENTION_DAYS" "op" ":-" "default" "730")) | quote }}
- name: GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS" "op" ":-" "default" "30")) | quote }}
- name: GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES" "op" ":-" "default" "60")) | quote }}
- name: GOVCHAT_ARCHIEF_ARCHIEFVORMER
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ARCHIEF_ARCHIEFVORMER" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ARCHIEF_ARCHIEFVORMER_ID
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ARCHIEF_ARCHIEFVORMER_ID" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ARCHIEF_SELECTIELIJST
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ARCHIEF_SELECTIELIJST" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ARCHIEF_CATEGORIE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ARCHIEF_CATEGORIE" "op" ":-" "default" "")) | quote }}
- name: APP_TITLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_TITLE" "op" ":-" "default" "GovChat-NL")) | quote }}
- name: APP_DESCRIPTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_DESCRIPTION" "op" ":-" "default" "")) | quote }}
- name: APP_IMAGE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_IMAGE_URL" "op" ":-" "default" "")) | quote }}
- name: APP_PREVIEW_IMAGE
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_PREVIEW_IMAGE" "op" ":-" "default" "")) | quote }}
- name: APP_PREVIEW_COLOR
  value: {{ (include "govchat.var" (dict "root" $ "name" "APP_PREVIEW_COLOR" "op" ":-" "default" "")) | quote }}
- name: BRANDING_MODE
  value: {{ (include "govchat.var" (dict "root" $ "name" "BRANDING_MODE" "op" ":-" "default" "govchat")) | quote }}
- name: GOVCHAT_MANUAL_HARD_DISABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MANUAL_HARD_DISABLED" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_MANUAL_USER_CONTEXT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MANUAL_USER_CONTEXT" "op" ":-" "default" "true")) | quote }}
- name: N8N_ENABLE_TOPDESK_SEARCH
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_TOPDESK_SEARCH" "op" ":-" "default" "false")) | quote }}
- name: N8N_ENABLE_IMAGE_TOOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ENABLE_IMAGE_TOOL" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_MANUAL_CONFIG_FILE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MANUAL_CONFIG_FILE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ORCHESTRATOR_WORKFLOW_FILE
  value: {{ "/app/configured-orchestrator.json" | quote }}
- name: GOVCHAT_MINIMAL_UI
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MINIMAL_UI" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_START_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_TITLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_TITLE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_SUBTITLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_SUBTITLE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_PROMPT_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_PROMPT_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_SUGGESTIONS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_SUGGESTIONS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_RECENT_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_RECENT_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_GREETING_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_GREETING_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_TOOLS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_TOOLS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_SAVED_PROMPTS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_SAVED_PROMPTS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_DOCUMENTS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_DOCUMENTS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_TOPICS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_TOPICS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_TOPICS_PROMPT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_TOPICS_PROMPT" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_START_ACTION_LISTS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_START_ACTION_LISTS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: LIBRECHAT_INTERNAL_URL
  value: {{ "http://librechat:3080" | quote }}
- name: N8N_DOCUMENT_TIKA_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_TIKA_URL" "op" ":-" "default" "http://tika:9998/tika")) | quote }}
- name: OBV_QDRANT_URL
  value: {{ "http://qdrant:6333" | quote }}
- name: VECTOR_SYNC_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VECTOR_SYNC_URL" "op" ":-" "default" "http://vector-sync:8093")) | quote }}
- name: VECTOR_SYNC_API_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: VECTOR_SYNC_API_TOKEN
      optional: true
- name: VERSIMPELAAR_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_ENABLED" "op" ":-" "default" "true")) | quote }}
- name: VERSIMPELAAR_DEFAULT_PRESERVED_WORDS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_DEFAULT_PRESERVED_WORDS" "op" ":-" "default" "")) | quote }}
- name: VERSIMPELAAR_WEBHOOK_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_WEBHOOK_URL" "op" ":-" "default" "http://n8n:5678/webhook/versimpelaar")) | quote }}
- name: VERSIMPELAAR_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: VERSIMPELAAR_WEBHOOK_TOKEN
      optional: true
- name: VERSIMPELAAR_MCP_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: VERSIMPELAAR_MCP_TOKEN
      optional: true
- name: VERSIMPELAAR_EXTRACTOR_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_EXTRACTOR_URL" "op" ":-" "default" "http://govchat-upload-extractor:8000/text")) | quote }}
- name: VERSIMPELAAR_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_MAX_CHARS" "op" ":-" "default" "100000")) | quote }}
- name: VERSIMPELAAR_CHUNK_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_CHUNK_CHARS" "op" ":-" "default" "4000")) | quote }}
- name: VERSIMPELAAR_MAX_UPLOAD_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_MAX_UPLOAD_BYTES" "op" ":-" "default" "10485760")) | quote }}
- name: VERSIMPELAAR_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_RETENTION_DAYS" "op" ":-" "default" "30")) | quote }}
- name: VERSIMPELAAR_HISTORY_LIMIT
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_HISTORY_LIMIT" "op" ":-" "default" "50")) | quote }}
- name: VERSIMPELAAR_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_CONCURRENCY" "op" ":-" "default" "2")) | quote }}
- name: VERSIMPELAAR_CHUNK_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_CHUNK_CONCURRENCY" "op" ":-" "default" "4")) | quote }}
- name: VERSIMPELAAR_MAX_PARALLEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_MAX_PARALLEL" "op" ":-" "default" "16")) | quote }}
- name: VERSIMPELAAR_TPM
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_TPM" "op" ":-" "default" "")) | quote }}
- name: VERSIMPELAAR_RPM
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_RPM" "op" ":-" "default" "")) | quote }}
- name: VERSIMPELAAR_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_MODEL" "op" ":-" "default" "govchat-versimpelaar")) | quote }}
- name: LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")) | quote }}
- name: LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
- name: VERSIMPELAAR_WEBHOOK_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_WEBHOOK_TIMEOUT_MS" "op" ":-" "default" "570000")) | quote }}
- name: VERSIMPELAAR_EXTRACTION_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_EXTRACTION_TIMEOUT_MS" "op" ":-" "default" "280000")) | quote }}
- name: BELEIDSKOMPAS_N8N_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "BELEIDSKOMPAS_N8N_BASE_URL" "op" ":-" "default" "http://n8n:5678")) | quote }}
- name: IMAGE_JOBS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "IMAGE_JOBS_ENABLED" "op" ":-" "default" "false")) | quote }}
- name: IMAGE_JOBS_WEBHOOK_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "IMAGE_JOBS_WEBHOOK_URL" "op" ":-" "default" "http://n8n:5678/webhook/image-generator")) | quote }}
- name: IMAGE_JOBS_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: IMAGE_JOBS_WEBHOOK_TOKEN
      optional: true
- name: IMAGE_JOBS_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "IMAGE_JOBS_CONCURRENCY" "op" ":-" "default" "1")) | quote }}
- name: IMAGE_JOBS_TTL_HOURS
  value: {{ (include "govchat.var" (dict "root" $ "name" "IMAGE_JOBS_TTL_HOURS" "op" ":-" "default" "24")) | quote }}
- name: CRAWLER_N8N_WEBHOOK_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "CRAWLER_N8N_WEBHOOK_URL" "op" ":-" "default" "http://n8n:5678/webhook/govcrawler-run")) | quote }}
- name: CRAWLER_N8N_WEBHOOK_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_N8N_WEBHOOK_TOKEN
      optional: true
- name: CRAWLER_INTERNAL_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
{{- if has "API_PROXY_TOKEN" ($.Values.secret.optionalKeys | default list) }}
- name: API_PROXY_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: API_PROXY_TOKEN
      optional: true
{{- else }}
- name: API_PROXY_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CRAWLER_INTERNAL_TOKEN
      optional: true
{{- end }}
- name: N8N_ORCHESTRATOR_ENABLE_CALCULATOR
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_CALCULATOR" "op" ":-" "default" "true")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_NOS_NEWS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_NOS_NEWS" "op" ":-" "default" "true")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_L1_NEWS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_L1_NEWS" "op" ":-" "default" "true")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_HOLIDAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_HOLIDAYS" "op" ":-" "default" "true")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_TIME
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_TIME" "op" ":-" "default" "true")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_CHART
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_CHART" "op" ":-" "default" "true")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_DIAGRAM
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_DIAGRAM" "op" ":-" "default" "true")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_WETTEN
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_WETTEN" "op" ":-" "default" "false")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_WETTEN_INDEX
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_WETTEN_INDEX" "op" ":-" "default" "false")) | quote }}
- name: WETTEN_INDEX_QDRANT_URL
  value: {{ "http://qdrant:6333" | quote }}
{{- if has "WETTEN_INDEX_QDRANT_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: WETTEN_INDEX_QDRANT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: WETTEN_INDEX_QDRANT_API_KEY
      optional: true
{{- else }}
- name: WETTEN_INDEX_QDRANT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OBV_QDRANT_API_KEY
      optional: true
{{- end }}
- name: WETTEN_INDEX_EMBEDDING_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "WETTEN_INDEX_EMBEDDING_MODEL" "op" "-" "default" "govchat-embedding")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_PDOK
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_PDOK" "op" ":-" "default" "false")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_OVERHEIDSORGANISATIES
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_OVERHEIDSORGANISATIES" "op" ":-" "default" "false")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_ALGORITMEREGISTER
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_ALGORITMEREGISTER" "op" ":-" "default" "false")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_RDW
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_RDW" "op" ":-" "default" "false")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_CBS_STATLINE
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_CBS_STATLINE" "op" ":-" "default" "false")) | quote }}
- name: CBS_STATLINE_DEFAULT_REGION
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_DEFAULT_REGION" "op" ":-" "default" "")) | quote }}
- name: CBS_STATLINE_LANGUAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_LANGUAGES" "op" ":-" "default" "nl")) | quote }}
- name: CBS_STATLINE_SYNC_TIME
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_SYNC_TIME" "op" ":-" "default" "03:00")) | quote }}
- name: CBS_STATLINE_MAX_ROWS
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_MAX_ROWS" "op" ":-" "default" "200")) | quote }}
- name: CBS_STATLINE_SEMANTIC_SEARCH
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_SEMANTIC_SEARCH" "op" ":-" "default" "true")) | quote }}
- name: CBS_STATLINE_API_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_API_BASE_URL" "op" ":-" "default" "https://opendata.cbs.nl")) | quote }}
- name: CBS_STATLINE_QDRANT_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_QDRANT_URL" "op" ":-" "default" "http://qdrant:6333")) | quote }}
{{- if has "CBS_STATLINE_QDRANT_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: CBS_STATLINE_QDRANT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: CBS_STATLINE_QDRANT_API_KEY
      optional: true
{{- else }}
- name: CBS_STATLINE_QDRANT_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OBV_QDRANT_API_KEY
      optional: true
{{- end }}
- name: CBS_STATLINE_QDRANT_COLLECTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_QDRANT_COLLECTION" "op" ":-" "default" "cbs_statline_tabellen")) | quote }}
- name: CBS_STATLINE_EMBEDDING_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "CBS_STATLINE_EMBEDDING_MODEL" "op" ":-" "default" "")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_BEKENDMAKINGEN
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_BEKENDMAKINGEN" "op" ":-" "default" "false")) | quote }}
- name: N8N_BEKENDMAKINGEN_OWN_ORGANISATIONS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_BEKENDMAKINGEN_OWN_ORGANISATIONS" "op" ":-" "default" "")) | quote }}
- name: N8N_BEKENDMAKINGEN_EXCLUDED_TYPES
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_BEKENDMAKINGEN_EXCLUDED_TYPES" "op" ":-" "default" "")) | quote }}
- name: N8N_BEKENDMAKINGEN_DEFAULT_MONTHS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_BEKENDMAKINGEN_DEFAULT_MONTHS" "op" ":-" "default" "12")) | quote }}
- name: N8N_BEKENDMAKINGEN_MAX_RESULTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_BEKENDMAKINGEN_MAX_RESULTS" "op" ":-" "default" "10")) | quote }}
- name: N8N_BEKENDMAKINGEN_MAX_READ_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_BEKENDMAKINGEN_MAX_READ_CHARS" "op" ":-" "default" "20000")) | quote }}
- name: N8N_BEKENDMAKINGEN_CACHE_SECONDS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_BEKENDMAKINGEN_CACHE_SECONDS" "op" ":-" "default" "300")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_LOKALE_REGELGEVING
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_LOKALE_REGELGEVING" "op" ":-" "default" "false")) | quote }}
- name: N8N_LOKALE_REGELGEVING_OWN_ORGANISATIONS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LOKALE_REGELGEVING_OWN_ORGANISATIONS" "op" ":-" "default" "")) | quote }}
- name: N8N_LOKALE_REGELGEVING_DEFAULT_OWN
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_LOKALE_REGELGEVING_DEFAULT_OWN" "op" ":-" "default" "true")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_OMGEVINGSLOKET
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_OMGEVINGSLOKET" "op" ":-" "default" "false")) | quote }}
- name: OMGEVINGSLOKET_DEFAULT_AUTHORITY
  value: {{ (include "govchat.var" (dict "root" $ "name" "OMGEVINGSLOKET_DEFAULT_AUTHORITY" "op" ":-" "default" "")) | quote }}
- name: OMGEVINGSLOKET_MAX_RESULTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "OMGEVINGSLOKET_MAX_RESULTS" "op" ":-" "default" "15")) | quote }}
- name: OMGEVINGSLOKET_INCLUDE_LEGACY_PLANS
  value: {{ (include "govchat.var" (dict "root" $ "name" "OMGEVINGSLOKET_INCLUDE_LEGACY_PLANS" "op" ":-" "default" "true")) | quote }}
- name: OMGEVINGSLOKET_ADDRESS_LOOKUP
  value: {{ (include "govchat.var" (dict "root" $ "name" "OMGEVINGSLOKET_ADDRESS_LOOKUP" "op" ":-" "default" "true")) | quote }}
- name: OMGEVINGSLOKET_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: OMGEVINGSLOKET_API_KEY
      optional: true
- name: OMGEVINGSLOKET_API_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "OMGEVINGSLOKET_API_BASE_URL" "op" ":-" "default" "https://service.omgevingswet.overheid.nl")) | quote }}
- name: OMGEVINGSLOKET_GEOCODER_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "OMGEVINGSLOKET_GEOCODER_URL" "op" ":-" "default" "https://api.pdok.nl/bzk/locatieserver/search/v3_1")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_RECHTSPRAAK
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_RECHTSPRAAK" "op" ":-" "default" "false")) | quote }}
- name: RECHTSPRAAK_MAX_RESULTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "RECHTSPRAAK_MAX_RESULTS" "op" ":-" "default" "10")) | quote }}
- name: RECHTSPRAAK_DEFAULT_MONTHS
  value: {{ (include "govchat.var" (dict "root" $ "name" "RECHTSPRAAK_DEFAULT_MONTHS" "op" ":-" "default" "24")) | quote }}
- name: RECHTSPRAAK_MAX_TEXT_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "RECHTSPRAAK_MAX_TEXT_CHARS" "op" ":-" "default" "8000")) | quote }}
- name: RECHTSPRAAK_API_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "RECHTSPRAAK_API_BASE_URL" "op" ":-" "default" "https://data.rechtspraak.nl")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_KVK
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_KVK" "op" ":-" "default" "false")) | quote }}
- name: KVK_MAX_RESULTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "KVK_MAX_RESULTS" "op" ":-" "default" "10")) | quote }}
- name: KVK_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: KVK_API_KEY
      optional: true
- name: KVK_OPEN_DATA_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "KVK_OPEN_DATA_BASE_URL" "op" ":-" "default" "https://opendata.kvk.nl")) | quote }}
- name: KVK_API_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "KVK_API_BASE_URL" "op" ":-" "default" "https://api.kvk.nl")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_RUIMTELIJKE_PLANNEN
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_RUIMTELIJKE_PLANNEN" "op" ":-" "default" "false")) | quote }}
- name: RUIMTELIJKE_PLANNEN_MAX_RESULTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "RUIMTELIJKE_PLANNEN_MAX_RESULTS" "op" ":-" "default" "10")) | quote }}
- name: RUIMTELIJKE_PLANNEN_ADDRESS_LOOKUP
  value: {{ (include "govchat.var" (dict "root" $ "name" "RUIMTELIJKE_PLANNEN_ADDRESS_LOOKUP" "op" ":-" "default" "true")) | quote }}
- name: RUIMTELIJKE_PLANNEN_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: RUIMTELIJKE_PLANNEN_API_KEY
      optional: true
- name: RUIMTELIJKE_PLANNEN_API_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "RUIMTELIJKE_PLANNEN_API_BASE_URL" "op" ":-" "default" "https://ruimte.omgevingswet.overheid.nl/ruimtelijke-plannen/api/opvragen/v4")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_KNMI
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_KNMI" "op" ":-" "default" "false")) | quote }}
- name: KNMI_DEFAULT_STATION
  value: {{ (include "govchat.var" (dict "root" $ "name" "KNMI_DEFAULT_STATION" "op" ":-" "default" "")) | quote }}
- name: KNMI_MAX_YEARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "KNMI_MAX_YEARS" "op" ":-" "default" "30")) | quote }}
- name: KNMI_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: KNMI_API_KEY
      optional: true
- name: KNMI_EDR_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "KNMI_EDR_BASE_URL" "op" ":-" "default" "https://api.dataplatform.knmi.nl/edr/v1")) | quote }}
- name: KNMI_EDR_COLLECTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "KNMI_EDR_COLLECTION" "op" ":-" "default" "daily-in-situ-meteorological-observations-validated")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_ERFGOED
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_ERFGOED" "op" ":-" "default" "false")) | quote }}
- name: ERFGOED_MAX_RESULTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ERFGOED_MAX_RESULTS" "op" ":-" "default" "20")) | quote }}
- name: ERFGOED_ADDRESS_LOOKUP
  value: {{ (include "govchat.var" (dict "root" $ "name" "ERFGOED_ADDRESS_LOOKUP" "op" ":-" "default" "true")) | quote }}
- name: ERFGOED_API_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "ERFGOED_API_BASE_URL" "op" ":-" "default" "https://api.pdok.nl/rce/beschermde-gebieden-cultuurhistorie/ogc/v1")) | quote }}
- name: N8N_ORCHESTRATOR_ENABLE_TED
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_ENABLE_TED" "op" ":-" "default" "false")) | quote }}
- name: TED_MAX_RESULTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "TED_MAX_RESULTS" "op" ":-" "default" "10")) | quote }}
- name: TED_DEFAULT_COUNTRY
  value: {{ (include "govchat.var" (dict "root" $ "name" "TED_DEFAULT_COUNTRY" "op" ":-" "default" "")) | quote }}
- name: TED_API_BASE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "TED_API_BASE_URL" "op" ":-" "default" "https://api.ted.europa.eu")) | quote }}
- name: KOPPELINGEN_GEOCODER_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "KOPPELINGEN_GEOCODER_URL" "op" ":-" "default" "https://api.pdok.nl/bzk/locatieserver/search/v3_1")) | quote }}
- name: N8N_ORCHESTRATOR_DEFAULT_TIMEZONE
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_DEFAULT_TIMEZONE" "op" ":-" "default" "Europe/Amsterdam")) | quote }}
- name: N8N_ORCHESTRATOR_MAX_STEPS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MAX_STEPS" "op" ":-" "default" "12")) | quote }}
- name: N8N_DOCUMENT_MAX_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_BYTES" "op" ":-" "default" "10485760")) | quote }}
- name: N8N_DOCUMENT_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_CHARS" "op" ":-" "default" "1000000")) | quote }}
- name: N8N_DOCUMENT_MAX_COUNT
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_MAX_COUNT" "op" ":-" "default" "10")) | quote }}
- name: N8N_DOCUMENT_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_DOCUMENT_TIMEOUT_MS" "op" ":-" "default" "60000")) | quote }}
- name: N8N_ORCHESTRATOR_MASTER_PROMPT
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MASTER_PROMPT" "op" ":-" "default" "")) | quote }}
- name: N8N_ORCHESTRATOR_DISPLAY_NAME
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_DISPLAY_NAME" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_CHOICE_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_CHOICE_ENABLED" "op" ":-" "default" "true")) | quote }}
- name: GOVCHAT_MODEL_DEFAULT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_DEFAULT" "op" ":-" "default" "luna")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_LUNA
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_LUNA" "op" ":-" "default" "gpt-5.4")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_TERRA
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_TERRA" "op" ":-" "default" "govchat-terra")) | quote }}
- name: N8N_ORCHESTRATOR_MODEL_SOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_MODEL_SOL" "op" ":-" "default" "govchat-sol")) | quote }}
- name: GOVCHAT_MODEL_LUNA_LABEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_LUNA_LABEL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_LUNA_DESCRIPTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_LUNA_DESCRIPTION" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_LUNA_VISIBLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_LUNA_VISIBLE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_TERRA_LABEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_TERRA_LABEL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_TERRA_DESCRIPTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_TERRA_DESCRIPTION" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_TERRA_VISIBLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_TERRA_VISIBLE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_SOL_LABEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_SOL_LABEL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_SOL_DESCRIPTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_SOL_DESCRIPTION" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_SOL_VISIBLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_SOL_VISIBLE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_AUTO_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_AUTO_ENABLED" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_MODEL_AUTO_DEFAULT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_AUTO_DEFAULT" "op" ":-" "default" "false")) | quote }}
- name: GOVCHAT_MODEL_AUTO_MODELS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_AUTO_MODELS" "op" ":-" "default" "luna,terra,sol")) | quote }}
- name: GOVCHAT_MODEL_AUTO_LABEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_AUTO_LABEL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_MODEL_AUTO_DESCRIPTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_MODEL_AUTO_DESCRIPTION" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_STT_DEFAULT_LANGUAGE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_STT_DEFAULT_LANGUAGE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_TOUR_MODE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_TOUR_MODE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_TOUR_QUIZ
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_TOUR_QUIZ" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_TOUR_WHATS_NEW
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_TOUR_WHATS_NEW" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_LEARNING_LINKS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_LEARNING_LINKS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_WORD_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_WORD_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_WORD_TEMPLATE_MODE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_WORD_TEMPLATE_MODE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_WORD_EDIT_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_WORD_EDIT_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_POWERPOINT_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_POWERPOINT_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_POWERPOINT_TEMPLATE_MODE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_POWERPOINT_TEMPLATE_MODE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_POWERPOINT_EDIT_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_POWERPOINT_EDIT_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_EXCEL_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_EXCEL_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_EXCEL_TEMPLATE_MODE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_EXCEL_TEMPLATE_MODE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_EXCEL_EDIT_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_EXCEL_EDIT_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_FILE_TTL_HOURS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_FILE_TTL_HOURS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_WATERMARK_DEFAULT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_WATERMARK_DEFAULT" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_OFFICE_WATERMARK_TEXT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_OFFICE_WATERMARK_TEXT" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_DATASETS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_DATASETS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_DATASETS_TTL_HOURS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_DATASETS_TTL_HOURS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_DATASETS_MAX_ROWS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_DATASETS_MAX_ROWS" "op" ":-" "default" "")) | quote }}
- name: CRAWLER_RUNS_LIMIT
  value: {{ (include "govchat.var" (dict "root" $ "name" "CRAWLER_RUNS_LIMIT" "op" ":-" "default" "200")) | quote }}
- name: CRAWLER_EMBEDDING_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "CRAWLER_EMBEDDING_MODEL" "op" ":-" "default" "govchat-embedding")) | quote }}
- name: GOVCHAT_CRAWLER_SUGGESTIONS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_CRAWLER_SUGGESTIONS" "op" ":-" "default" "")) | quote }}
- name: TRANSCRIPTIE_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_ENABLED" "op" ":-" "default" "true")) | quote }}
- name: TRANSCRIPTIE_LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_LITELLM_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")))) | quote }}
{{- if has "TRANSCRIPTIE_LITELLM_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: TRANSCRIPTIE_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: TRANSCRIPTIE_LITELLM_API_KEY
      optional: true
{{- else }}
- name: TRANSCRIPTIE_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
{{- end }}
- name: TRANSCRIPTIE_STT_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_STT_MODEL" "op" ":-" "default" "gpt-4o-transcribe")) | quote }}
- name: TRANSCRIPTIE_LLM_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_LLM_MODEL" "op" ":-" "default" "govchat-default")) | quote }}
- name: TRANSCRIPTIE_STT_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_STT_CONCURRENCY" "op" ":-" "default" "3")) | quote }}
- name: TRANSCRIPTIE_LLM_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_LLM_CONCURRENCY" "op" ":-" "default" "2")) | quote }}
- name: TRANSCRIPTIE_STT_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_STT_TIMEOUT_MS" "op" ":-" "default" "180000")) | quote }}
- name: TRANSCRIPTIE_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_RETENTION_DAYS" "op" ":-" "default" "30")) | quote }}
- name: TRANSCRIPTIE_RETENTION_DAYS_MAX
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_RETENTION_DAYS_MAX" "op" ":-" "default" "365")) | quote }}
- name: TRANSCRIPTIE_MAX_UPLOAD_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_MAX_UPLOAD_BYTES" "op" ":-" "default" "1073741824")) | quote }}
- name: TRANSCRIPTIE_MAX_DURATION_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_MAX_DURATION_MS" "op" ":-" "default" "28800000")) | quote }}
- name: TRANSCRIPTIE_CHUNK_MIN_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_CHUNK_MIN_MS" "op" ":-" "default" "4000")) | quote }}
- name: TRANSCRIPTIE_CHUNK_PAUSE_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_CHUNK_PAUSE_MS" "op" ":-" "default" "350")) | quote }}
- name: TRANSCRIPTIE_AI_LABEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_AI_LABEL" "op" ":-" "default" "")) | quote }}
- name: TRANSCRIPTIE_LIVE_PREVIEW
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_LIVE_PREVIEW" "op" ":-" "default" "off")) | quote }}
- name: TRANSCRIPTIE_DOCUMENTS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_DOCUMENTS_ENABLED" "op" ":-" "default" "true")) | quote }}
- name: TRANSCRIPTIE_DOCUMENTS_MAX_COUNT
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_DOCUMENTS_MAX_COUNT" "op" ":-" "default" "5")) | quote }}
- name: TRANSCRIPTIE_DOCUMENTS_MAX_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_DOCUMENTS_MAX_BYTES" "op" ":-" "default" "10485760")) | quote }}
- name: TRANSCRIPTIE_DOCUMENTS_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_DOCUMENTS_MAX_CHARS" "op" ":-" "default" "40000")) | quote }}
- name: TRANSCRIPTIE_EXTRACTOR_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "TRANSCRIPTIE_EXTRACTOR_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_EXTRACTOR_URL" "op" ":-" "default" "http://govchat-upload-extractor:8000/text")))) | quote }}
- name: GOVCHAT_ANNOUNCEMENT_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ANNOUNCEMENT_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ANNOUNCEMENT_TEXT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ANNOUNCEMENT_TEXT" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ANNOUNCEMENT_LEVEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ANNOUNCEMENT_LEVEL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ANNOUNCEMENT_LINK_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ANNOUNCEMENT_LINK_URL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ANNOUNCEMENT_LINK_LABEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ANNOUNCEMENT_LINK_LABEL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ANNOUNCEMENT_FROM
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ANNOUNCEMENT_FROM" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ANNOUNCEMENT_UNTIL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ANNOUNCEMENT_UNTIL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ANNOUNCEMENT_DISMISSIBLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ANNOUNCEMENT_DISMISSIBLE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ERROR_REFERENCE_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ERROR_REFERENCE_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ERROR_REFERENCE_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ERROR_REFERENCE_RETENTION_DAYS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_INSIGHTS_MONGO_URI
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: GOVCHAT_INSIGHTS_MONGO_URI
      optional: true
- name: GOVCHAT_INSIGHTS_MIN_GROUP
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_INSIGHTS_MIN_GROUP" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_FEEDBACK_INSIGHTS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_FEEDBACK_INSIGHTS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_FEEDBACK_INSIGHTS_WEEKS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_FEEDBACK_INSIGHTS_WEEKS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_FEEDBACK_SUGGESTIONS_MAX
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_FEEDBACK_SUGGESTIONS_MAX" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_USAGE_INSIGHTS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_USAGE_INSIGHTS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_USAGE_INSIGHTS_MONTHS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_USAGE_INSIGHTS_MONTHS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_USAGE_SLOW_FACTOR
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_USAGE_SLOW_FACTOR" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_USAGE_TARGET_USERS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_USAGE_TARGET_USERS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_USAGE_MONTHLY_BUDGET
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_USAGE_MONTHLY_BUDGET" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_USAGE_LITELLM_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: GOVCHAT_USAGE_LITELLM_KEY
      optional: true
- name: GOVCHAT_DASHBOARD_PRESET
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_DASHBOARD_PRESET" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_DASHBOARD_LOCKED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_DASHBOARD_LOCKED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_DASHBOARD_HOME
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_DASHBOARD_HOME" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_METRICS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_METRICS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_METRICS_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: GOVCHAT_METRICS_TOKEN
      optional: true
- name: GOVCHAT_ADMIN_TRUSTED_PROXIES
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_TRUSTED_PROXIES" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ADMIN_ALLOWED_NETWORKS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ADMIN_ALLOWED_NETWORKS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SECURITY_OVERVIEW_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SECURITY_OVERVIEW_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SECURITY_MAP_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SECURITY_MAP_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SECURITY_MAP_MIN_GROUP
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SECURITY_MAP_MIN_GROUP" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SECURITY_MAP_ADMIN_FAILURE_CITIES
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SECURITY_MAP_ADMIN_FAILURE_CITIES" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SECURITY_MAP_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SECURITY_MAP_RETENTION_DAYS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_GEOIP_DB
  value: {{ "/geoip/plaatsen.mmdb" | quote }}
- name: GOVCHAT_VISIT_LOG_PORT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_VISIT_LOG_PORT" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERTS_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERTS_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_RECIPIENTS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_RECIPIENTS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_MIN_SEVERITY
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_MIN_SEVERITY" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_FAILED_LOGINS_PER_HOUR
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_FAILED_LOGINS_PER_HOUR" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_NEW_COUNTRY_LOGIN
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_NEW_COUNTRY_LOGIN" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_SENSITIVE_CHANGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_SENSITIVE_CHANGES" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_ERRORS_PER_HOUR
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_ERRORS_PER_HOUR" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_FILTER_BLOCKS_PER_DAY
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_FILTER_BLOCKS_PER_DAY" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_COST_FACTOR
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_COST_FACTOR" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_COOLDOWN_MINUTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_COOLDOWN_MINUTES" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SECRET_MAX_AGE_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SECRET_MAX_AGE_DAYS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SECRET_EXPIRY_WARN_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SECRET_EXPIRY_WARN_DAYS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SECRET_EXPIRY
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SECRET_EXPIRY" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SIEM_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SIEM_ENABLED" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_ALERT_WEBHOOK_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_ALERT_WEBHOOK_URL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SMTP_HOST
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SMTP_HOST" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SMTP_PORT
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SMTP_PORT" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SMTP_SECURE
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SMTP_SECURE" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SMTP_FROM
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SMTP_FROM" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SMTP_USER
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: GOVCHAT_SMTP_USER
      optional: true
- name: GOVCHAT_SMTP_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: GOVCHAT_SMTP_PASSWORD
      optional: true
- name: GOVCHAT_SMTP_ALLOW_PLAIN
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SMTP_ALLOW_PLAIN" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SIEM_SYSLOG
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SIEM_SYSLOG" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_SIEM_PROTOCOL
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_SIEM_PROTOCOL" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_APP_ACCESS_RULES
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_APP_ACCESS_RULES" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_APP_ACCESS_USERS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_APP_ACCESS_USERS" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_APP_ACCESS_CLAIMS
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_APP_ACCESS_CLAIMS" "op" ":-" "default" "")) | quote }}
- name: VERTALER_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_ENABLED" "op" ":-" "default" "")) | quote }}
- name: VERTALER_ORCHESTRATOR_HINT
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_ORCHESTRATOR_HINT" "op" ":-" "default" "")) | quote }}
- name: VERTALER_LANGUAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_LANGUAGES" "op" ":-" "default" "")) | quote }}
- name: VERTALER_DEFAULT_TARGET_LANGUAGE
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_DEFAULT_TARGET_LANGUAGE" "op" ":-" "default" "")) | quote }}
- name: VERTALER_DEFAULT_TONE
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_DEFAULT_TONE" "op" ":-" "default" "")) | quote }}
- name: VERTALER_DEFAULT_PRESERVED_WORDS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_DEFAULT_PRESERVED_WORDS" "op" ":-" "default" "")) | quote }}
- name: VERTALER_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_MODEL" "op" ":-" "default" "")) | quote }}
- name: VERTALER_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_MAX_CHARS" "op" ":-" "default" "")) | quote }}
- name: VERTALER_CHUNK_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_CHUNK_CHARS" "op" ":-" "default" "")) | quote }}
- name: VERTALER_MAX_UPLOAD_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_MAX_UPLOAD_BYTES" "op" ":-" "default" "")) | quote }}
- name: VERTALER_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_CONCURRENCY" "op" ":-" "default" "")) | quote }}
- name: VERTALER_CHUNK_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_CHUNK_CONCURRENCY" "op" ":-" "default" "")) | quote }}
- name: VERTALER_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_TIMEOUT_MS" "op" ":-" "default" "")) | quote }}
- name: VERTALER_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_RETENTION_DAYS" "op" ":-" "default" "")) | quote }}
- name: VERTALER_HISTORY_LIMIT
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_HISTORY_LIMIT" "op" ":-" "default" "")) | quote }}
- name: VERTALER_LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_LITELLM_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")))) | quote }}
{{- if has "VERTALER_LITELLM_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: VERTALER_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: VERTALER_LITELLM_API_KEY
      optional: true
{{- else }}
- name: VERTALER_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
{{- end }}
- name: VERTALER_EXTRACTOR_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERTALER_EXTRACTOR_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_EXTRACTOR_URL" "op" ":-" "default" "http://govchat-upload-extractor:8000/text")))) | quote }}
- name: VERGELIJKEN_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_ENABLED" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_ORCHESTRATOR_HINT
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_ORCHESTRATOR_HINT" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_LABEL_OLD
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_LABEL_OLD" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_LABEL_NEW
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_LABEL_NEW" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_AI_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_AI_ENABLED" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_AI_DEFAULT
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_AI_DEFAULT" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_MODEL" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_MAX_EXPLAIN_ROWS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_MAX_EXPLAIN_ROWS" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_CONCURRENCY" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_TIMEOUT_MS" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_MAX_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_MAX_CHARS" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_MAX_UPLOAD_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_MAX_UPLOAD_BYTES" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_RETENTION_DAYS" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_HISTORY_LIMIT
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_HISTORY_LIMIT" "op" ":-" "default" "")) | quote }}
- name: VERGELIJKEN_LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_LITELLM_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")))) | quote }}
{{- if has "VERGELIJKEN_LITELLM_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: VERGELIJKEN_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: VERGELIJKEN_LITELLM_API_KEY
      optional: true
{{- else }}
- name: VERGELIJKEN_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
{{- end }}
- name: VERGELIJKEN_EXTRACTOR_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "VERGELIJKEN_EXTRACTOR_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "VERSIMPELAAR_EXTRACTOR_URL" "op" ":-" "default" "http://govchat-upload-extractor:8000/text")))) | quote }}
- name: ANONIMISEREN_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_ENABLED" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_ORCHESTRATOR_HINT
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_ORCHESTRATOR_HINT" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_CHAT_MASK_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_CHAT_MASK_ENABLED" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_CHAT_MASK_DEFAULT_ON
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_CHAT_MASK_DEFAULT_ON" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_CHAT_MASK_ALWAYS_ON
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_CHAT_MASK_ALWAYS_ON" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_DETECT_KINDS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_DETECT_KINDS" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_KEEP_TERMS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_KEEP_TERMS" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_OCR_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_OCR_ENABLED" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_OCR_LANGUAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_OCR_LANGUAGES" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_OFFICE_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_OFFICE_ENABLED" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_LLM_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_LLM_ENABLED" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_MODEL" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_OUTPUT_MODE
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_OUTPUT_MODE" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_OUTPUT_DPI
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_OUTPUT_DPI" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_BAR_STYLE
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_BAR_STYLE" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_SHOW_GROUND
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_SHOW_GROUND" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_LEGEND_PAGE
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_LEGEND_PAGE" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_FINAL_CHECK_OCR_PAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_FINAL_CHECK_OCR_PAGES" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_MAX_UPLOAD_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_MAX_UPLOAD_BYTES" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_MAX_PAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_MAX_PAGES" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_CONCURRENCY" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_TIMEOUT_MS" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_RETENTION_DAYS" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_HISTORY_LIMIT
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_HISTORY_LIMIT" "op" ":-" "default" "")) | quote }}
- name: ANONIMISEREN_SERVICE_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_SERVICE_URL" "op" ":-" "default" "http://govchat-anonimiseren:8000")) | quote }}
- name: ANONIMISEREN_SERVICE_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: ANONIMISEREN_SERVICE_TOKEN
      optional: true
- name: ANONIMISEREN_LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "ANONIMISEREN_LITELLM_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")))) | quote }}
{{- if has "ANONIMISEREN_LITELLM_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: ANONIMISEREN_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: ANONIMISEREN_LITELLM_API_KEY
      optional: true
{{- else }}
- name: ANONIMISEREN_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
{{- end }}
- name: ALT_TEKSTEN_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_ENABLED" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_ORCHESTRATOR_HINT
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_ORCHESTRATOR_HINT" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_MODEL" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_EXTERNAL_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_EXTERNAL_MODEL" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_INSTRUCTION
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_INSTRUCTION" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_DEFAULT_CONTEXT
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_DEFAULT_CONTEXT" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_MAX_ALT_CHARS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_MAX_ALT_CHARS" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_DOCX_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_DOCX_ENABLED" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_PDF_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_PDF_ENABLED" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_MAX_UPLOAD_BYTES
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_MAX_UPLOAD_BYTES" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_MAX_IMAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_MAX_IMAGES" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_MAX_PAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_MAX_PAGES" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_CONCURRENCY" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_IMAGE_CONCURRENCY
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_IMAGE_CONCURRENCY" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_TIMEOUT_MS" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_RETENTION_DAYS
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_RETENTION_DAYS" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_HISTORY_LIMIT
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_HISTORY_LIMIT" "op" ":-" "default" "")) | quote }}
- name: ALT_TEKSTEN_LITELLM_URL
  value: {{ (include "govchat.var" (dict "root" $ "name" "ALT_TEKSTEN_LITELLM_URL" "op" ":-" "default" (include "govchat.var" (dict "root" $ "name" "LITELLM_URL" "op" ":-" "default" "http://litellm:4000")))) | quote }}
{{- if has "ALT_TEKSTEN_LITELLM_API_KEY" ($.Values.secret.optionalKeys | default list) }}
- name: ALT_TEKSTEN_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: ALT_TEKSTEN_LITELLM_API_KEY
      optional: true
{{- else }}
- name: ALT_TEKSTEN_LITELLM_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: LITELLM_API_KEY
      optional: false
{{- end }}
- name: DOCUMENT_OCR_PROVIDER
  value: {{ (include "govchat.var" (dict "root" $ "name" "DOCUMENT_OCR_PROVIDER" "op" ":-" "default" "")) | quote }}
- name: DOCUMENT_OCR_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "DOCUMENT_OCR_MODEL" "op" ":-" "default" "")) | quote }}
- name: DOCUMENT_OCR_MAX_PAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "DOCUMENT_OCR_MAX_PAGES" "op" ":-" "default" "")) | quote }}
- name: DOCUMENT_OCR_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "DOCUMENT_OCR_TIMEOUT_MS" "op" ":-" "default" "")) | quote }}
- name: DOCUMENT_FIGURES_ENABLED
  value: {{ (include "govchat.var" (dict "root" $ "name" "DOCUMENT_FIGURES_ENABLED" "op" ":-" "default" "")) | quote }}
- name: DOCUMENT_FIGURES_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "DOCUMENT_FIGURES_MODEL" "op" ":-" "default" "")) | quote }}
- name: DOCUMENT_FIGURES_MAX_PAGES
  value: {{ (include "govchat.var" (dict "root" $ "name" "DOCUMENT_FIGURES_MAX_PAGES" "op" ":-" "default" "")) | quote }}
- name: DOCUMENT_FIGURES_TIMEOUT_MS
  value: {{ (include "govchat.var" (dict "root" $ "name" "DOCUMENT_FIGURES_TIMEOUT_MS" "op" ":-" "default" "")) | quote }}
- name: N8N_ORCHESTRATOR_VISION_MODEL
  value: {{ (include "govchat.var" (dict "root" $ "name" "N8N_ORCHESTRATOR_VISION_MODEL" "op" ":-" "default" "gpt-5.4")) | quote }}
- name: DOCUMENT_OCR_CONFIG_DIR
  value: {{ "/document-ocr" | quote }}
- name: LITELLM_FALLBACKS
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_FALLBACKS" "op" ":-" "default" "")) | quote }}
- name: LITELLM_FALLBACK_RETRIES
  value: {{ (include "govchat.var" (dict "root" $ "name" "LITELLM_FALLBACK_RETRIES" "op" ":-" "default" "")) | quote }}
- name: GOVCHAT_UITWIJKMODEL_DIR
  value: {{ "/uitwijkmodel" | quote }}
- name: JWT_REFRESH_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: JWT_REFRESH_SECRET
      optional: false
- name: JWT_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "govchat.secretName" $ }}
      key: JWT_SECRET
      optional: false
- name: GOVCHAT_FUNCTIONALITEITEN
  value: {{ (include "govchat.var" (dict "root" $ "name" "GOVCHAT_FUNCTIONALITEITEN" "op" "-" "default" "alle")) | quote }}
- name: GOVCHAT_FUNCTIONALITEITEN_DIR
  value: {{ "/functionaliteiten" | quote }}
{{- end }}

{{- define "govchat.mounts.admin" -}}
- name: gedeeld
  mountPath: /data
  subPath: overlay/data
- name: bestanden
  mountPath: /functionaliteiten
  subPath: functionaliteiten
  readOnly: true
- name: gedeeld
  mountPath: /publish
  subPath: overlay/publish
- name: gedeeld
  mountPath: /document-ocr
  subPath: overlay/document-ocr
- name: gedeeld
  mountPath: /uitwijkmodel
  subPath: overlay/uitwijkmodel
- name: gedeeld
  mountPath: /privacy
  subPath: privacy
- name: gedeeld
  mountPath: /archief
  subPath: archief
- name: bestanden
  mountPath: /app/defaults
  subPath: overlay/defaults
  readOnly: true
- name: bestanden
  mountPath: /app/configured-orchestrator.json
  subPath: agents/n8n/workflows/algemeen/orchestrator-litellm.json
  readOnly: true
- name: bestanden
  mountPath: /app/VERSION
  subPath: VERSION
  readOnly: true
- name: gedeeld
  mountPath: /geoip
  subPath: overlay/geoip
  readOnly: true
{{- end }}

{{- define "govchat.tmpVolumes.admin" -}}
{{- end }}

{{- define "govchat.command.admin" -}}
{{- end }}

{{- define "govchat.args.admin" -}}
{{- end }}

{{- define "govchat.secretKeys" -}}
- "ALT_TEKSTEN_LITELLM_API_KEY"
- "ANONIMISEREN_LITELLM_API_KEY"
- "ANONIMISEREN_SERVICE_TOKEN"
- "API_PROXY_TOKEN"
- "AZURE_OPENAI_API_KEY"
- "AZURE_OPENAI_REALTIME_API_KEY"
- "AZURE_OPENAI_STT_API_KEY"
- "CBS_STATLINE_QDRANT_API_KEY"
- "CRAWLER_INTERNAL_TOKEN"
- "CRAWLER_N8N_WEBHOOK_TOKEN"
- "CREDS_IV"
- "CREDS_KEY"
- "GOVCHAT_ADMIN_OIDC_CLIENT_SECRET"
- "GOVCHAT_ADMIN_PASSWORD"
- "GOVCHAT_INSIGHTS_MONGO_URI"
- "GOVCHAT_METRICS_TOKEN"
- "GOVCHAT_SMTP_PASSWORD"
- "GOVCHAT_SMTP_USER"
- "GOVCHAT_USAGE_LITELLM_KEY"
- "IMAGE_JOBS_WEBHOOK_TOKEN"
- "JEMS_MCP_API_KEY"
- "JEMS_MCP_PASSWORD"
- "JEMS_MCP_USERNAME"
- "JWT_REFRESH_SECRET"
- "JWT_SECRET"
- "KNMI_API_KEY"
- "KVK_API_KEY"
- "LITELLM_API_KEY"
- "LITELLM_MASTER_KEY"
- "LITELLM_POSTGRES_PASSWORD"
- "LITELLM_SALT_KEY"
- "LITELLM_STT_NEXT_API_KEY"
- "LITELLM_UITWIJK_API_KEY"
- "LITELLM_UI_PASSWORD"
- "LITELLM_UI_USERNAME"
- "MCP_HUB_CREDENTIAL_PROFILES_JSON"
- "MEILI_MASTER_KEY"
- "MONGO_ROOT_PASS"
- "MONGO_ROOT_USER"
- "N8N_BASIC_AUTH_PASSWORD"
- "N8N_BASIC_AUTH_USER"
- "N8N_ENCRYPTION_KEY"
- "N8N_LITELLM_IMAGE_API_KEY"
- "N8N_OPENAI_BRIDGE_BEARER_TOKEN"
- "N8N_OWNER_PASSWORD"
- "N8N_POSTGRES_PASSWORD"
- "N8N_RUNNERS_AUTH_TOKEN"
- "N8N_WEBHOOK_TOKEN"
- "OBV_QDRANT_API_KEY"
- "OBV_STATS_TOKEN"
- "OMGEVINGSLOKET_API_KEY"
- "OPENID_CLIENT_SECRET"
- "OPENID_SESSION_SECRET"
- "RUIMTELIJKE_PLANNEN_API_KEY"
- "SESSION_SECRET"
- "TOPDESK_API_PASSWORD"
- "TOPDESK_API_USERNAME"
- "TRANSCRIPTIE_LITELLM_API_KEY"
- "VECTOR_SYNC_API_TOKEN"
- "VERGELIJKEN_LITELLM_API_KEY"
- "VERSIMPELAAR_MCP_TOKEN"
- "VERSIMPELAAR_WEBHOOK_TOKEN"
- "VERTALER_LITELLM_API_KEY"
- "WETTEN_INDEX_QDRANT_API_KEY"
{{- end }}

{{- define "govchat.requiredSecretKeys" -}}
- "CREDS_IV"
- "CREDS_KEY"
- "JWT_REFRESH_SECRET"
- "JWT_SECRET"
- "LITELLM_API_KEY"
- "LITELLM_MASTER_KEY"
- "LITELLM_POSTGRES_PASSWORD"
- "LITELLM_SALT_KEY"
- "MEILI_MASTER_KEY"
- "MONGO_ROOT_PASS"
- "MONGO_ROOT_USER"
- "N8N_ENCRYPTION_KEY"
- "N8N_OPENAI_BRIDGE_BEARER_TOKEN"
- "N8N_POSTGRES_PASSWORD"
- "N8N_RUNNERS_AUTH_TOKEN"
- "N8N_WEBHOOK_TOKEN"
{{- end }}

{{- define "govchat.bundledPaths" -}}
- "VERSION"
- "agents"
- "bridge/models.json"
- "functionaliteiten"
- "librechat.yaml"
- "litellm/config.yaml"
- "litellm/govchat_uitwijkmodel.py"
- "n8n/bootstrap.js"
- "n8n/task-runners.json"
- "nginx/librechat-overlay.conf"
- "nginx/trusted-proxies.conf"
- "nginx/trusted-proxies.geo"
- "overlay/defaults"
- "overlay/minimal.css"
- "overlay/src"
- "scripts/bridge-manual-context-preload.js"
- "scripts/bridge-project-context-preload.js"
- "scripts/govchat-heartbeat.js"
- "scripts/govchat-retention-policy.js"
- "scripts/govchat-retention-worker.js"
- "scripts/govchat-user-data.js"
- "scripts/internal-orchestrator-workflow.js"
- "scripts/librechat-link-preview-preload.js"
- "scripts/librechat-link-preview.js"
- "scripts/librechat-manual-context-preload.js"
- "scripts/librechat-manual-lifecycle.js"
- "scripts/librechat-orchestrator-name-preload.js"
- "scripts/librechat-orchestrator-name.js"
- "scripts/librechat-project-context-preload.js"
- "scripts/librechat-project-context.js"
- "scripts/librechat-speech-language-preload.js"
- "scripts/librechat-speech-language.js"
- "scripts/librechat-tika-upload-preload.js"
- "scripts/librechat-tool-event-overlay.js"
- "scripts/librechat-tool-event-preload.js"
- "scripts/librechat-tool-event-protocol.js"
- "scripts/librechat-tool-labels.js"
- "scripts/manual-request-authority.js"
- "scripts/mcp-local-registry.js"
- "scripts/mcp-schema-policy.js"
- "scripts/n8n-bridge-tool-events.js"
- "scripts/n8n-createAgentSequence.patched.js"
- "scripts/n8n-orchestrator-tool-policy.js"
- "scripts/n8n-processEventStream.patched.js"
- "scripts/n8n-project-context.js"
- "scripts/n8n-toolCalculator.patched.js"
- "scripts/orchestrator-answer-rules-workflow.js"
- "scripts/orchestrator-chain-workflow.js"
- "scripts/orchestrator-common-prompt.js"
- "scripts/orchestrator-document-library-workflow.js"
- "scripts/orchestrator-manual-workflow.js"
- "scripts/orchestrator-project-workflow.js"
- "scripts/render-proxy-config.sh"
- "scripts/topdesk-workflow-security.js"
- "scripts/workflow-function-source.js"
- "services/admin-overlay/admin/fonts"
- "services/admin-overlay/admin/lib/document-library.js"
- "services/admin-overlay/admin/lib/functionaliteiten.js"
- "services/admin-overlay/admin/lib/link-preview.js"
- "services/admin-overlay/admin/lib/manual-context.js"
- "services/admin-overlay/admin/lib/manual-features.js"
- "services/admin-overlay/admin/lib/manual-tools.js"
- "services/admin-overlay/admin/lib/orchestrator-models.js"
- "services/admin-overlay/admin/lib/orchestrator-name.js"
- "services/admin-overlay/admin/lib/speech-language.js"
- "services/document-extractor/routes.json"
{{- end }}
