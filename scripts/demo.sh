#!/usr/bin/env bash
# Demo van GovChat-NL zonder modelaanbieder, sleutels of .env. Zie docs/demo.md.
#
# Start de kern (zonder profielen) met een nepmodel dat vaste voorbeeldantwoorden
# geeft en één verzonnen gebruiker. Alles staat in een eigen map buiten de
# repository, met eigen willekeurige geheimen. De chat luistert alleen op deze
# computer (127.0.0.1). Niet voor productie en niet voor echte gegevens.
#
# Gebruik: scripts/demo.sh [start|stop|wissen|status]
#   start   (standaard) maakt zo nodig de geheimen en start de demo
#   stop    stopt de demo; gesprekken en het account blijven bewaard
#   wissen  stopt de demo en verwijdert alle gegevens, geheimen en volumes
#   status  toont welke containers van de demo er zijn
#
# Instellingen (alleen voor de demo, niet voor een echte installatie):
#   DEMO_MAP           map voor geheimen en gegevens; standaard ~/.cache/govchat-demo
#   DEMO_POORT         poort van de chat; standaard 3080
#   DEMO_MODEL_URL     eigen OpenAI-compatibel model in plaats van het nepmodel,
#                      bijvoorbeeld Ollama: http://host.docker.internal:11434/v1
#   DEMO_MODEL_NAAM    de modelnaam bij DEMO_MODEL_URL, bijvoorbeeld llama3.2:1b
#   DEMO_MODEL_SLEUTEL sleutel bij DEMO_MODEL_URL, als dat model er een vraagt
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT='govchat-demo'
BASIS="${XDG_CACHE_HOME:-${HOME:-/tmp}/.cache}"
MAP="${DEMO_MAP:-$BASIS/govchat-demo}"
POORT="${DEMO_POORT:-3080}"
GEHEIMEN="$MAP/geheimen.env"
INSTELLINGEN="$MAP/instellingen.env"
GEGEVENS="$MAP/data"
DEMO_EMAIL='demo@example.test'
WACHTTIJD_SECONDEN="${DEMO_WACHTTIJD:-900}"

MERK="$MAP/.govchat-demo"

fout() { echo "Fout: $*" >&2; exit 1; }

# De map is van de demo als het merkbestand of de geheimen er staan. `wissen`
# verwijdert de hele map; zonder deze controle zou een verkeerde DEMO_MAP
# (bijvoorbeeld je thuismap) andere bestanden weggooien.
is_demomap() { [ -f "$MERK" ] || [ -f "$GEHEIMEN" ]; }

controleer_map() {
  case "$MAP" in /*) ;; *) fout "DEMO_MAP moet een volledig pad zijn (nu: $MAP)." ;; esac
  if [ -e "$MAP" ] && ! is_demomap && [ -n "$(ls -A "$MAP" 2>/dev/null)" ]; then
    fout "De map $MAP bestaat al en is niet van de demo. Kies met DEMO_MAP een lege of nieuwe map."
  fi
}

willekeurig() {
  # Alleen kleine letters en cijfers, zodat de waarde overal veilig is.
  od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'
}

compose() {
  COMPOSE_PROFILES='' docker compose -p "$PROJECT" \
    --env-file .env.example --env-file "$GEHEIMEN" --env-file "$INSTELLINGEN" \
    -f docker-compose.yml -f docker-compose.override.yml -f demo/docker-compose.demo.yml "$@"
}

controleer_docker() {
  command -v docker >/dev/null 2>&1 || fout "Docker ontbreekt. Installeer Docker Desktop of Docker Engine met de Compose-plugin."
  docker info >/dev/null 2>&1 || fout "Docker draait niet, of je mag het niet gebruiken. Start Docker en probeer het opnieuw."
  local versie
  versie="$(docker compose version --short 2>/dev/null || true)"
  [ -n "$versie" ] || fout "De Compose-plugin van Docker ontbreekt (docker compose)."
  # De kern gebruikt `required: false` bij afhankelijkheden; dat kan pas vanaf 2.20.
  local hoofd minor
  hoofd="$(printf '%s' "${versie#v}" | cut -d. -f1)"
  minor="$(printf '%s' "${versie#v}" | cut -d. -f2)"
  case "$hoofd$minor" in *[!0-9]*|'') return ;; esac
  if [ "$hoofd" -lt 2 ] || { [ "$hoofd" -eq 2 ] && [ "$minor" -lt 20 ]; }; then
    fout "Docker Compose $versie is te oud; de demo heeft 2.20 of nieuwer nodig."
  fi
}

# Weigert te starten naast een andere GovChat-installatie: de containernamen zijn vast.
controleer_andere_stack() {
  local eigenaar
  eigenaar="$(docker inspect librechat --format '{{index .Config.Labels "com.docker.compose.project"}}' 2>/dev/null || true)"
  if [ -n "$eigenaar" ] && [ "$eigenaar" != "$PROJECT" ]; then
    fout "Er draait al een GovChat-installatie op deze computer (project \"$eigenaar\"). De demo gebruikt dezelfde containernamen. Stop die eerst."
  fi
}

maak_geheimen() {
  if [ -f "$GEHEIMEN" ]; then return; fi
  local master
  master="sk-demo-$(willekeurig 16)"
  umask 077
  cat > "$GEHEIMEN" <<EOF
# Geheimen van de demo, gemaakt door scripts/demo.sh. Alleen voor deze demo.
MONGO_ROOT_USER='librechat'
MONGO_ROOT_PASS='$(willekeurig 16)'
MEILI_MASTER_KEY='$(willekeurig 16)'
JWT_SECRET='$(willekeurig 32)'
JWT_REFRESH_SECRET='$(willekeurig 32)'
SESSION_SECRET='$(willekeurig 32)'
CREDS_KEY='$(willekeurig 32)'
CREDS_IV='$(willekeurig 16)'
OPENID_SESSION_SECRET='$(willekeurig 16)'
LITELLM_POSTGRES_PASSWORD='$(willekeurig 16)'
LITELLM_MASTER_KEY='$master'
LITELLM_API_KEY='$master'
LITELLM_SALT_KEY='sk-demo-salt-$(willekeurig 16)'
LITELLM_UI_PASSWORD='$(willekeurig 16)'
DEV_SEED_ADMIN_PASSWORD='Demo-$(willekeurig 6)'
EOF
}

# De instellingen worden bij elke start opnieuw geschreven; de geheimen niet.
schrijf_instellingen() {
  local model base sleutel
  if [ -n "${DEMO_MODEL_URL:-}" ]; then
    [ -n "${DEMO_MODEL_NAAM:-}" ] || fout "DEMO_MODEL_URL is gezet maar DEMO_MODEL_NAAM ontbreekt."
    model="openai/${DEMO_MODEL_NAAM}"
    base="$DEMO_MODEL_URL"
    sleutel="${DEMO_MODEL_SLEUTEL:-geen-sleutel}"
  else
    model='openai/govchat-demo'
    base='http://demo-model:8080/v1'
    sleutel='geen-sleutel'
  fi
  case "$model$base$sleutel" in *"'"*|*$'\n'*) fout "DEMO_MODEL_URL, DEMO_MODEL_NAAM en DEMO_MODEL_SLEUTEL mogen geen aanhalingsteken of regeleinde bevatten." ;; esac
  case "$POORT" in ''|*[!0-9]*) fout "DEMO_POORT moet een getal zijn." ;; esac
  umask 077
  cat > "$INSTELLINGEN" <<EOF
# Instellingen van de demo, gemaakt door scripts/demo.sh bij elke start.
GOVCHAT_DATA_ROOT='$GEGEVENS'
PUBLIC_BASE_URL='http://localhost:$POORT'
LC_PORT='$POORT'
LC_BIND_IP='127.0.0.1'
TZ='Europe/Amsterdam'
APP_TITLE='GovChat-NL demo'
CUSTOM_FOOTER='Demo van GovChat-NL met een nepmodel. Niet voor productie: voer geen echte gegevens in.'
LIBRECHAT_CONFIG_PATH='./demo/librechat.demo.yaml'
LITELLM_CONFIG_PATH='./demo/litellm.demo.yaml'
LITELLM_URL='http://litellm:4000'
DEV_SEED_ADMIN_ENABLED='true'
DEV_SEED_ADMIN_NAME='Demo Gebruiker'
DEV_SEED_ADMIN_EMAIL='$DEMO_EMAIL'
ALLOW_SOCIAL_LOGIN='false'
ALLOW_SOCIAL_REGISTRATION='false'
ALLOW_PASSWORD_RESET='false'
DEMO_UPSTREAM_MODEL='$model'
DEMO_UPSTREAM_API_BASE='$base'
DEMO_UPSTREAM_API_KEY='$sleutel'
EOF
}

wachtwoord() {
  sed -n "s/^DEV_SEED_ADMIN_PASSWORD='\(.*\)'$/\1/p" "$GEHEIMEN"
}

wacht_op_demo() {
  local tot=$((SECONDS + WACHTTIJD_SECONDEN)) status
  echo "Wachten tot de chat klaar is (de eerste keer duurt dat een paar minuten)..."
  while :; do
    status="$(docker inspect librechat-seed-admin --format '{{.State.Status}} {{.State.ExitCode}}' 2>/dev/null || true)"
    case "$status" in
      'exited 0') return 0 ;;
      exited*) compose logs --tail 40 librechat-seed-admin librechat >&2 || true
               fout "Het demo-account kon niet worden aangemaakt. Zie de logregels hierboven." ;;
    esac
    [ "$SECONDS" -lt "$tot" ] || fout "De demo is na $WACHTTIJD_SECONDEN seconden nog niet klaar. Bekijk de logregels met: docker compose -p $PROJECT logs"
    sleep 5
  done
}

start() {
  controleer_docker
  controleer_andere_stack
  controleer_map
  mkdir -p "$MAP"
  chmod 700 "$MAP"
  : > "$MERK"
  maak_geheimen
  schrijf_instellingen
  echo "Images ophalen (de eerste keer een paar minuten)..."
  compose pull --quiet --ignore-buildable
  echo "Demo starten..."
  # Het eenmalige account opnieuw laten aanmaken; het bestaat dan al en dat is goed.
  compose rm -f -s librechat-seed-admin >/dev/null 2>&1 || true
  compose up -d --quiet-pull
  wacht_op_demo
  cat <<EOF

De demo van GovChat-NL draait.

  Open:        http://localhost:$POORT
  E-mail:      $DEMO_EMAIL
  Wachtwoord:  $(wachtwoord)

Dit is een demo met een nepmodel en een verzonnen gebruiker. Niet voor
productie: voer geen echte gegevens in.

Stoppen:  make demo-stop    (gesprekken blijven bewaard)
Wissen:   make demo-wissen  (alles weg, ook de geheimen)
EOF
}

stop() {
  if [ ! -f "$GEHEIMEN" ]; then echo "Er is geen demo gevonden in $MAP."; return; fi
  schrijf_instellingen
  compose stop
  echo "De demo is gestopt. Start hem opnieuw met: make demo"
}

wissen() {
  if [ ! -d "$MAP" ]; then echo "Er is geen demo gevonden in $MAP."; return; fi
  is_demomap || fout "De map $MAP is niet door de demo gemaakt; er is niets verwijderd."
  if [ -f "$GEHEIMEN" ]; then
    schrijf_instellingen
    compose down -v --remove-orphans
  fi
  # De databases schrijven als een andere gebruiker; verwijder hun bestanden via Docker.
  if [ -d "$GEGEVENS" ]; then
    docker run --rm -v "$GEGEVENS:/gegevens" alpine:3.20 sh -c 'rm -rf /gegevens/* /gegevens/.[!.]* 2>/dev/null; true' >/dev/null 2>&1 || true
  fi
  rm -rf "$MAP"
  echo "De demo en al zijn gegevens zijn verwijderd."
}

status() {
  if [ ! -f "$GEHEIMEN" ]; then echo "Er is geen demo gevonden in $MAP."; return; fi
  schrijf_instellingen
  compose ps
}

case "${1:-start}" in
  start) start ;;
  stop) stop ;;
  wissen) wissen ;;
  status) status ;;
  *) echo "Gebruik: scripts/demo.sh [start|stop|wissen|status]" >&2; exit 2 ;;
esac
