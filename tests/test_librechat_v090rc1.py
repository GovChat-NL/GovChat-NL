"""Offline Compose rendering for the opt-in LibreChat v0.9.0-rc1 overlay."""
import json
import os
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OVERLAY = "docker-compose.librechat-v0.9.0-rc1.yml"
IMAGE = "registry.librechat.ai/librechat-ai/librechat:v0.9.0-rc1"
LIBRECHAT_PRELOAD = "--require=/app/govchat-overlay/librechat-project-context-preload.js"


@unittest.skipUnless(shutil.which("docker"), "Docker Compose CLI is required for Compose rendering")
class LibreChatV090Rc1Tests(unittest.TestCase):
    def config(self, *files, **settings):
        args = ["docker", "compose", "--env-file", str(ROOT / ".env.example"), "-f", str(ROOT / "docker-compose.yml")]
        for file in files:
            args.extend(["-f", str(ROOT / file)])
        result = subprocess.run(args + ["config", "--format", "json"], capture_output=True, text=True,
                                timeout=30, env={"PATH": os.environ.get("PATH", ""), **settings})
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["services"]

    def test_overlay_switches_app_and_retention_and_enables_projects(self):
        services = self.config(OVERLAY)
        for name in ("librechat", "govchat-retention"):
            self.assertEqual(services[name]["image"], IMAGE)
        env = services["librechat"]["environment"]
        self.assertEqual(env["GOVCHAT_PROJECT_CONTEXT_ENABLED"], "true")
        self.assertEqual(env["GOVCHAT_PROJECT_CONTEXT_ENDPOINTS"], "govchat-orchestrator")
        self.assertTrue(env["NODE_OPTIONS"].endswith(LIBRECHAT_PRELOAD))
        # v0.9.0 no longer trusts the proxy by default; the stack sits behind nginx.
        self.assertEqual(env["TRUST_PROXY"], "1")
        self.assertEqual(services["n8n-openai-bridge"]["environment"]["GOVCHAT_PROJECT_CONTEXT_ENABLED"], "true")
        for name in ("n8n", "n8n-runners"):
            self.assertEqual(services[name]["environment"]["N8N_PROJECT_CONTEXT_URL"], "http://librechat:3092/project-context")
            self.assertEqual(services[name]["environment"]["N8N_LIBRECHAT_SYSTEM_CONTEXT"], "true")
        self.assertNotIn("ports", services["librechat"])

    def test_overlay_selects_the_settings_catalog_of_this_release(self):
        # Without its own catalog LibreChat does not start: the settings screen of
        # v0.9.0 differs from the one the default catalog was reviewed for.
        service = self.config(OVERLAY)["librechat"]
        self.assertEqual(service["environment"]["GOVCHAT_SETTINGS_CATALOG"],
                         "/app/govchat-overlay/settings-catalog.v0.9.0-rc1.json")
        targets = [volume["target"] for volume in service["volumes"]]
        self.assertIn("/app/govchat-overlay/settings-catalog.v0.9.0-rc1.json", targets)

    def test_own_image_replaces_both_services(self):
        services = self.config(OVERLAY, LIBRECHAT_V090RC1_IMAGE="govchat-manual-native:v0.9.0-rc1")
        for name in ("librechat", "govchat-retention"):
            self.assertEqual(services[name]["image"], "govchat-manual-native:v0.9.0-rc1")

    def test_native_build_accepts_the_release(self):
        recipe = (ROOT / "scripts/manual-native.Dockerfile").read_text(encoding="utf-8")
        self.assertRegex(recipe, r"librechat:v0\.9\.0-rc1@sha256:[a-f0-9]{64} AS upstream-v0\.9\.0-rc1\n")
        self.assertIn("COPY overlay/native/ChatForm.manual-composer.v0.9.0-rc1.patch", recipe)

    def test_start_screen_question_keeps_sending_on_v090(self):
        # v0.9.0 turned interface.autoSubmitFromUrl off by default; the start screen
        # sends its question through ?prompt=...&submit=true.
        for name in ("librechat.yaml", "librechat.kern.yaml", "demo/librechat.demo.yaml"):
            text = (ROOT / name).read_text(encoding="utf-8")
            interface = text.split("\ninterface:\n", 1)[1].split("\n\n", 1)[0]
            self.assertRegex(interface, r"(?m)^  autoSubmitFromUrl: true$", name)


if __name__ == "__main__":
    unittest.main()
