"""De kern start zonder n8n en bridge; de rest hoort bij een Compose-profiel.

Zie docs/kern-en-profielen.md. Deze tests hebben alleen de Compose-CLI nodig,
geen draaiende stack. De end-to-end test `node tests/e2e/run.js` met
E2E_STACK=kern start de kern echt en stelt een vraag.
"""

import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]

# De kern: chat met één verbinding met een taalmodel, verder niets.
KERN = {
    "librechat", "librechat-permissions", "librechat-seed-admin", "librechat-proxy",
    "govchat-retention", "mongodb", "redis", "meilisearch", "litellm", "litellm-postgres",
}

# Wat vóór de opsplitsing zonder profiel startte. Bevroren: een bestaande
# installatie met COMPOSE_PROFILES=volledig moet precies dit blijven starten.
VOLLEDIG = KERN | {
    "n8n", "n8n-postgres", "n8n-runners", "n8n-bootstrap", "n8n-log-pruner", "n8n-openai-bridge",
    "tika", "qdrant", "openbesluitvorming-statistics", "admin-panel",
}

# Profielnamen die al bestonden. Beheerders typen ze op de opdrachtregel, waar
# --profile COMPOSE_PROFILES vervangt; ze moeten dus de volledige stack meenemen.
OUDE_PROFIELEN = {
    "admin-overlay": {"govchat-overlay-admin"},
    "admin": {"pgvector", "pgadmin"},
    "rag": {"pgvector", "rag-api"},
    "openbesluitvorming-ingest": {"openbesluitvorming-ingest"},
    "openbesluitvorming-test": {"openbesluitvorming-test-restore"},
}

# Onderdelen die in de kern nooit mogen draaien.
NIET_IN_KERN = VOLLEDIG - KERN | {"govchat-overlay-admin"}


def compose(*args, profiles=None, files=("docker-compose.yml",), **settings):
    # Geen productieomgeving inlezen: alleen .env.example en expliciete waarden.
    env = {"PATH": os.environ.get("PATH", ""), "HOME": os.environ.get("HOME", "/tmp"), **settings}
    if profiles is not None:
        env["COMPOSE_PROFILES"] = profiles
    command = ["docker", "compose", "--env-file", str(ROOT / ".env.example")]
    for name in files:
        command += ["-f", str(ROOT / name)]
    result = subprocess.run(command + list(args), cwd=ROOT, env=env, capture_output=True, text=True, timeout=120)
    if result.returncode:
        raise AssertionError(result.stderr or result.stdout)
    return result.stdout


def services(*extra, **kwargs):
    return set(compose(*extra, "config", "--services", **kwargs).split())


@unittest.skipUnless(shutil.which("docker"), "Docker Compose CLI nodig")
class KernEnProfielenTests(unittest.TestCase):
    def test_kern_start_zonder_profiel_alleen_de_kern(self):
        self.assertEqual(services(profiles=""), KERN)

    def test_volledig_start_precies_wat_vroeger_altijd_startte(self):
        self.assertEqual(services(profiles="volledig"), VOLLEDIG)

    def test_env_example_start_de_volledige_stack(self):
        # Nieuwe installaties vanuit .env.example gedragen zich als voorheen.
        self.assertEqual(services(), VOLLEDIG)

    def test_oude_profielnamen_op_de_opdrachtregel_nemen_alles_mee(self):
        for name, own in OUDE_PROFIELEN.items():
            with self.subTest(profiel=name):
                self.assertEqual(services("--profile", name, profiles=""), VOLLEDIG | own)

    def test_losse_profielen_starten_alleen_hun_eigen_onderdelen(self):
        self.assertEqual(services(profiles="orkestrator"), KERN | {
            "n8n", "n8n-postgres", "n8n-runners", "n8n-bootstrap", "n8n-log-pruner", "n8n-openai-bridge"})
        self.assertEqual(services(profiles="tika"), KERN | {"tika"})
        self.assertEqual(services(profiles="openbesluitvorming"), KERN | {"qdrant", "openbesluitvorming-statistics"})
        self.assertEqual(services(profiles="librechat-beheer"), KERN | {"admin-panel"})
        self.assertEqual(services(profiles="govchat-admin"), KERN | {"govchat-overlay-admin"})
        # De wettenindex is opt-in en zit niet in volledig.
        self.assertEqual(services(profiles="wetten-index"), KERN | {"qdrant", "wetten-index"})
        # Vectordatabases synchroniseren is opt-in en zit niet in volledig.
        self.assertEqual(services(profiles="vector-sync"), KERN | {"qdrant", "vector-sync"})

    def test_kern_hangt_niet_verplicht_af_van_een_profiel(self):
        config = json.loads(compose("config", "--format", "json", profiles=""))
        for name, service in config["services"].items():
            for dependency, settings in (service.get("depends_on") or {}).items():
                with self.subTest(service=name, afhankelijk_van=dependency):
                    self.assertTrue(dependency in KERN or settings.get("required") is False,
                                    f"{name} vereist {dependency}, dat niet in de kern zit")

    def test_elk_nieuw_onderdeel_is_kern_of_heeft_een_profiel(self):
        # Zo kan er niet ongemerkt iets bij komen dat altijd meedraait.
        raw = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
        zonder_profiel = {name for name, service in raw["services"].items() if not service.get("profiles")}
        self.assertEqual(zonder_profiel, KERN)

    def test_e2e_kern_draait_alleen_kern_en_nepmodel(self):
        files = ("docker-compose.yml", "docker-compose.override.yml", "tests/e2e/docker-compose.e2e.yml")
        self.assertEqual(services(profiles="", files=files), KERN | {"e2e-model-stub"})


class KernConfiguratieTests(unittest.TestCase):
    def setUp(self):
        self.text = (ROOT / "librechat.kern.yaml").read_text(encoding="utf-8")
        self.config = yaml.safe_load(self.text)

    def test_kern_praat_rechtstreeks_met_litellm(self):
        endpoints = self.config["endpoints"]["custom"]
        self.assertEqual([endpoint["name"] for endpoint in endpoints], ["govchat"])
        self.assertEqual(endpoints[0]["baseURL"], "${LITELLM_URL}/v1")
        self.assertEqual(endpoints[0]["apiKey"], "${LITELLM_API_KEY}")

    def test_kern_noemt_geen_onderdelen_buiten_de_kern(self):
        for host in ("n8n-openai-bridge", "n8n:", "tika", "qdrant", "govchat-overlay-admin"):
            self.assertNotIn(host, self.text)

    def test_modelkeuzes_wijzen_naar_bestaand_endpoint_en_model(self):
        endpoint = self.config["endpoints"]["custom"][0]
        for spec in self.config["modelSpecs"]["list"]:
            with self.subTest(spec=spec["name"]):
                self.assertEqual(spec["preset"]["endpoint"], endpoint["name"])
                self.assertIn(spec["preset"]["model"], endpoint["models"]["default"])

    def test_modellen_bestaan_in_litellm(self):
        litellm = yaml.safe_load((ROOT / "litellm" / "config.yaml").read_text(encoding="utf-8"))
        known = {model["model_name"] for model in litellm["model_list"]}
        for model in self.config["endpoints"]["custom"][0]["models"]["default"]:
            self.assertIn(model, known)

    def test_zelfde_veiligheidsinstellingen_als_de_volledige_stack(self):
        full = yaml.safe_load((ROOT / "librechat.yaml").read_text(encoding="utf-8"))
        self.assertEqual(self.config["version"], full["version"])
        self.assertEqual(self.config["memory"], full["memory"])


class MigratieTests(unittest.TestCase):
    SCRIPT = ROOT / "migraties" / "20261216-compose-profielen.sh"

    def run_script(self, root, *args):
        env = {"PATH": os.environ.get("PATH", ""), "GOVCHAT_REPO_ROOT": str(root)}
        return subprocess.run([str(self.SCRIPT), *args], env=env, capture_output=True, text=True, timeout=30)

    def test_bestaande_env_krijgt_volledig_en_tweede_keer_verandert_niets(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / ".env").write_text("MONGO_ROOT_USER='voorbeeld'", encoding="utf-8")
            self.assertEqual(self.run_script(root, "--check").returncode, 1)
            self.assertEqual(self.run_script(root).returncode, 0)
            after = (root / ".env").read_text(encoding="utf-8")
            self.assertIn("MONGO_ROOT_USER='voorbeeld'\n", after)
            self.assertIn("\nCOMPOSE_PROFILES='volledig'\n", after)
            self.assertEqual(self.run_script(root, "--check").returncode, 0)
            self.assertEqual(self.run_script(root).returncode, 0)
            self.assertEqual((root / ".env").read_text(encoding="utf-8"), after)
            self.assertEqual(len(list(root.glob(".env.voor-compose-profielen.*"))), 1)

    def test_eigen_keuze_blijft_staan(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / ".env").write_text("COMPOSE_PROFILES=\n", encoding="utf-8")
            self.assertEqual(self.run_script(root, "--check").returncode, 0)
            self.assertEqual(self.run_script(root).returncode, 0)
            self.assertEqual((root / ".env").read_text(encoding="utf-8"), "COMPOSE_PROFILES=\n")

    def test_zonder_env_niets_te_doen(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(self.run_script(pathlib.Path(tmp), "--check").returncode, 0)


if __name__ == "__main__":
    unittest.main()
