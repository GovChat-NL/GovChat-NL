#!/usr/bin/env bash
# omschrijving: Maak de proxy opnieuw aan als zijn nginx-configuratie in de repository is veranderd, zodat nieuwe pagina's zoals /anonimiseren/ niet bij LibreChat uitkomen.
# fase: na-start
# terug: ja
#
# Deze migratie blijft bij elke update meedoen. De proxy rendert zijn
# configuratie alleen bij het starten, uit losse gekoppelde bestanden; Compose
# maakt hem niet opnieuw aan als alleen die bestanden veranderen. Een nieuwe
# location (zoals /anonimiseren/ of /vertaler/) valt dan door naar LibreChat,
# dat een eigen 404-pagina toont. scripts/render-proxy-config.sh legt een
# vingerafdruk vast van wat het heeft gerenderd; deze migratie vergelijkt die
# met de repository en maakt alleen een verouderde proxy opnieuw aan.
#
# Gebruikers merken een onderbreking van een paar seconden. Er gaat geen data
# verloren. Terugdraaien is niet nodig: de proxy draait daarna precies de
# configuratie die in de repository staat.
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
COMPOSE="${GOVCHAT_COMPOSE:-docker compose}"

expected() { cat "$1" scripts/render-proxy-config.sh | sha256sum | cut -d' ' -f1; }

# Geeft de diensten die draaien en een verouderde configuratie hebben.
stale() {
  local service template running actual
  for pair in librechat-proxy:nginx/librechat-overlay.conf management-proxy:nginx/management-proxy.conf; do
    service="${pair%%:*}"; template="${pair#*:}"
    running="$($COMPOSE ps -q --status running "$service" 2>/dev/null || true)"
    [ -n "$running" ] || continue
    actual="$($COMPOSE exec -T "$service" cat /etc/nginx/conf.d/govchat-config.sha256 2>/dev/null || true)"
    [ "$actual" = "$(expected "$template")" ] || printf '%s\n' "$service"
  done
}

if [ "${1:-}" = "--check" ]; then
  [ -z "$(stale)" ] && exit 0
  exit 1
fi

services="$(stale)"
if [ -z "$services" ]; then echo "De proxyconfiguratie is actueel; niets te doen."; exit 0; fi
for service in $services; do
  echo "Configuratie van $service is verouderd; container wordt opnieuw aangemaakt."
  $COMPOSE up -d --no-deps --force-recreate "$service"
done
# De entrypoint rendert de configuratie tijdens het starten; wacht daar kort op.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [ -z "$(stale)" ] && { echo "Proxyconfiguratie bijgewerkt."; exit 0; }
  sleep 2
done
echo "De proxy draait na het opnieuw aanmaken nog niet met de nieuwe configuratie. Bekijk: $COMPOSE logs --tail=50 $services" >&2
exit 2
