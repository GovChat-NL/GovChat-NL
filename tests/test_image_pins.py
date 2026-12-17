"""Elk image in de Compose-bestanden staat op een vaste versie.

Een bewegend label (latest, main, main-stable, ...) laat een herstart ongemerkt
een andere versie ophalen. Zie docs/releases.md, "Vastgepinde images".
"""

import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
MOVING = {"latest", "main", "master", "dev", "develop", "stable", "main-stable", "main-latest", "nightly", "edge", "next"}
IMAGE_LINE = re.compile(r"^\s*image:\s*(?P<value>\S+)\s*$", re.M)
BRIDGE_REVISION = "fb7c17f855839b531d214eaaa3bb24c4422b3c08"


def defaults(value):
    """De waarde zoals Compose die zonder .env gebruikt; None als hij verplicht uit .env komt."""
    if re.search(r"\$\{[A-Z0-9_]+:\?", value):
        return None
    return re.sub(r"\$\{[A-Z0-9_]+:-([^}]*)\}", r"\1", value).strip("'\"")


def tag_of(reference):
    name = reference.split("@", 1)[0]
    last = name.rsplit("/", 1)[-1]
    return last.split(":", 1)[1] if ":" in last else None


def problem(reference):
    tag = tag_of(reference)
    if tag is None and "@sha256:" not in reference:
        return "zonder versie"
    if tag in MOVING:
        return f"op het bewegende label '{tag}'"
    return None


class ImagePinTest(unittest.TestCase):
    def test_helpers(self):
        self.assertEqual(problem("dpage/pgadmin4:latest"), "op het bewegende label 'latest'")
        self.assertEqual(problem("docker.litellm.ai/berriai/litellm-database:main-stable"), "op het bewegende label 'main-stable'")
        self.assertEqual(problem("localhost:5000/iets"), "zonder versie")
        self.assertIsNone(problem("ghcr.io/x/y:1.2.3@sha256:abc"))
        self.assertIsNone(problem("ghcr.io/x/y@sha256:abc"))
        self.assertEqual(defaults("${A:-nginx:1.28-alpine}"), "nginx:1.28-alpine")
        self.assertEqual(defaults("n8nio/runners:${N8N_VERSION:-2.25.7}"), "n8nio/runners:2.25.7")
        self.assertIsNone(defaults("${A:?verplicht}"))

    def test_compose_files_use_fixed_versions(self):
        found = []
        files = sorted(ROOT.glob("docker-compose*.yml"))
        self.assertTrue(files)
        for path in files:
            for match in IMAGE_LINE.finditer(path.read_text(encoding="utf-8")):
                reference = defaults(match.group("value"))
                if reference and problem(reference):
                    found.append(f"{path.name}: {reference} staat {problem(reference)}")
        self.assertEqual(found, [], "\n".join(found))

    def test_env_example_images_use_fixed_versions(self):
        path = ROOT / ".env.example"
        found = []
        for name, value in re.findall(r"^([A-Z0-9_]*IMAGE)=(.*)$", path.read_text(encoding="utf-8"), re.M):
            value = value.strip().strip("'\"")
            if value and problem(value):
                found.append(f"{name}={value} staat {problem(value)}")
        self.assertEqual(found, [], "\n".join(found))

    def test_bridge_is_built_from_a_fixed_commit(self):
        compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertIn("${N8N_OPENAI_BRIDGE_BUILD_CONTEXT:-https://github.com/GovChat-NL/n8n-openai-bridge.git#"
                      f"{BRIDGE_REVISION}}}", compose)
        self.assertIn(f"govchat-nl/n8n-openai-bridge:{BRIDGE_REVISION[:8]}}}", compose)
        stack = ROOT / "tests" / "e2e" / "lib" / "stack.js"
        if stack.exists():  # de end-to-end tests bouwen dezelfde commit
            self.assertIn(f"const BRIDGE_REVISION = '{BRIDGE_REVISION}';", stack.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
