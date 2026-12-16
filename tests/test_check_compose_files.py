"""scripts/check-compose-files.py reports drift without showing values."""

import importlib.util
import io
import json
import pathlib
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load():
    spec = importlib.util.spec_from_file_location("check_compose_files", ROOT / "scripts" / "check-compose-files.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Result:
    def __init__(self, stdout=""):
        self.stdout = stdout


def fake_run(git_status="", containers=None):
    containers = containers or []

    def run(args, **_kwargs):
        if args[0] == "git":
            return Result(git_status)
        if args[:2] == ["docker", "ps"]:
            return Result("\n".join(str(i) for i in range(len(containers))))
        if args[:2] == ["docker", "inspect"]:
            return Result(json.dumps([{"Config": {"Labels": {
                "com.docker.compose.service": service,
                "com.docker.compose.project.config_files": ",".join(f"/srv/app/{f}" for f in files),
                "SECRET_LIKE": "synthetic-secret-value"}}} for service, files in containers]))
        raise AssertionError(args)
    return run


class CheckComposeFilesTest(unittest.TestCase):
    def setUp(self):
        self.module = load()
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        for name in ("docker-compose.yml", "docker-compose.override.yml"):
            (self.root / name).write_text("services: {}\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def run_check(self, **kwargs):
        out = io.StringIO()
        with redirect_stdout(out):
            code = self.module.check(self.root, environ=kwargs.pop("environ", {}), project="test", **kwargs)
        return code, out.getvalue()

    def test_default_files_without_overlay_is_ok(self):
        code, out = self.run_check(run=fake_run())
        self.assertEqual(code, 0, out)
        self.assertIn("docker-compose.yml, docker-compose.override.yml", out)

    def test_overlay_without_compose_file_is_reported(self):
        (self.root / "docker-compose.local.yml").write_text("services: {}\n", encoding="utf-8")
        code, out = self.run_check(run=fake_run())
        self.assertEqual(code, 1)
        self.assertIn("COMPOSE_FILE is niet gezet", out)

    def test_compose_file_from_env_file_with_overlay_last(self):
        (self.root / "docker-compose.local.yml").write_text("services: {}\n", encoding="utf-8")
        (self.root / ".env").write_text("N8N_WEBHOOK_TOKEN='synthetic-secret-value'\nCOMPOSE_FILE='docker-compose.yml:docker-compose.override.yml:docker-compose.local.yml'\nCOMPOSE_PATH_SEPARATOR=':'\n", encoding="utf-8")
        files = ["docker-compose.yml", "docker-compose.override.yml", "docker-compose.local.yml"]
        code, out = self.run_check(run=fake_run(containers=[("librechat", files), ("n8n", files)]))
        self.assertEqual(code, 0, out)
        self.assertNotIn("synthetic-secret-value", out)

    def test_overlay_not_last_and_missing_file(self):
        (self.root / "docker-compose.local.yml").write_text("services: {}\n", encoding="utf-8")
        environ = {"COMPOSE_FILE": "docker-compose.yml:docker-compose.local.yml:docker-compose.missing.yml", "COMPOSE_PATH_SEPARATOR": ":"}
        code, out = self.run_check(environ=environ, run=fake_run())
        self.assertEqual(code, 1)
        self.assertIn("als laatste", out)
        self.assertIn("docker-compose.missing.yml staat in COMPOSE_FILE maar bestaat niet", out)

    def test_local_changes_and_running_drift_are_reported_without_values(self):
        code, out = self.run_check(run=fake_run(
            git_status=" M docker-compose.yml\n M .env.example\n",
            containers=[("librechat", ["docker-compose.yml"]), ("n8n", ["docker-compose.yml", "docker-compose.override.yml"])]))
        self.assertEqual(code, 1)
        self.assertIn("lokale wijziging in gevolgd bestand: docker-compose.yml", out)
        self.assertIn("container librechat draait met andere bestanden: docker-compose.yml", out)
        self.assertNotIn("container n8n", out)
        self.assertNotIn("synthetic-secret-value", out)

    def test_docker_unavailable_is_not_fatal(self):
        def run(args, **kwargs):
            if args[0] == "docker":
                raise FileNotFoundError("docker")
            return fake_run()(args, **kwargs)
        code, out = self.run_check(run=run)
        self.assertEqual(code, 0, out)
        self.assertIn("niet te lezen", out)

    def test_example_overlay_is_valid_compose_and_not_ignored(self):
        result = subprocess.run(["git", "-C", str(ROOT), "check-ignore", "-q", "docker-compose.local.example.yml"])
        self.assertNotEqual(result.returncode, 0)
        result = subprocess.run(["git", "-C", str(ROOT), "check-ignore", "-q", "docker-compose.local.yml"])
        self.assertEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
