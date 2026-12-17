"""scripts/migraties.py runs deployment migrations in order, idempotently."""

import importlib.util
import io
import pathlib
import shutil
import stat
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load():
    spec = importlib.util.spec_from_file_location("migraties", ROOT / "scripts" / "migraties.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SCRIPT = """#!/usr/bin/env bash
# omschrijving: {desc}
# fase: {phase}
# terug: ja
set -eu
marker="$GOVCHAT_REPO_ROOT/{name}.gedaan"
if [ "${{1:-}}" = "--check" ]; then
  [ -f "$marker" ] && exit 0
  {check_fail}
  exit 1
fi
echo run >> "$GOVCHAT_REPO_ROOT/volgorde"
echo {name} >> "$GOVCHAT_REPO_ROOT/volgorde"
{run_body}
"""


class MigratiesTest(unittest.TestCase):
    def setUp(self):
        self.module = load()
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        (self.root / "migraties").mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def add(self, name, phase="voor-start", run_body='touch "$marker"', check_fail="", desc="Test"):
        path = self.root / "migraties" / f"{name}.sh"
        path.write_text(SCRIPT.format(name=name, phase=phase, run_body=run_body, check_fail=check_fail, desc=desc), encoding="utf-8")
        path.chmod(path.stat().st_mode | stat.S_IXUSR)
        return path

    def main(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = self.module.main(list(argv), root=self.root)
        return code, out.getvalue(), err.getvalue()

    def order(self):
        path = self.root / "volgorde"
        return [line for line in path.read_text().splitlines() if line != "run"] if path.exists() else []

    def test_runs_pending_in_name_order_and_is_idempotent(self):
        self.add("20261202-tweede")
        self.add("20261201-eerste")
        self.assertEqual(self.main("controleren")[0], 1)
        code, out, _ = self.main("uitvoeren")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.order(), ["20261201-eerste", "20261202-tweede"])
        self.assertEqual(self.main("controleren")[0], 0)
        self.assertEqual(self.main("uitvoeren")[0], 0)
        self.assertEqual(self.order(), ["20261201-eerste", "20261202-tweede"])

    def test_phase_and_until_select(self):
        self.add("20261201-voor")
        self.add("20261202-na", phase="na-start")
        self.add("20261203-later")
        self.assertEqual(self.main("uitvoeren", "--fase", "voor-start", "--tot", "20261202-na")[0], 0)
        self.assertEqual(self.order(), ["20261201-voor"])
        self.assertEqual(self.main("uitvoeren", "--fase", "na-start")[0], 0)
        self.assertEqual(self.order(), ["20261201-voor", "20261202-na"])
        self.assertEqual(self.main("uitvoeren", "--tot", "bestaat-niet")[0], 2)

    def test_stops_at_failure_and_at_migration_that_stays_pending(self):
        self.add("20261201-faalt", run_body="exit 3")
        self.add("20261202-daarna")
        code, _, err = self.main("uitvoeren")
        self.assertEqual(code, 2)
        self.assertIn("mislukt met code 3", err)
        self.assertEqual(self.order(), ["20261201-faalt"])
        (self.root / "migraties" / "20261201-faalt.sh").unlink()
        (self.root / "volgorde").unlink()
        self.add("20261201-blijft", run_body="true")
        code, _, err = self.main("uitvoeren")
        self.assertEqual(code, 2)
        self.assertIn("nog niet gedaan", err)
        self.assertEqual(self.order(), ["20261201-blijft"])

    def test_check_error_is_not_treated_as_pending(self):
        self.add("20261201-kapot", check_fail="exit 2")
        self.assertEqual(self.main("controleren")[0], 2)
        code, _, err = self.main("uitvoeren")
        self.assertEqual(code, 2)
        self.assertIn("controle mislukt", err)
        self.assertEqual(self.order(), [])

    def test_invalid_names_headers_and_modes_are_refused(self):
        for broken in ("Fout-Naam.sh", "2026-geen-datum.sh"):
            path = self.root / "migraties" / broken
            path.write_text("#!/bin/sh\n", encoding="utf-8")
            self.assertEqual(self.main("lijst")[0], 2)
            path.unlink()
        path = self.add("20261201-zonderkop")
        path.write_text("#!/bin/sh\n# omschrijving: x\n# fase: altijd\n# terug: ja\n", encoding="utf-8")
        self.assertIn("fase moet", self.main("lijst")[2])
        path.write_text("#!/bin/sh\n# omschrijving: x\n", encoding="utf-8")
        self.assertIn("kop mist", self.main("lijst")[2])
        path.write_text("#!/bin/sh\n# omschrijving: x\n# fase: na-start\n# terug: ja\n", encoding="utf-8")
        path.chmod(0o644)
        self.assertIn("niet uitvoerbaar", self.main("lijst")[2])

    def test_repository_migrations_are_valid(self):
        migrations = self.module.discover(ROOT / "migraties")
        self.assertTrue(migrations)
        for migration in migrations:
            self.assertTrue(migration["omschrijving"])

    def test_insights_account_migration_check_and_missing_root_credentials(self):
        script = ROOT / "migraties" / "20261217-inzicht-leesaccount.sh"
        env_file = self.root / ".env"
        env = {"PATH": "/usr/bin:/bin", "GOVCHAT_REPO_ROOT": str(ROOT), "GOVCHAT_ENV_FILE": str(env_file),
               "GOVCHAT_COMPOSE": "false"}
        env_file.write_text("MONGO_ROOT_USER='librechat'\nMONGO_ROOT_PASS=''\n", encoding="utf-8")
        self.assertEqual(subprocess.run([str(script), "--check"], env=env, capture_output=True).returncode, 1)
        result = subprocess.run([str(script)], env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("MONGO_ROOT_PASS ontbreekt", result.stderr)
        self.assertNotIn("GOVCHAT_INSIGHTS_MONGO_URI", env_file.read_text(encoding="utf-8"))
        env_file.write_text("MONGO_ROOT_USER='librechat'\nMONGO_ROOT_PASS='x'\n", encoding="utf-8")
        result = subprocess.run([str(script)], env=env, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0, "a failing database step leaves .env alone")
        self.assertNotIn("GOVCHAT_INSIGHTS_MONGO_URI", env_file.read_text(encoding="utf-8"))
        env_file.write_text("GOVCHAT_INSIGHTS_MONGO_URI=''\n", encoding="utf-8")
        self.assertEqual(subprocess.run([str(script), "--check"], env=env, capture_output=True).returncode, 0)
        self.assertEqual(subprocess.run([str(script)], env=env, capture_output=True).returncode, 0)

    def test_usage_key_migration_writes_only_a_returned_viewer_key(self):
        script = ROOT / "migraties" / "20261218-gebruik-kostensleutel.sh"
        env_file = self.root / ".env"
        fake = self.root / "fake-compose"
        env = {"PATH": "/usr/bin:/bin", "GOVCHAT_REPO_ROOT": str(ROOT), "GOVCHAT_ENV_FILE": str(env_file), "GOVCHAT_COMPOSE": str(fake)}
        env_file.write_text("LITELLM_MASTER_KEY=''\n", encoding="utf-8")
        self.assertEqual(subprocess.run([str(script), "--check"], env=env, capture_output=True).returncode, 1)
        result = subprocess.run([str(script)], env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("LITELLM_MASTER_KEY ontbreekt", result.stderr)
        env_file.write_text("LITELLM_MASTER_KEY='sk-master'\n", encoding="utf-8")
        # LiteLLM weigert: .env blijft ongemoeid.
        fake.write_text("#!/bin/sh\ncat >/dev/null\necho 'Gebruiker aanmaken in LiteLLM mislukt' >&2\nexit 1\n", encoding="utf-8")
        fake.chmod(0o755)
        self.assertNotEqual(subprocess.run([str(script)], env=env, capture_output=True).returncode, 0)
        self.assertNotIn("GOVCHAT_USAGE_LITELLM_KEY", env_file.read_text(encoding="utf-8"))
        # De hoofdsleutel gaat via de omgeving naar de container, niet als argument.
        fake.write_text("#!/bin/sh\ncat >/dev/null\ncase \"$*\" in *sk-master*) exit 9;; esac\necho sk-viewer-test\n", encoding="utf-8")
        result = subprocess.run([str(script)], env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        text = env_file.read_text(encoding="utf-8")
        self.assertIn("GOVCHAT_USAGE_LITELLM_KEY='sk-viewer-test'", text)
        self.assertNotIn("sk-viewer-test", result.stdout, "the key is not shown")
        self.assertEqual(len(list(self.root.glob(".env.voor-gebruik.*"))), 1)
        self.assertEqual(subprocess.run([str(script), "--check"], env=env, capture_output=True).returncode, 0)
        self.assertEqual(subprocess.run([str(script)], env=env, capture_output=True).returncode, 0)
        self.assertEqual(env_file.read_text(encoding="utf-8"), text)

    def test_function_token_migration_uses_check_contract(self):
        shutil.copy(ROOT / ".env.example", self.root / ".env")
        script = ROOT / "migraties" / "20261210-eigen-token-per-functie.sh"
        env = {"PATH": "/usr/bin:/bin", "GOVCHAT_REPO_ROOT": str(ROOT), "GOVCHAT_ENV_FILE": str(self.root / ".env")}
        self.assertEqual(subprocess.run([str(script), "--check"], env=env, capture_output=True).returncode, 1)
        result = subprocess.run([str(script)], env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(subprocess.run([str(script), "--check"], env=env, capture_output=True).returncode, 0)
        before = (self.root / ".env").read_text()
        subprocess.run([str(script)], env=env, capture_output=True, check=True)
        self.assertEqual((self.root / ".env").read_text(), before)


if __name__ == "__main__":
    unittest.main()
