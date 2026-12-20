#!/usr/bin/env python3
"""Controleert .env vóór het starten van de stack, zonder iets te wijzigen.

    python3 scripts/controleer-config.py                 # .env in de repository
    python3 scripts/controleer-config.py --env-file a --env-file b

Meldt per variabele of hij ontbreekt, nog op de voorbeeldwaarde staat, een
ongeldig formaat heeft of niet past bij een andere instelling. De regels staan
in env-regels.json. De uitvoer noemt alleen namen, nooit waarden.
Zie docs/deployment-configuration.md#configuratie-controleren.

Exitcode 0: geen fouten (wel misschien waarschuwingen). 1: fouten. 2: geen .env.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
RULES_FILE = REPO_ROOT / "env-regels.json"
EXAMPLE_FILE = REPO_ROOT / ".env.example"
SOORTEN = {"tekst", "geheim", "url", "getal", "janee", "email", "json", "grootte"}
JA = {"true", "1", "yes", "ja", "on"}
NEE = {"false", "0", "no", "nee", "off"}
VOORBEELD = re.compile(r"change[_-]?me", re.IGNORECASE)


def read_env_file(path: Path) -> dict[str, str]:
    """Leest een envbestand zoals Docker Compose: KEY=waarde, aanhalingstekens weg, commentaar weg."""
    values: dict[str, str] = {}
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip().removeprefix("export ").strip()
        value = value.strip()
        if value[:1] in ("'", '"') and value.find(value[0], 1) > 0:
            value = value[1:value.find(value[0], 1)]
        elif " #" in value:
            value = value.split(" #", 1)[0].rstrip()
        values[key] = value
    return values


def load_rules(path: Path = RULES_FILE) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


class Context:
    def __init__(self, values: dict[str, str]):
        self.values = values
        self.profiles = {p.strip() for p in values.get("COMPOSE_PROFILES", "").split(",") if p.strip()}

    def get(self, name: str) -> str:
        return self.values.get(name, "").strip()

    def holds(self, condition: str | bool) -> bool:
        """Evalueert één voorwaarde uit env-regels.json."""
        if condition is True:
            return True
        if not condition:
            return False
        if condition.startswith("profiel:"):
            return bool(self.profiles & {p.strip() for p in condition[8:].split(",")})
        match = re.fullmatch(r"([A-Z0-9_]+)(!\^=|\^=|!=|=)?(.*)", condition)
        if not match:
            raise ValueError(f"Onleesbare voorwaarde: {condition!r}")
        name, op, expected = match.groups()
        value = self.get(name)
        if op is None:
            return bool(value)
        if op == "^=":
            return value.startswith(expected)
        if op == "!^=":
            return not value.startswith(expected)
        same = value == expected or (expected in ("true", "false") and value.lower() in (JA if expected == "true" else NEE))
        return same if op == "=" else not same


def format_problem(kind: str, value: str, rule: dict) -> str | None:
    """Waarom de waarde niet past bij de soort, of None. Noemt nooit de waarde."""
    if kind == "url":
        parsed = urlparse(value)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return "is geen geldig adres; verwacht http://… of https://…"
    elif kind == "getal":
        if not re.fullmatch(r"\d+(\.\d+)?", value):
            return "is geen getal"
    elif kind == "janee":
        if value.lower() not in JA | NEE:
            return "moet true of false zijn"
    elif kind == "email":
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
            return "is geen e-mailadres"
    elif kind == "grootte":
        if not re.fullmatch(r"\d+[bkmgBKMG]?", value):
            return "is geen grootte; verwacht bijvoorbeeld 512m of 2g (0 = geen grens)"
    elif kind == "json":
        try:
            json.loads(value)
        except ValueError:
            return "is geen geldige JSON"
    if "hex" in rule and not re.fullmatch(rf"[0-9a-fA-F]{{{rule['hex']}}}", value):
        return f"moet precies {rule['hex']} hexadecimale tekens zijn (maak met openssl rand -hex {rule['hex'] // 2})"
    if "min_lengte" in rule and len(value) < rule["min_lengte"]:
        return f"is te kort; gebruik minstens {rule['min_lengte']} tekens (bijvoorbeeld openssl rand -hex 32)"
    return None


def compose_variables() -> set[str]:
    """Namen die een Compose-bestand van de repository gebruikt, ook als ze niet in .env.example staan."""
    names: set[str] = set()
    for file in [*REPO_ROOT.glob("docker-compose*.yml"), *REPO_ROOT.glob("tests/*/docker-compose*.yml")]:
        names.update(re.findall(r"\$\{([A-Z0-9_]+)", file.read_text(encoding="utf-8", errors="replace")))
    return names


def check(values: dict[str, str], rules: dict, example: dict[str, str]) -> tuple[list[str], list[str]]:
    """Geeft (fouten, waarschuwingen) als regels tekst, met alleen namen."""
    ctx = Context(values)
    errors: list[str] = []
    warnings: list[str] = []
    for name, rule in rules["variabelen"].items():
        value = ctx.get(name)
        target = warnings if rule.get("niveau") == "waarschuwing" else errors
        hint = f" {rule['hint']}" if rule.get("hint") else ""
        if not value:
            if ctx.holds(rule.get("verplicht", False)):
                reason = "" if rule.get("verplicht") is True else f" (nodig omdat {rule['verplicht']})"
                target.append(f"{name} ontbreekt{reason}.{hint}")
            continue
        if "verplicht" in rule and not ctx.holds(rule["verplicht"]):
            continue  # Niet in gebruik bij deze configuratie, zoals het wachtwoord van pgAdmin zonder profiel admin.
        if rule["soort"] == "geheim":
            if VOORBEELD.search(value) or (example.get(name) and value == example[name]):
                target.append(f"{name} staat nog op de voorbeeldwaarde. Kies een eigen, lange waarde.")
                continue
        problem = format_problem(rule["soort"], value, rule)
        if problem:
            target.append(f"{name} {problem}.")
    for item in rules.get("samenhang", []):
        if all(ctx.holds(condition) for condition in item["als"]):
            (warnings if item.get("niveau") == "waarschuwing" else errors).append(item["melding"])
    unknown = sorted(set(values) - set(rules["variabelen"]) - compose_variables()
                     - {"COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_PATH_SEPARATOR", "COMPOSE_PROJECT_NAME"})
    if unknown:
        warnings.append("Onbekend in .env.example, controleer op typfouten: " + ", ".join(unknown) + ".")
    return errors, warnings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Controleer .env vóór het starten (zie docs/deployment-configuration.md)")
    parser.add_argument("--env-file", action="append", help="Envbestand; meerdere mogen, het laatste wint (standaard .env)")
    parser.add_argument("--stil", action="store_true", help="Alleen iets tonen bij fouten of waarschuwingen")
    args = parser.parse_args(argv)
    files = [Path(f) for f in (args.env_file or [str(REPO_ROOT / ".env")])]
    for file in files:
        if not file.is_file():
            print(f"Fout: {file} bestaat niet. Maak het met make env en vul de waarden in (README, Snel starten).", file=sys.stderr)
            return 2
    values: dict[str, str] = {}
    for file in files:
        values.update(read_env_file(file))
    # Net als bij Docker Compose gaat de omgeving van de shell voor, maar alleen voor bekende namen.
    rules = load_rules()
    for name in [*rules["variabelen"], "COMPOSE_PROFILES"]:
        if name in os.environ:
            values[name] = os.environ[name]
    errors, warnings = check(values, rules, read_env_file(EXAMPLE_FILE))
    if warnings:
        print(f"Waarschuwingen ({len(warnings)}):")
        for line in warnings:
            print(f"  - {line}")
    if errors:
        print(f"Fouten ({len(errors)}):")
        for line in errors:
            print(f"  - {line}")
        print("\nDe configuratie is niet compleet. Pas .env aan en draai make controleer-config opnieuw.")
        print("Toch starten: make up CONFIG_NEGEREN=1.")
        return 1
    if not args.stil or warnings:
        print(f"Configuratie in orde: {len(rules['variabelen'])} variabelen gecontroleerd"
              + (f", {len(warnings)} waarschuwing(en)." if warnings else ", geen waarschuwingen."))
    return 0


if __name__ == "__main__":
    sys.exit(main())
