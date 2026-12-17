#!/usr/bin/env bash
# omschrijving: Maak een LiteLLM-sleutel die alleen kosten mag lezen voor Inzicht → Gebruik in GovChat Admin (zie docs/inzicht-gebruik.md).
# fase: na-start
# terug: ja
#
# LiteLLM krijgt een gebruiker govchat-inzicht met de rol proxy_admin_viewer:
# die mag de beheergegevens lezen, maar niets wijzigen en geen model aanroepen.
# Voor die gebruiker maakt de migratie een sleutel aan en zet die als
# GOVCHAT_USAGE_LITELLM_KEY in .env; de sleutel wordt niet getoond. Staat die
# variabele al in .env (ook leeg met een eigen keuze, zoals uitgezet), dan doet
# de migratie niets.
#
# Terugdraaien: zet de reservekopie .env.voor-gebruik.<tijd> terug en verwijder
# de gebruiker in de beheeromgeving van LiteLLM (Internal Users → govchat-inzicht).
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
ENV_FILE="${GOVCHAT_ENV_FILE:-.env}"
COMPOSE="${GOVCHAT_COMPOSE:-docker compose}"

configured() { grep -Eq '^GOVCHAT_USAGE_LITELLM_KEY=' "$ENV_FILE" 2>/dev/null; }

if [ "${1:-}" = "--check" ]; then
  [ -f "$ENV_FILE" ] || exit 0
  configured && exit 0
  exit 1
fi

[ -f "$ENV_FILE" ] || { echo "Geen $ENV_FILE gevonden." >&2; exit 2; }
if configured; then echo "GOVCHAT_USAGE_LITELLM_KEY staat al in $ENV_FILE; niets te doen."; exit 0; fi

value() { grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- | sed -e "s/^'//" -e "s/'$//" -e 's/^"//' -e 's/"$//'; }
MASTER_KEY="$(value LITELLM_MASTER_KEY)"
[ -n "$MASTER_KEY" ] || { echo "LITELLM_MASTER_KEY ontbreekt in $ENV_FILE." >&2; exit 2; }

# De hoofdsleutel gaat via de omgeving naar de container, niet via de opdrachtregel
# (`-e MASTER_KEY` zonder waarde neemt hem over uit de omgeving).
# Het script draait in de LiteLLM-container zelf en praat met localhost.
export MASTER_KEY
KEY="$($COMPOSE exec -T -e MASTER_KEY litellm python3 - <<'PY'
import json, os, sys, urllib.error, urllib.request

def call(path, body):
    request = urllib.request.Request(
        "http://127.0.0.1:4000" + path, data=json.dumps(body).encode(), method="POST",
        headers={"Authorization": "Bearer " + os.environ["MASTER_KEY"], "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)

try:
    call("/user/new", {"user_id": "govchat-inzicht", "user_role": "proxy_admin_viewer", "user_alias": "GovChat Admin - Inzicht"})
except urllib.error.HTTPError as error:
    if error.code not in (400, 409):
        sys.exit("Gebruiker aanmaken in LiteLLM mislukt: HTTP %s" % error.code)
    # Bestaat al: zorg dat de rol klopt.
    call("/user/update", {"user_id": "govchat-inzicht", "user_role": "proxy_admin_viewer"})
key = call("/key/generate", {"user_id": "govchat-inzicht", "key_alias": "govchat-inzicht-kosten", "models": ["no-default-models"]}).get("key", "")
if not key.startswith("sk-"):
    sys.exit("LiteLLM gaf geen sleutel terug")
print(key)
PY
)"
[ -n "$KEY" ] || { echo "Geen sleutel ontvangen van LiteLLM." >&2; exit 2; }

cp -p "$ENV_FILE" "$ENV_FILE.voor-gebruik.$(date +%Y%m%d%H%M%S)"
{
  echo ""
  echo "# Leessleutel voor de kosten in GovChat Admin → Gebruik (migratie 20261218-gebruik-kostensleutel)."
  echo "GOVCHAT_USAGE_LITELLM_KEY='${KEY}'"
} >> "$ENV_FILE"
echo "Leessleutel aangemaakt en GOVCHAT_USAGE_LITELLM_KEY toegevoegd aan $ENV_FILE."
echo "Maak het beheerpaneel opnieuw aan: $COMPOSE up -d --force-recreate govchat-overlay-admin"
