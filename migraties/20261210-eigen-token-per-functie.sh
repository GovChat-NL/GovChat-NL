#!/usr/bin/env bash
# omschrijving: Geef elke interne functie een eigen token in .env (zie docs/interne-tokens.md).
# fase: voor-start
# terug: ja
#
# Terugdraaien: zet de reservekopie .env.voor-functietokens.<tijd> terug.
# Na het uitvoeren moeten n8n, de runners, het beheerpaneel, de bridge,
# LibreChat en de statistiekdienst opnieuw worden aangemaakt en de workflows
# opnieuw geladen; dat doet de gewone uitrol na de fase voor-start.
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
if [ "${1:-}" = "--check" ]; then
  exec scripts/migrate-function-tokens.sh --check "${GOVCHAT_ENV_FILE:-.env}"
fi
exec scripts/migrate-function-tokens.sh "${GOVCHAT_ENV_FILE:-.env}"
