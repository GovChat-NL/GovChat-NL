#!/usr/bin/env bash
# Toont de containers van onderdelen waarvan het profiel uit staat, en stopt en
# verwijdert ze met UITVOEREN=ja. Compose doet dat zelf niet: `up --remove-orphans`
# en `down` laten containers van een uitgezet profiel staan.
# Volumes en de datamap blijven altijd staan. Zie docs/kern-en-profielen.md.
#
# Gebruik: scripts/opruimen-uitgezet.sh [compose-opdracht]
#   bijvoorbeeld: scripts/opruimen-uitgezet.sh "docker compose --profile admin-overlay"
set -euo pipefail
cd "$(dirname "$0")/.."
read -r -a compose <<< "${1:-docker compose}"

actief="$("${compose[@]}" config --services)"
bestaand="$("${compose[@]}" --profile '*' ps -a --format '{{.Service}}' | sort -u)"

uit=()
for service in $bestaand; do
  if ! grep -qx -- "$service" <<< "$actief"; then
    uit+=("$service")
  fi
done

if [ "${#uit[@]}" -eq 0 ]; then
  echo "Geen containers van uitgezette profielen."
  exit 0
fi

echo "Containers van uitgezette profielen: ${uit[*]}"
if [ "${UITVOEREN:-}" != "ja" ]; then
  echo "Niets gewijzigd. Stop en verwijder ze met: make opruimen-uitgezet UITVOEREN=ja"
  exit 0
fi
"${compose[@]}" --profile '*' stop "${uit[@]}"
"${compose[@]}" --profile '*' rm --force "${uit[@]}"
