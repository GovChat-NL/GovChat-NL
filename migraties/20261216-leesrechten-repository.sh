#!/usr/bin/env bash
# omschrijving: Maak de bestanden van de repository leesbaar voor de containers, ook na een checkout met een strenge umask.
# fase: voor-start
# terug: ja
#
# Deze migratie blijft bij elke update meedoen: een git pull met umask 077 maakt
# nieuwe bestanden opnieuw onleesbaar, en --check ziet dat dan weer.
# Terugdraaien: de oude rechten staan in .leesrechten-voor.<tijd>.txt
# (rechten, tab, pad); zet ze terug met chmod.
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
if [ "${1:-}" = "--check" ]; then
  exec python3 scripts/leesrechten.py --check
fi
exec python3 scripts/leesrechten.py
