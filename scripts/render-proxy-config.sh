#!/bin/sh
# Render only our placeholders, never Nginx runtime variables or credentials.
set -eu

fail() { echo "GovChat proxy configuration: $1" >&2; exit 1; }
case "${GOVCHAT_BLOCK_PASSWORD_AUTH:-false}" in
  true|false) ;;
  *) fail 'GOVCHAT_BLOCK_PASSWORD_AUTH must be true or false' ;;
esac
case "${GOVCHAT_MINIMAL_UI:-false}" in
  true|false) ;;
  *) fail 'GOVCHAT_MINIMAL_UI must be true or false' ;;
esac
case "${GOVCHAT_VISIT_LOG_ENABLED:-false}" in
  true|false) ;;
  *) fail 'GOVCHAT_VISIT_LOG_ENABLED must be true or false' ;;
esac

case "${GOVCHAT_PROXY_CONFIG:-librechat}" in
  librechat)
    if [ -z "${GOVCHAT_SERVER_NAMES:-}" ]; then
      case "${PUBLIC_BASE_URL:-http://localhost:3080}" in
        http://*|https://*) ;;
        *) fail 'PUBLIC_BASE_URL must be an HTTP(S) URL' ;;
      esac
      host=${PUBLIC_BASE_URL:-http://localhost:3080}
      host=${host#*://}
      host=${host%%/*}
      printf '%s' "$host" | grep -Eq '^[A-Za-z0-9.-]+(:[0-9]+)?$' ||
        fail 'PUBLIC_BASE_URL must contain a plain hostname and optional port, without credentials'
      host=${host%%:*}
      case "$host" in
        localhost|librechat-proxy) GOVCHAT_SERVER_NAMES='localhost librechat-proxy' ;;
        *) GOVCHAT_SERVER_NAMES="$host localhost librechat-proxy" ;;
      esac
    fi
    # Whitespace-separated exact DNS names; reject config injection and wildcards.
    printf '%s' "$GOVCHAT_SERVER_NAMES" | grep -Eq '^[A-Za-z0-9.-]+( [A-Za-z0-9.-]+)*$' ||
      fail 'GOVCHAT_SERVER_NAMES must contain space-separated exact hostnames'
    export GOVCHAT_SERVER_NAMES
    mkdir -p /var/run/govchat
    : > /var/run/govchat/password-auth.conf
    if [ "${GOVCHAT_BLOCK_PASSWORD_AUTH:-false}" = true ]; then
      cat > /var/run/govchat/password-auth.conf <<'EOF'
location ~* ^/api/auth/(login|register|requestPasswordReset|resetPassword)(/|$) {
  return 403;
}
location ~* ^/api/admin/login/local(/|$) { return 403; }
EOF
    fi
    # Bezoekregels voor de kaart van het beheerpaneel (docs/beveiliging.md).
    : > /var/run/govchat/visit-log.conf
    if [ "${GOVCHAT_VISIT_LOG_ENABLED:-false}" = true ]; then
      visit_target=${GOVCHAT_VISIT_LOG_TARGET:-govchat-overlay-admin:5514}
      printf '%s' "$visit_target" | grep -Eq '^[A-Za-z0-9.-]+:[0-9]{1,5}$' ||
        fail 'GOVCHAT_VISIT_LOG_TARGET must be host:port'
      printf 'access_log syslog:server=%s,tag=govchat_bezoek,nohostname govchat_bezoek if=$govchat_visit_kind;\n' "$visit_target" \
        > /var/run/govchat/visit-log.conf
    fi
    if [ "${GOVCHAT_MINIMAL_UI:-false}" = true ]; then
      GOVCHAT_UI_HEAD='<link rel="stylesheet" href="/govchat-overlay/minimal.css?v=1"/><link rel="stylesheet" href="/govchat-overlay/src/launcher.css?v=2"/><script type="module" src="/govchat-overlay/src/overlay.js?minimal=1&amp;v=2"></script>'
    else
      GOVCHAT_UI_HEAD='<link rel="stylesheet" href="/govchat-overlay/src/custom.css"/><link rel="stylesheet" href="/govchat-overlay/src/launcher.css?v=2"/><script type="module" src="/govchat-overlay/src/overlay.js?v=2"></script>'
    fi
    export GOVCHAT_UI_HEAD
    # DNS-server en interne namen. Docker Compose: de vaste DNS van Docker en de
    # servicenamen. Kubernetes: "auto" (de DNS-server van de pod) en volledige
    # namen, want de resolver van nginx gebruikt geen zoekdomeinen.
    GOVCHAT_PROXY_RESOLVER=${GOVCHAT_PROXY_RESOLVER:-127.0.0.11}
    if [ "$GOVCHAT_PROXY_RESOLVER" = auto ]; then
      GOVCHAT_PROXY_RESOLVER=$(awk '$1 == "nameserver" { print $2; exit }' /etc/resolv.conf)
      case "$GOVCHAT_PROXY_RESOLVER" in
        *:*) GOVCHAT_PROXY_RESOLVER="[$GOVCHAT_PROXY_RESOLVER]" ;;
      esac
    fi
    printf '%s' "$GOVCHAT_PROXY_RESOLVER" | grep -Eq '^([0-9]{1,3}(\.[0-9]{1,3}){3}|\[[0-9A-Fa-f:]+\])$' ||
      fail 'GOVCHAT_PROXY_RESOLVER must be an IP address or auto'
    GOVCHAT_LIBRECHAT_UPSTREAM=${GOVCHAT_LIBRECHAT_UPSTREAM:-librechat:3080}
    GOVCHAT_ADMIN_UPSTREAM=${GOVCHAT_ADMIN_UPSTREAM:-govchat-overlay-admin:3002}
    for upstream in "$GOVCHAT_LIBRECHAT_UPSTREAM" "$GOVCHAT_ADMIN_UPSTREAM"; do
      printf '%s' "$upstream" | grep -Eq '^[A-Za-z0-9.-]+:[0-9]{1,5}$' ||
        fail 'GOVCHAT_LIBRECHAT_UPSTREAM and GOVCHAT_ADMIN_UPSTREAM must be host:port'
    done
    export GOVCHAT_PROXY_RESOLVER GOVCHAT_LIBRECHAT_UPSTREAM GOVCHAT_ADMIN_UPSTREAM
    template=/opt/govchat/nginx/librechat-overlay.conf
    envsubst '${GOVCHAT_SERVER_NAMES} ${GOVCHAT_UI_HEAD} ${GOVCHAT_PROXY_RESOLVER} ${GOVCHAT_LIBRECHAT_UPSTREAM} ${GOVCHAT_ADMIN_UPSTREAM}' \
      < "$template" > /etc/nginx/conf.d/default.conf
    ;;
  management)
    N8N_MANAGEMENT_PATH=${N8N_MANAGEMENT_PATH:-/}
    QDRANT_MANAGEMENT_PATH=${QDRANT_MANAGEMENT_PATH:-/}
    for path in "$N8N_MANAGEMENT_PATH" "$QDRANT_MANAGEMENT_PATH"; do
      printf '%s' "$path" | grep -Eq '^/([A-Za-z0-9_-]+/)*$' ||
        fail 'management paths must start and end with / and contain plain path segments'
    done
    case "${MANAGEMENT_FORWARDED_PROTO:-https}" in
      http|https) ;;
      *) fail 'MANAGEMENT_FORWARDED_PROTO must be http or https' ;;
    esac
    MANAGEMENT_FORWARDED_PROTO=${MANAGEMENT_FORWARDED_PROTO:-https}
    export N8N_MANAGEMENT_PATH QDRANT_MANAGEMENT_PATH MANAGEMENT_FORWARDED_PROTO
    template=/opt/govchat/nginx/management-proxy.conf
    envsubst '${N8N_MANAGEMENT_PATH} ${QDRANT_MANAGEMENT_PATH} ${MANAGEMENT_FORWARDED_PROTO}' \
      < "$template" > /etc/nginx/conf.d/default.conf
    ;;
  *) fail 'unknown proxy configuration' ;;
esac

# Fingerprint of the template and this script as rendered now. Compose does not
# recreate the proxy when only a mounted file changes, and nginx renders its
# configuration only at start; migraties/20261218-proxyconfig-vernieuwen.sh
# compares this fingerprint with the repository after every update.
cat "$template" "$0" | sha256sum | cut -d' ' -f1 > /etc/nginx/conf.d/govchat-config.sha256
