#!/usr/bin/env bash
# omschrijving: Maak een MongoDB-account dat alleen tellingen mag lezen voor Inzicht in GovChat Admin (zie docs/inzicht-waardering.md).
# fase: na-start
# terug: ja
#
# Het account govchat_inzicht krijgt een eigen rol die alleen de collecties
# messages en conversations van LibreChat mag lezen (find), en files voor de
# telling van uploads (zie ook 20261219-inzicht-uploads). Het adres met het
# nieuwe wachtwoord komt als GOVCHAT_INSIGHTS_MONGO_URI in .env; het wachtwoord
# wordt niet getoond. Staat die variabele al in .env (ook leeg met een eigen
# keuze, zoals uitgezet), dan doet de migratie niets.
#
# Terugdraaien: zet de reservekopie .env.voor-inzicht.<tijd> terug en verwijder
# het account met: db.getSiblingDB("LibreChat").dropUser("govchat_inzicht").
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
ENV_FILE="${GOVCHAT_ENV_FILE:-.env}"
COMPOSE="${GOVCHAT_COMPOSE:-docker compose}"

configured() { grep -Eq '^GOVCHAT_INSIGHTS_MONGO_URI=' "$ENV_FILE" 2>/dev/null; }

if [ "${1:-}" = "--check" ]; then
  [ -f "$ENV_FILE" ] || exit 0
  configured && exit 0
  exit 1
fi

[ -f "$ENV_FILE" ] || { echo "Geen $ENV_FILE gevonden." >&2; exit 2; }
if configured; then echo "GOVCHAT_INSIGHTS_MONGO_URI staat al in $ENV_FILE; niets te doen."; exit 0; fi

value() { grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- | sed -e "s/^'//" -e "s/'$//" -e 's/^"//' -e 's/"$//'; }
ROOT_USER="$(value MONGO_ROOT_USER)"; ROOT_PASS="$(value MONGO_ROOT_PASS)"
[ -n "$ROOT_USER" ] && [ -n "$ROOT_PASS" ] || { echo "MONGO_ROOT_USER of MONGO_ROOT_PASS ontbreekt in $ENV_FILE." >&2; exit 2; }
PASSWORD="$(openssl rand -hex 24)"

# Wachtwoorden gaan via de omgeving naar mongosh, niet via de opdrachtregel
# (`-e NAAM` zonder waarde neemt de waarde over uit de omgeving).
export ROOT_USER ROOT_PASS INZICHT_PASS="$PASSWORD"
$COMPOSE exec -T -e ROOT_USER -e ROOT_PASS -e INZICHT_PASS mongodb \
  sh -c 'mongosh --quiet --username "$ROOT_USER" --password "$ROOT_PASS" --authenticationDatabase admin --file /dev/stdin' <<'JS' >/dev/null
const db = db.getSiblingDB("LibreChat");
const privileges = [
  { resource: { db: "LibreChat", collection: "messages" }, actions: ["find"] },
  { resource: { db: "LibreChat", collection: "conversations" }, actions: ["find"] },
  { resource: { db: "LibreChat", collection: "files" }, actions: ["find"] },
];
if (db.getRole("govchatInzicht")) db.updateRole("govchatInzicht", { privileges, roles: [] });
else db.createRole({ role: "govchatInzicht", privileges, roles: [] });
const password = process.env.INZICHT_PASS;
if (db.getUser("govchat_inzicht")) db.updateUser("govchat_inzicht", { pwd: password, roles: ["govchatInzicht"] });
else db.createUser({ user: "govchat_inzicht", pwd: password, roles: ["govchatInzicht"] });
JS

cp -p "$ENV_FILE" "$ENV_FILE.voor-inzicht.$(date +%Y%m%d%H%M%S)"
{
  echo ""
  echo "# Leesaccount voor Inzicht in GovChat Admin (migratie 20261217-inzicht-leesaccount)."
  echo "GOVCHAT_INSIGHTS_MONGO_URI='mongodb://govchat_inzicht:${PASSWORD}@mongodb:27017/LibreChat?authSource=LibreChat'"
} >> "$ENV_FILE"
echo "Leesaccount aangemaakt en GOVCHAT_INSIGHTS_MONGO_URI toegevoegd aan $ENV_FILE."
echo "Maak het beheerpaneel opnieuw aan: $COMPOSE up -d --force-recreate govchat-overlay-admin"
