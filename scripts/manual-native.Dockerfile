# Optional manual entrypoint and composer rebuild over the pinned official image.
# Backend, package lock, native disclaimer and legal-link configuration remain upstream.
# LIBRECHAT_NATIVE_RELEASE selects one supported, digest-pinned release; each release has
# its own exact source contract in patch-manual-native.js and patch-manual-composer.js.
ARG LIBRECHAT_NATIVE_RELEASE=v0.8.8
FROM registry.librechat.ai/librechat-ai/librechat:v0.8.8@sha256:5b706bcee1ca154a1e2987303aaeca0eb27f97919cccee4bb604226c2f8abf61 AS upstream-v0.8.8
FROM registry.librechat.ai/librechat-ai/librechat:v0.8.9@sha256:4a3967a47031c1fdba8302a6a341be7671101e40b617f7934ba25aac69fcea2b AS upstream-v0.8.9
FROM registry.librechat.ai/librechat-ai/librechat:v0.9.0-rc1@sha256:acf517c14d7270226167a2164ea722994bc9c5b616a17a9f16ae115e6420d78a AS upstream-v0.9.0-rc1
FROM upstream-${LIBRECHAT_NATIVE_RELEASE} AS manual-native
ARG LIBRECHAT_NATIVE_RELEASE
USER root
WORKDIR /app
# Bound V8 independently of the disposable builder's cgroup limit.
ENV NODE_OPTIONS="--max-old-space-size=1024"
COPY scripts/patch-manual-native.js /tmp/patch-manual-native.cjs
COPY scripts/patch-manual-composer.js /tmp/patch-manual-composer.cjs
COPY overlay/native/ChatForm.manual-composer.patch /tmp/ChatForm.manual-composer.patch
COPY overlay/native/ChatForm.manual-composer.v0.8.9.patch /tmp/ChatForm.manual-composer.v0.8.9.patch
COPY overlay/native/ChatForm.manual-composer.v0.9.0-rc1.patch /tmp/ChatForm.manual-composer.v0.9.0-rc1.patch
COPY overlay/native/useManualComposer.ts /tmp/useManualComposer.ts
RUN node /tmp/patch-manual-native.cjs /app "$LIBRECHAT_NATIVE_RELEASE"
RUN patch=/tmp/ChatForm.manual-composer.patch; \
    if [ "$LIBRECHAT_NATIVE_RELEASE" != v0.8.8 ]; then patch="/tmp/ChatForm.manual-composer.$LIBRECHAT_NATIVE_RELEASE.patch"; fi; \
    node /tmp/patch-manual-composer.cjs /app "$patch" /tmp/useManualComposer.ts "$LIBRECHAT_NATIVE_RELEASE"
# The release prunes dev tools; restore from its own lockfile, not new dependencies.
RUN npm ci --include=dev --no-audit --no-fund
RUN npm run build:client && npm prune --omit=dev && rm /tmp/patch-manual-native.cjs /tmp/patch-manual-composer.cjs /tmp/ChatForm.manual-composer*.patch /tmp/useManualComposer.ts
# Restore the official runtime user; build memory settings are not runtime policy.
ENV NODE_OPTIONS=""
USER node
