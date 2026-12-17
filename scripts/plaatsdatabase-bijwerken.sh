#!/bin/sh
# Haalt de plaatsdatabase op voor de kaart op de pagina Beveiliging van GovChat Admin.
#
# Standaard de gratis "IP to City Lite" van DB-IP (licentie CC BY 4.0; de bron
# staat onder de kaart). Een eigen bron, zoals GeoLite2 City van MaxMind met je
# eigen licentiesleutel, geef je op met GOVCHAT_GEOIP_URL (een .mmdb of .mmdb.gz).
#
# Het bestand komt in ${GOVCHAT_DATA_ROOT:-/opt/librechat}/overlay/geoip/plaatsen.mmdb.
# GovChat Admin leest een nieuw bestand binnen tien minuten vanzelf; een herstart
# is niet nodig. Draai dit script eens per maand, bijvoorbeeld vanuit cron:
#   15 4 3 * * cd /opt/govchat-nl && ./scripts/plaatsdatabase-bijwerken.sh
#
# Alleen het bestand gaat over het netwerk; er gaan geen adressen naar buiten.
# Zie docs/beveiliging.md.
set -eu

fail() { echo "Plaatsdatabase: $1" >&2; exit 1; }
command -v curl >/dev/null || fail "curl ontbreekt"
command -v gzip >/dev/null || fail "gzip ontbreekt"

target_dir="${GOVCHAT_GEOIP_DIR:-${GOVCHAT_DATA_ROOT:-/opt/librechat}/overlay/geoip}"
mkdir -p "$target_dir"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

download() {
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 --max-time 300 -o "$2" "$1"
}

if [ -n "${GOVCHAT_GEOIP_URL:-}" ]; then
  case "$GOVCHAT_GEOIP_URL" in https://*) ;; *) fail "GOVCHAT_GEOIP_URL moet met https:// beginnen" ;; esac
  download "$GOVCHAT_GEOIP_URL" "$work/bron" || fail "downloaden mislukt"
else
  # De bestanden heten naar de maand; begin van de maand is de nieuwe er soms nog niet.
  this_month=$(date -u +%Y-%m)
  last_month=$(date -u -d "$(date -u +%Y-%m-01) -1 day" +%Y-%m 2>/dev/null || date -u -v-1m +%Y-%m)
  ok=false
  for month in "$this_month" "$last_month"; do
    if download "https://download.db-ip.com/free/dbip-city-lite-$month.mmdb.gz" "$work/bron"; then ok=true; break; fi
  done
  [ "$ok" = true ] || fail "geen bestand gevonden bij DB-IP voor $this_month of $last_month"
fi

if gzip -t "$work/bron" 2>/dev/null; then
  gzip -dc "$work/bron" > "$work/plaatsen.mmdb"
else
  mv "$work/bron" "$work/plaatsen.mmdb"
fi
# Een MMDB-bestand eindigt met metadata die begint met deze markering.
grep -q "MaxMind.com" "$work/plaatsen.mmdb" || fail "het bestand is geen MMDB-database"
size=$(wc -c < "$work/plaatsen.mmdb")
[ "$size" -gt 1000000 ] || fail "het bestand is verdacht klein ($size bytes)"

chmod 0644 "$work/plaatsen.mmdb"
mv "$work/plaatsen.mmdb" "$target_dir/plaatsen.mmdb.nieuw"
mv "$target_dir/plaatsen.mmdb.nieuw" "$target_dir/plaatsen.mmdb"
echo "Plaatsdatabase bijgewerkt: $target_dir/plaatsen.mmdb ($((size / 1048576)) MB)"
