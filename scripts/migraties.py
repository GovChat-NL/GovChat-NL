#!/usr/bin/env python3
"""Lists, checks and runs the deployment migrations in migraties/.

  python3 scripts/migraties.py lijst
  python3 scripts/migraties.py controleren [--fase voor-start|na-start]
  python3 scripts/migraties.py uitvoeren   [--fase voor-start|na-start] [--tot ID]

A migration is migraties/JJJJMMDD-onderwerp.sh with a header (omschrijving,
fase, terug). `script --check` exits 0 when done or not needed, 1 when still
to do, anything else on error. Running without arguments performs it and must
be idempotent. After running, the runner checks again and stops at the first
migration that is not done. No state is kept: --check is the source of truth.
See docs/migraties.md.
"""

import argparse
import os
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
NAME = re.compile(r"^(\d{8})-[a-z0-9]+(?:-[a-z0-9]+)*\.sh$")
HEADER = re.compile(r"^#\s*(omschrijving|fase|terug):\s*(.+?)\s*$")
PHASES = ("voor-start", "na-start")
DONE, TODO = 0, 1


class MigrationError(Exception):
    pass


def discover(directory):
    migrations = []
    for path in sorted(pathlib.Path(directory).glob("*.sh")):
        if not NAME.match(path.name):
            raise MigrationError(f"ongeldige naam: {path.name}")
        fields = {}
        for line in path.read_text(encoding="utf-8").splitlines()[:20]:
            match = HEADER.match(line)
            if match:
                fields[match.group(1)] = match.group(2)
        missing = {"omschrijving", "fase", "terug"} - set(fields)
        if missing:
            raise MigrationError(f"{path.name}: kop mist {', '.join(sorted(missing))}")
        if fields["fase"] not in PHASES:
            raise MigrationError(f"{path.name}: fase moet voor-start of na-start zijn")
        if fields["terug"] not in ("ja", "nee"):
            raise MigrationError(f"{path.name}: terug moet ja of nee zijn")
        if not os.access(path, os.X_OK):
            raise MigrationError(f"{path.name}: niet uitvoerbaar")
        migrations.append({"id": path.stem, "path": path, **fields})
    return migrations


def environment(root):
    env = dict(os.environ)
    env["GOVCHAT_REPO_ROOT"] = str(root)
    return env


def status(migration, root, run=subprocess.run):
    result = run([str(migration["path"]), "--check"], cwd=root, env=environment(root),
                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if result.returncode == DONE:
        return "gedaan"
    if result.returncode == TODO:
        return "te doen"
    return "fout"


def select(migrations, phase=None, until=None):
    if until and until not in {m["id"] for m in migrations}:
        raise MigrationError(f"onbekende migratie: {until}")
    chosen = []
    for migration in migrations:
        if phase is None or migration["fase"] == phase:
            chosen.append(migration)
        if migration["id"] == until:
            break
    return chosen


def cmd_list(migrations, root, run):
    for m in migrations:
        print(f"{m['id']}  fase={m['fase']}  terug={m['terug']}  {status(m, root, run)}  {m['omschrijving']}")
    return 0


def cmd_check(migrations, root, run):
    code = 0
    for m in migrations:
        state = status(m, root, run)
        print(f"{m['id']}: {state}")
        if state == "fout":
            code = 2
        elif state == "te doen" and code == 0:
            code = 1
    if code == 0:
        print("Alle migraties zijn gedaan.")
    return code


def cmd_run(migrations, root, run):
    for m in migrations:
        state = status(m, root, run)
        if state == "gedaan":
            print(f"{m['id']}: al gedaan")
            continue
        if state == "fout":
            print(f"{m['id']}: controle mislukt; gestopt", file=sys.stderr)
            return 2
        print(f"{m['id']}: uitvoeren ({m['omschrijving']})")
        result = run([str(m["path"])], cwd=root, env=environment(root))
        if result.returncode != 0:
            print(f"{m['id']}: mislukt met code {result.returncode}; gestopt", file=sys.stderr)
            return 2
        if status(m, root, run) != "gedaan":
            print(f"{m['id']}: na uitvoeren nog niet gedaan; gestopt", file=sys.stderr)
            return 2
        print(f"{m['id']}: gedaan")
    print("Klaar.")
    return 0


def main(argv=None, root=ROOT, run=subprocess.run):
    parser = argparse.ArgumentParser(description="Migraties bij het bijwerken van een server.")
    parser.add_argument("opdracht", choices=("lijst", "controleren", "uitvoeren"))
    parser.add_argument("--fase", choices=PHASES)
    parser.add_argument("--tot", metavar="ID", help="stop na deze migratie")
    parser.add_argument("--map", default=None, help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    try:
        migrations = select(discover(args.map or root / "migraties"), args.fase, args.tot)
    except MigrationError as error:
        print(f"Fout: {error}", file=sys.stderr)
        return 2
    handler = {"lijst": cmd_list, "controleren": cmd_check, "uitvoeren": cmd_run}[args.opdracht]
    return handler(migrations, root, run)


if __name__ == "__main__":
    sys.exit(main())
