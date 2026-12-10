"""Offline Compose rendering for the opt-in LibreChat v0.8.9 chat-project overlay."""
import json
import os
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OVERLAY = "docker-compose.librechat-v0.8.9.yml"
LIBRECHAT_PRELOAD = "--require=/app/govchat-overlay/librechat-project-context-preload.js"
BRIDGE_PRELOAD = "--require=/app/govchat-overlay/bridge-project-context-preload.js"


@unittest.skipUnless(shutil.which("docker"), "Docker Compose CLI required")
class LibreChatV089ProjectsTests(unittest.TestCase):
    def config(self, *files, **settings):
        args = ["docker", "compose", "--env-file", str(ROOT / ".env.example"), "-f", str(ROOT / "docker-compose.yml")]
        for file in files:
            args.extend(["-f", str(ROOT / file)])
        result = subprocess.run(args + ["config", "--format", "json"], capture_output=True, text=True,
                                timeout=30, env={"PATH": os.environ.get("PATH", ""), **settings})
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["services"]

    def test_default_stack_stays_on_v088_with_the_feature_off(self):
        services = self.config()
        for name in ("librechat", "govchat-retention"):
            self.assertEqual(services[name]["image"], "registry.librechat.ai/librechat-ai/librechat:v0.8.8")
        self.assertNotIn("GOVCHAT_PROJECT_CONTEXT_ENABLED", services["librechat"]["environment"])
        self.assertNotIn("GOVCHAT_PROJECT_CONTEXT_ENABLED", services["n8n-openai-bridge"]["environment"])
        self.assertNotIn("N8N_PROJECT_CONTEXT_URL", services["n8n-runners"]["environment"])
        self.assertNotIn("N8N_LIBRECHAT_SYSTEM_CONTEXT", services["n8n-runners"]["environment"])
        # The preloads are mounted read-only but stay inert without the flag.
        self.assertIn(LIBRECHAT_PRELOAD, services["librechat"]["environment"]["NODE_OPTIONS"])
        self.assertIn(BRIDGE_PRELOAD, services["n8n-openai-bridge"]["environment"]["NODE_OPTIONS"])
        mounts = {v["target"]: v for v in services["librechat"]["volumes"]}
        for name in ("librechat-project-context.js", "librechat-project-context-preload.js"):
            self.assertTrue(mounts["/app/govchat-overlay/" + name]["read_only"])
        bridge = {v["target"]: v for v in services["n8n-openai-bridge"]["volumes"]}
        self.assertTrue(bridge["/app/govchat-overlay/bridge-project-context-preload.js"]["read_only"])

    def test_overlay_switches_app_and_retention_to_v089_and_enables_projects(self):
        services = self.config(OVERLAY)
        for name in ("librechat", "govchat-retention"):
            self.assertEqual(services[name]["image"], "registry.librechat.ai/librechat-ai/librechat:v0.8.9")
        env = services["librechat"]["environment"]
        self.assertEqual(env["GOVCHAT_PROJECT_CONTEXT_ENABLED"], "true")
        self.assertEqual(env["GOVCHAT_PROJECT_CONTEXT_ENDPOINTS"], "govchat-orchestrator")
        self.assertIn(LIBRECHAT_PRELOAD, env["NODE_OPTIONS"])
        self.assertTrue(env["NODE_OPTIONS"].endswith(LIBRECHAT_PRELOAD))
        self.assertEqual(services["n8n-openai-bridge"]["environment"]["GOVCHAT_PROJECT_CONTEXT_ENABLED"], "true")
        for name in ("n8n", "n8n-runners"):
            self.assertEqual(services[name]["environment"]["N8N_PROJECT_CONTEXT_URL"], "http://librechat:3092/project-context")
            self.assertEqual(services[name]["environment"]["N8N_LIBRECHAT_SYSTEM_CONTEXT"], "true")
        allowed = json.loads((ROOT / "n8n/task-runners.json").read_text())["task-runners"][0]["allowed-env"]
        for name in ("N8N_PROJECT_CONTEXT_URL", "N8N_PROJECT_CONTEXT_MAX_CHARS", "N8N_PROJECT_CONTEXT_TIMEOUT_MS",
                     "N8N_LIBRECHAT_SYSTEM_CONTEXT", "N8N_LIBRECHAT_SYSTEM_MAX_CHARS",
                     "CRAWLER_INTERNAL_TOKEN"):
            self.assertIn(name, allowed)
        self.assertNotIn("JWT_SECRET", allowed)
        self.assertNotIn("ports", services["librechat"])

    def test_topdesk_bridge_overlay_keeps_project_forwarding(self):
        services = self.config("docker-compose.topdesk-company-graph.yml", OVERLAY,
                               TOPDESK_OBO_CLIENT_SECRET_PATH="/srv/synthetic/obo-secret")
        self.assertIn(BRIDGE_PRELOAD, services["n8n-openai-bridge"]["environment"]["NODE_OPTIONS"])


if __name__ == "__main__":
    unittest.main()
