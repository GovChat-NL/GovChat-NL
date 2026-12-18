"""Gezondheid, logboeken en geheugen van de diensten in docker-compose.yml (#332).

Elke dienst die blijft draaien heeft een healthcheck, de gedeelde
logconfiguratie en een geheugengrens die via .env in te stellen is. Een
eenmalige taak (restart: "no") heeft alleen de logconfiguratie nodig.
Zie docs/deployment-configuration.md#gezondheid-logboeken-en-geheugen.
"""
import importlib.util
import json
import pathlib
import re
import tempfile
import unittest

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]
COMPOSE_TEXT = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
COMPOSE = yaml.safe_load(COMPOSE_TEXT)
SERVICES = COMPOSE["services"]
LOGGING = COMPOSE["x-logging"]
EXAMPLE = (ROOT / ".env.example").read_text(encoding="utf-8")
RULES = json.loads((ROOT / "env-regels.json").read_text(encoding="utf-8"))["variabelen"]
DOC = (ROOT / "docs" / "deployment-configuration.md").read_text(encoding="utf-8")


def long_running(service: dict) -> bool:
    return str(service.get("restart", "no")) != "no"


def service_blocks() -> dict[str, str]:
    """De ruwe tekst per dienst, om de YAML-ankers te zien die safe_load oplost."""
    blocks, name, lines = {}, None, []
    in_services = False
    for line in COMPOSE_TEXT.splitlines():
        if line == "services:":
            in_services = True
            continue
        if in_services and line and not line.startswith(" ") and not line.startswith("#"):
            break
        match = re.fullmatch(r"  ([a-z0-9-]+):", line)
        if in_services and match:
            if name:
                blocks[name] = "\n".join(lines)
            name, lines = match.group(1), []
        elif name:
            lines.append(line)
    if name:
        blocks[name] = "\n".join(lines)
    return blocks


BLOCKS = service_blocks()


class GezondheidTest(unittest.TestCase):
    def test_blokken_dekken_alle_diensten(self):
        self.assertEqual(set(BLOCKS), set(SERVICES))

    def test_elke_langlopende_dienst_heeft_een_healthcheck(self):
        for name, service in SERVICES.items():
            if not long_running(service):
                continue
            with self.subTest(dienst=name):
                check = service.get("healthcheck")
                self.assertIsInstance(check, dict, f"{name} heeft geen healthcheck")
                self.assertFalse(check.get("disable", False), name)
                self.assertIn(check["test"][0], ("CMD", "CMD-SHELL"), name)
                for key in ("interval", "timeout", "retries"):
                    self.assertIn(key, check, f"{name}: healthcheck mist {key}")

    def test_healthchecks_blijven_binnen_de_container(self):
        for name, service in SERVICES.items():
            test = " ".join(service.get("healthcheck", {}).get("test", []))
            with self.subTest(dienst=name):
                for host in re.findall(r"https?://([^/:'\"]+)", test):
                    self.assertIn(host, ("127.0.0.1", "localhost"), f"{name} controleert een andere dienst")

    # Bewuste uitzonderingen: wachten tot de dienst gestart is, niet tot hij gezond is.
    START_IS_GENOEG = {
        # De chat moet ook starten als de orkestrator (nog) niet gezond is.
        ("librechat", "n8n-openai-bridge"),
        # De logopruimer werkt op bestanden; n8n hoeft daarvoor niet gezond te zijn.
        ("n8n-log-pruner", "n8n"),
    }

    def test_wachten_op_een_dienst_met_healthcheck_gebeurt_op_gezond(self):
        for name, service in SERVICES.items():
            depends = service.get("depends_on") or {}
            self.assertIsInstance(depends, dict, f"{name}: gebruik de lange vorm van depends_on")
            for dependency, rule in depends.items():
                with self.subTest(dienst=name, wacht_op=dependency):
                    if (name, dependency) in self.START_IS_GENOEG:
                        continue
                    if "healthcheck" in SERVICES[dependency] and long_running(SERVICES[dependency]):
                        self.assertEqual(rule["condition"], "service_healthy")


class LogboekenTest(unittest.TestCase):
    def test_gedeelde_logconfiguratie_is_begrensd_en_instelbaar(self):
        self.assertEqual(LOGGING["driver"], "${GOVCHAT_LOG_DRIVER:-local}")
        self.assertEqual(LOGGING["options"]["max-size"], "${GOVCHAT_LOG_MAX_SIZE:-10m}")
        self.assertEqual(LOGGING["options"]["max-file"], "${GOVCHAT_LOG_MAX_FILES:-5}")

    def test_elke_dienst_gebruikt_de_gedeelde_logconfiguratie(self):
        for name, block in BLOCKS.items():
            with self.subTest(dienst=name):
                self.assertTrue(
                    "    logging: *logging" in block or "      <<: *logging" in block,
                    f"{name} gebruikt x-logging niet",
                )
                options = SERVICES[name]["logging"]["options"]
                self.assertIn("max-size", options)
                self.assertIn("max-file", options)


class GeheugenTest(unittest.TestCase):
    def test_elke_langlopende_dienst_heeft_een_instelbare_geheugengrens(self):
        for name, service in SERVICES.items():
            if not long_running(service):
                continue
            with self.subTest(dienst=name):
                limit = str(service.get("mem_limit", ""))
                match = re.fullmatch(r"\$\{(GOVCHAT_MEM_[A-Z0-9_]+):-(\d+[mg])\}", limit)
                self.assertIsNotNone(match, f"{name}: mem_limit moet ${{GOVCHAT_MEM_<DIENST>:-standaard}} zijn")

    def test_geheugenvariabelen_staan_in_env_example_regels_en_docs(self):
        names = set(re.findall(r"\$\{(GOVCHAT_MEM_[A-Z0-9_]+):-", COMPOSE_TEXT))
        names |= {"GOVCHAT_LOG_DRIVER", "GOVCHAT_LOG_MAX_SIZE", "GOVCHAT_LOG_MAX_FILES"}
        for name in sorted(names):
            with self.subTest(variabele=name):
                self.assertRegex(EXAMPLE, rf"(?m)^{name}=''", f"{name} ontbreekt in .env.example of is niet leeg")
                self.assertIn(name, RULES)
                self.assertIn(f"`{name}`", DOC, f"{name} ontbreekt in docs/deployment-configuration.md")
        for name in names - {"GOVCHAT_LOG_DRIVER", "GOVCHAT_LOG_MAX_FILES"}:
            self.assertEqual(RULES[name]["soort"], "grootte", name)

    def test_standaard_in_docs_gelijk_aan_compose(self):
        for name, default in re.findall(r"\$\{(GOVCHAT_MEM_[A-Z0-9_]+):-(\d+[mg])\}", COMPOSE_TEXT):
            with self.subTest(variabele=name):
                self.assertRegex(DOC, rf"`{name}` \| `{default}`")


CC_SPEC = importlib.util.spec_from_file_location("controleer_config", ROOT / "scripts" / "controleer-config.py")
CC = importlib.util.module_from_spec(CC_SPEC)
CC_SPEC.loader.exec_module(CC)


class ConfiguratiecheckGrootteTest(unittest.TestCase):
    def test_grootte(self):
        for value in ("0", "512m", "2g", "4G", "1048576"):
            self.assertIsNone(CC.format_problem("grootte", value, {}), value)
        for value in ("2 GB", "2gb", "veel", "-1g"):
            self.assertIsNotNone(CC.format_problem("grootte", value, {}), value)


SPEC = importlib.util.spec_from_file_location("geheugengrenzen", ROOT / "scripts" / "geheugengrenzen.py")
GG = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GG)
MIB = 1024**2


class MigratieGeheugenTest(unittest.TestCase):
    def test_standaarden_komen_uit_compose(self):
        defaults = GG.compose_defaults(COMPOSE_TEXT)
        self.assertEqual(defaults["qdrant"], ("GOVCHAT_MEM_QDRANT", 8 * 1024 * MIB))
        self.assertEqual(set(defaults), {n for n, s in SERVICES.items() if "mem_limit" in s})

    def test_alleen_diensten_dicht_bij_de_grens_en_zonder_eigen_waarde(self):
        defaults = {"tika": ("GOVCHAT_MEM_TIKA", 4096 * MIB), "redis": ("GOVCHAT_MEM_REDIS", 512 * MIB),
                    "qdrant": ("GOVCHAT_MEM_QDRANT", 8192 * MIB)}
        usage = {"tika": 3500 * MIB, "redis": 100 * MIB, "qdrant": 7000 * MIB, "onbekend": 1}
        changes = GG.plan({"GOVCHAT_MEM_QDRANT": "16g"}, defaults, usage)
        self.assertEqual(changes, {"GOVCHAT_MEM_TIKA": 7168 * MIB})
        self.assertEqual(GG.as_size(7168 * MIB), "7g")
        self.assertEqual(GG.as_size(768 * MIB), "768m")

    def test_eigen_grens_uit_compose_bestand_gaat_naar_env(self):
        local = "services:\n  n8n:\n    deploy:\n      resources:\n        limits:\n          memory: 4g\n"
        extra = "services:\n  tika:\n    mem_limit: 6g  # eigen keuze\n  onbekend:\n    mem_limit: 1g\n"
        own = GG.own_limits([local, extra])
        self.assertEqual(own, {"n8n": "4g", "tika": "6g", "onbekend": "1g"})
        defaults = GG.compose_defaults(COMPOSE_TEXT)
        changes = GG.plan({"GOVCHAT_MEM_TIKA": ""}, defaults, {"tika": 5000 * MIB}, own)
        self.assertEqual(changes, {"GOVCHAT_MEM_N8N": "4g", "GOVCHAT_MEM_TIKA": "6g"})
        self.assertEqual(GG.plan({"GOVCHAT_MEM_TIKA": "8g", "GOVCHAT_MEM_N8N": "4g"}, defaults, {}, own), {})

    def test_compose_bestanden_uit_env(self):
        with tempfile.TemporaryDirectory() as folder:
            local = pathlib.Path(folder) / "eigen.yml"
            local.write_text("services: {}\n", encoding="utf-8")
            files = GG.own_compose_files({"COMPOSE_FILE": f"docker-compose.yml:docker-compose.override.yml:{local}"})
            self.assertEqual(files, [ROOT / "docker-compose.override.yml", local])

    def test_docker_stats_eenheden(self):
        self.assertEqual(GG.to_bytes("1.5GiB "), int(1.5 * 1024**3))
        self.assertEqual(GG.to_bytes("300MiB"), 300 * MIB)
        self.assertIsNone(GG.to_bytes("--"))

    def test_schrijft_env_met_reservekopie(self):
        with tempfile.TemporaryDirectory() as folder:
            env = pathlib.Path(folder) / ".env"
            env.write_text("A='1'\nGOVCHAT_MEM_TIKA=''\n", encoding="utf-8")
            GG.apply(env, {"GOVCHAT_MEM_TIKA": 7168 * MIB, "GOVCHAT_MEM_N8N": 3072 * MIB})
            self.assertEqual(env.read_text(encoding="utf-8"), "A='1'\nGOVCHAT_MEM_TIKA='7g'\nGOVCHAT_MEM_N8N='3g'\n")
            self.assertEqual(len(list(pathlib.Path(folder).glob(".env.voor-geheugengrenzen.*"))), 1)


LOCAL_EXAMPLE = ROOT / "docker-compose.local.example.yml"


# De regressiekopie (scripts/run_regressions.py) laat bewust elk bestand met
# ".local." weg; de kwaliteitsworkflow draait deze klasse op de volledige checkout.
@unittest.skipUnless(LOCAL_EXAMPLE.is_file(), "voorbeeldoverlay zit niet in de regressiekopie")
class VoorbeeldOverlayTest(unittest.TestCase):
    def test_voorbeeldoverlay_zet_geen_geheugengrens(self):
        text = LOCAL_EXAMPLE.read_text(encoding="utf-8")
        self.assertNotIn("memory:", text)
        self.assertEqual(GG.own_limits([text]), {})


if __name__ == "__main__":
    unittest.main()
