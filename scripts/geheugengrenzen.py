#!/usr/bin/env python3
"""Zet een ruimere geheugengrens in .env voor diensten die nu al dicht bij de nieuwe standaard zitten.

    python3 scripts/geheugengrenzen.py --check .env   # 0: niets te doen, 1: moet nog
    python3 scripts/geheugengrenzen.py .env           # vult GOVCHAT_MEM_<DIENST> aan

Gebruikt door migraties/20261220-geheugengrenzen.sh. Vergelijkt het huidige
geheugengebruik van draaiende containers (docker stats) met de grens die na de
update geldt: de waarde in .env, anders de standaard uit docker-compose.yml.
Gebruikt een dienst meer dan GRENS_FRACTIE daarvan en heeft .env nog geen eigen
waarde, dan komt er een grens van twee keer het huidige gebruik in .env,
afgerond op 256 MiB.

Zet een eigen Compose-bestand (zoals docker-compose.local.yml) al een
geheugengrens met deploy.resources.limits.memory of mem_limit, dan neemt de
migratie precies die waarde over in .env. Compose weigert anders te starten,
omdat beide grenzen dan verschillen. Toont alleen namen en getallen.
Zie docs/deployment-configuration.md#gezondheid-logboeken-en-geheugen.
"""
from __future__ import annotations

import math
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
COMPOSE_FILE = REPO_ROOT / "docker-compose.yml"
GRENS_FRACTIE = 0.7
STAP = 256 * 1024**2
EENHEDEN = {"": 1, "b": 1, "k": 1024, "m": 1024**2, "g": 1024**3}


def to_bytes(text: str) -> int | None:
    match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*([kmgt]?)i?b?\s*", text.lower())
    if not match:
        return None
    number, unit = match.groups()
    return int(float(number) * {"": 1, "k": 1024, "m": 1024**2, "g": 1024**3, "t": 1024**4}[unit])


def compose_defaults(text: str) -> dict[str, tuple[str, int]]:
    """Dienst -> (variabele, standaardgrens in bytes), uit docker-compose.yml."""
    result: dict[str, tuple[str, int]] = {}
    service = None
    for line in text.splitlines():
        match = re.fullmatch(r"  ([a-z0-9-]+):", line)
        if match:
            service = match.group(1)
            continue
        limit = re.fullmatch(r"    mem_limit: \$\{(GOVCHAT_MEM_[A-Z0-9_]+):-(\d+)([mg])\}", line)
        if service and limit:
            result[service] = (limit.group(1), int(limit.group(2)) * EENHEDEN[limit.group(3)])
    return result


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.split(" #", 1)[0].strip().strip("'\"")
        values[key.strip()] = value
    return values


def running_usage(compose: list[str]) -> dict[str, int]:
    """Dienst -> huidig geheugengebruik in bytes, voor draaiende containers."""
    try:
        listing = subprocess.run([*compose, "ps", "--status", "running", "--format", "{{.Service}} {{.Name}}"],
                                 cwd=REPO_ROOT, capture_output=True, text=True, timeout=60, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return {}
    names = dict(line.split(" ", 1) for line in listing.splitlines() if " " in line)
    if not names:
        return {}
    try:
        stats = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{.Name}}\t{{.MemUsage}}", *names.values()],
                               capture_output=True, text=True, timeout=120, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return {}
    by_container = {}
    for line in stats.splitlines():
        name, _, usage = line.partition("\t")
        amount = to_bytes(usage.split("/", 1)[0])
        if amount is not None:
            by_container[name.strip()] = amount
    return {service: by_container[name] for service, name in names.items() if name in by_container}


def own_compose_files(env: dict[str, str]) -> list[Path]:
    """De Compose-bestanden naast docker-compose.yml die deze server gebruikt."""
    listed = env.get("COMPOSE_FILE", "")
    if listed:
        separator = env.get("COMPOSE_PATH_SEPARATOR") or (";" if ";" in listed else ":")
        names = [name.strip() for name in listed.split(separator) if name.strip()]
    else:
        names = ["docker-compose.override.yml", "docker-compose.local.yml"]
    files = []
    for name in names:
        path = (REPO_ROOT / name) if not Path(name).is_absolute() else Path(name)
        if path.resolve() != COMPOSE_FILE.resolve() and path.is_file():
            files.append(path)
    return files


def own_limits(texts: list[str]) -> dict[str, str]:
    """Dienst -> geheugengrens uit eigen Compose-bestanden (mem_limit of deploy.resources.limits.memory)."""
    limits: dict[str, str] = {}
    for text in texts:
        service, path = None, []
        in_services = False
        for raw in text.splitlines():
            line = raw.split(" #", 1)[0].rstrip()
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            indent = len(line) - len(line.lstrip())
            key, _, value = line.strip().partition(":")
            value = value.strip().strip("'\"")
            if indent == 0:
                in_services = key == "services"
                service, path = None, []
                continue
            if not in_services:
                continue
            if indent == 2:
                service, path = key, []
                continue
            if service is None:
                continue
            level = indent // 2 - 2
            path = path[:level] + [key]
            if path == ["mem_limit"] and value or path == ["deploy", "resources", "limits", "memory"] and value:
                if re.fullmatch(r"\d+[bkmgBKMG]?", value):
                    limits[service] = value.lower()
    return limits


def plan(env: dict[str, str], defaults: dict[str, tuple[str, int]], usage: dict[str, int],
         own: dict[str, str] | None = None) -> dict[str, int | str]:
    """Variabele -> nieuwe grens, alleen waar nodig en zonder eigen waarde in .env."""
    changes: dict[str, int | str] = {}
    for service, value in sorted((own or {}).items()):
        if service in defaults and not env.get(defaults[service][0], ""):
            changes[defaults[service][0]] = value
    for service, used in sorted(usage.items()):
        if service not in defaults:
            continue
        variable, default = defaults[service]
        if env.get(variable, "") or variable in changes:
            continue
        if used > GRENS_FRACTIE * default:
            changes[variable] = max(default, math.ceil(2 * used / STAP) * STAP)
    return changes


def as_size(amount: int) -> str:
    mib = amount // 1024**2
    return f"{mib // 1024}g" if mib % 1024 == 0 else f"{mib}m"


def apply(path: Path, changes: dict[str, int | str]) -> None:
    backup = path.with_name(f"{path.name}.voor-geheugengrenzen.{time.strftime('%Y%m%d%H%M%S')}")
    shutil.copy2(path, backup)
    lines = path.read_text(encoding="utf-8").splitlines()
    for variable, amount in changes.items():
        size = amount if isinstance(amount, str) else as_size(amount)
        entry = f"{variable}='{size}'"
        for index, line in enumerate(lines):
            if re.match(rf"\s*{variable}=", line):
                lines[index] = entry
                break
        else:
            lines.append(entry)
        reason = ("overgenomen uit je eigen Compose-bestand" if isinstance(amount, str)
                  else f"gebruikt nu meer dan {int(GRENS_FRACTIE * 100)}% van de standaard")
        print(f"{variable} = {size} ({reason})")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Reservekopie: {backup.name}")


def main(argv: list[str]) -> int:
    check = "--check" in argv
    files = [arg for arg in argv if arg != "--check"]
    env_file = Path(files[0]) if files else REPO_ROOT / ".env"
    compose = os.environ.get("GOVCHAT_COMPOSE", "docker compose").split()
    defaults = compose_defaults(COMPOSE_FILE.read_text(encoding="utf-8"))
    env = read_env(env_file)
    own = own_limits([path.read_text(encoding="utf-8", errors="replace") for path in own_compose_files(env)])
    changes = plan(env, defaults, running_usage(compose), own)
    if check:
        return 1 if changes else 0
    if not changes:
        print("Geen dienst zit dicht bij zijn geheugengrens; niets te doen.")
        return 0
    if not env_file.exists():
        print(f"Geen {env_file} gevonden.", file=sys.stderr)
        return 2
    apply(env_file, changes)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
