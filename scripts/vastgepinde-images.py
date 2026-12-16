#!/usr/bin/env python3
"""Haalt de oude, bewegende standaardwaarden voor images uit .env.

Tot december 2026 zette .env.example het beheerportaal op ':latest' en bouwde
Compose de bridge uit een losse checkout van de branch main. docker-compose.yml
pint die nu op een vaste versie. Een .env met de oude standaardwaarde zou die
pin overschrijven; dit script maakt zo'n waarde leeg, zodat de pin geldt.

  scripts/vastgepinde-images.py                 .env in de huidige map bijwerken
  scripts/vastgepinde-images.py --check         alleen controleren (0 = klaar, 1 = nog te doen)
  scripts/vastgepinde-images.py pad/naar/.env   een ander bestand

Een waarde die een beheerder zelf heeft gekozen, blijft staan. Het script maakt
een reservekopie met dezelfde rechten voordat het iets wijzigt.
"""

import os
import re
import shutil
import sys
import time
from pathlib import Path

# Alleen precies de oude standaardwaarden; die zijn niet geheim.
OLD_DEFAULTS = {
    "ADMIN_PANEL_IMAGE": {"ghcr.io/clickhouse/librechat-admin-panel:latest"},
    "N8N_OPENAI_BRIDGE_BUILD_CONTEXT": {"../n8n-openai-bridge-main"},
    "N8N_OPENAI_BRIDGE_IMAGE": {"govchat-nl/n8n-openai-bridge:main"},
}
LINE = re.compile(r"^(?P<prefix>\s*(?:export\s+)?(?P<name>[A-Z0-9_]+)=)(?P<value>.*?)(?P<eol>\r?\n?)$")


def unquote(value):
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1]
    return value


def pending(lines):
    found = []
    for index, line in enumerate(lines):
        match = LINE.match(line)
        if match and unquote(match.group("value")) in OLD_DEFAULTS.get(match.group("name"), ()):
            found.append((index, match))
    return found


def main(argv):
    check_only = "--check" in argv
    args = [arg for arg in argv if arg != "--check"]
    if any(arg.startswith("-") for arg in args):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    env_file = Path(args[0] if args else ".env")
    if not env_file.is_file():
        print(f"Bestand niet gevonden: {env_file}", file=sys.stderr)
        return 2
    with env_file.open(encoding="utf-8", newline="") as handle:  # regeleinden blijven zoals ze zijn
        lines = handle.read().splitlines(keepends=True)
    todo = pending(lines)
    for _, match in todo:
        print(f"{match.group('name')}: oude standaardwaarde, wordt leeg zodat de vaste versie uit docker-compose.yml geldt")
    if not todo:
        print("Geen oude standaardwaarden voor images in .env.")
        return 0
    if check_only:
        return 1
    backup = env_file.with_name(f"{env_file.name}.voor-vastgepinde-images.{time.strftime('%Y%m%d%H%M%S')}")
    shutil.copy2(env_file, backup)
    for index, match in todo:
        lines[index] = f"{match.group('prefix')}''{match.group('eol')}"
    temp = env_file.with_name(env_file.name + ".tmp")
    # Meteen met de rechten van het origineel aanmaken: .env bevat geheimen.
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, env_file.stat().st_mode & 0o777)
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
        handle.write("".join(lines))
    shutil.copymode(env_file, temp)
    os.replace(temp, env_file)
    print(f"Bijgewerkt; reservekopie: {backup.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
