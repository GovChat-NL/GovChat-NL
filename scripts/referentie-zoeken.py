#!/usr/bin/env python3
"""Zoek een referentiecode uit een foutmelding op in de logregels van de stack.

Gebruik: make referentie CODE=3f9a1c07be   (of: python3 scripts/referentie-zoeken.py 3f9a1c07be)

1. De proxy en GovChat Admin schrijven de code in hun logregels (ref=... en
   [ref ...]). Het script zoekt die regels op.
2. De andere diensten (LibreChat, de bridge, n8n, LiteLLM) kennen de code niet.
   Van hen toont het script alleen waarschuwingen en fouten uit hetzelfde
   tijdvak: van het begin van het verzoek tot een paar seconden na het einde.

Regels die gespreksinhoud kunnen bevatten (velden zoals "content", "messages"
of "prompt") worden weggelaten, e-mailadressen en tokens onleesbaar gemaakt en
elke regel wordt ingekort. Behandel de uitvoer toch als vertrouwelijk.
Het script leest alleen; het verandert niets aan de stack.
"""
from __future__ import annotations

import argparse
import datetime as dt
import re
import subprocess
import sys

FORMAT = re.compile(r"^[0-9a-f]{10}$")
CODE_SERVICES = ["librechat-proxy", "govchat-overlay-admin"]
OTHER_SERVICES = ["librechat", "n8n-openai-bridge", "n8n", "litellm", "govchat-overlay-admin"]
MAX_LINE = 240
MARGIN = dt.timedelta(seconds=3)
PROBLEM = re.compile(r"\b(error|err|warn|warning|exception|fail(ed|ure)?|timeout|timed out|econn\w*|refused|unavailable|5\d\d)\b", re.I)
CONTENT = re.compile(r"[\"'](content|messages?|prompt|text|input|output|query|question|answer|body)[\"']\s*:", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
TOKEN = re.compile(r"(bearer\s+|sk-|eyJ)[\w.\-]{8,}", re.I)
# "service  | 2026-12-16T19:27:28.123456789Z bericht"
LINE = re.compile(r"^(?P<service>[\w.-]+)\s+\|\s+(?P<time>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?\s?(?P<message>.*)$")
NGINX_DURATION = re.compile(r'" \d{3} \d+ (?P<seconds>\d+(\.\d+)?) ref=')


def normalize(code: str) -> str:
    text = re.sub(r"[\s-]", "", code.strip().lower())
    text = re.sub(r"^ref(erentiecode)?:?", "", text)
    return text if FORMAT.match(text) else ""


def parse(line: str):
    match = LINE.match(line.rstrip("\n"))
    if not match:
        return None
    when = dt.datetime.fromisoformat(match.group("time")).replace(tzinfo=dt.timezone.utc)
    return match.group("service"), when, match.group("message")


def mentions(message: str, code: str) -> bool:
    return f"ref={code}" in message or f"[ref {code}]" in message


def window(hits):
    """Tijdvak van het verzoek: begin (eind min duur uit de proxyregel) tot net na het einde."""
    starts, ends = [], []
    for _, when, message in hits:
        ends.append(when)
        duration = NGINX_DURATION.search(message)
        starts.append(when - dt.timedelta(seconds=float(duration.group("seconds"))) if duration else when)
    return min(starts) - MARGIN, max(ends) + MARGIN


def safe(message: str) -> str:
    if CONTENT.search(message):
        return "[regel weggelaten: kan gespreksinhoud bevatten]"
    message = EMAIL.sub("[e-mailadres]", message)
    message = TOKEN.sub("[token]", message)
    return message if len(message) <= MAX_LINE else message[: MAX_LINE - 1] + "…"


def logs(compose: list[str], service: str, since: str, until: str | None = None) -> list[str]:
    command = [*compose, "logs", "--no-color", "--timestamps", "--since", since]
    if until:
        command += ["--until", until]
    result = subprocess.run([*command, service], capture_output=True, text=True, check=False)
    return result.stdout.splitlines() if result.returncode == 0 else []


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Zoek een referentiecode op in de logregels.")
    parser.add_argument("code")
    parser.add_argument("--sinds", default="168h", help="hoe ver terug in de logregels (standaard 168h, een week)")
    parser.add_argument("--compose", default="docker compose", help="opdracht voor Docker Compose")
    args = parser.parse_args(argv)
    code = normalize(args.code)
    if not code:
        print("Een referentiecode bestaat uit tien tekens: cijfers en de letters a tot en met f.", file=sys.stderr)
        return 2
    compose = args.compose.split()
    hits = []
    for service in CODE_SERVICES:
        for line in logs(compose, service, args.sinds):
            parsed = parse(line)
            if parsed and mentions(parsed[2], code):
                hits.append(parsed)
    if not hits:
        print(f"Code {code} komt niet voor in de logregels van {', '.join(CODE_SERVICES)} (afgelopen {args.sinds}).")
        print("Is de code ouder, of zijn de containers sindsdien opnieuw aangemaakt? Zoek dan in je centrale logopslag op ref=" + code + ".")
        return 1
    start, end = window(hits)
    print(f"Referentiecode {code}: verzoek tussen {start:%Y-%m-%d %H:%M:%S} en {end:%H:%M:%S} UTC\n")
    print("Regels met deze code:")
    for service, when, message in sorted(hits, key=lambda hit: hit[1]):
        print(f"  {when:%H:%M:%S}  {service:<22} {safe(message)}")
    print("\nWaarschuwingen en fouten van de andere diensten in hetzelfde tijdvak:")
    found = False
    since, until = start.strftime("%Y-%m-%dT%H:%M:%SZ"), (end + dt.timedelta(seconds=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    for service in OTHER_SERVICES:
        for line in logs(compose, service, since, until):
            parsed = parse(line)
            if not parsed or mentions(parsed[2], code) or not PROBLEM.search(parsed[2]):
                continue
            if not start <= parsed[1] <= end:
                continue
            found = True
            print(f"  {parsed[1]:%H:%M:%S}  {parsed[0]:<22} {safe(parsed[2])}")
    if not found:
        print("  (geen)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
