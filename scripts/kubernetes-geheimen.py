#!/usr/bin/env python3
"""Maakt het envbestand voor het Secret van de Helm-chart (docs/kubernetes.md, "Geheimen").

Neemt de geheimen over uit een bestaande .env van een Compose-installatie, of maakt
willekeurige waarden voor verplichte geheimen die nog ontbreken. Schrijft alleen de
sleutels die de chart uit het Secret leest; instellingen die geen geheim zijn, horen
onder env: in de waarden van de chart.

  python3 scripts/kubernetes-geheimen.py geheimen.env                # nieuwe installatie
  python3 scripts/kubernetes-geheimen.py geheimen.env --van .env     # overstap van Compose
  kubectl -n govchat create secret generic govchat-geheimen --from-env-file=geheimen.env

Het script print nooit een waarde. Verwijder het bestand na gebruik.
"""

import argparse
import importlib.util
import os
import pathlib
import re
import secrets
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("helm_chart", ROOT / "scripts" / "helm-chart.py")
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)

# Vaste waarden in plaats van een willekeurige (geen geheim, wel verplicht).
FIXED = {"MONGO_ROOT_USER": "librechat"}
# Deze komen in een verbindingsadres (mongodb://gebruiker:wachtwoord@…): alleen veilige tekens.
IN_URL = ("MONGO_ROOT_USER", "MONGO_ROOT_PASS", "LITELLM_POSTGRES_PASSWORD")
URL_SAFE = re.compile(r"^[A-Za-z0-9._~-]+$")
# Kun je niet zelf verzinnen: die komen van een andere partij.
FROM_ELSEWHERE = {
    "AZURE_OPENAI_API_KEY", "AZURE_OPENAI_STT_API_KEY", "AZURE_OPENAI_REALTIME_API_KEY", "LITELLM_STT_NEXT_API_KEY",
    "OPENID_CLIENT_SECRET", "TOPDESK_API_USERNAME", "TOPDESK_API_PASSWORD", "JEMS_MCP_API_KEY", "JEMS_MCP_USERNAME",
    "JEMS_MCP_PASSWORD", "MCP_HUB_CREDENTIAL_PROFILES_JSON", "OBV_QDRANT_API_KEY",
}

# Sleutels waarmee onderdelen bij LiteLLM aankloppen. Een verzonnen waarde werkt daar niet.
LITELLM_KEY = re.compile(r"LITELLM\w*_API_KEY$")


def read_env(path):
    values = {}
    for line in pathlib.Path(path).read_text(encoding="utf-8").splitlines():
        match = re.match(r"^\s*([A-Z0-9_]+)=(.*)$", line)
        if not match:
            continue
        value = match.group(2).strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        values[match.group(1)] = value
    return values


def random_value(key):
    if key == "LITELLM_MASTER_KEY":
        return "sk-" + secrets.token_hex(24)
    if key == "LITELLM_SALT_KEY":
        return "sk-salt-" + secrets.token_hex(24)
    return secrets.token_hex(16 if key == "CREDS_IV" else 32)


def build(source, everything=False):
    """Geeft (waarden, gemaakt, ontbrekend) terug. Ontbrekend: optioneel en niet gemaakt."""
    keys = sorted(generator.all_secret_keys() | generator.REQUIRED_SECRETS)
    values, made, missing = {}, [], []
    for key in keys:
        if source.get(key):
            values[key] = source[key]
        elif key in generator.REQUIRED_SECRETS and key != "LITELLM_API_KEY":
            values[key] = FIXED.get(key) or random_value(key)
            made.append(key)
        elif everything and LITELLM_KEY.search(key):
            # Een LiteLLM-sleutel moet LiteLLM kennen; leeg valt terug op LITELLM_API_KEY.
            values[key] = ""
        elif everything and key not in FROM_ELSEWHERE:
            values[key] = random_value(key)
            made.append(key)
        elif everything:
            values[key] = ""
        else:
            missing.append(key)
    if not values.get("LITELLM_API_KEY"):
        # Werkt meteen; maak daarna in LiteLLM een eigen sleutel met een budget en zet die hier.
        values["LITELLM_API_KEY"] = values["LITELLM_MASTER_KEY"]
        made.append("LITELLM_API_KEY (gelijk aan LITELLM_MASTER_KEY)")
    return values, made, missing


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("doel", help="het envbestand dat het script schrijft")
    parser.add_argument("--van", help="bestaande .env van een Compose-installatie")
    parser.add_argument("--alles", action="store_true",
                        help="ook optionele geheimen verzinnen (alleen voor een proefinstallatie)")
    args = parser.parse_args(argv)
    source = read_env(args.van) if args.van else {}
    values, made, missing = build(source, everything=args.alles)
    problems = [k for k in IN_URL if values.get(k) and not URL_SAFE.match(values[k])]
    if problems:
        print("Deze waarden komen in een verbindingsadres en mogen alleen letters, cijfers en . _ ~ - bevatten: "
              + ", ".join(problems), file=sys.stderr)
        return 1
    if not values["LITELLM_MASTER_KEY"].startswith("sk-"):
        print("LITELLM_MASTER_KEY moet met sk- beginnen; anders weigert LiteLLM elke sleutel.", file=sys.stderr)
        return 1
    target = pathlib.Path(args.doel)
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write("".join(f"{k}={v}\n" for k, v in values.items()))
    print(f"{len(values)} geheimen geschreven naar {target} (alleen leesbaar voor jou).")
    if args.van:
        print(f"Overgenomen uit {args.van}: {len(values) - len(made)}.")
    if made:
        print("Nieuw gemaakt: " + ", ".join(made))
    if missing:
        print("Niet gezet (optioneel; zet ze als je de functie gebruikt): " + ", ".join(missing))
    return 0


if __name__ == "__main__":
    sys.exit(main())
