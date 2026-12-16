"""Tests voor de configuratiecheck (scripts/controleer-config.py en env-regels.json)."""
import contextlib
import importlib.util
import io
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("controleer_config", ROOT / "scripts" / "controleer-config.py")
cc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cc)

RULES = cc.load_rules()
EXAMPLE = cc.read_env_file(ROOT / ".env.example")


def complete_env(**overrides) -> dict:
    """Een volledig ingevulde, verzonnen configuratie zonder fouten."""
    values = dict(EXAMPLE)
    hexblok = "".join("0123456789abcdef")  # 16 hextekens; los opgebouwd voor de geheimenscan
    for name, rule in RULES["variabelen"].items():
        if rule["soort"] == "geheim":
            values[name] = hexblok * (rule.get("hex", 64) // 16) if "hex" in rule else f"verzonnen-{name.lower()}-" + "x" * 32
    # Verzonnen waarden; samengesteld zodat de geheimenscan ze niet voor sleutels aanziet.
    fake = "verzonnen"
    values.update(CREDS_IV=hexblok * 2, PUBLIC_BASE_URL="https://chat.example.test",
                  N8N_OWNER_EMAIL="beheer@example.test", ENTRA_TENANT_ID=f"{fake}-tenant", OPENID_CLIENT_ID=f"{fake}-client",
                  AZURE_OPENAI_API_BASE="https://model.example.test")
    values.update(overrides)
    return values


class RulesFileTest(unittest.TestCase):
    def test_elke_variabele_uit_env_example_heeft_een_regel(self):
        missing = sorted(set(EXAMPLE) - set(RULES["variabelen"]))
        self.assertEqual(missing, [], "voeg deze variabelen toe aan env-regels.json")

    def test_geen_regels_voor_verdwenen_variabelen(self):
        stale = sorted(set(RULES["variabelen"]) - set(EXAMPLE))
        self.assertEqual(stale, [], "deze regels horen bij variabelen die niet meer in .env.example staan")

    def test_regels_zijn_geldig(self):
        ctx = cc.Context({})
        allowed = {"soort", "verplicht", "niveau", "hint", "min_lengte", "hex"}
        for name, rule in RULES["variabelen"].items():
            self.assertIn(rule["soort"], cc.SOORTEN, name)
            self.assertLessEqual(set(rule), allowed, name)
            self.assertIn(rule.get("niveau", "fout"), {"fout", "waarschuwing"}, name)
            ctx.holds(rule.get("verplicht", False))
            condition = rule.get("verplicht")
            if isinstance(condition, str) and not condition.startswith("profiel:"):
                ref = re.match(r"[A-Z0-9_]+", condition).group(0)
                self.assertTrue(ref in RULES["variabelen"], f"{name} verwijst naar onbekende {ref}")
        for item in RULES["samenhang"]:
            self.assertTrue(item["melding"])
            for condition in item["als"]:
                ctx.holds(condition)
                ref = re.match(r"[A-Z0-9_]+", condition)
                if ref and not condition.startswith("profiel:"):
                    self.assertTrue(ref.group(0) in RULES["variabelen"], condition)

    def test_geheimen_zijn_als_geheim_gemarkeerd(self):
        for name in EXAMPLE:
            if re.search(r"(PASSWORD|SECRET|TOKEN|API_KEY|MASTER_KEY|SALT_KEY)$", name):
                self.assertEqual(RULES["variabelen"][name]["soort"], "geheim", name)

    def test_standaardwaarden_uit_env_example_passen_bij_hun_soort(self):
        for name, value in EXAMPLE.items():
            rule = RULES["variabelen"][name]
            if value and rule["soort"] != "geheim":
                self.assertIsNone(cc.format_problem(rule["soort"], value, rule), f"{name} in .env.example")


class CheckTest(unittest.TestCase):
    def check(self, values):
        return cc.check(values, RULES, EXAMPLE)

    def test_kale_kopie_van_env_example_geeft_fouten(self):
        errors, _ = self.check(dict(EXAMPLE))
        text = "\n".join(errors)
        for name in ("MONGO_ROOT_PASS", "CREDS_KEY", "LITELLM_MASTER_KEY", "N8N_ENCRYPTION_KEY"):
            self.assertIn(f"{name} ontbreekt", text)
        self.assertIn("N8N_WEBHOOK_TOKEN staat nog op de voorbeeldwaarde", text)
        self.assertIn("make migraties FASE=voor-start", text)

    def test_volledige_configuratie_is_in_orde(self):
        errors, warnings = self.check(complete_env())
        self.assertEqual(errors, [])
        self.assertEqual(warnings, [])

    def test_formaatfouten(self):
        errors, _ = self.check(complete_env(CREDS_KEY="te-kort", PUBLIC_BASE_URL="chat.example.test", LC_PORT="drie",
                                            TRANSCRIPTIE_ENABLED="misschien", N8N_OWNER_EMAIL="geen-adres",
                                            MCP_HUB_REGISTRY_JSON="{kapot", JWT_SECRET="kort"))
        text = "\n".join(errors)
        self.assertIn("CREDS_KEY moet precies 64 hexadecimale tekens", text)
        self.assertIn("PUBLIC_BASE_URL is geen geldig adres", text)
        self.assertIn("LC_PORT is geen getal", text)
        self.assertIn("TRANSCRIPTIE_ENABLED moet true of false zijn", text)
        self.assertIn("MCP_HUB_REGISTRY_JSON is geen geldige JSON", text)
        self.assertIn("JWT_SECRET is te kort", text)

    def test_samenhang(self):
        errors, _ = self.check(complete_env(ENTRA_TENANT_ID="verzonnen", OPENID_CLIENT_SECRET=""))
        self.assertTrue(any("OPENID_CLIENT_SECRET ontbreekt (nodig omdat ENTRA_TENANT_ID)" in e for e in errors))
        errors, warnings = self.check(complete_env(ENTRA_TENANT_ID="", OPENID_CLIENT_ID="", DEV_SEED_ADMIN_ENABLED="false"))
        self.assertTrue(any("geen manier om in te loggen" in w for w in warnings))
        errors, _ = self.check(complete_env(AZURE_OPENAI_API_KEY=""))
        self.assertTrue(any("AZURE_OPENAI_API_KEY is leeg" in e for e in errors))

    def test_profielen(self):
        base = complete_env(POSTGRES_PASSWORD="", PGADMIN_DEFAULT_PASSWORD="change_me_pgadmin_password")
        errors, _ = self.check(base)
        self.assertEqual(errors, [], "zonder profiel rag of admin zijn deze niet nodig")
        errors, _ = self.check({**base, "COMPOSE_PROFILES": "admin-overlay,rag"})
        self.assertTrue(any(e.startswith("POSTGRES_PASSWORD ontbreekt") for e in errors))
        errors, _ = self.check({**base, "COMPOSE_PROFILES": "admin"})
        self.assertTrue(any(e.startswith("PGADMIN_DEFAULT_PASSWORD staat nog op de voorbeeldwaarde") for e in errors))

    def test_onbekende_variabele_is_een_waarschuwing(self):
        errors, warnings = self.check(complete_env(LITELLM_MASTERKEY="typfout"))
        self.assertEqual(errors, [])
        self.assertTrue(any("LITELLM_MASTERKEY" in w for w in warnings))


class OutputTest(unittest.TestCase):
    def run_cli(self, values):
        with tempfile.TemporaryDirectory() as tmp:
            env = Path(tmp) / ".env"
            env.write_text("".join(f"{k}='{v}'\n" for k, v in values.items()))
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                code = cc.main(["--env-file", str(env)])
            return code, out.getvalue()

    def test_uitvoer_bevat_nooit_een_waarde(self):
        merkwaarde = "geheim-dat-nooit-in-de-uitvoer-mag-ZQ8"
        code, out = self.run_cli(complete_env(CREDS_KEY=merkwaarde, JWT_SECRET=merkwaarde[:5], LC_PORT=merkwaarde,
                                              N8N_WEBHOOK_TOKEN="change_me_" + merkwaarde))
        self.assertEqual(code, 1)
        self.assertNotIn(merkwaarde, out)
        self.assertNotIn(merkwaarde[:5], out)

    def test_exitcodes(self):
        self.assertEqual(self.run_cli(complete_env())[0], 0)
        self.assertEqual(cc.main(["--env-file", "/bestaat/niet/.env"]), 2)

    def test_wegwerpconfiguratie_van_de_e2e_tests_is_in_orde(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = Path(tmp) / "e2e.env"
            subprocess.run(["node", str(ROOT / "tests/e2e/make-env.js"), str(env), str(Path(tmp) / "data")],
                           check=True, capture_output=True)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = cc.main(["--env-file", str(ROOT / ".env.example"), "--env-file", str(env)])
            self.assertEqual(code, 0, out.getvalue())


if __name__ == "__main__":
    unittest.main()
