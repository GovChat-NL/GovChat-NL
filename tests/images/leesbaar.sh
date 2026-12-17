#!/bin/sh
# Controleert of een image zijn eigen bestanden kan lezen als de gebruiker
# waarmee de container draait. Zo vangt CI een COPY die bij een strenge umask
# rechten 600 en eigenaar root meeneemt (PermissionError bij het starten).
#
#   tests/images/leesbaar.sh IMAGE GEBRUIKER PAD [PAD ...]
#
# GEBRUIKER leeg: de gebruiker uit het image zelf. Draait in .github/workflows/images.yml;
# zie docs/kwaliteit-en-beveiliging.md.
set -eu
image=$1
user=$2
shift 2
[ "$#" -gt 0 ] || { echo "Geef minstens één pad" >&2; exit 2; }
set -- --rm --network none --entrypoint sh ${user:+--user "$user"} "$image" -c '
  for root in "$@"; do
    if [ ! -e "$root" ]; then echo "ONTBREEKT $root"; continue; fi
    find "$root" -xdev \( -type f -o -type d \) 2>/dev/null | while IFS= read -r path; do
      if [ -d "$path" ]; then
        { [ -r "$path" ] && [ -x "$path" ]; } || echo "ONLEESBAAR $path"
      else
        [ -r "$path" ] || echo "ONLEESBAAR $path"
      fi
    done
  done' leesbaar "$@"
uit=$(docker run "$@")
wie=$(docker run --rm --network none --entrypoint id ${user:+--user "$user"} "$image" -u 2>/dev/null || echo onbekend)
if [ -n "$uit" ]; then
  echo "$uit" | head -50
  echo "::error::$image: $(echo "$uit" | wc -l) bestanden of mappen zijn onleesbaar of ontbreken voor gebruiker $wie"
  exit 1
fi
echo "$image: alle bestanden leesbaar voor gebruiker $wie"
