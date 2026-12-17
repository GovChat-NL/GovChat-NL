#!/usr/bin/env python3
"""Pas deze uitrolrepository toe op een checkout van GovChat-NL op de server.

Gebruik:
    python3 toepassen.py /opt/govchat-nl              # laat zien wat er verandert
    python3 toepassen.py /opt/govchat-nl --uitvoeren  # voert het uit

Wat het doet:
1. Controleert dat instellingen.env geen geheimen bevat en alleen variabelen
   die GovChat-NL kent (uit de .env*.example-bestanden van de checkout).
2. Zet de checkout op de versie uit govchat-versie (een tag, bijvoorbeeld
   v2026.10.0). Weigert als de checkout lokale wijzigingen heeft.
3. Werkt .env op de server bij met de regels uit instellingen.env. Andere regels,
   zoals wachtwoorden en sleutels, blijven staan. Er komt eerst een kopie
   .env.voor-uitrol-<tijdstip> naast.
4. Kopieert docker-compose.local.yml naar de checkout.

Het start of herstart geen containers. Het vervangt stap 3 van docs/bijwerken.md
van GovChat-NL. Maak vooraf de back-up uit stap 2, en volg daarna stap 4 tot en
met 7: configuratie vergelijken en migraties, containers bijwerken, workflows
laden en controleren.
"""
import argparse
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
LINE = re.compile(r"^\s*([A-Z_][A-Z0-9_]*)\s*=(.*)$")
EXAMPLE_VAR = re.compile(r"^#?\s?([A-Z_][A-Z0-9_]*)=", re.MULTILINE)
# Namen die op een geheim of een sleutel wijzen horen niet in een repository.
SECRET = re.compile(r"(PASSWORD|PASS|SECRET|TOKEN|API_KEY|_KEY$|CREDENTIAL|PRIVATE)")
VERSION = re.compile(r"^v\d{4}\.\d{1,2}\.\d+$")


def read_settings(path):
    settings = {}
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = LINE.match(line)
        if not match:
            raise SystemExit(f"{path.name}, regel {number}: geen NAAM=waarde")
        settings[match.group(1)] = match.group(2).strip()
    return settings


def check_settings(settings, known):
    problems = []
    for name in settings:
        if SECRET.search(name):
            problems.append(f"{name} lijkt een geheim. Zet die alleen in .env op de server.")
        elif name not in known:
            problems.append(f"{name} staat niet in .env.example van GovChat-NL. Verkeerd gespeld of vervallen? Zie UPGRADE.md.")
    return problems


def merge_env(current, settings):
    """Geef de nieuwe .env-tekst en de namen die veranderen."""
    lines = current.splitlines()
    changed = []
    seen = set()
    for index, line in enumerate(lines):
        match = LINE.match(line)
        if match and match.group(1) in settings:
            name = match.group(1)
            seen.add(name)
            new = f"{name}={settings[name]}"
            if line != new:
                lines[index] = new
                changed.append(name)
    added = [name for name in settings if name not in seen]
    if added:
        lines += ["", "# Uit de uitrolrepository"] + [f"{name}={settings[name]}" for name in added]
        changed += added
    return "\n".join(lines) + "\n", changed


def git(checkout, *args):
    return subprocess.run(["git", "-C", str(checkout), *args], check=True, capture_output=True, text=True).stdout.strip()


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("checkout", type=Path, help="map met de checkout van GovChat-NL op de server")
    parser.add_argument("--uitvoeren", action="store_true", help="voer de wijzigingen echt uit")
    args = parser.parse_args(argv)
    checkout = args.checkout.resolve()

    version = (HERE / "govchat-versie").read_text(encoding="utf-8").strip()
    if not VERSION.match(version):
        raise SystemExit(f"govchat-versie moet een releasetag zijn, zoals v2026.10.0, niet {version!r}")
    settings = read_settings(HERE / "instellingen.env")
    known = set()
    for example in checkout.glob(".env*.example"):
        known.update(EXAMPLE_VAR.findall(example.read_text(encoding="utf-8")))
    problems = check_settings(settings, known)
    if problems:
        print("\n".join(f"FOUT: {problem}" for problem in problems))
        return 1

    env = checkout / ".env"
    if not env.exists():
        raise SystemExit(f"{env} bestaat niet. Maak eerst .env aan volgens de snelle start van GovChat-NL.")
    new_env, changed = merge_env(env.read_text(encoding="utf-8"), settings)
    overlay = HERE / "docker-compose.local.yml"
    overlay_changed = overlay.exists() and (
        not (checkout / overlay.name).exists() or (checkout / overlay.name).read_bytes() != overlay.read_bytes())

    print(f"Versie: {version}")
    print(f".env: {', '.join(changed) if changed else 'geen wijzigingen'}")
    print(f"docker-compose.local.yml: {'wordt bijgewerkt' if overlay_changed else 'gelijk'}")
    if not args.uitvoeren:
        print("Niets gewijzigd. Draai opnieuw met --uitvoeren.")
        return 0

    if git(checkout, "status", "--porcelain", "--untracked-files=no"):
        raise SystemExit("De checkout heeft lokale wijzigingen. Zet die eerst op een vaste plek (docs/serverspecifieke-instellingen.md).")
    git(checkout, "fetch", "--tags", "origin")
    git(checkout, "checkout", "--quiet", version)
    if changed:
        backup = env.with_name(f".env.voor-uitrol-{time.strftime('%Y%m%d-%H%M%S')}")
        shutil.copy2(env, backup)
        env.write_text(new_env, encoding="utf-8")
        print(f"Kopie van de oude .env: {backup}")
    if overlay_changed:
        shutil.copy2(overlay, checkout / overlay.name)
    print("Klaar. Volg nu docs/bijwerken.md vanaf stap 4: configuratie vergelijken en migraties, containers bijwerken, workflows laden en controleren.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
