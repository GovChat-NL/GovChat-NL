"""Offline Compose rendering only; never load private configuration or start services."""
import json
import os
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("docker"), "Docker Compose CLI required")
class InternalDeploymentConfigurationTests(unittest.TestCase):
    def config(self, *files, **settings):
        args = ["docker", "compose", "--env-file", str(ROOT / ".env.example"), "-f", str(ROOT / "docker-compose.yml")]
        for file in files:
            args.extend(["-f", str(ROOT / file)])
        result = subprocess.run(args + ["config", "--format", "json"], capture_output=True, text=True,
                                timeout=30, env={"PATH": os.environ.get("PATH", ""), **settings})
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["services"]

    def test_neutral_policy_and_registry_defaults(self):
        services = self.config()
        for name in ("n8n", "n8n-runners", "n8n-bootstrap"):
            env = services[name]["environment"]
            self.assertEqual(env["INTERNAL_COMPANY_POLICY_ENABLED"], "false")
            self.assertEqual(env["INTERNAL_ALLOWED_COMPANY_NAME"], "")
            self.assertEqual(env["TOPDESK_ALLOWED_COMPANY_NAME"], "")
        for name in ("n8n", "n8n-runners"):
            self.assertEqual(services[name]["environment"]["MCP_HUB_REGISTRY_JSON"], "")
            self.assertEqual(services[name]["environment"]["MCP_HUB_REGISTRY_FILE"], "")
            self.assertNotIn("JEMS_MCP_API_KEY", services[name]["environment"])
            self.assertNotIn("INTERNAL_COMPANY_OBO_CLIENT_SECRET_FILE", services[name]["environment"])

    def test_internal_activation_does_not_enable_topdesk_and_preserves_conflicting_aliases(self):
        services = self.config("docker-compose.topdesk-company-graph.yml",
                               INTERNAL_COMPANY_POLICY_ENABLED="true", INTERNAL_ALLOWED_COMPANY_NAME="Synthetic company",
                               TOPDESK_OBO_CLIENT_SECRET_PATH="/srv/synthetic/obo-secret")
        bridge = services["n8n-openai-bridge"]
        self.assertEqual(bridge["environment"]["TOPDESK_ENABLED"], "false")
        self.assertEqual(bridge["environment"]["INTERNAL_COMPANY_POLICY_ENABLED"], "true")
        self.assertEqual(bridge["environment"]["TOPDESK_ALLOWED_COMPANY_NAME"], "Synthetic company")
        self.assertEqual(bridge["environment"]["INTERNAL_COMPANY_OBO_CLIENT_SECRET_FILE"],
                         bridge["environment"]["TOPDESK_OBO_CLIENT_SECRET_FILE"])
        self.assertNotIn("ports", bridge)
        secret = next(v for v in bridge["volumes"] if v["target"].startswith("/run/secrets/"))
        self.assertTrue(secret["read_only"])
        self.assertFalse(secret.get("bind", {}).get("create_host_path", False))
        services = self.config("docker-compose.topdesk-company-graph.yml", INTERNAL_ALLOWED_COMPANY_NAME="A",
                               TOPDESK_ALLOWED_COMPANY_NAME="B", TOPDESK_OBO_CLIENT_SECRET_PATH="/srv/synthetic/legacy-secret")
        self.assertEqual(services["n8n-openai-bridge"]["environment"]["INTERNAL_ALLOWED_COMPANY_NAME"], "A")
        self.assertEqual(services["n8n-openai-bridge"]["environment"]["TOPDESK_ALLOWED_COMPANY_NAME"], "B")

    def test_helper_sources_and_runner_allowlist(self):
        services = self.config()
        helpers = ["internal-orchestrator-workflow.js", "orchestrator-common-prompt.js", "mcp-local-registry.js",
                   "mcp-schema-policy.js", "workflow-function-source.js"]
        for service, directory in (("n8n-bootstrap", "/scripts"), ("n8n-runners", "/opt/govchat")):
            mounts = {v["target"]: v for v in services[service]["volumes"]}
            for helper in helpers:
                self.assertTrue(mounts[directory + "/" + helper]["read_only"])
        allowed = json.loads((ROOT / "n8n/task-runners.json").read_text())["task-runners"][0]["allowed-env"]
        for name in ("INTERNAL_COMPANY_POLICY_ENABLED", "INTERNAL_ALLOWED_COMPANY_NAME", "TOPDESK_ALLOWED_COMPANY_NAME",
                     "MCP_HUB_REGISTRY_JSON", "MCP_HUB_REGISTRY_FILE", "N8N_ENABLE_TOPDESK_SEARCH"):
            self.assertIn(name, allowed)
        for name in ("JEMS_MCP_API_KEY", "JEMS_MCP_PASSWORD", "INTERNAL_COMPANY_OBO_CLIENT_SECRET_FILE"):
            self.assertNotIn(name, allowed)

    def test_optional_file_registry_is_readonly_metadata_mount_only(self):
        services = self.config("docker-compose.mcp-registry-file.yml", MCP_HUB_REGISTRY_PATH="/srv/synthetic/registry.json")
        for name in ("n8n", "n8n-runners"):
            self.assertEqual(services[name]["environment"]["MCP_HUB_REGISTRY_FILE"], "/etc/govchat/mcp-registry.json")
            mount = next(v for v in services[name]["volumes"] if v["target"] == "/etc/govchat/mcp-registry.json")
            self.assertTrue(mount["read_only"])
            self.assertFalse(mount.get("bind", {}).get("create_host_path", False))
        self.assertFalse(any(v["target"] == "/etc/govchat/mcp-registry.json" for v in services["n8n-bootstrap"]["volumes"]))

    def test_policy_overlay_requires_explicit_existing_host_secret_path(self):
        args = ["docker", "compose", "--env-file", str(ROOT / ".env.example"),
                "-f", str(ROOT / "docker-compose.yml"), "-f", str(ROOT / "docker-compose.topdesk-company-graph.yml"),
                "config", "--quiet"]
        result = subprocess.run(args, capture_output=True, text=True, timeout=30,
                                env={"PATH": os.environ.get("PATH", "")})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("TOPDESK_OBO_CLIENT_SECRET_PATH", result.stderr)


if __name__ == "__main__":
    unittest.main()
