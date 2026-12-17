#!/usr/bin/env bash
# omschrijving: Zet COMPOSE_PROFILES='volledig' in .env, zodat een bestaande server alles blijft starten (zie docs/kern-en-profielen.md).
# fase: voor-start
# terug: ja
#
# Sinds de opsplitsing in kern en profielen start Compose zonder profiel alleen
# de kern. Een .env zonder COMPOSE_PROFILES krijgt daarom 'volledig', wat
# precies de onderdelen start die tot nu toe altijd draaiden. Staat
# COMPOSE_PROFILES er al (ook leeg), dan blijft die keuze staan.
#
# Terugdraaien: zet de reservekopie .env.voor-compose-profielen.<tijd> terug.
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
env_file="${GOVCHAT_ENV_FILE:-.env}"

heeft_keuze() {
  grep -Eq '^[[:space:]]*(export[[:space:]]+)?COMPOSE_PROFILES[[:space:]]*=' "$env_file"
}

if [ ! -f "$env_file" ]; then
  # Geen .env: nog niet geïnstalleerd; .env.example bevat de standaard al.
  exit 0
fi

if [ "${1:-}" = "--check" ]; then
  heeft_keuze && exit 0
  echo "COMPOSE_PROFILES ontbreekt in $env_file"
  exit 1
fi

if heeft_keuze; then
  echo "COMPOSE_PROFILES staat al in $env_file; niets gewijzigd."
  exit 0
fi

backup="$env_file.voor-compose-profielen.$(date +%Y%m%d%H%M%S)"
cp -p "$env_file" "$backup"
# Zorg dat de nieuwe regel op een eigen regel komt.
if [ -s "$env_file" ] && [ "$(tail -c1 "$env_file")" != "" ]; then
  printf '\n' >> "$env_file"
fi
{
  printf '%s\n' "# Welke onderdelen starten; 'volledig' is alles zoals voorheen. Zie docs/kern-en-profielen.md."
  printf '%s\n' "COMPOSE_PROFILES='volledig'"
} >> "$env_file"
echo "COMPOSE_PROFILES='volledig' toegevoegd aan $env_file (reservekopie: $backup)."
