#!/usr/bin/env bash
# Geeft elke interne functie een eigen token in .env.
#
# Tot en met de vorige versie vielen deze tokens terug op N8N_WEBHOOK_TOKEN als
# ze leeg waren. Die terugval is vervallen: een leeg token betekent nu dat de
# functie weigert. Dit script vult elk leeg token met een nieuwe willekeurige
# waarde, en vervangt een token dat gelijk is aan N8N_WEBHOOK_TOKEN.
#
#   scripts/migrate-function-tokens.sh            # .env in de huidige map bijwerken
#   scripts/migrate-function-tokens.sh --check    # alleen controleren, niets wijzigen
#   scripts/migrate-function-tokens.sh pad/.env   # een ander bestand
#
# Het script toont nooit een tokenwaarde. Voor het wijzigt maakt het een
# reservekopie naast het bestand, met dezelfde rechten.
set -euo pipefail

TOKENS=(
  CRAWLER_INTERNAL_TOKEN
  OBV_STATS_TOKEN
  VERSIMPELAAR_WEBHOOK_TOKEN
  IMAGE_JOBS_WEBHOOK_TOKEN
  CRAWLER_N8N_WEBHOOK_TOKEN
  VECTOR_SYNC_API_TOKEN
)

check_only=false
env_file=".env"
for arg in "$@"; do
  case "$arg" in
    --check) check_only=true ;;
    -h|--help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "Onbekende optie: $arg" >&2; exit 2 ;;
    *) env_file="$arg" ;;
  esac
done

if [ ! -f "$env_file" ]; then
  echo "Bestand niet gevonden: $env_file" >&2
  exit 2
fi

# Leest de laatste toekenning van een variabele en haalt omsluitende aanhalingstekens weg.
read_value() {
  local line value
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "$env_file" | tail -n 1 || true)"
  value="${line#*=}"
  value="${value%$'\r'}"
  case "$value" in
    \'*\') value="${value#\'}"; value="${value%\'}" ;;
    \"*\") value="${value#\"}"; value="${value%\"}" ;;
  esac
  printf '%s' "$value"
}

new_token() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

shared="$(read_value N8N_WEBHOOK_TOKEN)"
todo=()
for name in "${TOKENS[@]}"; do
  value="$(read_value "$name")"
  if [ -z "$value" ]; then
    echo "$name: leeg"
    todo+=("$name")
  elif [ -n "$shared" ] && [ "$value" = "$shared" ]; then
    echo "$name: gelijk aan N8N_WEBHOOK_TOKEN"
    todo+=("$name")
  else
    echo "$name: in orde"
  fi
done

if [ "${#todo[@]}" -eq 0 ]; then
  echo "Alle functietokens hebben een eigen waarde."
  exit 0
fi

if [ "$check_only" = true ]; then
  echo "${#todo[@]} token(s) moeten een eigen waarde krijgen. Draai het script zonder --check." >&2
  exit 1
fi

backup="${env_file}.voor-functietokens.$(date +%Y%m%d%H%M%S)"
cp -p "$env_file" "$backup"
tmp="$(mktemp "${env_file}.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
cp -p "$env_file" "$tmp"

for name in "${todo[@]}"; do
  token="$(new_token)"
  if grep -qE "^[[:space:]]*(export[[:space:]]+)?${name}=" "$tmp"; then
    # Vervang elke bestaande toekenning; de waarde is hexadecimaal en dus veilig voor sed.
    sed -i -E "s|^([[:space:]]*(export[[:space:]]+)?${name}=).*$|\\1'${token}'|" "$tmp"
  else
    printf "%s='%s'\n" "$name" "$token" >> "$tmp"
  fi
  echo "$name: nieuw token gezet"
done

mv "$tmp" "$env_file"
trap - EXIT
echo "Klaar. Reservekopie: $backup"
echo "Maak nu n8n, de runners, het beheerpaneel, de bridge, LibreChat en de statistiekdienst opnieuw aan:"
echo "  docker compose up -d --force-recreate n8n n8n-runners govchat-overlay-admin n8n-openai-bridge librechat openbesluitvorming-statistics"
echo "en laad de workflows opnieuw met: make reload-workflows"
