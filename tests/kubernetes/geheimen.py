#!/usr/bin/env python3
"""Schrijft een wegwerp-envbestand met willekeurige geheimen voor de proefinstallatie op kind.

Elke sleutel die de chart uit het Secret leest, krijgt een waarde. De waarden bestaan
alleen voor deze run. Gebruik: python3 tests/kubernetes/geheimen.py <doelbestand>
"""
import importlib.util
import pathlib
import secrets
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("helm_chart", ROOT / "scripts" / "helm-chart.py")
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)

FIXED = {
    "MONGO_ROOT_USER": "librechat",
    "N8N_BASIC_AUTH_USER": "n8nadmin",
    "LITELLM_UI_USERNAME": "litellmadmin",
    # Lege waarden: deze koppelingen bestaan niet in de proefinstallatie.
    "TOPDESK_API_USERNAME": "", "TOPDESK_API_PASSWORD": "", "JEMS_MCP_USERNAME": "", "JEMS_MCP_PASSWORD": "",
    "JEMS_MCP_API_KEY": "", "MCP_HUB_CREDENTIAL_PROFILES_JSON": "", "AZURE_OPENAI_API_KEY": "",
    "AZURE_OPENAI_STT_API_KEY": "", "AZURE_OPENAI_REALTIME_API_KEY": "", "LITELLM_STT_NEXT_API_KEY": "",
    "N8N_OWNER_PASSWORD": "",
}


def main(target):
    keys = sorted(generator.REQUIRED_SECRETS | generator.all_secret_keys())
    values = {}
    for key in keys:
        values[key] = FIXED[key] if key in FIXED else secrets.token_hex(32 if key != "CREDS_IV" else 16)
    values["LITELLM_MASTER_KEY"] = "sk-kind-" + secrets.token_hex(16)
    # De installatie gebruikt de hoofdsleutel; een eigen sleutel met budget is hier niet nodig.
    values["LITELLM_API_KEY"] = values["LITELLM_MASTER_KEY"]
    values["LITELLM_SALT_KEY"] = "sk-kind-salt-" + secrets.token_hex(16)
    pathlib.Path(target).write_text("".join(f"{k}={v}\n" for k, v in values.items()), encoding="utf-8")
    print(f"{len(values)} geheimen geschreven")


if __name__ == "__main__":
    main(sys.argv[1])
