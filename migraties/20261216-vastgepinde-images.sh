#!/usr/bin/env bash
# omschrijving: Maak oude, bewegende standaardwaarden voor images in .env leeg, zodat de vaste versies uit docker-compose.yml gelden.
# fase: voor-start
# terug: ja
#
# Raakt alleen ADMIN_PANEL_IMAGE (':latest'), N8N_OPENAI_BRIDGE_BUILD_CONTEXT
# ('../n8n-openai-bridge-main') en N8N_OPENAI_BRIDGE_IMAGE (':main') als ze
# precies op de oude standaardwaarde staan. Een eigen keuze blijft staan.
# Terugdraaien: zet de reservekopie .env.voor-vastgepinde-images.<tijd> terug.
# Daarna bouwt Compose de bridge bij de volgende start uit de vaste commit.
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
if [ "${1:-}" = "--check" ]; then
  exec python3 scripts/vastgepinde-images.py --check "${GOVCHAT_ENV_FILE:-.env}"
fi
exec python3 scripts/vastgepinde-images.py "${GOVCHAT_ENV_FILE:-.env}"
