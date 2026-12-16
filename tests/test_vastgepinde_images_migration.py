"""migraties/20261216-vastgepinde-images.sh maakt alleen oude standaardwaarden leeg."""

import os
import re
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migraties" / "20261216-vastgepinde-images.sh"


def values(path):
    return {m.group(1): m.group(2).strip("'\"") for m in re.finditer(r"^(?:export )?([A-Z0-9_]+)=(.*)$", path.read_text(), re.M)}


class VastgepindeImagesMigrationTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = Path(self.tmp.name) / ".env"
        self.vars = {"PATH": "/usr/bin:/bin", "GOVCHAT_REPO_ROOT": str(ROOT), "GOVCHAT_ENV_FILE": str(self.env)}

    def tearDown(self):
        self.tmp.cleanup()

    def run_migration(self, *args):
        return subprocess.run([str(MIGRATION), *args], env=self.vars, capture_output=True, text=True, timeout=30)

    def test_clears_old_defaults_keeps_own_choices_and_is_idempotent(self):
        self.env.write_text(
            "ADMIN_PANEL_IMAGE='ghcr.io/clickhouse/librechat-admin-panel:latest'\n"
            "export N8N_OPENAI_BRIDGE_BUILD_CONTEXT=\"../n8n-openai-bridge-main\"\r\n"
            "N8N_OPENAI_BRIDGE_IMAGE=registry.example.test/bridge@sha256:abc\n"
            "LITELLM_MASTER_KEY='synthetic-secret-value'\n", encoding="utf-8")
        self.env.chmod(0o600)
        self.assertEqual(self.run_migration("--check").returncode, 1)
        result = self.run_migration()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("synthetic-secret-value", result.stdout + result.stderr)
        after = values(self.env)
        self.assertEqual(after["ADMIN_PANEL_IMAGE"], "")
        self.assertEqual(after["N8N_OPENAI_BRIDGE_BUILD_CONTEXT"], "")
        self.assertEqual(after["N8N_OPENAI_BRIDGE_IMAGE"], "registry.example.test/bridge@sha256:abc")
        self.assertEqual(after["LITELLM_MASTER_KEY"], "synthetic-secret-value")
        self.assertIn(b"export N8N_OPENAI_BRIDGE_BUILD_CONTEXT=''\r\n", self.env.read_bytes())
        self.assertEqual(stat.S_IMODE(os.stat(self.env).st_mode), 0o600)
        backups = list(Path(self.tmp.name).glob(".env.voor-vastgepinde-images.*"))
        self.assertEqual(len(backups), 1)
        self.assertIn(":latest", backups[0].read_text())
        self.assertEqual(self.run_migration("--check").returncode, 0)
        before = self.env.read_text()
        self.assertEqual(self.run_migration().returncode, 0)
        self.assertEqual(self.env.read_text(), before)

    def test_env_example_needs_nothing(self):
        self.env.write_text((ROOT / ".env.example").read_text(encoding="utf-8"), encoding="utf-8")
        self.assertEqual(self.run_migration("--check").returncode, 0)

    def test_missing_file_is_an_error(self):
        self.vars["GOVCHAT_ENV_FILE"] = str(Path(self.tmp.name) / "ontbreekt")
        self.assertEqual(self.run_migration("--check").returncode, 2)


class Tika4MigrationTest(unittest.TestCase):
    """migraties/20261216-tika-4.sh maakt alleen de oude Tika 3-standaardwaarden leeg."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = Path(self.tmp.name) / ".env"
        self.vars = {"PATH": "/usr/bin:/bin", "GOVCHAT_REPO_ROOT": str(ROOT), "GOVCHAT_ENV_FILE": str(self.env)}

    def tearDown(self):
        self.tmp.cleanup()

    def run_migration(self, *args):
        return subprocess.run([str(ROOT / "migraties" / "20261216-tika-4.sh"), *args], env=self.vars,
                              capture_output=True, text=True, timeout=30)

    def test_clears_tika_3_defaults_keeps_own_choices_and_is_idempotent(self):
        self.env.write_text("TIKA_VERSION='3.2.3.0-full'\n"
                            "GOVCHAT_UPLOAD_TIKA_IMAGE=govchat-tika-nl:3.2.3\n"
                            "ADMIN_PANEL_IMAGE='ghcr.io/clickhouse/librechat-admin-panel:latest'\n"
                            "LITELLM_MASTER_KEY='synthetic-secret-value'\n", encoding="utf-8")
        self.env.chmod(0o600)
        self.assertEqual(self.run_migration("--check").returncode, 1)
        result = self.run_migration()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("synthetic-secret-value", result.stdout + result.stderr)
        after = values(self.env)
        self.assertEqual(after["TIKA_VERSION"], "")
        self.assertEqual(after["GOVCHAT_UPLOAD_TIKA_IMAGE"], "")
        # Another group's value is left for its own migration.
        self.assertEqual(after["ADMIN_PANEL_IMAGE"], "ghcr.io/clickhouse/librechat-admin-panel:latest")
        self.assertEqual(stat.S_IMODE(os.stat(self.env).st_mode), 0o600)
        self.assertEqual(len(list(Path(self.tmp.name).glob(".env.voor-tika-4.*"))), 1)
        self.assertEqual(self.run_migration("--check").returncode, 0)

    def test_own_tika_choice_stays(self):
        self.env.write_text("TIKA_VERSION='4.3.0-full'\nGOVCHAT_UPLOAD_TIKA_IMAGE=registry.example.test/tika@sha256:abc\n")
        self.assertEqual(self.run_migration("--check").returncode, 0)

    def test_env_example_needs_nothing(self):
        self.env.write_text((ROOT / ".env.example").read_text(encoding="utf-8"), encoding="utf-8")
        self.assertEqual(self.run_migration("--check").returncode, 0)


if __name__ == "__main__":
    unittest.main()
