# Optional manual entrypoint and composer rebuild over the pinned official image.
# Backend, package lock, native disclaimer and legal-link configuration remain upstream.
FROM registry.librechat.ai/librechat-ai/librechat:v0.8.8@sha256:5b706bcee1ca154a1e2987303aaeca0eb27f97919cccee4bb604226c2f8abf61 AS manual-native
USER root
WORKDIR /app
COPY scripts/patch-manual-native.js /tmp/patch-manual-native.cjs
COPY scripts/patch-manual-composer.js /tmp/patch-manual-composer.cjs
COPY overlay/native/ChatForm.manual-composer.patch /tmp/ChatForm.manual-composer.patch
COPY overlay/native/useManualComposer.ts /tmp/useManualComposer.ts
RUN node /tmp/patch-manual-native.cjs /app
RUN node /tmp/patch-manual-composer.cjs /app /tmp/ChatForm.manual-composer.patch /tmp/useManualComposer.ts
# The release prunes dev tools; restore from its own lockfile, not new dependencies.
RUN npm ci --include=dev --no-audit --no-fund
RUN npm run build:client && npm prune --omit=dev && rm /tmp/patch-manual-native.cjs /tmp/patch-manual-composer.cjs /tmp/ChatForm.manual-composer.patch /tmp/useManualComposer.ts
