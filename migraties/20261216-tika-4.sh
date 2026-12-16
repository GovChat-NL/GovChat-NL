#!/usr/bin/env bash
# omschrijving: Maak de oude Tika 3-standaardwaarden in .env leeg, zodat de vaste Tika 4-versie uit docker-compose.yml geldt.
# fase: voor-start
# terug: ja
#
# Raakt alleen TIKA_VERSION ('3.2.3.0-full' en andere Tika 3-tags uit eerdere
# voorbeelden) en GOVCHAT_UPLOAD_TIKA_IMAGE ('govchat-tika-nl:3.2.3') als ze
# precies op zo'n oude waarde staan. Een eigen keuze blijft staan.
# Terugdraaien: zet de reservekopie .env.voor-tika-4.<tijd> terug en zet de
# images van de documentextractor en de ingest terug op de vorige versie;
# die verwachten na deze update Tika 4.
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
if [ "${1:-}" = "--check" ]; then
  exec python3 scripts/vastgepinde-images.py --groep tika-4 --check "${GOVCHAT_ENV_FILE:-.env}"
fi
exec python3 scripts/vastgepinde-images.py --groep tika-4 "${GOVCHAT_ENV_FILE:-.env}"
