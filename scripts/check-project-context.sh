#!/usr/bin/env bash
# Read-only check of a running stack: are LibreChat v0.8.9 projects wired through n8n?
# See docs/librechat-v0.8.9-projects.md. Prints no secrets and changes nothing.
#
#   make check-projects          # or: scripts/check-project-context.sh
#   COMPOSE="docker compose -f docker-compose.yml -f docker-compose.librechat-v0.8.9.yml" scripts/check-project-context.sh
set -u

COMPOSE=${COMPOSE:-docker compose}
ORCHESTRATOR_ID=govchat-orchestrator-litellm
failures=0

ok() { printf '  OK      %s\n' "$1"; }
bad() { printf '  NIET OK %s\n          -> %s\n' "$1" "$2"; failures=$((failures + 1)); }

# Value of one environment variable in a running service ("" when unset or not running).
env_of() { $COMPOSE exec -T "$1" printenv "$2" 2>/dev/null | tr -d '\r'; }

expect_env() { # service variable expected hint
  local value; value=$(env_of "$1" "$2")
  if [ "$value" = "$3" ]; then ok "$1: $2=$3"; else bad "$1: $2 is '${value:-<leeg>}', verwacht '$3'" "$4"; fi
}

expect_preload() { # service file hint
  local value; value=$(env_of "$1" NODE_OPTIONS)
  case "$value" in
    *"$2"*) ok "$1: NODE_OPTIONS laadt $2" ;;
    *) bad "$1: NODE_OPTIONS laadt $2 niet" "$3" ;;
  esac
}

overlay_hint="Neem docker-compose.librechat-v0.8.9.yml op in COMPOSE_FILE en maak de containers opnieuw aan (docker compose up -d)."
preload_hint="Een later compose-bestand overschrijft NODE_OPTIONS van deze service; voeg de preload daar ook toe."

echo "LibreChat"
version=$($COMPOSE exec -T librechat node -e "process.stdout.write(require('/app/package.json').version)" 2>/dev/null)
case "$version" in
  v0.8.9*|0.8.9*|v0.9*|0.9*|v0.1[0-9]*|0.1[0-9]*) ok "librechat: versie $version" ;;
  *) bad "librechat: versie '${version:-onbekend}'" "Projecten bestaan pas vanaf v0.8.9; zet LIBRECHAT_V089_IMAGE op de gewenste v0.8.9-image." ;;
esac
expect_env librechat GOVCHAT_PROJECT_CONTEXT_ENABLED true "$overlay_hint"
expect_preload librechat librechat-project-context-preload.js "$preload_hint"
for name in CRAWLER_INTERNAL_TOKEN JWT_SECRET; do
  if [ -n "$(env_of librechat "$name")" ]; then ok "librechat: $name is gezet"; else bad "librechat: $name is leeg" "Zet $name in .env."; fi
done

echo "Bridge"
expect_env n8n-openai-bridge GOVCHAT_PROJECT_CONTEXT_ENABLED true "$overlay_hint"
expect_preload n8n-openai-bridge bridge-project-context-preload.js "$preload_hint"

echo "n8n"
for service in n8n n8n-runners; do
  expect_env "$service" N8N_PROJECT_CONTEXT_URL http://librechat:3092/project-context "$overlay_hint"
  expect_env "$service" N8N_LIBRECHAT_SYSTEM_CONTEXT true "$overlay_hint"
done

# The private listener only runs when the LibreChat preload is active.
reach=$($COMPOSE exec -T n8n node -e "require('http').get('http://librechat:3092/project-context',r=>{process.stdout.write(String(r.statusCode));r.resume()}).on('error',e=>process.stdout.write(e.code||'fout'))" 2>/dev/null)
case "$reach" in
  [0-9][0-9][0-9]) ok "n8n bereikt librechat:3092 (HTTP $reach)" ;;
  *) bad "n8n bereikt librechat:3092 niet (${reach:-geen antwoord})" "De LibreChat-preload draait niet; controleer de punten onder LibreChat." ;;
esac

# The workflow stored in n8n, not the export in this repository.
tmp=/tmp/govchat-check-orchestrator.json
nodes=$($COMPOSE exec -T n8n sh -c "n8n export:workflow --id=$ORCHESTRATOR_ID --output=$tmp >/dev/null 2>&1 && grep -o 'Load Project Context' $tmp | wc -l; rm -f $tmp" 2>/dev/null | tr -d '\r ')
if [ "${nodes:-0}" -gt 0 ] 2>/dev/null; then
  ok "n8n: orchestrator bevat 'Load Project Context'"
else
  bad "n8n: orchestrator in n8n mist 'Load Project Context'" "Draai make reload-workflows (herimporteert, publiceert en herstart n8n)."
fi

echo
if [ "$failures" -eq 0 ]; then
  echo "Alles in orde. Test nu een nieuwe chat binnen een project."
else
  echo "$failures controle(s) niet in orde. Zie docs/librechat-v0.8.9-projects.md."
fi
exit $((failures > 0))
