"""scripts/demo.sh, de Makefile en de documentatie van de demo (docs/demo.md).

Draait zonder Docker: een nagemaakte `docker`-opdracht schrijft elke aanroep weg
en doet alsof alles lukt. Het nepmodel en de configuratie test tests/demo.test.js;
de hele keten met Docker tests/e2e/demo.js (CI-job "Demo zonder sleutels").
"""

import os
import pathlib
import re
import shutil
import stat
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "demo.sh"

FAKE_DOCKER = """#!/usr/bin/env bash
echo "COMPOSE_PROFILES=[${COMPOSE_PROFILES-unset}] $*" >> "%(log)s"
case "$*" in
  "compose version --short") echo "2.29.1" ;;
  "inspect librechat "*) exit 1 ;;
  "inspect librechat-seed-admin "*) echo "exited 0" ;;
esac
exit 0
"""


@unittest.skipUnless(shutil.which("bash"), "bash ontbreekt")
class DemoScriptTests(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp(prefix="govchat-demo-"))
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        self.bin = self.dir / "bin"
        self.bin.mkdir()
        self.log = self.dir / "docker.log"
        self.map = self.dir / "demo"
        self.docker(FAKE_DOCKER % {"log": self.log})

    def docker(self, body):
        path = self.bin / "docker"
        path.write_text(body)
        path.chmod(0o755)

    def demo(self, *args, **extra):
        env = {"PATH": f"{self.bin}:{os.environ.get('PATH', '/usr/bin:/bin')}", "HOME": str(self.dir),
               "DEMO_MAP": str(self.map), **extra}
        return subprocess.run(["bash", str(SCRIPT), *args], env=env, capture_output=True, text=True, check=False)

    def calls(self):
        return [line for line in self.log.read_text().splitlines() if " compose -p govchat-demo " in line]

    def test_maakt_eigen_geheimen_buiten_de_repository_en_start_alleen_de_kern(self):
        first = self.demo("start")
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertIn("http://localhost:3080", first.stdout)
        self.assertIn("demo@example.test", first.stdout)
        self.assertRegex(first.stdout, r"Niet voor\s+productie")

        geheimen_pad = self.map / "geheimen.env"
        geheimen = geheimen_pad.read_text()
        instellingen = (self.map / "instellingen.env").read_text()
        self.assertEqual(stat.S_IMODE(self.map.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(geheimen_pad.stat().st_mode) & 0o077, 0)
        for name in ["JWT_SECRET", "CREDS_KEY", "CREDS_IV", "MEILI_MASTER_KEY", "LITELLM_MASTER_KEY", "DEV_SEED_ADMIN_PASSWORD"]:
            match = re.search(rf"^{name}='([^']+)'$", geheimen, re.M)
            self.assertTrue(match and len(match.group(1)) >= 12, name)
            self.assertNotIn("change_me", match.group(1))
        self.assertEqual(len(re.search(r"^CREDS_KEY='([0-9a-f]+)'$", geheimen, re.M).group(1)), 64)
        self.assertEqual(len(re.search(r"^CREDS_IV='([0-9a-f]+)'$", geheimen, re.M).group(1)), 32)
        self.assertIn(re.search(r"^DEV_SEED_ADMIN_PASSWORD='([^']+)'$", geheimen, re.M).group(1), first.stdout)
        self.assertRegex(instellingen, r"(?m)^LC_BIND_IP='127\.0\.0\.1'$")
        self.assertRegex(instellingen, r"(?m)^LIBRECHAT_CONFIG_PATH='\./demo/librechat\.demo\.yaml'$")
        self.assertRegex(instellingen, r"(?m)^LITELLM_CONFIG_PATH='\./demo/litellm\.demo\.yaml'$")
        self.assertRegex(instellingen, r"(?m)^DEMO_UPSTREAM_API_BASE='http://demo-model:8080/v1'$")
        self.assertRegex(instellingen, r"(?m)^CUSTOM_FOOTER='Demo van GovChat-NL")

        up = next(line for line in self.calls() if " up -d" in line)
        self.assertTrue(up.startswith("COMPOSE_PROFILES=[] "), "zonder profielen: alleen de kern")
        self.assertRegex(up, r"--env-file \.env\.example --env-file \S+geheimen\.env --env-file \S+instellingen\.env")
        self.assertIn("-f docker-compose.yml -f docker-compose.override.yml -f demo/docker-compose.demo.yml", up)

        # Een tweede start houdt dezelfde geheimen, zodat het account en de gesprekken blijven werken.
        self.assertEqual(self.demo("start").returncode, 0)
        self.assertEqual(geheimen_pad.read_text(), geheimen)

        self.assertEqual(self.demo("stop").returncode, 0)
        wiped = self.demo("wissen")
        self.assertEqual(wiped.returncode, 0, wiped.stderr)
        self.assertFalse(self.map.exists(), "de demomap is weg")
        self.assertIn("down -v --remove-orphans", self.log.read_text())

    def test_eigen_model_via_demo_model_url(self):
        own = self.demo("start", DEMO_MODEL_URL="http://host.docker.internal:11434/v1", DEMO_MODEL_NAAM="klein-model")
        self.assertEqual(own.returncode, 0, own.stderr)
        instellingen = (self.map / "instellingen.env").read_text()
        self.assertRegex(instellingen, r"(?m)^DEMO_UPSTREAM_MODEL='openai/klein-model'$")
        self.assertRegex(instellingen, r"(?m)^DEMO_UPSTREAM_API_BASE='http://host\.docker\.internal:11434/v1'$")

        missing = self.demo("start", DEMO_MODEL_URL="http://host.docker.internal:11434/v1")
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn("DEMO_MODEL_NAAM ontbreekt", missing.stderr)
        quote = self.demo("start", DEMO_MODEL_URL="http://x'y", DEMO_MODEL_NAAM="m")
        self.assertNotEqual(quote.returncode, 0)
        port = self.demo("start", DEMO_POORT="80; rm")
        self.assertNotEqual(port.returncode, 0)

    def test_weigert_naast_een_andere_govchat_installatie(self):
        self.docker('#!/usr/bin/env bash\ncase "$*" in\n  "compose version --short") echo "2.29.1" ;;\n'
                    '  "inspect librechat "*) echo "librechat" ;;\nesac\nexit 0\n')
        result = self.demo("start")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Er draait al een GovChat-installatie", result.stderr)
        self.assertFalse((self.map / "geheimen.env").exists(), "geen geheimen gemaakt")

    def test_wist_en_vult_alleen_een_map_van_de_demo(self):
        # Een verkeerde DEMO_MAP (bijvoorbeeld de thuismap) mag nooit worden leeggemaakt.
        self.map.mkdir()
        eigen = self.map / "belangrijk.txt"
        eigen.write_text("niet van de demo")
        started = self.demo("start")
        self.assertNotEqual(started.returncode, 0)
        self.assertIn("niet van de demo", started.stderr)
        self.assertFalse((self.map / "geheimen.env").exists())
        wiped = self.demo("wissen")
        self.assertNotEqual(wiped.returncode, 0)
        self.assertIn("niets verwijderd", wiped.stderr)
        self.assertEqual(eigen.read_text(), "niet van de demo")
        self.assertNotIn(" run ", self.log.read_text() if self.log.exists() else "")
        relatief = self.demo("start", DEMO_MAP="demo-hier")
        self.assertNotEqual(relatief.returncode, 0)
        self.assertIn("volledig pad", relatief.stderr)

    def test_weigert_een_te_oude_docker_compose(self):
        self.docker('#!/usr/bin/env bash\n[ "$*" = "compose version --short" ] && echo "v2.17.3"\nexit 0\n')
        result = self.demo("start")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("te oud", result.stderr)


class DemoMakefileEnDocsTests(unittest.TestCase):
    def test_make_targets_roepen_het_script_aan(self):
        makefile = (ROOT / "Makefile").read_text()
        self.assertRegex(makefile, r"(?m)^demo: .*## .*\n\tscripts/demo\.sh start$")
        self.assertRegex(makefile, r"(?m)^demo-stop: .*\n\tscripts/demo\.sh stop$")
        self.assertRegex(makefile, r"(?m)^demo-wissen: .*\n\tscripts/demo\.sh wissen$")
        self.assertTrue(SCRIPT.stat().st_mode & 0o100, "uitvoerbaar")

    def test_gedocumenteerd_en_in_het_overzicht(self):
        doc = (ROOT / "docs" / "demo.md").read_text()
        for word in ["make demo", "make demo-stop", "make demo-wissen", "DEMO_MODEL_URL", "DEMO_POORT", "DEMO_MAP",
                     "Niet voor productie"]:
            self.assertIn(word, doc)
        self.assertIn("(demo.md)", (ROOT / "docs" / "README.md").read_text())
        self.assertIn("make demo", (ROOT / "README.md").read_text())


if __name__ == "__main__":
    unittest.main()
