#!/usr/bin/env bash
# omschrijving: Geef het leesaccount van Inzicht ook leesrecht op de collectie files, voor de telling van uploads (zie docs/inzicht-gebruik.md).
# fase: na-start
# terug: ja
#
# De rol govchatInzicht (uit migratie 20261217-inzicht-leesaccount) krijgt naast
# messages en conversations ook leesrecht (find) op files. Inzicht leest daaruit
# alleen het tijdstip, de grootte, het soort bestand en het gebruikers-id om
# verschillende gebruikers te tellen; geen bestandsnamen of inhoud.
#
# Gebruikt de installatie een eigen account in GOVCHAT_INSIGHTS_MONGO_URI (niet
# govchat_inzicht), of staat Inzicht niet aan, dan doet de migratie niets. Zonder
# dit recht toont Gebruik de uploads niet; de rest werkt gewoon.
#
# Terugdraaien: db.getSiblingDB("LibreChat").revokePrivilegesFromRole("govchatInzicht",
#   [{ resource: { db: "LibreChat", collection: "files" }, actions: ["find"] }]).
set -euo pipefail
cd "${GOVCHAT_REPO_ROOT:-$(dirname "$0")/..}"
ENV_FILE="${GOVCHAT_ENV_FILE:-.env}"
COMPOSE="${GOVCHAT_COMPOSE:-docker compose}"

value() { grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- | sed -e "s/^'//" -e "s/'$//" -e 's/^"//' -e 's/"$//'; }
uses_own_account() { [ -f "$ENV_FILE" ] && value GOVCHAT_INSIGHTS_MONGO_URI | grep -q '^mongodb://govchat_inzicht:'; }

mongo_root() {
  ROOT_USER="$(value MONGO_ROOT_USER)"; ROOT_PASS="$(value MONGO_ROOT_PASS)"
  [ -n "$ROOT_USER" ] && [ -n "$ROOT_PASS" ] || { echo "MONGO_ROOT_USER of MONGO_ROOT_PASS ontbreekt in $ENV_FILE." >&2; exit 2; }
  export ROOT_USER ROOT_PASS
  $COMPOSE exec -T -e ROOT_USER -e ROOT_PASS mongodb \
    sh -c 'mongosh --quiet --username "$ROOT_USER" --password "$ROOT_PASS" --authenticationDatabase admin --file /dev/stdin'
}

has_files() {
  mongo_root <<'JS' | grep -q '^ja$'
const role = db.getSiblingDB("LibreChat").getRole("govchatInzicht", { showPrivileges: true });
print(role && role.privileges.some(p => p.resource.collection === "files" && p.actions.includes("find")) ? "ja" : "nee");
JS
}

if [ "${1:-}" = "--check" ]; then
  uses_own_account || exit 0
  has_files && exit 0
  exit 1
fi

if ! uses_own_account; then echo "Inzicht gebruikt het account govchat_inzicht niet; niets te doen."; exit 0; fi
if has_files; then echo "De rol govchatInzicht mag files al lezen; niets te doen."; exit 0; fi
mongo_root <<'JS' >/dev/null
db.getSiblingDB("LibreChat").grantPrivilegesToRole("govchatInzicht", [{ resource: { db: "LibreChat", collection: "files" }, actions: ["find"] }]);
JS
echo "De rol govchatInzicht mag nu ook files lezen (alleen voor de telling van uploads)."
