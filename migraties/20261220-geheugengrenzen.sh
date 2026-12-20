#!/usr/bin/env bash
# omschrijving: Geef diensten die nu al veel geheugen gebruiken een ruimere grens in .env, voordat de nieuwe geheugengrenzen gelden.
# fase: voor-start
# terug: ja
#
# Vanaf deze versie heeft elke dienst een geheugengrens (GOVCHAT_MEM_<DIENST>).
# Draait de stack nog, dan kijkt deze migratie met docker stats hoeveel
# geheugen elke dienst nu gebruikt. Zit dat boven 70% van de nieuwe grens en
# staat er nog geen eigen waarde in .env, dan zet hij een grens van twee keer
# het huidige gebruik in .env. Draait de stack niet, dan is er niets te meten
# en gelden de standaardwaarden.
# Zet een eigen Compose-bestand (zoals docker-compose.local.yml) al een
# geheugengrens met deploy.resources.limits.memory of mem_limit, dan neemt hij
# precies die waarde over in .env; anders weigert Compose te starten omdat de
# twee grenzen verschillen. Terugdraaien: zet de reservekopie
# .env.voor-geheugengrenzen.<tijd> terug.
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
if [ "${1:-}" = "--check" ]; then
  exec python3 scripts/geheugengrenzen.py --check "${GOVCHAT_ENV_FILE:-.env}"
fi
exec python3 scripts/geheugengrenzen.py "${GOVCHAT_ENV_FILE:-.env}"
