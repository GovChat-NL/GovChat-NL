import re
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/migrate-function-tokens.sh"
TOKENS = ("CRAWLER_INTERNAL_TOKEN", "OBV_STATS_TOKEN", "VERSIMPELAAR_WEBHOOK_TOKEN",
          "IMAGE_JOBS_WEBHOOK_TOKEN", "CRAWLER_N8N_WEBHOOK_TOKEN", "VECTOR_SYNC_API_TOKEN")
SHARED = "synthetic-shared-webhook-token"


def values(path):
    found = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^([A-Z0-9_]+)=(.*)$", line)
        if match:
            found[match.group(1)] = match.group(2).strip("'\"")
    return found


class FunctionTokenMigrationTests(unittest.TestCase):
    def run_script(self, *arguments):
        return subprocess.run(["bash", str(SCRIPT), *arguments], capture_output=True, text=True, timeout=30)

    def test_fills_empty_and_shared_tokens_and_keeps_dedicated_ones(self):
        with tempfile.TemporaryDirectory() as folder:
            env = Path(folder) / ".env"
            env.write_text(
                f"N8N_WEBHOOK_TOKEN='{SHARED}'\nCRAWLER_INTERNAL_TOKEN=''\nOBV_STATS_TOKEN={SHARED}\n"
                "VERSIMPELAAR_WEBHOOK_TOKEN=\"synthetic-dedicated-value\"\nOTHER='unchanged'\n", encoding="utf-8")

            check = self.run_script("--check", str(env))
            self.assertEqual(check.returncode, 1)
            self.assertEqual(values(env)["CRAWLER_INTERNAL_TOKEN"], "")

            result = self.run_script(str(env))
            self.assertEqual(result.returncode, 0, result.stderr)
            after = values(env)
            self.assertEqual(after["N8N_WEBHOOK_TOKEN"], SHARED)
            self.assertEqual(after["OTHER"], "unchanged")
            self.assertEqual(after["VERSIMPELAAR_WEBHOOK_TOKEN"], "synthetic-dedicated-value")
            generated = [after[name] for name in TOKENS if name != "VERSIMPELAAR_WEBHOOK_TOKEN"]
            for token in generated:
                self.assertRegex(token, r"^[0-9a-f]{64}$")
                # Het script toont nooit een tokenwaarde.
                self.assertNotIn(token, result.stdout + result.stderr)
            self.assertEqual(len(set(generated)), len(generated))
            self.assertNotIn(SHARED, result.stdout + result.stderr)
            self.assertEqual(len(list(Path(folder).glob(".env.voor-functietokens.*"))), 1)

            self.assertEqual(self.run_script("--check", str(env)).returncode, 0)
            before = env.read_text(encoding="utf-8")
            self.assertEqual(self.run_script(str(env)).returncode, 0)
            self.assertEqual(env.read_text(encoding="utf-8"), before)

    def test_missing_file_is_an_error(self):
        self.assertEqual(self.run_script("/nonexistent/.env").returncode, 2)


if __name__ == "__main__":
    unittest.main()
